import crypto from "node:crypto";

export interface IncomingMessage {
  from: string;
  messageId: string;
  contactName?: string;
  /** Normalized user input: typed text, or the id of a selected list row / button. */
  text: string;
  /** Set only for a shared location pin — never parsed out of typed text, which could be faked. */
  location?: { latitude: number; longitude: number };
  /** Media id of a photo the sender attached. */
  imageId?: string;
  raw: unknown;
}

interface WhatsAppWebhookPayload {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        statuses?: Array<{
          status: string;
          recipient_id?: string;
          errors?: Array<{ code?: number; title?: string }>;
        }>;
        messages?: Array<{
          from: string;
          id: string;
          type: string;
          text?: { body: string };
          interactive?: {
            type: string;
            list_reply?: { id: string; title: string };
            button_reply?: { id: string; title: string };
          };
          button?: { text?: string };
          image?: { id: string };
          location?: { latitude: number; longitude: number; name?: string; address?: string };
        }>;
      };
    }>;
  }>;
}

/** Verifies the X-Hub-Signature-256 header Meta sends on every webhook POST, using the platform's shared App Secret. */
export function verifySignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!signatureHeader) return false;

  const expected = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const provided = signatureHeader.replace("sha256=", "");

  const expectedBuf = Buffer.from(expected, "hex");
  const providedBuf = Buffer.from(provided, "hex");
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * A webhook delivery can (in principle) bundle changes for multiple phone
 * numbers. We group parsed messages by the phone_number_id they arrived on
 * so the route can look up the right vendor for each group.
 */
export interface IncomingBatch {
  phoneNumberId: string;
  messages: IncomingMessage[];
}

export function parseIncomingBatches(payload: WhatsAppWebhookPayload): IncomingBatch[] {
  const batches: IncomingBatch[] = [];
  if (payload.object !== "whatsapp_business_account") return batches;

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!value?.messages || !phoneNumberId) continue;

      const contactName = value.contacts?.[0]?.profile?.name;
      const messages: IncomingMessage[] = [];

      for (const msg of value.messages) {
        let text = "";
        let location: IncomingMessage["location"];
        if (msg.type === "text" && msg.text) {
          text = msg.text.body.trim();
        } else if (msg.type === "interactive" && msg.interactive) {
          text = msg.interactive.list_reply?.id ?? msg.interactive.button_reply?.id ?? "";
        } else if (msg.type === "button" && msg.button) {
          text = msg.button.text ?? "";
        } else if (msg.type === "location" && msg.location) {
          // A shared pin works anywhere an address is asked for, and the link opens in the rider's maps app.
          const { latitude, longitude, name, address } = msg.location;
          location = { latitude, longitude };
          const label = [name, address].filter(Boolean).join(", ") || "Shared location";
          text = `${label}\nhttps://maps.google.com/?q=${latitude},${longitude}`;
        }

        messages.push({
          from: msg.from,
          messageId: msg.id,
          contactName,
          text,
          location,
          imageId: msg.type === "image" ? msg.image?.id : undefined,
          raw: msg,
        });
      }

      batches.push({ phoneNumberId, messages });
    }
  }

  return batches;
}

export function parseDeliveryFailures(payload: WhatsAppWebhookPayload): string[] {
  return (payload.entry ?? [])
    .flatMap((e) => e.changes ?? [])
    .flatMap((c) => c.value?.statuses ?? [])
    .filter((s) => s.status === "failed")
    .map((s) => `to ${s.recipient_id}: ${(s.errors ?? []).map((e) => `${e.code} ${e.title}`).join("; ")}`);
}
