import { NextResponse } from "next/server";
import { reviewLeaveRequest } from "@/lib/server/leave-requests";
import { getSessionUserId } from "@/lib/server/session";

type Params = { params: Promise<{ requestId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  try {
    const sessionUserId = await getSessionUserId();
    const { requestId } = await params;
    const body = (await request.json()) as {
      action?: "approve" | "reject";
      reviewNote?: string;
    };

    if (body.action !== "approve" && body.action !== "reject") {
      return NextResponse.json({ ok: false, message: "Action không hợp lệ." }, { status: 400 });
    }

    const updated = await reviewLeaveRequest(sessionUserId, {
      requestId,
      action: body.action,
      reviewNote: body.reviewNote,
    });

    return NextResponse.json({ ok: true, request: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed";
    return NextResponse.json(
      { ok: false, message: msg },
      { status: msg === "Unauthorized" ? 401 : msg === "Forbidden" ? 403 : 400 }
    );
  }
}
