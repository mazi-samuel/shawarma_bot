const GRAPH_API_VERSION = "v21.0";

export interface WhatsAppCredentials {
  phoneNumberId: string;
  token: string;
}

function graphUrl(path: string): string {
  // Overridable so local/CI testing can point this at a mock server instead
  // of the real Graph API — never set in production.
  const base = process.env.WHATSAPP_GRAPH_BASE_URL ?? "https://graph.facebook.com";
  return `${base}/${GRAPH_API_VERSION}/${path}`;
}

async function callGraphApi(
  creds: WhatsAppCredentials,
  payload: Record<string, unknown>
): Promise<void> {
  const res = await fetch(graphUrl(`${creds.phoneNumberId}/messages`), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`WhatsApp API error (${res.status}): ${errText}`);
  }
}

// Hard limits of the Cloud API. Exceeding any one of them makes Meta reject the
// WHOLE message (error 131009), so the user sees nothing — every outbound
// message is clamped here rather than trusting each call site to remember.
export const LIMITS = {
  textBody: 4096,
  buttonBody: 1024,
  listBody: 4096,
  header: 60,
  footer: 60,
  listButton: 20,
  sectionTitle: 24,
  rowTitle: 24,
  rowDescription: 72,
  rows: 10,
  buttons: 3,
  buttonTitle: 20,
} as const;

/** Shortens to `max` UTF-16 units without splitting an emoji in half. */
function clamp(str: string, max: number): string {
  if (str.length <= max) return str;
  let out = "";
  for (const char of str) {
    if (out.length + char.length > max - 1) break;
    out += char;
  }
  return `${out}…`;
}

/** Splits long text on line breaks so nothing is lost to the per-message cap. */
function chunkText(body: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = body;
  while (rest.length > max) {
    const newline = rest.lastIndexOf("\n", max);
    const cut = newline > 0 ? newline : max;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  chunks.push(rest);
  return chunks;
}

export async function sendText(creds: WhatsAppCredentials, to: string, body: string): Promise<void> {
  for (const chunk of chunkText(body, LIMITS.textBody)) {
    await callGraphApi(creds, {
      to,
      type: "text",
      text: { body: chunk, preview_url: false },
    });
  }
}

export interface ListRow {
  id: string;
  title: string;
  description?: string;
}

export interface ListSection {
  title: string;
  rows: ListRow[];
}

export async function sendInteractiveList(
  creds: WhatsAppCredentials,
  to: string,
  opts: {
    headerText?: string;
    bodyText: string;
    footerText?: string;
    buttonLabel: string;
    sections: ListSection[];
  }
): Promise<void> {
  // The 10-row cap is across all sections combined. Callers paginate (see
  // bot/conversation.ts paginateRows); this is only the last line of defence.
  let remaining: number = LIMITS.rows;
  const sections = opts.sections
    .map((s) => {
      const rows = s.rows.slice(0, remaining);
      if (rows.length < s.rows.length) console.warn(`WhatsApp list truncated to ${LIMITS.rows} rows`);
      remaining -= rows.length;
      return {
        title: clamp(s.title, LIMITS.sectionTitle),
        rows: rows.map((r) => ({
          id: r.id,
          title: clamp(r.title, LIMITS.rowTitle),
          ...(r.description ? { description: clamp(r.description, LIMITS.rowDescription) } : {}),
        })),
      };
    })
    .filter((s) => s.rows.length > 0);

  await callGraphApi(creds, {
    to,
    type: "interactive",
    interactive: {
      type: "list",
      ...(opts.headerText ? { header: { type: "text", text: clamp(opts.headerText, LIMITS.header) } } : {}),
      body: { text: clamp(opts.bodyText, LIMITS.listBody) },
      ...(opts.footerText ? { footer: { text: clamp(opts.footerText, LIMITS.footer) } } : {}),
      action: { button: clamp(opts.buttonLabel, LIMITS.listButton), sections },
    },
  });
}

export interface ReplyButton {
  id: string;
  title: string;
}

export async function sendInteractiveButtons(
  creds: WhatsAppCredentials,
  to: string,
  bodyText: string,
  buttons: ReplyButton[],
  imageUrl?: string | null
): Promise<void> {
  // A button message allows far less body text than a plain one, so long
  // content (a big order, a long FAQ answer) goes out first as normal text.
  let body = bodyText;
  if (body.length > LIMITS.buttonBody) {
    await sendText(creds, to, body);
    body = "Choose an option:";
  }

  await callGraphApi(creds, {
    to,
    type: "interactive",
    interactive: {
      type: "button",
      ...(imageUrl ? { header: { type: "image", image: { link: imageUrl } } } : {}),
      body: { text: body },
      action: {
        buttons: buttons.slice(0, LIMITS.buttons).map((b) => ({
          type: "reply",
          reply: { id: b.id, title: clamp(b.title, LIMITS.buttonTitle) },
        })),
      },
    },
  });
}

/** Fetches a file someone sent us. WhatsApp gives a short-lived URL that needs the same token. */
export async function downloadMedia(
  creds: WhatsAppCredentials,
  mediaId: string
): Promise<{ data: ArrayBuffer; mimeType: string }> {
  const headers = { Authorization: `Bearer ${creds.token}` };
  const lookup = await fetch(graphUrl(encodeURIComponent(mediaId)), { headers });
  if (!lookup.ok) throw new Error(`WhatsApp media lookup failed (${lookup.status})`);
  const { url, mime_type } = (await lookup.json()) as { url: string; mime_type: string };
  const file = await fetch(url, { headers });
  if (!file.ok) throw new Error(`WhatsApp media download failed (${file.status})`);
  return { data: await file.arrayBuffer(), mimeType: mime_type };
}

export async function markMessageAsRead(creds: WhatsAppCredentials, messageId: string): Promise<void> {
  await callGraphApi(creds, {
    status: "read",
    message_id: messageId,
  });
}
