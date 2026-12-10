// End-to-end test: real Next.js server + real Postgres + mock WhatsApp/Paystack.
//
//   E2E_DATABASE_URL=postgres://user:pass@localhost:5432/empty_db npm run build && npm run test:e2e
//
// Every environment variable the app reads is overridden below, so nothing in
// .env.local (production keys) is ever used. The database must be local.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";

const DATABASE_URL = process.env.E2E_DATABASE_URL;
if (!DATABASE_URL || !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL).hostname)) {
  console.error("Set E2E_DATABASE_URL to an empty LOCAL Postgres database.");
  process.exit(1);
}

const APP = "http://localhost:3123";
const WA = "http://localhost:4101";
const PAY = "http://localhost:4102";
const env = {
  ...process.env,
  DATABASE_URL,
  WHATSAPP_APP_SECRET: "e2e_app_secret",
  WHATSAPP_VERIFY_TOKEN: "e2e_verify",
  PLATFORM_PHONE_NUMBER_ID: "platform_id",
  PLATFORM_WHATSAPP_TOKEN: "platform_token",
  OPERATOR_PHONE_NUMBER: "2348099999999",
  PAYSTACK_SECRET_KEY: "sk_test_e2e",
  PAYSTACK_BASE_URL: PAY,
  WHATSAPP_GRAPH_BASE_URL: WA,
  SITE_URL: APP,
  BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_e2estore_secret",
  VERCEL_BLOB_API_URL: `${WA}/blob`,
};

const children = [];
function start(args, extra = {}) {
  const child = spawn(process.execPath, args, { env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  child.stdout.on("data", (d) => (child.output += d));
  child.stderr.on("data", (d) => (child.output += d));
  children.push(child);
  return child;
}

async function waitFor(url) {
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const log = async () => (await fetch(`${WA}/_log`)).json();
const sign = (algorithm, secret, body) => crypto.createHmac(algorithm, secret).update(body).digest("hex");

let counter = 0;
/** Delivers one inbound message and returns what the bot sent in response. */
async function send(phoneNumberId, from, input, { id } = {}) {
  const before = (await log()).length;
  const interactive = /^(start_signup|biz_|curr_|cat_|item_|variant_|qty_|page_|order_|faq_|bank_|sub_|fulfill_|confirm_|variants_|job_|rep_|hist_|stock_)|^(order|by_code|track|faq|human|checkout|add_more|cancel_cart|orders|menu_items|faqs|settings|billing|advance|back|add_item|sample_menu|catalogue|toggle_avail|delete_item|add_faq|delete_faq|set_bank|set_greeting|set_currency|toggle_delivery|coupon|request_rider|set_pickup|set_distance|reports)$/.test(input);
  const message = input.photo
    ? { from, id: id ?? `wamid.${++counter}`, type: "image", image: { id: input.photo } }
    : input.lat
    ? { from, id: id ?? `wamid.${++counter}`, type: "location", location: { latitude: input.lat, longitude: input.lng } }
    : interactive
    ? { from, id: id ?? `wamid.${++counter}`, type: "interactive", interactive: { type: "list_reply", list_reply: { id: input, title: "x" } } }
    : { from, id: id ?? `wamid.${++counter}`, type: "text", text: { body: input } };
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, contacts: [{ profile: { name: "Tester" } }], messages: [message] } }] }],
  });
  const res = await fetch(`${APP}/api/webhook/whatsapp`, {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${sign("sha256", env.WHATSAPP_APP_SECRET, body)}` },
    body,
  });
  if (res.status !== 200) throw new Error(`webhook returned ${res.status}`);
  return (await log()).slice(before);
}

async function paystackWebhook(reference) {
  const body = JSON.stringify({ event: "charge.success", data: { reference } });
  const before = (await log()).length;
  const res = await fetch(`${APP}/api/webhook/paystack`, {
    method: "POST",
    headers: { "x-paystack-signature": sign("sha512", env.PAYSTACK_SECRET_KEY, body) },
    body,
  });
  if (res.status !== 200) throw new Error(`paystack webhook returned ${res.status}`);
  return (await log()).slice(before);
}

const dump = (sent) => JSON.stringify(sent.map((s) => s.message));
const rows = (sent) => sent.flatMap((s) => s.message.interactive?.action?.sections?.flatMap((x) => x.rows) ?? []);
const rowId = (sent, re) => rows(sent).find((r) => re.test(r.title))?.id;
let checks = 0;
function expect(sent, pattern, label) {
  checks++;
  const rejected = sent.filter((s) => s.errors.length);
  if (rejected.length) throw new Error(`${label}: WhatsApp rejected a message: ${rejected.map((r) => r.errors.join(", ")).join(" | ")}`);
  if (!pattern.test(dump(sent))) throw new Error(`${label}: expected ${pattern}, got ${dump(sent).slice(0, 900)}`);
  console.log(`  ok  ${label}`);
}

async function run() {
  start(["scripts/mocks/mock-whatsapp-graph.js"], { PORT: "4101", QUIET: "1" });
  start(["scripts/mocks/mock-paystack.js"], { PORT: "4102" });
  const migrate = spawnSync(process.execPath, ["--import", "tsx", "src/lib/db/migrate.ts"], { env, encoding: "utf8" });
  if (migrate.status !== 0) throw new Error(`migration failed:\n${migrate.stderr}`);
  const coupons = spawnSync(process.execPath, ["--import", "tsx", "scripts/create-launch-coupons.ts"], { env, encoding: "utf8" });
  const coupon = coupons.stdout.match(/LAUNCH-[0-9A-F]{8}/)?.[0];
  if (!coupon) throw new Error(`coupon script failed:\n${coupons.stderr}`);
  const app = start(["node_modules/next/dist/bin/next", "start", "-p", "3123"]);
  run.app = app;
  await Promise.all([waitFor(APP), waitFor(`${WA}/_log`), waitFor(PAY)]);

  const P = env.PLATFORM_PHONE_NUMBER_ID;
  const OP = env.OPERATOR_PHONE_NUMBER;
  const ADMIN = "2348011111111";
  const CUSTOMER = "2348022222222";

  console.log("Webhook security");
  const verify = await fetch(`${APP}/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=e2e_verify&hub.challenge=abc`);
  const unsigned = await fetch(`${APP}/api/webhook/whatsapp`, { method: "POST", body: "{}" });
  const confirmed = await fetch(`${APP}/order-confirmed`);
  if ((await verify.text()) !== "abc" || unsigned.status !== 401 || confirmed.status !== 200) throw new Error("webhook basics failed");

  console.log("Onboarding");
  expect(await send(P, ADMIN, "hi"), /start_signup/, "welcome");
  expect(await send(P, ADMIN, "start_signup"), /business name/, "asks name");
  let out = await send(P, ADMIN, "The Extraordinarily Long Fashion House of Lagos");
  expect(out, /biz_food.*biz_goods/, "business type options are shown");
  expect(await send(P, ADMIN, "nonsense"), /biz_food.*biz_goods/, "invalid input re-shows options");
  expect(await send(P, ADMIN, "biz_food"), /curr_NGN/, "currency options");
  expect(await send(P, ADMIN, "curr_NGN"), /phone number/, "asks WhatsApp number");
  expect(await send(P, ADMIN, "hi"), /valid phone number/, "greeting does not restart late sign-up");
  expect(await send(P, ADMIN, "+234 803 000 0000"), /referral code/, "asks referral");
  expect(await send(P, OP, "addaffiliate TUNDE Tunde Creator"), /Created affiliate/, "operator adds affiliate");
  expect(await send(P, ADMIN, "tunde"), /registered.*New vendor signup/, "registration completes");
  expect(await send(P, ADMIN, "hello"), /already registered/, "re-contact before linking");
  const slug = "the-extraordinarily-long-fashion-house-of-lagos";
  expect(await send(P, OP, "vendors"), new RegExp(slug), "operator lists vendors");
  expect(await send(P, OP, `link ${slug} vendor_id vendor_token`), /Linked.*is live/, "operator links number");
  expect(await send(P, OP, "affiliates"), /owed/, "affiliate ledger");
  expect(await send(P, OP, "payaffiliate TUNDE"), /Marked 1/, "affiliate paid");

  const V = "vendor_id";
  console.log("Goods vendor onboarding");
  const G = "2348033333333";
  await send(P, G, "hi");
  await send(P, G, "start_signup");
  await send(P, G, "Ada Styles");
  expect(await send(P, G, "biz_goods"), /curr_NGN/, "goods type accepted");
  await send(P, G, "curr_NGN");
  await send(P, G, "2348044444444");
  expect(await send(P, G, "skip"), /registered/, "goods vendor registered");
  await send(P, OP, "link ada-styles goods_id goods_token");

  console.log("Vendor admin: catalog");
  expect(await send(V, ADMIN, "menu"), /menu_items/, "admin menu");
  expect(await send(V, ADMIN, "menu_items"), /sample_menu/, "empty menu offers starter");
  await send(V, ADMIN, "sample_menu");
  out = await send(V, ADMIN, "confirm_sample_yes");
  expect(out, /page_1/, "starter menu added, list paginated");
  expect(await send(V, ADMIN, "page_1"), /item_/, "second page of items");
  expect(await send(V, ADMIN, "catalogue"), /Full catalogue/, "full catalogue");
  await send(V, ADMIN, "add_item");
  await send(V, ADMIN, "Zobo Special");
  await send(V, ADMIN, "cat_Drink");
  expect(await send(V, ADMIN, "1,500"), /code/, "price with thousands separator");
  await send(V, ADMIN, "auto");
  expect(await send(V, ADMIN, "skip"), /Added .{0,6}Zobo Special.{0,12}₦1,500/, "item added at correct price");

  console.log("Vendor admin: FAQ, settings, billing");
  await send(V, ADMIN, "faqs");
  await send(V, ADMIN, "add_faq");
  await send(V, ADMIN, "What are your opening hours?");
  await send(V, ADMIN, "9am to 9pm daily. ".repeat(80));
  out = await send(V, ADMIN, "hours, open");
  expect(out, /Added FAQ/, "FAQ added");
  expect(await send(V, ADMIN, rowId(out, /What are/)), /delete_faq/, "long FAQ detail");
  await send(V, ADMIN, "back");
  expect(await send(V, ADMIN, "settings"), /set_bank/, "settings from FAQ list");
  expect(await send(V, ADMIN, "set_bank"), /bank_other/, "bank list is shown");
  await send(V, ADMIN, "bank_058");
  expect(await send(V, ADMIN, "0123456789"), /confirm_bank_yes/, "account resolved");
  expect(await send(V, ADMIN, "confirm_bank_yes"), /Payout account set/, "subaccount created");
  await send(V, ADMIN, "toggle_delivery");
  expect(await send(V, ADMIN, "100,000"), /Delivery turned on/, "delivery fee set");
  await send(V, ADMIN, "set_currency");
  expect(await send(V, ADMIN, "curr_NGN"), /Currency set/, "currency change");
  await send(V, ADMIN, "set_greeting");
  expect(await send(V, ADMIN, "default"), /default greeting/, "greeting reset");
  expect(await send(V, ADMIN, "billing"), /sub_monthly/, "billing menu");
  out = await send(V, ADMIN, "sub_monthly");
  expect(out, /fake-checkout/, "subscription payment link");
  const subReference = dump(out).match(/fake-checkout\/(sub_[\w]+)/)[1];
  expect(await paystackWebhook(subReference), /subscription is now active/, "subscription activated");
  checks++;
  if ((await paystackWebhook(subReference)).length !== 0) throw new Error("duplicate subscription webhook was processed twice");
  console.log("Pay any amount");
  await send(V, ADMIN, "menu");
  expect(await send(V, ADMIN, "billing"), /Daily — ₦1,000.*Monthly — ₦20,000.*sub_topup/, "new prices and pay-any-amount");
  await send(V, ADMIN, "sub_topup");
  expect(await send(V, ADMIN, "500"), /at least/, "below one day refused");
  out = await send(V, ADMIN, "5,500");
  expect(out, /fake-checkout/, "top-up link");
  const topUp = dump(out).match(/fake-checkout\/(sub_[\w]+)/)[1];
  expect(await paystackWebhook(topUp), /5 days added, ₦500 kept as credit/, "5,500 buys 5 days with credit");
  checks++;
  if ((await paystackWebhook(topUp)).length !== 0) throw new Error("duplicate top-up applied twice");
  await send(V, ADMIN, "menu");
  expect(await send(V, ADMIN, "billing"), /₦500 credit/, "credit shown");
  await send(V, ADMIN, "sub_topup");
  out = await send(V, ADMIN, "1500");
  expect(await paystackWebhook(dump(out).match(/fake-checkout\/(sub_[\w]+)/)[1]), /2 days added\)/, "credit is used up next time");

  await send(V, ADMIN, "menu");
  await send(V, ADMIN, "billing");
  await send(V, ADMIN, "coupon");
  expect(await send(V, ADMIN, coupon), /Coupon applied/, "coupon redeemed");

  console.log("Customer ordering");
  expect(await send(V, CUSTOMER, "hi"), /by_code/, "customer main menu");
  out = await send(V, CUSTOMER, "order");
  expect(out, /cat_Shawarma/, "categories");
  out = await send(V, CUSTOMER, "cat_Shawarma");
  expect(out, /item_/, "items");
  expect(await send(V, CUSTOMER, rows(out)[0].id), /qty_1/, "quantity prompt");
  expect(await send(V, CUSTOMER, "2"), /checkout/, "cart review");
  expect(await send(V, CUSTOMER, "checkout"), /fulfill_delivery/, "pickup or delivery");
  await send(V, CUSTOMER, "fulfill_delivery");
  out = await send(V, CUSTOMER, "12 Allen Avenue, Ikeja");
  expect(out, /fake-checkout/, "payment link");
  const reference = dump(out).match(/fake-checkout\/(order_[\w]+)/)[1];
  expect(await paystackWebhook(reference), /Payment received.*New paid order/, "payment confirmed to both sides");
  checks++;
  if ((await paystackWebhook(reference)).length !== 0) throw new Error("duplicate order webhook notified twice");
  expect(await send(V, CUSTOMER, "track"), /confirmed/, "track order");

  console.log("Order fulfilment");
  await send(V, ADMIN, "menu");
  out = await send(V, ADMIN, "orders");
  expect(out, /order_/, "active orders");
  expect(await send(V, ADMIN, rows(out)[0].id), /advance/, "order detail");
  expect(await send(V, ADMIN, "advance"), /being prepared/, "preparing");
  expect(await send(V, ADMIN, "advance"), /on its way/, "ready");
  expect(await send(V, ADMIN, "advance"), /marked complete/, "completed");

  console.log("Ordered item cannot break deletion");
  await send(V, ADMIN, "menu");
  out = await send(V, ADMIN, "menu_items");
  // The ordered shawarma is the first one created by the starter menu.
  let target = rowId(out, /^Beef Shawarma/);
  for (let page = 1; !target && page < 3; page++) target = rowId(await send(V, ADMIN, `page_${page}`), /^Beef Shawarma/);
  if (target) {
    await send(V, ADMIN, target);
    expect(await send(V, ADMIN, "delete_item"), /hidden from customers|Deleted/, "delete item");
  }

  console.log("Order by code, FAQ, handoff, cancel");
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "by_code");
  expect(await send(V, CUSTOMER, "zobo"), /qty_1/, "order by code");
  await send(V, CUSTOMER, "qty_1");
  await send(V, CUSTOMER, "checkout");
  out = await send(V, CUSTOMER, "fulfill_pickup");
  const cancelled = dump(out).match(/fake-checkout\/(order_[\w]+)/)[1];
  expect(await send(V, CUSTOMER, "cancel"), /cancelled/, "cancel unpaid order");
  expect(await paystackWebhook(cancelled), /was cancelled, but a payment/, "late payment is flagged");
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "faq");
  expect(await send(V, CUSTOMER, "when do you open"), /9am to 9pm/, "FAQ answer");
  expect(await send(V, CUSTOMER, "human"), /asking to talk/, "handoff reaches vendor");

  console.log("Goods vendor catalog with many variants and categories");
  const GV = "goods_id";
  await send(GV, G, "menu");
  await send(GV, G, "menu_items");
  await send(GV, G, "add_item");
  await send(GV, G, "Premium Embroidered Agbada Set");
  await send(GV, G, "Traditional Menswear And Accessories");
  await send(GV, G, "variants_yes");
  for (let i = 1; i <= 12; i++) await send(GV, G, `Extra Large Royal Blue Number ${i}, 45000, 3`);
  await send(GV, G, "done");
  expect(await send(GV, G, "skip"), /Codes assigned/, "12 variants added");
  await send(GV, CUSTOMER, "hi");
  out = await send(GV, CUSTOMER, "order");
  expect(out, /cat_Traditional/, "long category name");
  out = await send(GV, CUSTOMER, rows(out)[0].id);
  out = await send(GV, CUSTOMER, rows(out)[0].id);
  expect(out, /page_1/, "variants paginated");
  out = await send(GV, CUSTOMER, "page_1");
  expect(await send(GV, CUSTOMER, rows(out)[0].id), /qty_1/, "variant from page 2");
  await send(GV, CUSTOMER, "qty_1");
  expect(await send(GV, CUSTOMER, "checkout"), /finished setting up payments/, "unready vendor blocks checkout");

  console.log("Rider dispatch");
  const R1 = "2348055555555";
  const R2 = "2348066666666";
  expect(await send(P, OP, `addrider ${R1} Musa Bello`), /Added rider/, "operator adds rider");
  await send(P, OP, `addrider ${R2} Emeka`);
  expect(await send(P, OP, "addrider 08055555555 Local"), /country code/, "local-format rider number refused");

  // A fresh delivery order, with the drop-off shared as a location pin.
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "by_code");
  await send(V, CUSTOMER, "zobo");
  await send(V, CUSTOMER, "qty_1");
  await send(V, CUSTOMER, "checkout");
  await send(V, CUSTOMER, "fulfill_delivery");
  out = await send(V, CUSTOMER, { lat: 6.6018, lng: 3.3515 });
  expect(out, /maps\.google\.com\/\?q=6\.6018,3\.3515/, "location pin accepted as drop-off");
  await paystackWebhook(dump(out).match(/fake-checkout\/(order_[\w]+)/)[1]);

  await send(V, ADMIN, "menu");
  out = await send(V, ADMIN, "orders");
  const orderRow = rows(out)[0].id;
  expect(await send(V, ADMIN, orderRow), /request_rider/, "order offers a rider request");
  expect(await send(V, ADMIN, "request_rider"), /Pickup address/, "pickup address required first");
  await send(V, ADMIN, "menu");
  await send(V, ADMIN, "settings");
  await send(V, ADMIN, "set_pickup");
  expect(await send(V, ADMIN, "5 Awolowo Road, opposite the filling station"), /Pickup address saved/, "pickup saved");
  await send(V, ADMIN, "menu");
  await send(V, ADMIN, "orders");
  await send(V, ADMIN, orderRow);
  expect(await send(V, ADMIN, "request_rider"), /No riders are free/, "no riders online yet");

  out = await send(P, R1, "online");
  expect(out, /Awolowo Road.*maps\.google\.com.*job_accept_/, "rider coming online sees the waiting job");
  const accept = dump(out).match(/job_accept_\d+/)[0];
  expect(await send(P, R2, "online"), /job_accept_/, "second rider sees it too");
  expect(await send(V, ADMIN, "request_rider"), /Sent order .* 2 riders/, "offer broadcast");
  out = await send(P, R1, accept);
  expect(out, new RegExp(`${CUSTOMER}.*job_picked_.*accepted order.*rider has been assigned`), "accept tells rider, vendor, customer");
  expect(await send(P, R2, accept), /already took/, "second accept loses");
  expect(await send(V, ADMIN, "request_rider"), /already has/, "no double dispatch");

  expect(await send(P, R1, "release"), /can no longer take it.*Released.*job_accept_/, "release re-offers");
  expect(await send(P, R2, accept), /job_picked_/, "other rider takes over");
  const picked = accept.replace("accept", "picked");
  const delivered = accept.replace("accept", "delivered");
  expect(await send(P, R1, picked), /doesn't apply/, "only the assigned rider can progress it");
  expect(await send(P, R2, delivered), /doesn't apply/, "cannot deliver before pickup");
  expect(await send(P, R2, picked), /job_delivered_.*on its way/, "picked up");
  expect(await send(P, R2, "release"), /already picked/, "no release after pickup");
  expect(await send(P, R2, delivered), /delivered. Thank you.*has been delivered/, "delivered");
  expect(await send(V, ADMIN, orderRow), /completed/, "delivery completed the order");
  expect(await send(P, OP, "riders"), /Musa Bello.*Emeka/, "rider list");
  expect(await send(P, OP, `removerider ${R2}`), /Removed/, "rider removed");
  expect(await send(P, R2, "online"), /Welcome to OGA MAZI/, "removed rider is no longer treated as one");

  console.log("Distance pricing");
  await send(V, ADMIN, "menu");
  await send(V, ADMIN, "settings");
  expect(await send(V, ADMIN, "set_distance"), /location pin/, "typed pickup is not enough for distance pricing");
  await send(V, ADMIN, "set_pickup");
  await send(V, ADMIN, { lat: 6.6, lng: 3.35 });
  await send(V, ADMIN, "set_distance");
  expect(await send(V, ADMIN, "1,000 200"), /two amounts/, "bad rates refused");
  expect(await send(V, ADMIN, "default"), /₦500 \+ ₦150 per km/, "default rates saved");

  const toAddress = async () => {
    await send(V, CUSTOMER, "menu");
    await send(V, CUSTOMER, "by_code");
    await send(V, CUSTOMER, "zobo");
    await send(V, CUSTOMER, "qty_1");
    await send(V, CUSTOMER, "checkout");
    return send(V, CUSTOMER, "fulfill_delivery");
  };
  expect(await toAddress(), /location pin.*₦100,000/, "customer is asked for a pin");
  expect(await send(V, CUSTOMER, { lat: 9.07, lng: 7.4 }), /about \d{3}(\.\d)? km.*fake-checkout/, "long distance is priced, not refused");
  await send(V, CUSTOMER, "cancel");
  await toAddress();
  // 0.045 degrees north is 5.0 km, so 6.5 km by road: 500 + 150 x 6.5 = 1,475, rounded up to 1,480.
  out = await send(V, CUSTOMER, { lat: 6.645, lng: 3.35 });
  expect(out, /about 6\.5 km\): ₦1,480/, "fee calculated by distance");
  await send(V, CUSTOMER, "cancel");
  await toAddress();
  out = await send(V, CUSTOMER, "7 Typed Street https://maps.google.com/?q=6.6,3.35");
  expect(out, /Delivery fee: ₦100,000/, "typed address pays the flat fee");
  await send(V, CUSTOMER, "cancel");

  console.log("Reports and stock");
  expect(await send(V, ADMIN, "menu"), /reports/, "admin menu has reports");
  expect(await send(V, ADMIN, "reports"), /rep_today.*rep_stock/, "reports menu");
  for (const id of ["rep_today", "rep_week", "rep_month"]) {
    expect(await send(V, ADMIN, id), /Paid orders: [1-9].*Total received/, `sales summary ${id}`);
  }
  expect(await send(V, ADMIN, "rep_best"), /Best sellers.*sold/, "best sellers");
  out = await send(V, ADMIN, "rep_completed");
  expect(out, /hist_/, "completed history");
  expect(await send(V, ADMIN, rows(out)[0].id), /Order #\d+ — completed/, "past order detail");
  expect(await send(V, ADMIN, "rep_cancelled"), /hist_/, "cancelled history");

  out = await send(V, ADMIN, "rep_stock");
  let zobo = rowId(out, /^Zobo/);
  for (let page = 1; !zobo && page < 4; page++) zobo = rowId((out = await send(V, ADMIN, `page_${page}`)), /^Zobo/);
  expect(await send(V, ADMIN, zobo), /Not tracked/, "stock prompt");
  expect(await send(V, ADMIN, "lots"), /whole number/, "bad stock refused");
  expect(await send(V, ADMIN, "5"), /5 left/, "stock set");

  const buy = async (quantity) => {
    await send(V, CUSTOMER, "menu");
    await send(V, CUSTOMER, "by_code");
    await send(V, CUSTOMER, "zobo");
    return send(V, CUSTOMER, quantity);
  };
  const pay = async () => {
    await send(V, CUSTOMER, "checkout");
    const link = await send(V, CUSTOMER, "fulfill_pickup");
    return paystackWebhook(dump(link).match(/fake-checkout\/(order_[\w]+)/)[1]);
  };
  expect(await buy("9"), /only 5 left/, "cannot order more than stock");
  await send(V, CUSTOMER, "2");
  expect(await pay(), /running low: 3 left/, "stock deducted on payment");
  await buy("3");
  expect(await pay(), /sold out/, "vendor told when sold out");
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "by_code");
  expect(await send(V, CUSTOMER, "zobo"), /No item found/, "sold-out item can't be ordered");

  console.log("Item photos");
  await send(V, ADMIN, "menu");
  await send(V, ADMIN, "menu_items");
  await send(V, ADMIN, "add_item");
  await send(V, ADMIN, "Puff Puff");
  await send(V, ADMIN, "cat_Pastry");
  await send(V, ADMIN, "500");
  await send(V, ADMIN, "PUFF");
  expect(await send(V, ADMIN, "skip"), /Send a photo/, "photo requested for a new item");
  expect(await send(V, ADMIN, "what"), /or type .{0,3}skip/, "reminded to send a photo");
  expect(await send(V, ADMIN, { photo: "media_1" }), /Photo saved/, "photo saved");
  const photo = /"header":\{"type":"image","image":\{"link":"https:\/\/store\.public\.blob[^"]+\.jpg/;
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "by_code");
  expect(await send(V, CUSTOMER, "puff"), photo, "customer sees the photo with the quantity buttons");
  await send(V, ADMIN, "menu");
  out = await send(V, ADMIN, "menu_items");
  let puff = rowId(out, /^Puff Puff/);
  for (let page = 1; !puff && page < 4; page++) puff = rowId(await send(V, ADMIN, `page_${page}`), /^Puff Puff/);
  expect(await send(V, ADMIN, puff), /remove photo/, "item detail shows the photo");
  expect(await send(V, ADMIN, { photo: "media_2" }), /Photo saved/, "photo replaced");
  expect(await send(V, ADMIN, "remove photo"), /No photo yet/, "photo removed");
  await send(V, CUSTOMER, "menu");
  await send(V, CUSTOMER, "by_code");
  checks++;
  if (photo.test(dump(await send(V, CUSTOMER, "puff")))) throw new Error("removed photo still shown");

  console.log("Reliability");
  await send(V, CUSTOMER, "menu", { id: "wamid.dup" });
  checks++;
  if ((await send(V, CUSTOMER, "menu", { id: "wamid.dup" })).length !== 0) throw new Error("duplicate message processed twice");
  const rejected = (await log()).filter((e) => e.errors.length);
  if (rejected.length) throw new Error(`${rejected.length} outbound messages violated WhatsApp limits`);
  if (/Failed to process WhatsApp message/.test(app.output)) throw new Error("server logged processing errors");

  console.log(`\nAll ${checks} checks passed; ${(await log()).length} outbound messages, none rejected.`);
}

try {
  await run();
} catch (err) {
  console.error("\nFAILED:", err.message);
  console.error(run.app?.output.slice(-3000) ?? "");
  process.exitCode = 1;
} finally {
  for (const child of children) child.kill();
}
