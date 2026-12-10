const http = require("http");
const { validateMessage } = require("./whatsapp-limits");

// Everything accepted or rejected is kept so tests can read it back via GET /_log.
const log = [];

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.method === "GET" && req.url === "/_log") return json(200, log);
    // Incoming media: the lookup, then the file itself.
    if (req.method === "GET" && req.url === "/_file") {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    }
    if (req.method === "GET" && /\/media_\w+$/.test(req.url)) {
      return json(200, { url: `http://localhost:${port}/_file`, mime_type: "image/jpeg" });
    }
    // Stand-in for the Vercel Blob API (VERCEL_BLOB_API_URL).
    if (req.url.startsWith("/blob")) {
      if (req.method !== "PUT") return json(200, {});
      const pathname = new URL(req.url, "http://x").searchParams.get("pathname");
      const url = `https://store.public.blob.vercel-storage.com/${pathname}`;
      return json(200, { url, downloadUrl: url, pathname, contentType: "image/jpeg", contentDisposition: "inline", etag: "e" });
    }

    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return json(400, { error: { message: "invalid JSON" } });
    }
    const errors = validateMessage(parsed);
    log.push({ phoneNumberId: req.url.split("/")[2], message: parsed, errors });
    if (!process.env.QUIET) {
      console.log("=== OUTBOUND WHATSAPP MESSAGE ===");
      console.log("URL:", req.url);
      console.log(JSON.stringify(parsed, null, 2));
      if (errors.length) console.log("REJECTED:", errors.join("; "));
    }
    if (errors.length) return json(400, { error: { code: 131009, message: errors.join("; ") } });
    json(200, { messaging_product: "whatsapp", messages: [{ id: "mock_wamid_" + Date.now() }] });
  });
});

const port = process.env.PORT || 4001;
server.listen(port, () => console.log(`Mock Graph API listening on :${port}`));
