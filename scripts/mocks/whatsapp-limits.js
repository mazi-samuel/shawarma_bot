// The Cloud API limits Meta enforces. The mock rejects what Meta would reject,
// so an oversized title fails locally instead of silently in production.
// Deliberately independent of src/lib/whatsapp/client.ts.
function validateMessage(msg) {
  const errors = [];
  const check = (what, value, max) => {
    if (typeof value !== "string" || value.length === 0) errors.push(`${what} is empty`);
    else if (value.length > max) errors.push(`${what} exceeds ${max}: "${value.slice(0, 60)}"`);
  };

  if (msg.status === "read") return errors;
  if (msg.type === "text") check("text body", msg.text?.body, 4096);
  if (msg.type !== "interactive") return errors;

  const { type, header, body, footer, action } = msg.interactive;
  if (header?.type === "image") check("header image link", header.image?.link, 2000);
  else if (header) check("header", header.text, 60);
  if (footer) check("footer", footer.text, 60);

  if (type === "button") {
    check("button body", body?.text, 1024);
    const buttons = action.buttons ?? [];
    if (buttons.length < 1 || buttons.length > 3) errors.push(`${buttons.length} reply buttons`);
    for (const b of buttons) check("button title", b.reply.title, 20);
  } else {
    check("list body", body?.text, 4096);
    check("list button", action.button, 20);
    const rows = action.sections.flatMap((s) => s.rows);
    if (rows.length < 1 || rows.length > 10) errors.push(`${rows.length} list rows`);
    for (const section of action.sections) check("section title", section.title, 24);
    for (const row of rows) {
      check("row id", row.id, 200);
      check("row title", row.title, 24);
      if (row.description !== undefined) check("row description", row.description, 72);
    }
    if (new Set(rows.map((r) => r.id)).size !== rows.length) errors.push("duplicate row ids");
  }
  return errors;
}

module.exports = { validateMessage };
