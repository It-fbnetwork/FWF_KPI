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

export type LeaveRequestRecord = {
  id: string;
  requesterUserId: string;
  requesterPersonId?: string;
  employeeName: string;
  storeBranchId?: number;
  storeBranchName: string;
  startDate: string;
  endDate: string;
  leaveType: LeaveRequestTypeCode;
  leaveTime?: string;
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

/** Duyệt / từ chối đơn — HCNS không có quyền này. */
export function canApproveLeaveRequests(role: string | null | undefined) {
  return (
    role === "admin" ||
    role === "ceo" ||
    role === "leader" ||
    role === "store_manager" ||
    role === "store_trainer" ||
    role === "store_lead"
  );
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

export function countLeaveDays(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

export function summarizeLeaveRequests(rows: LeaveRequestRecord[]): LeaveRequestSummary {
  return rows.reduce<LeaveRequestSummary>(
    (acc, row) => {
      acc.total += 1;
      acc[row.status] += 1;
      acc.totalLeaveDays += countLeaveDays(row.startDate, row.endDate);
      return acc;
    },
    { total: 0, pending: 0, approved: 0, rejected: 0, totalLeaveDays: 0 }
  );
}
