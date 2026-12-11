import { isAdminLikeRole, type UserAccount, type UserRole } from "@/lib/auth";
import {
  canApproveLeaveRequests,
  canReviewLeaveRequests,
  canViewAllLeaveRequests,
  isLeaveRequestTypeCode,
  isValidLeaveSessions,
  leaveTypeLabel,
  leaveTypeNeedsSessions,
  leaveTypeNeedsTime,
  type LeaveRequestRecord,
  type LeaveRequestStatus,
  type LeaveRequestTypeCode,
} from "@/lib/leave-requests";
import { getAuthState } from "@/lib/server/data";
import {
  ensureEmployeeCodeSchemaReady,
  lookupEmployeeCodeByName,
  normalizeEmployeeCode,
  syncStoreEmployeeCodes,
} from "@/lib/server/employee-codes";
import {
  isOtpEmailConfigured,
  sendLeaveRequestDecisionEmail,
  sendLeaveRequestPendingEmail,
} from "@/lib/server/mailer";
import { pgQuery } from "@/lib/postgres";
import { STORE_BRANCHES } from "@/lib/store-branches";

let schemaReady = false;

async function ensureLeaveRequestSchemaReady() {
  if (schemaReady) return;
  await ensureEmployeeCodeSchemaReady();
  await pgQuery(`
    create table if not exists leave_requests (
      id text primary key,
      requester_user_id text not null,
      requester_person_id text,
      employee_name text not null,
      store_branch_id integer,
      store_branch_name text not null,
      start_date date not null,
      end_date date not null,
      leave_type text not null default 'AL',
      reason text not null,
      evidence_file_id text,
      evidence_url text,
      status text not null default 'pending',
      reviewer_user_id text,
      reviewer_name text,
      review_note text,
      reviewed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      raw_json jsonb not null default '{}'::jsonb
    )
  `);
  await pgQuery(`alter table leave_requests add column if not exists leave_type text`);
  await pgQuery(`update leave_requests set leave_type = 'AL' where leave_type is null or leave_type = ''`);
  await pgQuery(`alter table leave_requests add column if not exists leave_time text`);
  await pgQuery(`alter table leave_requests add column if not exists leave_sessions double precision`);
  await pgQuery(`alter table leave_requests add column if not exists employee_code text`);
  await pgQuery(
    "create index if not exists idx_leave_requests_status_created on leave_requests(status, created_at desc)"
  );
  await pgQuery(
    "create index if not exists idx_leave_requests_requester on leave_requests(requester_user_id, created_at desc)"
  );
  await pgQuery(
    "create index if not exists idx_leave_requests_dates on leave_requests(start_date, end_date)"
  );
  await pgQuery(
    "create index if not exists idx_leave_requests_employee_code on leave_requests (employee_code) where employee_code is not null and employee_code <> ''"
  );
  schemaReady = true;
  // Best-effort: gắn mã NV từ danh sách cửa hàng vào users/people còn thiếu,
  // rồi backfill mã NV lên đơn nghỉ phép cũ chưa có mã.
  void syncStoreEmployeeCodes()
    .then(async () => {
      await pgQuery(`
        update leave_requests lr
        set employee_code = u.employee_code,
            updated_at = now()
        from users u
        where lr.requester_user_id = u.id
          and (lr.employee_code is null or lr.employee_code = '')
          and u.employee_code is not null
          and u.employee_code <> ''
      `);
    })
    .catch((error) => {
      console.error("[employee-codes] sync failed", error);
    });
}

function mapLeaveRequestRow(row: Record<string, unknown>): LeaveRequestRecord {
  const leaveTypeRaw = String(row.leave_type ?? "AL");
  const leaveType: LeaveRequestTypeCode = isLeaveRequestTypeCode(leaveTypeRaw) ? leaveTypeRaw : "AL";
  return {
    id: String(row.id ?? ""),
    requesterUserId: String(row.requester_user_id ?? ""),
    requesterPersonId: row.requester_person_id ? String(row.requester_person_id) : undefined,
    employeeName: String(row.employee_name ?? ""),
    employeeCode: row.employee_code ? normalizeEmployeeCode(String(row.employee_code)) : undefined,
    storeBranchId:
      row.store_branch_id === null || row.store_branch_id === undefined
        ? undefined
        : Number(row.store_branch_id),
    storeBranchName: String(row.store_branch_name ?? ""),
    startDate: String(row.start_date ?? "").slice(0, 10),
    endDate: String(row.end_date ?? "").slice(0, 10),
    leaveType,
    leaveTime: row.leave_time ? String(row.leave_time) : undefined,
    leaveSessions:
      row.leave_sessions === null || row.leave_sessions === undefined || row.leave_sessions === ""
        ? undefined
        : Number(row.leave_sessions),
    reason: String(row.reason ?? ""),
    evidenceFileId: row.evidence_file_id ? String(row.evidence_file_id) : undefined,
    evidenceUrl: row.evidence_url ? String(row.evidence_url) : undefined,
    status: (String(row.status ?? "pending") as LeaveRequestStatus) || "pending",
    reviewerUserId: row.reviewer_user_id ? String(row.reviewer_user_id) : undefined,
    reviewerName: row.reviewer_name ? String(row.reviewer_name) : undefined,
    reviewNote: row.review_note ? String(row.review_note) : undefined,
    reviewedAt: row.reviewed_at ? new Date(String(row.reviewed_at)).toISOString() : undefined,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

function resolveBranchName(branchId?: number | null, fallbackName?: string) {
  if (branchId) {
    const found = STORE_BRANCHES.find((branch) => branch.id === branchId);
    if (found) return found.name;
  }
  return (fallbackName ?? "").trim();
}

function canActorSeeRequest(actor: UserAccount, request: LeaveRequestRecord) {
  if (actor.id === request.requesterUserId) return true;
  if (!canReviewLeaveRequests(actor.role) && !canViewAllLeaveRequests(actor.role)) return false;
  if (canViewAllLeaveRequests(actor.role) || isAdminLikeRole(actor.role)) return true;
  if (!canReviewLeaveRequests(actor.role)) return false;
  const managedBranches = new Set(actor.storeBranchIds ?? []);
  if (!request.storeBranchId) return managedBranches.size === 0;
  return managedBranches.size === 0 || managedBranches.has(request.storeBranchId);
}

async function requireUser(sessionUserId?: string | null) {
  const { user } = await getAuthState(sessionUserId);
  if (!user) throw new Error("Unauthorized");
  return user;
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function getAppBaseUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "https://kpi.facewashfox.com"
  );
}

function getLeaveReceiptsUrl() {
  return `${getAppBaseUrl().replace(/\/$/, "")}/recipts`;
}

function getExtraLeaveNotificationEmails() {
  return (process.env.LEAVE_NOTIFICATION_EMAILS ?? "")
    .split(",")
    .map((email) => normalizeEmail(email))
    .filter(Boolean);
}

function formatLeaveDateLabel(record: LeaveRequestRecord) {
  if (leaveTypeNeedsTime(record.leaveType) || record.startDate === record.endDate) {
    return record.startDate;
  }
  return `${record.startDate} → ${record.endDate}`;
}

function parseStoreBranchIds(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw.map((value) => Number(value)).filter((value) => Number.isFinite(value));
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((value) => Number(value)).filter((value) => Number.isFinite(value));
      }
    } catch {
      return [];
    }
  }
  return [];
}

async function loadVerifiedUsersLite() {
  const result = await pgQuery(
    `select id, name, email, role, department, store_branch_ids, store_lead_user_id
     from users
     where verified = true`
  );
  return result.rows.map((row) => {
    const record = row as Record<string, unknown>;
    return {
      id: String(record.id ?? ""),
      name: String(record.name ?? ""),
      email: normalizeEmail(String(record.email ?? "")),
      role: String(record.role ?? "") as UserRole,
      department: String(record.department ?? ""),
      storeBranchIds: parseStoreBranchIds(record.store_branch_ids),
      storeLeadUserId: record.store_lead_user_id ? String(record.store_lead_user_id) : undefined,
    };
  });
}

async function resolveLeaveReviewerRecipients(record: LeaveRequestRecord) {
  const users = await loadVerifiedUsersLite();
  const requesterEmail = users.find((user) => user.id === record.requesterUserId)?.email;
  const recipients = new Map<string, { email: string; name: string }>();

  const addRecipient = (email: string, name: string) => {
    const normalized = normalizeEmail(email);
    if (!normalized || normalized === requesterEmail) return;
    if (!recipients.has(normalized)) recipients.set(normalized, { email: normalized, name: name || normalized });
  };

  for (const email of getExtraLeaveNotificationEmails()) {
    addRecipient(email, email);
  }

  // Thông báo: Leader Vận hành + Cửa hàng trưởng (cùng cửa hàng) + Hành chính - Nhân sự.
  for (const candidate of users) {
    if (candidate.id === record.requesterUserId || !candidate.email) continue;

    const isOpsLeader = candidate.role === "leader" && candidate.department === "Vận hành";
    const isStoreLead = candidate.role === "store_lead";
    const isHr = candidate.role === "hr";
    if (!isOpsLeader && !isStoreLead && !isHr) continue;

    if (isStoreLead) {
      const managed = new Set(candidate.storeBranchIds);
      if (record.storeBranchId) {
        if (managed.size > 0 && !managed.has(record.storeBranchId)) continue;
      }
    }

    addRecipient(candidate.email, candidate.name);
  }

  return Array.from(recipients.values());
}

async function resolveLeaveHrRecipients(excludeEmail?: string) {
  const users = await loadVerifiedUsersLite();
  const recipients = new Map<string, { email: string; name: string }>();
  const excluded = excludeEmail ? normalizeEmail(excludeEmail) : "";

  for (const email of getExtraLeaveNotificationEmails()) {
    const normalized = normalizeEmail(email);
    if (!normalized || normalized === excluded) continue;
    recipients.set(normalized, { email: normalized, name: normalized });
  }

  for (const candidate of users) {
    if (candidate.role !== "hr" || !candidate.email) continue;
    const normalized = normalizeEmail(candidate.email);
    if (!normalized || normalized === excluded) continue;
    if (!recipients.has(normalized)) {
      recipients.set(normalized, { email: normalized, name: candidate.name || normalized });
    }
  }

  return Array.from(recipients.values());
}

async function resolveLeaveRequesterRecipient(record: LeaveRequestRecord) {
  const result = await pgQuery(
    `select name, email from users where id = $1 limit 1`,
    [record.requesterUserId]
  );
  const row = result.rows[0] as Record<string, unknown> | undefined;
  const email = normalizeEmail(String(row?.email ?? ""));
  if (!email) return null;
  return {
    email,
    name: String(row?.name ?? record.employeeName),
  };
}

async function notifyLeaveRequestPending(record: LeaveRequestRecord) {
  if (!isOtpEmailConfigured()) {
    console.warn("[leave-email] Email transport is not configured; skip pending notification.");
    return;
  }
  try {
    const recipients = await resolveLeaveReviewerRecipients(record);
    if (recipients.length === 0) {
      console.warn(`[leave-email] No reviewer recipients for ${record.id}`);
      return;
    }
    const appUrl = getLeaveReceiptsUrl();
    const typeLabel = leaveTypeLabel(record.leaveType);
    const dateLabel = formatLeaveDateLabel(record);
    await Promise.allSettled(
      recipients.map((recipient) =>
        sendLeaveRequestPendingEmail({
          to: recipient.email,
          recipientName: recipient.name,
          employeeName: record.employeeName,
          storeBranchName: record.storeBranchName,
          leaveTypeLabel: typeLabel,
          dateLabel,
          leaveTime: record.leaveTime,
          reason: record.reason,
          appUrl,
        })
      )
    );
  } catch (error) {
    console.error("[leave-email] Failed to notify pending leave request", error);
  }
}

async function notifyLeaveRequestDecision(record: LeaveRequestRecord) {
  if (!isOtpEmailConfigured()) {
    console.warn("[leave-email] Email transport is not configured; skip decision notification.");
    return;
  }
  if (record.status !== "approved" && record.status !== "rejected") return;
  try {
    const requester = await resolveLeaveRequesterRecipient(record);
    const hrRecipients = await resolveLeaveHrRecipients(requester?.email);
    const recipients = [...(requester ? [requester] : []), ...hrRecipients];
    if (recipients.length === 0) {
      console.warn(`[leave-email] No decision recipients for ${record.id}`);
      return;
    }
    const appUrl = getLeaveReceiptsUrl();
    const typeLabel = leaveTypeLabel(record.leaveType);
    const dateLabel = formatLeaveDateLabel(record);
    await Promise.allSettled(
      recipients.map((recipient) =>
        sendLeaveRequestDecisionEmail({
          to: recipient.email,
          recipientName: recipient.name,
          employeeName: record.employeeName,
          storeBranchName: record.storeBranchName,
          leaveTypeLabel: typeLabel,
          dateLabel,
          leaveTime: record.leaveTime,
          status: record.status as "approved" | "rejected",
          reviewerName: record.reviewerName,
          reviewNote: record.reviewNote,
          appUrl,
        })
      )
    );
  } catch (error) {
    console.error("[leave-email] Failed to notify leave decision", error);
  }
}

export async function listLeaveRequests(
  sessionUserId?: string | null,
  filters?: {
    status?: LeaveRequestStatus | "all";
    from?: string;
    to?: string;
    mineOnly?: boolean;
    employeeCode?: string;
    query?: string;
  }
) {
  const user = await requireUser(sessionUserId);
  await ensureLeaveRequestSchemaReady();

  const params: unknown[] = [];
  const where: string[] = [];
  const mineOnly = Boolean(filters?.mineOnly) || !canReviewLeaveRequests(user.role);

  if (mineOnly) {
    params.push(user.id);
    where.push(`requester_user_id = $${params.length}`);
  }

  if (filters?.status && filters.status !== "all") {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  // Nhân viên xem đơn của mình: không ép lọc ngày để luôn thấy lịch sử đơn.
  if (!mineOnly) {
    if (filters?.from) {
      params.push(filters.from);
      where.push(`end_date >= $${params.length}::date`);
    }
    if (filters?.to) {
      params.push(filters.to);
      where.push(`start_date <= $${params.length}::date`);
    }
  }

  const employeeCode = normalizeEmployeeCode(filters?.employeeCode);
  if (employeeCode) {
    params.push(employeeCode);
    where.push(`upper(coalesce(employee_code, '')) = $${params.length}`);
  }

  const query = String(filters?.query ?? "").trim();
  if (query && !employeeCode) {
    params.push(`%${query}%`);
    const idx = params.length;
    where.push(
      `(employee_name ilike $${idx} or coalesce(employee_code, '') ilike $${idx} or store_branch_name ilike $${idx})`
    );
  }

  const sql = `
    select * from leave_requests
    ${where.length ? `where ${where.join(" and ")}` : ""}
    order by created_at desc
  `;
  const result = await pgQuery(sql, params);
  const rows = result.rows.map((row) => mapLeaveRequestRow(row as Record<string, unknown>));
  if (mineOnly) return rows;
  return rows.filter((row) => canActorSeeRequest(user, row));
}

export async function createLeaveRequest(
  sessionUserId: string | null | undefined,
  input: {
    employeeName: string;
    employeeCode?: string;
    storeBranchId?: number;
    storeBranchName?: string;
    startDate: string;
    endDate: string;
    leaveType?: string;
    leaveTime?: string;
    leaveSessions?: number;
    reason: string;
    evidenceFileId?: string;
    evidenceUrl?: string;
  }
) {
  const user = await requireUser(sessionUserId);
  await ensureLeaveRequestSchemaReady();
  await syncStoreEmployeeCodes().catch(() => undefined);

  const employeeName = input.employeeName.trim() || user.name;
  const storeBranchId =
    typeof input.storeBranchId === "number" && Number.isFinite(input.storeBranchId)
      ? input.storeBranchId
      : user.storeBranchIds?.[0];
  const storeBranchName = resolveBranchName(storeBranchId, input.storeBranchName);
  const startDate = input.startDate?.trim();
  const leaveTypeRaw = input.leaveType?.trim() ?? "";
  if (!isLeaveRequestTypeCode(leaveTypeRaw)) throw new Error("Vui lòng chọn loại đơn.");
  const leaveType: LeaveRequestTypeCode = leaveTypeRaw;
  const needsTime = leaveTypeNeedsTime(leaveType);
  const needsSessions = leaveTypeNeedsSessions(leaveType);
  const endDate = (needsTime ? startDate : input.endDate?.trim()) || "";
  const leaveTime = input.leaveTime?.trim() || undefined;
  const leaveSessionsRaw =
    typeof input.leaveSessions === "number" ? input.leaveSessions : Number(input.leaveSessions);
  const leaveSessions =
    needsSessions && Number.isFinite(leaveSessionsRaw) ? leaveSessionsRaw : undefined;
  const reason = input.reason?.trim();
  const employeeCode =
    normalizeEmployeeCode(input.employeeCode) ||
    normalizeEmployeeCode(user.employeeCode) ||
    (await lookupEmployeeCodeByName(employeeName)) ||
    undefined;

  if (!employeeName) throw new Error("Vui lòng nhập tên nhân viên.");
  if (!storeBranchName) throw new Error("Vui lòng chọn cửa hàng.");
  if (!startDate || !endDate) throw new Error("Vui lòng chọn ngày nghỉ.");
  if (new Date(`${endDate}T00:00:00`) < new Date(`${startDate}T00:00:00`)) {
    throw new Error("Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.");
  }
  if (needsTime && !leaveTime) throw new Error("Vui lòng chọn giờ vào lúc.");
  if (needsSessions) {
    if (leaveSessions === undefined || !isValidLeaveSessions(startDate, endDate, leaveSessions)) {
      throw new Error("Vui lòng chọn số buổi hợp lệ theo khoảng ngày.");
    }
  }
  if (!reason) throw new Error("Vui lòng nhập lý do nghỉ.");

  // Persist employee code onto user if still missing.
  if (employeeCode && !normalizeEmployeeCode(user.employeeCode)) {
    await pgQuery(`update users set employee_code = $2, updated_at = now() where id = $1 and (employee_code is null or employee_code = '')`, [
      user.id,
      employeeCode,
    ]).catch(() => undefined);
    if (user.personId) {
      await pgQuery(
        `update people set employee_code = $2, updated_at = now() where id = $1 and (employee_code is null or employee_code = '')`,
        [user.personId, employeeCode]
      ).catch(() => undefined);
    }
  }

  const now = new Date().toISOString();
  const id = `leave_${Date.now()}`;
  const record: LeaveRequestRecord = {
    id,
    requesterUserId: user.id,
    requesterPersonId: user.personId,
    employeeName,
    employeeCode,
    storeBranchId,
    storeBranchName,
    startDate,
    endDate,
    leaveType,
    leaveTime,
    leaveSessions,
    reason,
    evidenceFileId: input.evidenceFileId,
    evidenceUrl: input.evidenceUrl,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  await pgQuery(
    `insert into leave_requests (
      id, requester_user_id, requester_person_id, employee_name, employee_code, store_branch_id, store_branch_name,
      start_date, end_date, leave_type, leave_time, leave_sessions, reason, evidence_file_id, evidence_url, status, created_at, updated_at, raw_json
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8::date,$9::date,$10,$11,$12,$13,$14,$15,'pending',$16::timestamptz,$17::timestamptz,$18::jsonb
    )`,
    [
      record.id,
      record.requesterUserId,
      record.requesterPersonId ?? null,
      record.employeeName,
      record.employeeCode ?? null,
      record.storeBranchId ?? null,
      record.storeBranchName,
      record.startDate,
      record.endDate,
      record.leaveType,
      record.leaveTime ?? null,
      record.leaveSessions ?? null,
      record.reason,
      record.evidenceFileId ?? null,
      record.evidenceUrl ?? null,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record),
    ]
  );

  // Keep the leave request even if notification email fails.
  await notifyLeaveRequestPending(record);

  return record;
}

export async function reviewLeaveRequest(
  sessionUserId: string | null | undefined,
  input: { requestId: string; action: "approve" | "reject"; reviewNote?: string }
) {
  const user = await requireUser(sessionUserId);
  if (!canApproveLeaveRequests(user.role, user.department)) throw new Error("Forbidden");
  await ensureLeaveRequestSchemaReady();

  const existingRes = await pgQuery("select * from leave_requests where id = $1 limit 1", [input.requestId]);
  const existingRow = existingRes.rows[0] as Record<string, unknown> | undefined;
  if (!existingRow) throw new Error("Không tìm thấy đơn xin nghỉ.");
  const existing = mapLeaveRequestRow(existingRow);
  if (!canActorSeeRequest(user, existing)) throw new Error("Forbidden");
  if (existing.status !== "pending") throw new Error("Đơn này đã được xử lý.");

  const note = input.reviewNote?.trim() ?? "";
  if (input.action === "reject" && !note) {
    throw new Error("Vui lòng nhập lý do từ chối.");
  }

  const now = new Date().toISOString();
  const nextStatus: LeaveRequestStatus = input.action === "approve" ? "approved" : "rejected";
  const updated: LeaveRequestRecord = {
    ...existing,
    status: nextStatus,
    reviewerUserId: user.id,
    reviewerName: user.name,
    reviewNote: note || undefined,
    reviewedAt: now,
    updatedAt: now,
  };

  await pgQuery(
    `update leave_requests set
      status = $2,
      reviewer_user_id = $3,
      reviewer_name = $4,
      review_note = $5,
      reviewed_at = $6::timestamptz,
      updated_at = $7::timestamptz,
      raw_json = $8::jsonb
     where id = $1`,
    [
      updated.id,
      updated.status,
      updated.reviewerUserId ?? null,
      updated.reviewerName ?? null,
      updated.reviewNote ?? null,
      updated.reviewedAt ?? null,
      updated.updatedAt,
      JSON.stringify(updated),
    ]
  );

  // Keep the review result even if notification email fails.
  await notifyLeaveRequestDecision(updated);

  return updated;
}
