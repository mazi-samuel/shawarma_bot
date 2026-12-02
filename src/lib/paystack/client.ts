import crypto from "node:crypto";

// Overridable so local/CI testing can point this at a mock server instead of
// the real Paystack API — never set in production.
const PAYSTACK_BASE_URL = process.env.PAYSTACK_BASE_URL ?? "https://api.paystack.co";

export interface InitializeTransactionResult {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
}

/**
 * Starts a Paystack checkout. WhatsApp customers rarely have an email on hand,
 * so we synthesize one from their phone number — Paystack only needs a
 * validly-formatted email to initialize a transaction, it isn't verified.
 */
export async function initializeTransaction(opts: {
  secretKey: string;
  phoneNumber: string;
  amountKobo: number;
  reference?: string;
  orderId?: number;
  currency: string;
  callbackUrl?: string;
  subaccountCode?: string;
  bearer?: "account" | "subaccount";
  metadata?: Record<string, unknown>;
}): Promise<InitializeTransactionResult> {
  const reference = opts.reference ?? `order_${opts.orderId}_${Date.now()}`;
  // ".customer" isn't a real TLD — Paystack's Live-mode email validation
  // rejects it (Test mode is more lenient, which is how this slipped through
  // earlier local/mock testing). Must be a syntactically valid email with a
  // real-looking TLD, even though nothing ever actually emails this address.
  const syntheticEmail = `${opts.phoneNumber.replace(/[^0-9]/g, "")}@shawarmabot.com`;

  const res = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: syntheticEmail,
      amount: opts.amountKobo,
      currency: opts.currency,
      reference,
      metadata: { orderId: opts.orderId, phoneNumber: opts.phoneNumber, ...opts.metadata },
      callback_url: opts.callbackUrl,
      ...(opts.subaccountCode ? { subaccount: opts.subaccountCode, bearer: opts.bearer ?? "subaccount" } : {}),
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Paystack initialize error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  if (!json.status) {
    throw new Error(`Paystack initialize failed: ${json.message}`);
  }

  return {
    authorizationUrl: json.data.authorization_url,
    accessCode: json.data.access_code,
    reference: json.data.reference,
  };
}

export interface VerifyTransactionResult {
  status: "success" | "failed" | "abandoned" | string;
  reference: string;
  amountKobo: number;
  metadata: Record<string, unknown> | null;
}

export async function verifyTransaction(
  secretKey: string,
  reference: string
): Promise<VerifyTransactionResult> {
  const res = await fetch(
    `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`,
    { headers: { Authorization: `Bearer ${secretKey}` } }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Paystack verify error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  return {
    status: json.data.status,
    reference: json.data.reference,
    amountKobo: json.data.amount,
    metadata: json.data.metadata ?? null,
  };
}

export interface Bank {
  name: string;
  code: string;
}

/** Full list of banks (incl. fintechs like Opay/Kuda/Moniepoint) Paystack can settle to. */
export async function listBanks(secretKey: string): Promise<Bank[]> {
  const res = await fetch(`${PAYSTACK_BASE_URL}/bank?country=nigeria&currency=NGN`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Paystack bank list error (${res.status}): ${errText}`);
  }
  const json = await res.json();
  return (json.data as Array<{ name: string; code: string }>).map((b) => ({ name: b.name, code: b.code }));
}

export interface ResolvedAccount {
  accountNumber: string;
  accountName: string;
}

/** Confirms a bank account exists and returns the account holder's name, so we can show the vendor "Is this you?" before creating a subaccount. */
export async function resolveAccountNumber(
  secretKey: string,
  accountNumber: string,
  bankCode: string
): Promise<ResolvedAccount> {
  const res = await fetch(
    `${PAYSTACK_BASE_URL}/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    { headers: { Authorization: `Bearer ${secretKey}` } }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Paystack account resolve error (${res.status}): ${errText}`);
  }
  const json = await res.json();
  if (!json.status) throw new Error(`Paystack account resolve failed: ${json.message}`);
  return { accountNumber: json.data.account_number, accountName: json.data.account_name };
}

/**
 * Creates a Paystack subaccount for a vendor so their orders settle straight
 * to their own bank account without them ever needing their own Paystack
 * login. percentageCharge is what the PLATFORM (main account) keeps per
 * transaction — 0 here, since platform revenue comes from a separate flat
 * subscription, not a cut of vendor sales.
 */
export async function createSubaccount(opts: {
  secretKey: string;
  businessName: string;
  bankCode: string;
  accountNumber: string;
  percentageCharge?: number;
}): Promise<{ subaccountCode: string }> {
  const res = await fetch(`${PAYSTACK_BASE_URL}/subaccount`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      business_name: opts.businessName,
      settlement_bank: opts.bankCode,
      account_number: opts.accountNumber,
      percentage_charge: opts.percentageCharge ?? 0,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Paystack subaccount create error (${res.status}): ${errText}`);
  }
  const json = await res.json();
  if (!json.status) throw new Error(`Paystack subaccount create failed: ${json.message}`);
  return { subaccountCode: json.data.subaccount_code };
}

/** Verifies the x-paystack-signature header (HMAC-SHA512 of the raw body) using this vendor's own secret key. */
export function verifyPaystackSignature(
  rawBody: string,
  signatureHeader: string | null,
  secretKey: string
): boolean {
  if (!signatureHeader) return false;
  const expected = crypto.createHmac("sha512", secretKey).update(rawBody).digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  const providedBuf = Buffer.from(signatureHeader, "hex");
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
