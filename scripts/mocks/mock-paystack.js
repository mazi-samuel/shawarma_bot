const http = require("http");
const url = require("url");

const transactions = new Map();
let subaccountCounter = 0;

const MOCK_BANKS = [
  { name: "Access Bank", code: "044" },
  { name: "Guaranty Trust Bank", code: "058" },
  { name: "Zenith Bank", code: "057" },
  { name: "United Bank For Africa", code: "033" },
  { name: "First Bank of Nigeria", code: "011" },
  { name: "Opay Digital Services Limited (OPay)", code: "999992" },
  { name: "Kuda Microfinance Bank", code: "50211" },
  { name: "Moniepoint Microfinance Bank", code: "50515" },
  { name: "PalmPay", code: "999991" },
  { name: "Sterling Bank", code: "232" },
  { name: "Providus Bank", code: "101" },
];

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const parsedUrl = url.parse(req.url, true);

    if (req.method === "GET" && parsedUrl.pathname === "/bank") {
      console.log("=== PAYSTACK BANK LIST ===");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: true, data: MOCK_BANKS }));
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/bank/resolve") {
      const { account_number, bank_code } = parsedUrl.query;
      console.log("=== PAYSTACK RESOLVE ===", account_number, bank_code);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          data: { account_number, account_name: `MOCK VENDOR ${account_number}` },
        })
      );
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/subaccount") {
      const data = JSON.parse(body);
      subaccountCounter += 1;
      const subaccount_code = `ACCT_mock_${subaccountCounter}`;
      console.log("=== PAYSTACK SUBACCOUNT CREATE ===", JSON.stringify(data), "->", subaccount_code);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: true, data: { subaccount_code } }));
      return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/transaction/initialize") {
      const data = JSON.parse(body);
      console.log("=== PAYSTACK INIT ===", JSON.stringify(data));
      transactions.set(data.reference, { ...data, status: "success" });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          message: "Authorization URL created",
          data: {
            authorization_url: `http://localhost:4002/fake-checkout/${data.reference}`,
            access_code: "mock_access_code",
            reference: data.reference,
          },
        })
      );
      return;
    }

    if (req.method === "GET" && parsedUrl.pathname.startsWith("/transaction/verify/")) {
      const reference = decodeURIComponent(parsedUrl.pathname.split("/").pop());
      const tx = transactions.get(reference);
      console.log("=== PAYSTACK VERIFY ===", reference, "found:", Boolean(tx));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: true,
          data: {
            status: tx ? "success" : "failed",
            reference,
            amount: tx?.amount ?? 0,
            metadata: tx?.metadata ?? null,
          },
        })
      );
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });
});

const port = process.env.PORT || 4002;
server.listen(port, () => console.log(`Mock Paystack API listening on :${port}`));
