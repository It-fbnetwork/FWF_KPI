import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getAuthState } from "@/lib/server/data";
import { isAdminLikeRole } from "@/lib/auth";
import { getSessionUserId } from "@/lib/server/session";
import type { LearningPlan } from "@/lib/documents";
import { extractPdfTextContent } from "@/lib/server/pdf-text";
import { getFileByApiUrl } from "@/lib/server/file-storage";
import { pgQuery } from "@/lib/postgres";

type Params = { params: Promise<{ documentId: string }> };

type GeneratedQuestion = {
  type?: "mcq" | "essay";
  text: string;
  options?: string[];
  correctIndex?: number;
  explanation?: string;
  sampleAnswer?: string;
};

type GroqResponse = {
  choices: { message: { content: string } }[];
};

type NormalizedQuestion = {
  type: "mcq" | "essay";
  text: string;
  options: [string, string, string, string] | [];
  correctIndex: number;
  explanation: string;
  sampleAnswer?: string;
};

const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
const MIN_DOCUMENT_TEXT_CHARS = 500;

function normalizeTextForPrompt(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/\uFFFD/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function isLikelyMojibake(text: string) {
  if (!text) return false;
  const sample = text.slice(0, 8000);
  if (sample.includes("�")) return true;
  const suspiciousSeq = sample.match(/[ÃÂÐÑØÞ]{1,2}[^\s]{0,3}/g)?.length ?? 0;
  const replacementLike = sample.match(/[�¤§¦¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿]/g)?.length ?? 0;
  const strangeControls = sample.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g)?.length ?? 0;
  const total = Math.max(sample.length, 1);
  const noisyRatio = (suspiciousSeq * 4 + replacementLike * 2 + strangeControls * 3) / total;
  return noisyRatio > 0.06;
}

function isReadableQuestionText(text: string) {
  if (!text) return false;
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length < 6) return false;
  if (isLikelyMojibake(normalized)) return false;
  return true;
}

function extractJsonObject(raw: string) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;
  const fenced = trimmed.match(/```json\s*([\s\S]*?)```/i) ?? trimmed.match(/```\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) return trimmed.slice(first, last + 1);
  return trimmed;
}

function shuffle<T>(items: T[]) {
  const cloned = [...items];
  for (let i = cloned.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cloned[i], cloned[j]] = [cloned[j]!, cloned[i]!];
  }
  return cloned;
}

function buildFallbackQuestionsFromText(text: string, count: number): NormalizedQuestion[] {
  if (count <= 0) return [];

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 12 && line.length <= 160)
    .filter((line) => !isLikelyMojibake(line));

  const deduped = Array.from(new Set(lines)).slice(0, 80);
  const snippets = deduped.length >= 4
    ? deduped
    : [
      ...deduped,
      "Tài liệu nhấn mạnh việc tuân thủ quy trình đã ban hành.",
      "Tài liệu yêu cầu phối hợp giữa các bộ phận liên quan.",
      "Tài liệu đề cập mục tiêu nâng cao chất lượng thực thi.",
      "Tài liệu yêu cầu theo dõi và đánh giá kết quả định kỳ.",
    ].slice(0, 8);

  if (snippets.length < 4) return [];

  const prompts = [
    "Theo nội dung tài liệu, nhận định nào dưới đây xuất hiện trong bài học?",
    "Nội dung nào sau đây được đề cập trong tài liệu?",
    "Đâu là thông tin đúng theo tài liệu?",
    "Theo bài học, phát biểu nào phù hợp nhất?",
  ];

  const output: NormalizedQuestion[] = [];
  for (let i = 0; i < count; i++) {
    const correct = snippets[i % snippets.length]!;
    const wrongPool = snippets.filter((snippet) => snippet !== correct);
    let wrong = shuffle(wrongPool).slice(0, 3);
    while (wrong.length < 3) {
      wrong.push(`Thông tin bổ sung không có trong tài liệu (${wrong.length + 1}).`);
    }
    const options = shuffle([correct, ...wrong]).slice(0, 4) as [string, string, string, string];
    const correctIndex = options.indexOf(correct);
    if (correctIndex < 0) continue;

    output.push({
      type: "mcq",
      text: prompts[i % prompts.length]!,
      options,
      correctIndex,
      explanation: "Đây là nội dung xuất hiện trực tiếp trong tài liệu gốc.",
    });
  }

  return output;
}

function fillMcqToCount(
  questions: NormalizedQuestion[],
  count: number,
  textContent: string,
  documentName: string
): NormalizedQuestion[] {
  if (count <= 0) return [];
  if (questions.length >= count) return questions.slice(0, count);

  const shortfall = count - questions.length;
  const fromText = buildFallbackQuestionsFromText(textContent, shortfall);
  const merged = [...questions, ...fromText];
  if (merged.length >= count) return merged.slice(0, count);

  return [
    ...merged,
    ...buildTitleBasedFallbackQuestions(documentName, count - merged.length),
  ];
}

function buildTitleBasedFallbackQuestions(title: string, count: number): NormalizedQuestion[] {
  const topic = title.trim() || "tài liệu";
  const baseFacts = [
    `Nội dung chính của tài liệu là ${topic}.`,
    `Người học cần đọc kỹ toàn bộ tài liệu ${topic}.`,
    `Tài liệu ${topic} có thể bao gồm quy trình và lưu ý thực hành.`,
    `Người học cần hoàn thành tài liệu ${topic} trước khi làm bài kiểm tra.`,
  ];
  return Array.from({ length: count }, (_, i) => {
    const correct = baseFacts[i % baseFacts.length]!;
    const wrong = baseFacts.filter((x) => x !== correct).slice(0, 3);
    const options = shuffle([correct, ...wrong]).slice(0, 4);
    return {
      type: "mcq" as const,
      text: `Phát biểu nào đúng về tài liệu "${topic}"?`,
      options: options as [string, string, string, string],
      correctIndex: Math.max(options.indexOf(correct), 0),
      explanation: "Đây là bộ câu hỏi nháp do hệ thống tạo khi chưa trích xuất được đủ nội dung tài liệu.",
    };
  });
}

function buildFallbackEssayQuestions(title: string, count: number): NormalizedQuestion[] {
  const topic = title.trim() || "tài liệu";
  const prompts = [
    `Tóm tắt 3 ý chính của tài liệu "${topic}".`,
    `Giải thích vì sao nội dung trong tài liệu "${topic}" quan trọng với công việc thực tế.`,
    `Nêu các bước/thực hành chính theo tài liệu "${topic}" và lý do cần tuân thủ.`,
  ];
  return Array.from({ length: count }, (_, i) => ({
    type: "essay" as const,
    text: prompts[i % prompts.length]!,
    options: [],
    correctIndex: -1,
    explanation: "Câu tự luận nháp — trainer nên chỉnh theo nội dung tài liệu.",
    sampleAnswer: `Trả lời bám sát nội dung chính của tài liệu ${topic}.`,
  }));
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { documentId } = await params;
    const sessionUserId = await getSessionUserId();
    const { user } = await getAuthState(sessionUserId);

    if (!user) return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
    const canManage =
      isAdminLikeRole(user.role) ||
      (user.role === "leader" && user.department === "Vận hành") ||
      (user.role === "store_trainer" && user.department === "Cửa hàng");
    if (!canManage) return NextResponse.json({ ok: false, message: "Forbidden" }, { status: 403 });

    const body = (await request.json()) as { questionCount?: number; essayCount?: number };
    const mcqCount = Math.min(
      Math.max(body.questionCount === undefined || body.questionCount === null ? 5 : Number(body.questionCount) || 0, 0),
      30
    );
    const essayCount = Math.min(Math.max(Number(body.essayCount) || 0, 0), 10);
    if (mcqCount + essayCount <= 0) {
      return NextResponse.json({ ok: false, message: "Cần ít nhất 1 câu hỏi." }, { status: 400 });
    }
    const count = Math.max(mcqCount, 1);

    type DocRecord = {
      _id: string;
      name: string;
      type?: "pdf" | "pptx" | "txt" | "link" | "mp4";
      url?: string;
      learningPlan?: LearningPlan;
    };
    let doc: DocRecord | null = null;

    const docRes = await pgQuery<{
      id: string;
      name: string;
      type: "pdf" | "pptx" | "txt" | "link" | "mp4" | null;
      url: string | null;
      learning_plan: LearningPlan | null;
    }>("select id, name, type, url, learning_plan from documents where id = $1 limit 1", [documentId]);
    const row = docRes.rows[0];
    doc = row
      ? {
          _id: row.id,
          name: row.name,
          type: row.type ?? undefined,
          url: row.url ?? undefined,
          learningPlan: row.learning_plan ?? undefined,
        }
      : null;

    if (!doc) return NextResponse.json({ ok: false, message: "Tài liệu không tồn tại." }, { status: 404 });

    const steps = doc.learningPlan?.steps ?? [];
    let textContent = steps
      .map((s) => s.content?.trim())
      .filter(Boolean)
      .join("\n\n");
    const originalFile = await getFileByApiUrl(doc.url);
    const originalFileBuffer = originalFile?.buffer ?? null;
    const previewFile = await getFileByApiUrl(doc.learningPlan?.previewUrl);
    const previewFileBuffer = previewFile?.buffer ?? null;

    const textFromPlanLooksBad =
      textContent.length < MIN_DOCUMENT_TEXT_CHARS || isLikelyMojibake(textContent);
    if (textFromPlanLooksBad) textContent = "";

    // PPTX->PDF pipeline: when slides in learningPlan don't contain text, use preview PDF text.
    if (!textContent && doc.learningPlan?.sourceType === "pptx" && previewFileBuffer) {
      textContent = await extractPdfTextContent(previewFileBuffer);
    }

    if (!textContent && doc.learningPlan?.sourceType === "pdf" && originalFileBuffer) {
      textContent = await extractPdfTextContent(originalFileBuffer);
    }

    if (isLikelyMojibake(textContent)) {
      textContent = "";
    }

    const groqApiKey = process.env.GROQ_API_KEY;
    const geminiApiKey = process.env.GEMINI_API_KEY;
    if (!groqApiKey && !geminiApiKey) {
      return NextResponse.json(
        { ok: false, message: "Chưa cấu hình GROQ_API_KEY hoặc GEMINI_API_KEY trong .env.local." },
        { status: 500 }
      );
    }

    let rawContent = "";
    const totalRequired = mcqCount + essayCount;
    const baseSystemPrompt = `Bạn là chuyên gia tạo bài kiểm tra nội bộ doanh nghiệp.
BẮT BUỘC:
- Chỉ trả về JSON hợp lệ (không markdown, không giải thích ngoài JSON).
- Key "questions" phải là array có ĐÚNG ${totalRequired} phần tử.
- Trong đó ĐÚNG ${mcqCount} câu type="mcq" và ĐÚNG ${essayCount} câu type="essay".
- Không được thiếu, không được thừa, không được bỏ qua câu nào.
- Mỗi câu phải đủ field theo schema; câu thiếu field = sai.`;
    const baseUserPrompt = `Tạo bài kiểm tra tiếng Việt từ nội dung tài liệu bên dưới.

YÊU CẦU SỐ LƯỢNG (CỨNG — KHÔNG ĐƯỢC LỆCH):
- Đúng ${mcqCount} câu trắc nghiệm (type="mcq")
- Đúng ${essayCount} câu tự luận (type="essay")
- Tổng questions.length phải = ${totalRequired}
- Nếu chưa đủ ${totalRequired} câu thì tiếp tục tạo thêm đến khi đủ rồi mới trả JSON
- Nếu đang thừa thì bỏ bớt đến đúng ${totalRequired} câu
- Không trả lời dạng "tôi chỉ tạo được ít hơn"; phải luôn đủ số lượng

Quy tắc trắc nghiệm (mcq) — mỗi câu bắt buộc:
- "type": "mcq"
- "text": câu hỏi rõ, tiếng Việt, tối thiểu 10 ký tự
- "options": đúng 4 chuỗi khác nhau, không rỗng
- "correctIndex": số nguyên 0|1|2|3 (chỉ 1 đáp án đúng)
- "explanation": 1-2 câu giải thích vì sao đáp án đúng

Quy tắc tự luận (essay) — mỗi câu bắt buộc:
- "type": "essay"
- "text": câu hỏi mở, bám tài liệu
- "options": []
- "correctIndex": -1
- "explanation": gợi ý chấm ngắn
- "sampleAnswer": đáp án mẫu ngắn để trainer/AI chấm

Chất lượng:
- Câu hỏi bám sát nội dung tài liệu, rõ ràng, không trùng ý
- Không để options thiếu/thừa, không để text/options rỗng

Trả về JSON đúng cấu trúc (ví dụ schema):
{"questions":[{"type":"mcq","text":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."},{"type":"essay","text":"...","options":[],"correctIndex":-1,"explanation":"...","sampleAnswer":"..."}]}

KIỂM TRA CUỐI TRƯỚC KHI TRẢ:
1) questions.length === ${totalRequired}
2) số mcq === ${mcqCount}
3) số essay === ${essayCount}
4) mọi mcq có đúng 4 options + correctIndex hợp lệ
Chỉ trả JSON khi cả 4 điều trên đúng.`;
    let groqErrorSummary = "";

    // PDF pipeline: send original PDF bytes to Gemini first for better extraction quality.
    if (!rawContent && doc.type === "pdf" && originalFileBuffer && geminiApiKey) {
      try {
        const genAI = new GoogleGenerativeAI(geminiApiKey);
        const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });
        const pdfResult = await model.generateContent([
          {
            text: `${baseSystemPrompt}\n\n${baseUserPrompt}\n\nTên tài liệu: "${doc.name}". Dựa vào file PDF đính kèm, chỉ trả về JSON với ĐÚNG ${totalRequired} câu (mcq=${mcqCount}, essay=${essayCount}).`,
          },
          {
            inlineData: {
              mimeType: "application/pdf",
              data: originalFileBuffer.toString("base64"),
            },
          },
        ]);
        rawContent = pdfResult.response.text() ?? "";
      } catch (pdfGeminiError) {
        const summary = pdfGeminiError instanceof Error ? pdfGeminiError.message : "unknown";
        console.error("Gemini PDF pipeline failed:", summary);
      }
    }

    if (!textContent && !rawContent) {
      return NextResponse.json({
        ok: true,
        questions: [
          ...buildTitleBasedFallbackQuestions(doc.name, mcqCount),
          ...buildFallbackEssayQuestions(doc.name, essayCount),
        ],
        documentName: doc.name,
        fallback: true,
        warning:
          "Không đọc được đủ nội dung chữ từ tài liệu. Hệ thống đã tạo bộ câu hỏi nháp theo tiêu đề để bạn chỉnh nhanh.",
      });
    }

    if (!rawContent && groqApiKey) {
      const cleanedText = normalizeTextForPrompt(textContent).slice(0, 25000);
      const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          temperature: 0.6,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: baseSystemPrompt },
            {
              role: "user",
              content: `${baseUserPrompt}

NỘI DUNG TÀI LIỆU (tên: "${doc.name}"):
${cleanedText}`,
            },
          ],
        }),
      });

      if (groqRes.ok) {
        const groqData = (await groqRes.json()) as GroqResponse;
        rawContent = groqData.choices[0]?.message?.content ?? "";
      } else {
        const errText = await groqRes.text();
        const shouldRetryLooseJson =
          groqRes.status === 400 &&
          (errText.includes("json_validate_failed") || errText.includes("Failed to generate"));

        if (shouldRetryLooseJson) {
          const fallbackRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${groqApiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "llama-3.3-70b-versatile",
              temperature: 0.5,
              messages: [
                { role: "system", content: baseSystemPrompt },
                {
                  role: "user",
                  content: `${baseUserPrompt}

NỘI DUNG TÀI LIỆU (tên: "${doc.name}"):
${cleanedText}`,
                },
              ],
            }),
          });

          if (fallbackRes.ok) {
            const fallbackData = (await fallbackRes.json()) as GroqResponse;
            rawContent = fallbackData.choices[0]?.message?.content ?? "";
          } else {
            const fallbackText = await fallbackRes.text();
            groqErrorSummary = `Groq fallback ${fallbackRes.status}: ${fallbackText.slice(0, 400)}`;
          }
        } else {
          groqErrorSummary = `Groq ${groqRes.status}: ${errText.slice(0, 400)}`;
        }
      }
    }

    if (!rawContent && geminiApiKey && textContent) {
      try {
        const genAI = new GoogleGenerativeAI(geminiApiKey);
        const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });
        const cleanedText = normalizeTextForPrompt(textContent).slice(0, 25000);
        const geminiPrompt = `${baseSystemPrompt}

${baseUserPrompt}

NỘI DUNG TÀI LIỆU (tên: "${doc.name}"):
${cleanedText}

CHỈ TRẢ VỀ JSON, KHÔNG GIẢI THÍCH THÊM.
BẮT BUỘC: questions.length = ${totalRequired} (mcq=${mcqCount}, essay=${essayCount}).`;
        const geminiResult = await model.generateContent(geminiPrompt);
        rawContent = geminiResult.response.text() ?? "";
      } catch (geminiError) {
        const geminiErrorSummary = geminiError instanceof Error ? geminiError.message : "Gemini unknown error";
        console.error("Gemini fallback failed:", geminiErrorSummary);
      }
    }

    if (!rawContent) {
      const fallbackMcq = fillMcqToCount([], mcqCount, textContent, doc.name);
      const fallbackEssay = buildFallbackEssayQuestions(doc.name, essayCount);
      if (fallbackMcq.length > 0 || fallbackEssay.length > 0) {
        return NextResponse.json({
          ok: true,
          questions: [...fallbackMcq, ...fallbackEssay],
          documentName: doc.name,
          fallback: true,
          warning: "AI tạm thời lỗi, hệ thống đã tạo bộ câu hỏi nháp để bạn chỉnh sửa nhanh.",
        });
      }
      if (groqErrorSummary) console.error("Quiz auto-generate failed:", groqErrorSummary);
      throw new Error("Không thể tạo câu hỏi tự động lúc này. Vui lòng thử lại.");
    }

    let parsed: { questions: GeneratedQuestion[] };
    try {
      parsed = JSON.parse(extractJsonObject(rawContent)) as { questions: GeneratedQuestion[] };
    } catch {
      return NextResponse.json({ ok: false, message: "AI trả về dữ liệu không hợp lệ, thử lại." }, { status: 422 });
    }

    const questions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const validatedMcqRaw = questions
      .filter((q) => (q.type ?? "mcq") !== "essay")
      .filter((q) => q.text && Array.isArray(q.options) && q.options.length === 4 && typeof q.correctIndex === "number")
      .map((q) => ({
        type: "mcq" as const,
        text: q.text,
        options: (q.options ?? []).slice(0, 4) as [string, string, string, string],
        correctIndex: Math.min(Math.max(Math.round(q.correctIndex ?? 0), 0), 3),
        explanation: q.explanation ?? "",
      }))
      .filter((q) => isReadableQuestionText(q.text))
      .filter((q) => q.options.every((opt) => isReadableQuestionText(opt)))
      .map((q) => ({
        ...q,
        explanation: isReadableQuestionText(q.explanation) ? q.explanation : "Đáp án đúng dựa theo nội dung tài liệu.",
      }));

    const validatedMcq = fillMcqToCount(validatedMcqRaw, mcqCount, textContent, doc.name);
    const toppedUpMcq = validatedMcqRaw.length < mcqCount;

    const validatedEssayRaw = questions
      .filter((q) => q.type === "essay")
      .filter((q) => isReadableQuestionText(q.text ?? ""))
      .slice(0, essayCount)
      .map((q) => ({
        type: "essay" as const,
        text: q.text,
        options: [] as [],
        correctIndex: -1,
        explanation: isReadableQuestionText(q.explanation ?? "")
          ? (q.explanation ?? "")
          : "Chấm theo mức độ đúng trọng tâm tài liệu.",
        sampleAnswer: isReadableQuestionText(q.sampleAnswer ?? "")
          ? (q.sampleAnswer ?? "")
          : "Trả lời bám sát nội dung tài liệu.",
      }));

    const validatedEssay =
      validatedEssayRaw.length >= essayCount
        ? validatedEssayRaw.slice(0, essayCount)
        : [...validatedEssayRaw, ...buildFallbackEssayQuestions(doc.name, essayCount - validatedEssayRaw.length)];
    const toppedUpEssay = validatedEssayRaw.length < essayCount;

    const validated = [...validatedMcq, ...validatedEssay];

    if (validated.length === 0 || validated.length < mcqCount + essayCount) {
      const fallbackMcq = fillMcqToCount([], mcqCount, textContent, doc.name);
      const fallbackEssay = buildFallbackEssayQuestions(doc.name, essayCount);
      if (fallbackMcq.length + fallbackEssay.length > 0) {
        return NextResponse.json({
          ok: true,
          questions: [...fallbackMcq, ...fallbackEssay],
          documentName: doc.name,
          fallback: true,
          warning: "AI trả kết quả chưa hợp lệ, hệ thống đã tạo đủ số câu hỏi nháp để bạn chỉnh sửa.",
        });
      }
      return NextResponse.json({ ok: false, message: "Không thể tạo câu hỏi từ nội dung này, thử lại." }, { status: 422 });
    }

    return NextResponse.json({
      ok: true,
      questions: validated,
      documentName: doc.name,
      ...(toppedUpMcq || toppedUpEssay
        ? {
            toppedUp: true,
            warning:
              "AI trả thiếu hoặc có câu không hợp lệ; hệ thống đã bù đủ đúng số lượng đã nhập. Nên rà lại các câu cuối.",
          }
        : {}),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Lỗi tạo câu hỏi tự động";
    return NextResponse.json({ ok: false, message: msg }, { status: 500 });
  }
}
