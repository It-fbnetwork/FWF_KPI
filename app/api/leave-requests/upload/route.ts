import { randomUUID } from "node:crypto";
import { saveFileBuffer } from "@/lib/server/file-storage";
import { getSessionUserId } from "@/lib/server/session";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_SIZE_BYTES = 8 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const sessionUserId = await getSessionUserId();
    if (!sessionUserId) {
      return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return Response.json({ ok: false, message: "Thiếu tệp hình ảnh." }, { status: 400 });
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return Response.json(
        { ok: false, message: "Chỉ hỗ trợ ảnh JPG, PNG, WEBP hoặc GIF." },
        { status: 400 }
      );
    }
    if (file.size > MAX_SIZE_BYTES) {
      return Response.json({ ok: false, message: "Ảnh tối đa 8MB." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const extension = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
    const safeName = `leave_evidence_${Date.now()}_${randomUUID()}${extension}`;
    const stored = await saveFileBuffer(safeName, buffer, file.type, {
      originalName: file.name,
      category: "leave-evidence",
    });

    return Response.json({
      ok: true,
      fileId: stored.fileId,
      url: `/api/files/${stored.fileId}`,
    });
  } catch (error) {
    return Response.json(
      { ok: false, message: error instanceof Error ? error.message : "Upload thất bại." },
      { status: 500 }
    );
  }
}
