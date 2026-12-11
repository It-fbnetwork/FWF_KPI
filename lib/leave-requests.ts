export type LeaveRequestStatus = "pending" | "approved" | "rejected";

export type LeaveRequestTypeCode =
  | "UP"
  | "AL"
  | "SL"
  | "ML"
  | "BL"
  | "PH"
  | "Late"
  | "Early";

export const LEAVE_REQUEST_TYPES: Array<{ code: LeaveRequestTypeCode; label: string }> = [
  { code: "UP", label: "Nghỉ không lương" },
  { code: "AL", label: "Nghỉ phép năm" },
  { code: "SL", label: "Nghỉ bệnh có hưởng BHXH" },
  { code: "ML", label: "Nghỉ cưới" },
  { code: "BL", label: "Nghỉ tang" },
  { code: "PH", label: "Nghỉ lễ" },
  { code: "Late", label: "Đi muộn" },
  { code: "Early", label: "Về sớm" },
];

export function leaveTypeLabel(code?: string | null) {
  const found = LEAVE_REQUEST_TYPES.find((item) => item.code === code);
  if (!found) return code?.trim() || "—";
  return `${found.label} - ${found.code}`;
}

export function isLeaveRequestTypeCode(value: string | null | undefined): value is LeaveRequestTypeCode {
  return LEAVE_REQUEST_TYPES.some((item) => item.code === value);
}

/** Đi muộn / Về sớm cần nhập giờ (vào lúc). */
export function leaveTypeNeedsTime(code?: string | null) {
  return code === "Late" || code === "Early";
}

/** Nghỉ phép năm (AL) cần chọn số buổi. */
export function leaveTypeNeedsSessions(code?: string | null) {
  return code === "AL";
}

export function countLeaveDays(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

/**
 * Số buổi cho AL theo khoảng ngày:
 * 1 ngày → 0.5 | 1
 * 2 ngày → 1.5 | 2
 * N ngày → (N - 0.5) | N
 */
export function getLeaveSessionOptions(startDate: string, endDate: string): number[] {
  const days = countLeaveDays(startDate, endDate);
  if (days < 1) return [];
  const half = Math.round((days - 0.5) * 10) / 10;
  return [half, days];
}

export function isValidLeaveSessions(startDate: string, endDate: string, sessions: number) {
  return getLeaveSessionOptions(startDate, endDate).includes(sessions);
}

export function formatLeaveSessions(value?: number | null) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

export type LeaveRequestRecord = {
  id: string;
  requesterUserId: string;
  requesterPersonId?: string;
  employeeName: string;
  /** Mã nhân viên để truy cứu đơn (ví dụ FB003). */
  employeeCode?: string;
  storeBranchId?: number;
  storeBranchName: string;
  startDate: string;
  endDate: string;
  leaveType: LeaveRequestTypeCode;
  leaveTime?: string;
  /** Số buổi nghỉ (AL): 0.5, 1, 1.5, 2, ... */
  leaveSessions?: number;
  reason: string;
  evidenceFileId?: string;
  evidenceUrl?: string;
  status: LeaveRequestStatus;
  reviewerUserId?: string;
  reviewerName?: string;
  reviewNote?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type LeaveRequestSummary = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  totalLeaveDays: number;
};

/** Xem/quản lý danh sách đơn + xuất file (gồm HCNS, không nhất thiết được duyệt). */
export function canReviewLeaveRequests(role: string | null | undefined) {
  return (
    role === "admin" ||
    role === "ceo" ||
    role === "leader" ||
    role === "hr" ||
    role === "store_manager" ||
    role === "store_trainer" ||
    role === "store_lead"
  );
}

/** Duyệt / từ chối đơn: admin, Leader Vận hành, Cửa hàng trưởng (theo cửa hàng của mình). */
export function canApproveLeaveRequests(
  role: string | null | undefined,
  department?: string | null
) {
  if (role === "admin") return true;
  if (role === "leader" && department === "Vận hành") return true;
  if (role === "store_lead") return true;
  return false;
}

/** Hành chính - Nhân sự (và admin/leader) được xem mọi đơn của mọi thành viên. */
export function canViewAllLeaveRequests(role: string | null | undefined) {
  return role === "admin" || role === "ceo" || role === "leader" || role === "hr";
}

export function isHrLeaveWatcher(role: string | null | undefined) {
  return role === "hr";
}

/** Nhân viên cửa hàng (không phải cấp duyệt) — luôn quản lý đơn xin nghỉ của bản thân. */
export function isStoreFrontlineStaff(role: string | null | undefined, department?: string | null) {
  if (canReviewLeaveRequests(role)) return false;
  return (
    department === "Cửa hàng" ||
    role === "store_technician" ||
    role === "store_staff" ||
    Boolean(role?.startsWith("store_"))
  );
}

export function effectiveLeaveDays(row: Pick<LeaveRequestRecord, "startDate" | "endDate" | "leaveType" | "leaveSessions">) {
  if (leaveTypeNeedsSessions(row.leaveType) && typeof row.leaveSessions === "number") {
    return row.leaveSessions;
  }
  return countLeaveDays(row.startDate, row.endDate);
}

export function summarizeLeaveRequests(rows: LeaveRequestRecord[]): LeaveRequestSummary {
  return rows.reduce<LeaveRequestSummary>(
    (acc, row) => {
      acc.total += 1;
      acc[row.status] += 1;
      acc.totalLeaveDays += effectiveLeaveDays(row);
      return acc;
    },
    { total: 0, pending: 0, approved: 0, rejected: 0, totalLeaveDays: 0 }
  );
}
