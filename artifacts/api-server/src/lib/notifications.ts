import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { eq } from "drizzle-orm";
import { db, notificationLogsTable, usersTable } from "@workspace/db";
import { logger } from "./logger";
import { isValidRealEmail } from "./emailValidation";

export type NotificationTemplate =
  | "welcome"
  | "intake_saved"
  | "audio_processed"
  | "preview_ready"
  | "payment_receipt"
  | "pdf_ready"
  | "listing_ready"
  | "fulfillment_failed"
  | "revision_received"
  | "concierge_update"
  | "refund_confirmation"
  | "buyer_inquiry";

export interface SendNotificationInput {
  userId?: string | null;
  recipientEmail?: string | null;
  templateName: NotificationTemplate;
  subject: string;
  bodyPreview: string;
  ctaLabel?: string;
  ctaUrl?: string;
  isTestMode?: boolean;
  orderId?: number | null;
}

export function isSesConfigured(): boolean {
  return Boolean(
    process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY &&
      process.env.SES_FROM_EMAIL,
  );
}

export function getEmailMode(): "aws_ses" | "dev_log" {
  return isSesConfigured() ? "aws_ses" : "dev_log";
}

export function getDashboardUrl(): string {
  const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (appUrl) {
    return `${appUrl}/dashboard`;
  }
  const firstDomain = (process.env.REPLIT_DOMAINS || "")
    .split(",")
    .map((d) => d.trim())
    .find(Boolean);
  if (firstDomain) {
    return `https://${firstDomain}/dashboard`;
  }
  return "https://ryd-sell.replit.app/dashboard";
}

function isRealRecipientEmail(email?: string | null): boolean {
  if (!email) return false;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || !trimmed.includes("@")) return false;
  if (trimmed === "guest-session@rydsell.local") return false;
  if (trimmed.endsWith(".local")) return false;
  return true;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildBrandedEmailBodies(params: {
  subject: string;
  bodyPreview: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): { text: string; html: string } {
  const dashboardUrl = params.ctaUrl || getDashboardUrl();
  const ctaLabel = params.ctaLabel || "Open Your RydeSell Dashboard";

  const text = [
    "RYDESELL — Your Personal Car-Selling Assistant",
    "",
    params.subject,
    "",
    params.bodyPreview,
    "",
    `${ctaLabel}: ${dashboardUrl}`,
    "",
    "You are receiving this transactional email because of activity on your RydeSell order.",
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#F6F5F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0B0C0F;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E3DD;">
    <tr>
      <td style="background-color:#0B0C0F;padding:20px 24px;">
        <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">RydeSell</span>
        <span style="display:inline-block;margin-left:8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#E85D2A;">Car-Selling Assistant</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 24px;">
        <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;font-weight:700;color:#0B0C0F;">${escapeHtml(params.subject)}</h1>
        <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#3E424D;white-space:pre-line;">${escapeHtml(params.bodyPreview)}</p>
        <a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;background-color:#E85D2A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;">${escapeHtml(ctaLabel)}</a>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;border-top:1px solid #EFEDE8;font-size:12px;line-height:1.5;color:#5C606B;">
        This is a transactional email for your RydeSell account. If the button above does not work, copy this link into your browser:<br />
        <a href="${escapeHtml(dashboardUrl)}" style="color:#0B0C0F;word-break:break-all;">${escapeHtml(dashboardUrl)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { text, html };
}

/**
 * Sends transactional email via Amazon SESv2 when configured for non-test orders with a real
 * recipient email; otherwise records cleanly in notification_logs with provider "dev_log".
 * Never throws so checkout, settlement, and fulfillment are never blocked.
 */
export async function sendTransactionalNotification(
  input: SendNotificationInput,
): Promise<{ provider: "aws_ses" | "dev_log"; status: "sent" | "failed" | "logged" }> {
  let resolvedEmail = input.recipientEmail?.trim() || null;
  if (!isValidRealEmail(resolvedEmail) && input.userId) {
    try {
      const [user] = await db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, input.userId))
        .limit(1);
      if (isValidRealEmail(user?.email)) {
        resolvedEmail = user!.email!.trim();
      }
    } catch (err) {
      logger.warn({ err, userId: input.userId }, "Failed to look up user email for notification");
    }
  }

  const recipient = resolvedEmail || "guest-session@rydsell.local";
  const shouldSendSes =
    isSesConfigured() && !input.isTestMode && isRealRecipientEmail(resolvedEmail);

  if (!shouldSendSes) {
    try {
      await db.insert(notificationLogsTable).values({
        userId: input.userId ?? null,
        recipientEmail: recipient,
        templateName: input.templateName,
        subject: input.subject,
        bodyPreview: input.bodyPreview.slice(0, 500),
        provider: "dev_log",
        status: "logged",
      });
      logger.info(
        { template: input.templateName, recipient, isTestMode: Boolean(input.isTestMode) },
        "Transactional notification recorded (dev_log)",
      );
    } catch (err) {
      logger.warn({ err, template: input.templateName }, "Failed to log dev_log notification");
    }
    return { provider: "dev_log", status: "logged" };
  }

  const region = process.env.AWS_REGION || "us-east-2";
  const rawFromEmail = process.env.SES_FROM_EMAIL!.trim();
  const fromEmail = rawFromEmail.includes("<")
    ? rawFromEmail
    : `"RydeSell" <${rawFromEmail}>`;
  const replyToEmail = process.env.SES_REPLY_TO_EMAIL?.trim();
  const { text, html } = buildBrandedEmailBodies({
    subject: input.subject,
    bodyPreview: input.bodyPreview,
    ctaLabel: input.ctaLabel,
    ctaUrl: input.ctaUrl,
  });

  try {
    const client = new SESv2Client({
      region,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
      },
    });

    await client.send(
      new SendEmailCommand({
        FromEmailAddress: fromEmail,
        ...(replyToEmail ? { ReplyToAddresses: [replyToEmail] } : {}),
        Destination: { ToAddresses: [recipient] },
        Content: {
          Simple: {
            Subject: { Data: input.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: text, Charset: "UTF-8" },
              Html: { Data: html, Charset: "UTF-8" },
            },
          },
        },
      }),
    );

    try {
      await db.insert(notificationLogsTable).values({
        userId: input.userId ?? null,
        recipientEmail: recipient,
        templateName: input.templateName,
        subject: input.subject,
        bodyPreview: input.bodyPreview.slice(0, 500),
        provider: "aws_ses",
        status: "sent",
      });
    } catch (logErr) {
      logger.warn({ err: logErr, template: input.templateName }, "Failed to log sent SES email");
    }

    logger.info(
      { template: input.templateName, recipient, orderId: input.orderId ?? null },
      "Transactional email sent via Amazon SES",
    );
    return { provider: "aws_ses", status: "sent" };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error(
      { err, template: input.templateName, recipient, orderId: input.orderId ?? null },
      "Amazon SES transactional email failed",
    );
    const previewWithError = `${input.bodyPreview.slice(0, 340)} [SES ERROR: ${errMsg}]`.slice(
      0,
      500,
    );
    try {
      await db.insert(notificationLogsTable).values({
        userId: input.userId ?? null,
        recipientEmail: recipient,
        templateName: input.templateName,
        subject: input.subject,
        bodyPreview: previewWithError,
        provider: "aws_ses",
        status: "failed",
      });
    } catch (logErr) {
      logger.warn({ err: logErr, template: input.templateName }, "Failed to log SES failure");
    }
    return { provider: "aws_ses", status: "failed" };
  }
}
