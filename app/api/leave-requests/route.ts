import { NextResponse } from "next/server";
import type { LeaveRequestStatus } from "@/lib/leave-requests";
import { createLeaveRequest, listLeaveRequests } from "@/lib/server/leave-requests";
import { getSessionUserId } from "@/lib/server/session";

export async function GET(request: Request) {
  try {
    const sessionUserId = await getSessionUserId();
    const { searchParams } = new URL(request.url);
    const status = (searchParams.get("status") as LeaveRequestStatus | "all" | null) ?? "all";
    const from = searchParams.get("from") ?? undefined;
    const to = searchParams.get("to") ?? undefined;
    const mineOnly = searchParams.get("mine") === "1";
    const employeeCode = searchParams.get("employeeCode") ?? undefined;
    const query = searchParams.get("q") ?? undefined;
    const requests = await listLeaveRequests(sessionUserId, {
      status,
      from,
      to,
      mineOnly,
      employeeCode,
      query,
    });
    return NextResponse.json({ ok: true, requests });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed";
    return NextResponse.json(
      { ok: false, message: msg },
      { status: msg === "Unauthorized" ? 401 : msg === "Forbidden" ? 403 : 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const sessionUserId = await getSessionUserId();
    const body = (await request.json()) as {
      employeeName?: string;
      employeeCode?: string;
      storeBranchId?: number;
      storeBranchName?: string;
      startDate?: string;
      endDate?: string;
      leaveType?: string;
      leaveTime?: string;
      leaveSessions?: number;
      reason?: string;
      evidenceFileId?: string;
      evidenceUrl?: string;
    };

    const leaveRequest = await createLeaveRequest(sessionUserId, {
      employeeName: body.employeeName ?? "",
      employeeCode: body.employeeCode,
      storeBranchId: body.storeBranchId,
      storeBranchName: body.storeBranchName,
      startDate: body.startDate ?? "",
      endDate: body.endDate ?? "",
      leaveType: body.leaveType,
      leaveTime: body.leaveTime,
      leaveSessions: body.leaveSessions,
      reason: body.reason ?? "",
      evidenceFileId: body.evidenceFileId,
      evidenceUrl: body.evidenceUrl,
    });

    return NextResponse.json({ ok: true, request: leaveRequest });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed";
    return NextResponse.json(
      { ok: false, message: msg },
      { status: msg === "Unauthorized" ? 401 : msg === "Forbidden" ? 403 : 400 }
    );
  }
}
