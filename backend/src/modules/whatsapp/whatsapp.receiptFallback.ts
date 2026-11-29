import { HttpError } from "../../utils/httpError.js";

/**
 * The Delivered message with its receipt PDF, and the fallback to the plain
 * text one. Pure (no env, no Prisma) so it is unit-tested with a fake sender
 * in test/unit/whatsapp-receipt-fallback.test.ts.
 *
 * Meta can list `order_delivered_receipt` as APPROVED and still refuse it for a
 * while (132001 "template does not exist" until it is Active), or refuse the
 * document. A refused receipt send must not leave the customer with nothing,
 * so it is retried ONCE as `order_delivered` (same {{1}}…{{3}}, no header).
 * Refusals that the plain send would hit too — not on the dev allowlist (403),
 * opted out (409), WhatsApp switched off (503) — are not retried.
 */

export interface ReceiptAttachment {
  link: string;
  filename: string;
}

export interface TemplateSend {
  templateName: string;
  bodyParams: string[];
  header: { type: "document"; link: string; filename: string } | null;
}

export type SendOne = (send: TemplateSend) => Promise<{ messages?: { id: string }[] }>;

export interface SentResult {
  templateName: string;
  wamid: string | null;
  /** True when the PDF went with it. */
  withReceipt: boolean;
  /** Why the receipt send was refused, when it fell back to the plain message. */
  receiptError: string | null;
}

/** Refusals the plain message would get too — no point retrying. */
export function isRecipientRefusal(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.statusCode === 403 || error.statusCode === 409 || error.statusCode === 503)
  );
}

export async function sendWithReceiptFallback(
  message: { templateName: string; bodyParams: string[] },
  receipt: ReceiptAttachment | null,
  receiptTemplate: string,
  sendOne: SendOne,
): Promise<SentResult> {
  const plain = async (receiptError: string | null): Promise<SentResult> => {
    const result = await sendOne({
      templateName: message.templateName,
      bodyParams: message.bodyParams,
      header: null,
    });
    return {
      templateName: message.templateName,
      wamid: result.messages?.[0]?.id ?? null,
      withReceipt: false,
      receiptError,
    };
  };

  if (!receipt) return plain(null);
  try {
    const result = await sendOne({
      templateName: receiptTemplate,
      bodyParams: message.bodyParams,
      header: { type: "document", link: receipt.link, filename: receipt.filename },
    });
    return {
      templateName: receiptTemplate,
      wamid: result.messages?.[0]?.id ?? null,
      withReceipt: true,
      receiptError: null,
    };
  } catch (error) {
    if (isRecipientRefusal(error)) throw error;
    return plain(error instanceof Error ? error.message : "Receipt send failed");
  }
}
