import { isAdminLikeRole, type UserAccount } from "@/lib/auth";
import {
  canReviewLeaveRequests,
  isLeaveRequestTypeCode,
  leaveTypeNeedsTime,
  type LeaveRequestRecord,
  type LeaveRequestStatus,
  type LeaveRequestTypeCode,
} from "@/lib/leave-requests";
import { getAuthState } from "@/lib/server/data";
import { pgQuery } from "@/lib/postgres";
import { STORE_BRANCHES } from "@/lib/store-branches";

let schemaReady = false;

async function ensureLeaveRequestSchemaReady() {
  if (schemaReady) return;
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
  await pgQuery(
    "create index if not exists idx_leave_requests_status_created on leave_requests(status, created_at desc)"
  );
  await pgQuery(
    "create index if not exists idx_leave_requests_requester on leave_requests(requester_user_id, created_at desc)"
  );
  await pgQuery(
    "create index if not exists idx_leave_requests_dates on leave_requests(start_date, end_date)"
  );
  schemaReady = true;
}

function mapLeaveRequestRow(row: Record<string, unknown>): LeaveRequestRecord {
  const leaveTypeRaw = String(row.leave_type ?? "AL");
  const leaveType: LeaveRequestTypeCode = isLeaveRequestTypeCode(leaveTypeRaw) ? leaveTypeRaw : "AL";
  return {
    id: String(row.id ?? ""),
    requesterUserId: String(row.requester_user_id ?? ""),
    requesterPersonId: row.requester_person_id ? String(row.requester_person_id) : undefined,
    employeeName: String(row.employee_name ?? ""),
    storeBranchId:
      row.store_branch_id === null || row.store_branch_id === undefined
        ? undefined
        : Number(row.store_branch_id),
    storeBranchName: String(row.store_branch_name ?? ""),
    startDate: String(row.start_date ?? "").slice(0, 10),
    endDate: String(row.end_date ?? "").slice(0, 10),
    leaveType,
    leaveTime: row.leave_time ? String(row.leave_time) : undefined,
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
  if (!canReviewLeaveRequests(actor.role)) return false;
  if (isAdminLikeRole(actor.role) || actor.role === "leader") return true;
  const managedBranches = new Set(actor.storeBranchIds ?? []);
  if (!request.storeBranchId) return managedBranches.size === 0;
  return managedBranches.size === 0 || managedBranches.has(request.storeBranchId);
}

async function requireUser(sessionUserId?: string | null) {
  const { user } = await getAuthState(sessionUserId);
  if (!user) throw new Error("Unauthorized");
  return user;
}

export async function listLeaveRequests(
  sessionUserId?: string | null,
  filters?: { status?: LeaveRequestStatus | "all"; from?: string; to?: string; mineOnly?: boolean }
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
    storeBranchId?: number;
    storeBranchName?: string;
    startDate: string;
    endDate: string;
    leaveType?: string;
    leaveTime?: string;
    reason: string;
    evidenceFileId?: string;
    evidenceUrl?: string;
  }
) {
  const user = await requireUser(sessionUserId);
  await ensureLeaveRequestSchemaReady();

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
  const endDate = (needsTime ? startDate : input.endDate?.trim()) || "";
  const leaveTime = input.leaveTime?.trim() || undefined;
  const reason = input.reason?.trim();

  if (!employeeName) throw new Error("Vui lòng nhập tên nhân viên.");
  if (!storeBranchName) throw new Error("Vui lòng chọn cửa hàng.");
  if (!startDate || !endDate) throw new Error("Vui lòng chọn ngày nghỉ.");
  if (new Date(`${endDate}T00:00:00`) < new Date(`${startDate}T00:00:00`)) {
    throw new Error("Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.");
  }
  if (needsTime && !leaveTime) throw new Error("Vui lòng chọn giờ vào lúc.");
  if (!reason) throw new Error("Vui lòng nhập lý do nghỉ.");

  const now = new Date().toISOString();
  const id = `leave_${Date.now()}`;
  const record: LeaveRequestRecord = {
    id,
    requesterUserId: user.id,
    requesterPersonId: user.personId,
    employeeName,
    storeBranchId,
    storeBranchName,
    startDate,
    endDate,
    leaveType,
    leaveTime,
    reason,
    evidenceFileId: input.evidenceFileId,
    evidenceUrl: input.evidenceUrl,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  await pgQuery(
    `insert into leave_requests (
      id, requester_user_id, requester_person_id, employee_name, store_branch_id, store_branch_name,
      start_date, end_date, leave_type, leave_time, reason, evidence_file_id, evidence_url, status, created_at, updated_at, raw_json
    ) values (
      $1,$2,$3,$4,$5,$6,$7::date,$8::date,$9,$10,$11,$12,$13,'pending',$14::timestamptz,$15::timestamptz,$16::jsonb
    )`,
    [
      record.id,
      record.requesterUserId,
      record.requesterPersonId ?? null,
      record.employeeName,
      record.storeBranchId ?? null,
      record.storeBranchName,
      record.startDate,
      record.endDate,
      record.leaveType,
      record.leaveTime ?? null,
      record.reason,
      record.evidenceFileId ?? null,
      record.evidenceUrl ?? null,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record),
    ]
  );

  return record;
}

export async function reviewLeaveRequest(
  sessionUserId: string | null | undefined,
  input: { requestId: string; action: "approve" | "reject"; reviewNote?: string }
) {
  const user = await requireUser(sessionUserId);
  if (!canReviewLeaveRequests(user.role)) throw new Error("Forbidden");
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

  return updated;
}
