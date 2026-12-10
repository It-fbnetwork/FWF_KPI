import "server-only";

import dns from "node:dns";
import { promises as dnsPromises } from "node:dns";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

type SmtpTransportOptionsWithSocketFamily = SMTPTransport.Options & {
  family?: number;
};

dns.setDefaultResultOrder("ipv4first");

function getRequiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} environment variable.`);
  }
  return value;
}

function getFirstEnv(...names: string[]) {
  for (const name of names) {
    const value = process.env[name];
    if (value) {
      return value;
    }
  }

  return undefined;
}

function getSmtpConfig() {
  return {
    host: getFirstEnv("SMTP_HOST", "EMAIL_HOST") ?? getRequiredEnv("SMTP_HOST"),
    port: Number(getFirstEnv("SMTP_PORT", "EMAIL_PORT") ?? "587"),
    secure: process.env.SMTP_SECURE === "true",
    family: Number(process.env.SMTP_FAMILY ?? "4"),
    connectionTimeout: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS ?? "15000"),
    greetingTimeout: Number(process.env.SMTP_GREETING_TIMEOUT_MS ?? "15000"),
    socketTimeout: Number(process.env.SMTP_SOCKET_TIMEOUT_MS ?? "30000"),
    user: getFirstEnv("SMTP_USER", "EMAIL_USER") ?? getRequiredEnv("SMTP_USER"),
    pass: getFirstEnv("SMTP_PASS", "EMAIL_PASSWORD") ?? getRequiredEnv("SMTP_PASS"),
    from:
      getFirstEnv("SMTP_FROM", "EMAIL_FROM") ??
      getFirstEnv("SMTP_USER", "EMAIL_USER") ??
      getRequiredEnv("SMTP_USER")
  };
}

function getEmailFromAddress() {
  return (
    getFirstEnv("RESEND_FROM", "SMTP_FROM", "EMAIL_FROM") ??
    getFirstEnv("SMTP_USER", "EMAIL_USER") ??
    getRequiredEnv("EMAIL_FROM")
  );
}

function getResendConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    from: getEmailFromAddress(),
  };
}

async function createSmtpTransporter() {
  const smtp = getSmtpConfig();
  let host = smtp.host;
  const transportOptions: SmtpTransportOptionsWithSocketFamily = {
    host,
    port: smtp.port,
    secure: smtp.secure,
    family: smtp.family,
    connectionTimeout: smtp.connectionTimeout,
    greetingTimeout: smtp.greetingTimeout,
    socketTimeout: smtp.socketTimeout,
    auth: {
      user: smtp.user,
      pass: smtp.pass
    }
  };

  if (smtp.family === 4) {
    const lookup = await dnsPromises.lookup(smtp.host, { family: 4 });
    host = lookup.address;
    console.info(`[email:smtp] resolved ${smtp.host} to IPv4 ${host}`);
    transportOptions.host = host;
    transportOptions.tls = {
      ...(transportOptions.tls ?? {}),
      servername: smtp.host
    };
  }

  return {
    from: smtp.from,
    transporter: nodemailer.createTransport(transportOptions)
  };
}

function isSmtpConfigured() {
  return Boolean(
    getFirstEnv("SMTP_HOST", "EMAIL_HOST") &&
      getFirstEnv("SMTP_USER", "EMAIL_USER") &&
      getFirstEnv("SMTP_PASS", "EMAIL_PASSWORD")
  );
}

export function isOtpEmailConfigured() {
  return Boolean(
    (process.env.RESEND_API_KEY?.trim() && getFirstEnv("RESEND_FROM", "EMAIL_FROM", "SMTP_FROM")) ||
    isSmtpConfigured()
  );
}

export function getOtpEmailErrorMessage(error: unknown) {
  const message = error && typeof error === "object" && "message" in error
    ? String(error.message)
    : "";
  if (message.startsWith("Resend email failed")) {
    if (/domain.*not verified/i.test(message)) {
      return "Chưa gửi được OTP vì tên miền gửi email chưa được xác minh trên Resend. Vui lòng liên hệ IT để kiểm tra.";
    }
    if (/API key.*(invalid|not active|suspended)|restricted_api_key/i.test(message)) {
      return "Chưa gửi được OTP vì cấu hình API key Resend chưa hợp lệ. Vui lòng liên hệ IT để kiểm tra.";
    }
    if (/quota|daily.*limit|monthly.*limit/i.test(message)) {
      return "Dịch vụ gửi email đã đạt giới hạn. Vui lòng liên hệ IT để kiểm tra hạn mức Resend.";
    }
    if (/\(429\)/.test(message)) {
      return "Dịch vụ email đang nhận quá nhiều yêu cầu. Vui lòng chờ một lát rồi gửi lại OTP.";
    }
  }
  return "Không thể gửi OTP qua email. Vui lòng thử lại hoặc liên hệ IT để kiểm tra dịch vụ gửi email.";
}

async function sendEmail({
  to,
  subject,
  text,
  html
}: {
  to: string;
  subject: string;
  text: string;
  html: string;
}) {
  const resend = getResendConfig();
  if (resend) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resend.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: resend.from,
        to: [to],
        subject,
        text,
        html,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      // A rejected quota request has not been accepted for delivery, so SMTP
      // can send it without retrying an ambiguously accepted Resend request.
      const quotaExceeded = (response.status === 429 || response.status === 403) &&
        /daily_quota_exceeded|monthly_quota_exceeded|sending_quota_exceeded|email sending quota/i.test(detail);
      if (!quotaExceeded || !isSmtpConfigured()) {
        throw new Error(`Resend email failed (${response.status}): ${detail || response.statusText}`);
      }
      console.warn("[email:resend] Sending quota exceeded; using configured SMTP transport.");
    } else {
      return;
    }
  }

  const { from, transporter } = await createSmtpTransporter();
  await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html
  });
}

export async function sendOtpEmail({
  email,
  name,
  otp
}: {
  email: string;
  name: string;
  otp: string;
}) {
  await sendEmail({
    to: email,
    subject: "Mã OTP xác minh tài khoản Face Wash Fox",
    text: `Xin chào ${name}, mã OTP của bạn là ${otp}. Mã có hiệu lực trong 5 phút.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">Xác minh tài khoản Face Wash Fox</h2>
        <p>Xin chào ${name},</p>
        <p>Mã OTP để xác minh tài khoản của bạn là:</p>
        <p style="font-size: 28px; font-weight: 700; letter-spacing: 4px; margin: 16px 0;">${otp}</p>
        <p>Mã có hiệu lực trong 5 phút.</p>
        <p>Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email.</p>
      </div>
    `
  });
}

async function sendTransactionalEmail({
  to,
  subject,
  text,
  html
}: {
  to: string;
  subject: string;
  text: string;
  html: string;
}) {
  await sendEmail({
    to,
    subject,
    text,
    html
  });
}

export async function sendRoleApprovalRequestEmail({
  to,
  requesterName,
  requesterEmail,
  role,
  department
}: {
  to: string;
  requesterName: string;
  requesterEmail: string;
  role: string;
  department: string;
}) {
  await sendTransactionalEmail({
    to,
    subject: "Yêu cầu duyệt quyền Admin/CEO mới",
    text: `Có yêu cầu đăng ký quyền ${role} mới từ ${requesterName} (${requesterEmail}) thuộc phòng ban ${department}. Vui lòng đăng nhập hệ thống để duyệt.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">Yêu cầu duyệt quyền Admin/CEO mới</h2>
        <p>Có một tài khoản vừa hoàn tất OTP và đang chờ bạn duyệt:</p>
        <ul>
          <li><strong>Họ tên:</strong> ${requesterName}</li>
          <li><strong>Email:</strong> ${requesterEmail}</li>
          <li><strong>Role:</strong> ${role}</li>
          <li><strong>Phòng ban:</strong> ${department}</li>
        </ul>
        <p>Vui lòng đăng nhập hệ thống Face Wash Fox để xác nhận.</p>
      </div>
    `
  });
}

export async function sendRoleApprovalGrantedEmail({
  to,
  name,
  role
}: {
  to: string;
  name: string;
  role: string;
}) {
  await sendTransactionalEmail({
    to,
    subject: "Tài khoản Face Wash Fox đã được duyệt",
    text: `Xin chào ${name}, tài khoản với quyền ${role} của bạn đã được duyệt. Bạn có thể đăng nhập và sử dụng hệ thống ngay bây giờ.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">Tài khoản đã được duyệt</h2>
        <p>Xin chào ${name},</p>
        <p>Tài khoản với quyền <strong>${role}</strong> của bạn đã được admin xác nhận.</p>
        <p>Bạn có thể đăng nhập và sử dụng hệ thống Face Wash Fox ngay bây giờ.</p>
      </div>
    `
  });
}

export async function sendRoleApprovalRejectedEmail({
  to,
  name,
  role
}: {
  to: string;
  name: string;
  role: string;
}) {
  await sendTransactionalEmail({
    to,
    subject: "Yêu cầu quyền Face Wash Fox chưa được duyệt",
    text: `Xin chào ${name}, yêu cầu cấp quyền ${role} của bạn chưa được admin gốc phê duyệt. Nếu cần, hãy liên hệ quản trị hệ thống để biết thêm chi tiết.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">Yêu cầu chưa được duyệt</h2>
        <p>Xin chào ${name},</p>
        <p>Yêu cầu cấp quyền <strong>${role}</strong> của bạn hiện chưa được admin gốc phê duyệt.</p>
        <p>Nếu cần, hãy liên hệ quản trị hệ thống để được hỗ trợ thêm.</p>
      </div>
    `
  });
}

export async function sendLearningAnnouncementEmail({
  to,
  recipientName,
  actorName,
  title,
  kind
}: {
  to: string;
  recipientName: string;
  actorName: string;
  title: string;
  kind: "document" | "quiz";
}) {
  const kindLabel = kind === "quiz" ? "bài kiểm tra" : "tài liệu";
  await sendTransactionalEmail({
    to,
    subject: `FWF KPI - ${kindLabel} mới cho phòng ban Cửa hàng`,
    text: `Xin chào ${recipientName}, ${actorName} vừa tạo ${kindLabel} mới: ${title}. Vui lòng đăng nhập ứng dụng để xem chi tiết.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">${kindLabel === "bài kiểm tra" ? "Bài kiểm tra mới" : "Tài liệu mới"}</h2>
        <p>Xin chào ${recipientName},</p>
        <p><strong>${actorName}</strong> vừa tạo ${kindLabel} mới cho phòng ban Cửa hàng:</p>
        <p style="font-weight: 700; margin: 14px 0;">${title}</p>
        <p>Vui lòng đăng nhập ứng dụng để xem và thực hiện.</p>
      </div>
    `
  });
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function leaveEmailShell(title: string, bodyHtml: string) {
  return `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #472317; background: #fff8f0; padding: 24px;">
      <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #f3d5b5; border-radius: 16px; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #ad3e15, #d4622a); color: #fff; padding: 18px 22px;">
          <div style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.9;">Face Wash Fox</div>
          <h2 style="margin: 6px 0 0; font-size: 20px;">${escapeHtml(title)}</h2>
        </div>
        <div style="padding: 22px;">${bodyHtml}</div>
      </div>
    </div>
  `;
}

export async function sendLeaveRequestPendingEmail({
  to,
  recipientName,
  employeeName,
  storeBranchName,
  leaveTypeLabel,
  dateLabel,
  leaveTime,
  reason,
  appUrl,
}: {
  to: string;
  recipientName: string;
  employeeName: string;
  storeBranchName: string;
  leaveTypeLabel: string;
  dateLabel: string;
  leaveTime?: string;
  reason: string;
  appUrl: string;
}) {
  const timeLine = leaveTime ? `\n- Vào lúc: ${leaveTime}` : "";
  await sendTransactionalEmail({
    to,
    subject: `FWF - Đơn xin nghỉ cần duyệt: ${employeeName}`,
    text: `Xin chào ${recipientName}, ${employeeName} vừa gửi đơn xin nghỉ cần duyệt.\n- Cửa hàng: ${storeBranchName}\n- Loại đơn: ${leaveTypeLabel}\n- Ngày: ${dateLabel}${timeLine}\n- Lý do: ${reason}\nVui lòng đăng nhập để duyệt: ${appUrl}`,
    html: leaveEmailShell(
      "Đơn xin nghỉ cần duyệt",
      `
        <p>Xin chào <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p><strong>${escapeHtml(employeeName)}</strong> vừa gửi đơn xin nghỉ và đang chờ duyệt.</p>
        <ul style="padding-left: 18px;">
          <li><strong>Cửa hàng:</strong> ${escapeHtml(storeBranchName)}</li>
          <li><strong>Loại đơn:</strong> ${escapeHtml(leaveTypeLabel)}</li>
          <li><strong>Ngày:</strong> ${escapeHtml(dateLabel)}</li>
          ${leaveTime ? `<li><strong>Vào lúc:</strong> ${escapeHtml(leaveTime)}</li>` : ""}
          <li><strong>Lý do:</strong> ${escapeHtml(reason)}</li>
        </ul>
        <p style="margin-top: 18px;">
          <a href="${escapeHtml(appUrl)}" style="display:inline-block;background:#ad3e15;color:#fff;text-decoration:none;padding:10px 16px;border-radius:999px;font-weight:600;">
            Mở Biên nhận / Đơn xin nghỉ
          </a>
        </p>
      `
    ),
  });
}

export async function sendLeaveRequestDecisionEmail({
  to,
  recipientName,
  employeeName,
  storeBranchName,
  leaveTypeLabel,
  dateLabel,
  leaveTime,
  status,
  reviewerName,
  reviewNote,
  appUrl,
}: {
  to: string;
  recipientName: string;
  employeeName: string;
  storeBranchName: string;
  leaveTypeLabel: string;
  dateLabel: string;
  leaveTime?: string;
  status: "approved" | "rejected";
  reviewerName?: string;
  reviewNote?: string;
  appUrl: string;
}) {
  const approved = status === "approved";
  const title = approved ? "Đơn xin nghỉ đã được duyệt" : "Đơn xin nghỉ bị từ chối";
  const statusLabel = approved ? "Đã duyệt" : "Từ chối";
  await sendTransactionalEmail({
    to,
    subject: `FWF - ${title}: ${employeeName}`,
    text: `Xin chào ${recipientName}, đơn xin nghỉ của bạn đã được cập nhật.\n- Trạng thái: ${statusLabel}\n- Cửa hàng: ${storeBranchName}\n- Loại đơn: ${leaveTypeLabel}\n- Ngày: ${dateLabel}${leaveTime ? `\n- Vào lúc: ${leaveTime}` : ""}${reviewerName ? `\n- Người duyệt: ${reviewerName}` : ""}${reviewNote ? `\n- Ghi chú: ${reviewNote}` : ""}\nXem chi tiết: ${appUrl}`,
    html: leaveEmailShell(
      title,
      `
        <p>Xin chào <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p>Đơn xin nghỉ của bạn đã được cập nhật:</p>
        <ul style="padding-left: 18px;">
          <li><strong>Trạng thái:</strong> ${statusLabel}</li>
          <li><strong>Cửa hàng:</strong> ${escapeHtml(storeBranchName)}</li>
          <li><strong>Loại đơn:</strong> ${escapeHtml(leaveTypeLabel)}</li>
          <li><strong>Ngày:</strong> ${escapeHtml(dateLabel)}</li>
          ${leaveTime ? `<li><strong>Vào lúc:</strong> ${escapeHtml(leaveTime)}</li>` : ""}
          ${reviewerName ? `<li><strong>Người duyệt:</strong> ${escapeHtml(reviewerName)}</li>` : ""}
          ${reviewNote ? `<li><strong>Ghi chú:</strong> ${escapeHtml(reviewNote)}</li>` : ""}
        </ul>
        <p style="margin-top: 18px;">
          <a href="${escapeHtml(appUrl)}" style="display:inline-block;background:#ad3e15;color:#fff;text-decoration:none;padding:10px 16px;border-radius:999px;font-weight:600;">
            Xem đơn xin nghỉ
          </a>
        </p>
      `
    ),
  });
}

export async function sendQuizDeadlineReminderEmail({
  to,
  recipientName,
  quizTitle,
  documentName,
  deadlineAt,
  appUrl,
  managementEmails,
}: {
  to: string;
  recipientName: string;
  quizTitle: string;
  documentName: string;
  deadlineAt: string;
  appUrl: string;
  managementEmails: string[];
}) {
  const deadlineLabel = new Date(deadlineAt).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const managementList = managementEmails.filter(Boolean);
  const managementText = managementList.length > 0 ? managementList.join(", ") : "ban quản lý";
  const explainSubject = encodeURIComponent(`[Giải trình] Chưa hoàn thành bài kiểm tra: ${quizTitle}`);
  const explainBody = encodeURIComponent(
    `Kính gửi Ban quản lý,\n\nTôi là ${recipientName}.\nTôi chưa hoàn thành bài kiểm tra "${quizTitle}" (tài liệu: ${documentName}) trước hạn ${deadlineLabel}.\n\nLý do giải trình:\n- ...\n\nTrân trọng.`
  );
  const mailtoHref =
    managementList.length > 0
      ? `mailto:${managementList.join(",")}?subject=${explainSubject}&body=${explainBody}`
      : undefined;

  await sendTransactionalEmail({
    to,
    subject: `FWF KPI - Nhắc hạn bài kiểm tra còn 1 ngày: ${quizTitle}`,
    text: `Xin chào ${recipientName}, bài kiểm tra "${quizTitle}" sẽ đến hạn vào ${deadlineLabel}. Mở bài học và bài kiểm tra: ${appUrl} . Vui lòng hoàn thành trước hạn. Nếu chưa thể làm kịp, hãy gửi email giải trình về ${managementText}.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
        <h2 style="margin-bottom: 12px;">Nhắc hạn bài kiểm tra (còn 1 ngày)</h2>
        <p>Xin chào ${recipientName},</p>
        <p>Hệ thống ghi nhận bạn <strong>chưa hoàn thành</strong> bài kiểm tra:</p>
        <p style="font-weight: 700; margin: 14px 0;">${quizTitle}</p>
        <p>Tài liệu: <strong>${documentName}</strong></p>
        <p>Hạn hoàn thành: <strong>${deadlineLabel}</strong></p>
        <p style="margin-top: 16px;"><strong>Yêu cầu:</strong></p>
        <ol>
          <li>Hoàn thành bài kiểm tra trước hạn trên ứng dụng, hoặc</li>
          <li>Gửi email giải trình về Ban quản lý${managementList.length > 0 ? ` (<strong>${managementText}</strong>)` : ""} nếu chưa thể hoàn thành kịp.</li>
        </ol>
        <p style="margin-top: 18px;">
          <a href="${appUrl}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600;">
            Mở bài học và bài kiểm tra
          </a>
        </p>
        ${
          mailtoHref
            ? `<p style="margin-top: 12px;"><a href="${mailtoHref}">Gửi email giải trình cho Ban quản lý</a></p>`
            : ""
        }
      </div>
    `,
  });
}
