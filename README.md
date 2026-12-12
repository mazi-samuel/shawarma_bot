# OGA MAZI Customer Order Automated System

A multi-tenant WhatsApp ordering bot platform for **any** vendor — food/restaurant or
clothes/everyday goods, picked at registration (`vendors.businessType`, see
`src/lib/db/schema.ts`) — not just shawarma. **Everything happens inside WhatsApp** — there is no
website, no dashboard, no login form, for either customers or vendors. Registering a business,
managing its catalog/FAQs, and updating order status are all done by chatting with the bot, the
same way ordering is.

- **Catalog**: a generic products + variants model (`src/lib/db/schema.ts` `products`/
  `productVariants`) — a food item is a product with exactly one variant; a clothing item can have
  many (size/color/etc.), each with its own price, stock, and a short code — vendor-typed or
  auto-generated from the name + variant (e.g. "TSHIRT-MED-BLUE", see `menu-flow.ts generateSku`),
  scoped per vendor. A customer can type that code directly to order without browsing — handy since
  the bot can't show photos, so a vendor posts pictures elsewhere (Status, a physical tag) labeled
  with the code. Vendors see every item + code at once via Menu/Catalog → "Full catalogue". Food
  vendors also get a one-tap 14-item starter menu (`src/lib/bot/menu-flow.ts` `SAMPLE_MENU_TEMPLATE`).
- **WhatsApp**: Meta WhatsApp Cloud API (official), one shared platform Meta App
- **Payments**: Paystack — one **platform** Paystack account (`PAYSTACK_SECRET_KEY`); each vendor is
  a Paystack **subaccount** under it (see `src/lib/paystack/client.ts` `createSubaccount`), so orders
  settle straight to the vendor's own bank account without the vendor ever creating a Paystack login
  — they just give their bank + account number in chat, confirmed by name lookup before it's saved.
- **Platform revenue**: a flat subscription per vendor (daily/monthly/yearly, see
  `src/lib/billing/subscription.ts`), not a cut of vendor sales — `percentage_charge` on every
  subaccount is 0. Paystack's own processing fee is passed on to the customer at checkout (see
  `src/lib/paystack/fees.ts`), not eaten by the vendor or the platform.
- **Stack**: Next.js (App Router, TypeScript) + Drizzle ORM + Postgres, deployed on Vercel — but
  the web server here only ever answers two webhook URLs and a placeholder "/". There's nothing to
  click.

## The three phone numbers involved

1. **The platform's own WhatsApp number** — handles new-vendor registration and the operator's
   linking commands. This is the one number the platform operator sets up themselves.
2. **Each vendor's own WhatsApp number** — once linked, this is what the vendor gives to their
   customers. Customers message it to order; the vendor's own registered phone messages the *same*
   number to manage it.
3. **The operator's personal phone** — not a WhatsApp Business number, just whoever runs the
   platform's own regular number, recognized by an env var.

There are no passwords anywhere in this system. A vendor's admin identity **is** their registered
phone number (`vendors.adminPhone`): any message sent to their live WhatsApp number from that exact
phone is treated as an admin command instead of a customer order (see
`src/lib/bot/state-machine.ts`, the `phone === vendor.adminPhone` check at the top of
`handleIncomingMessage`). That phone can never place a customer order on its own vendor — a known,
intentional tradeoff (test ordering needs a second phone/number).

## How it works end to end

1. A prospective vendor messages the **platform's** WhatsApp number. The bot asks for their
   business name, **business type** (Food & Restaurant, or Clothes & Everyday Items — this decides
   how their catalog works), currency, and the phone number they want customers to message —
   entirely by chatting — and creates a vendor record. No WhatsApp number is linked yet.
2. **The one unavoidable manual step**: WhatsApp/Meta has no message-based API for provisioning a
   new phone number — every WhatsApp bot platform (Twilio, 360dialog, Wati, this one) requires a
   human to add the number in Meta's own developer console. The platform operator gets notified
   automatically (also over WhatsApp) with the exact command to run once they've done that:
   ```
   link <slug> <phone_number_id> <token>
   ```
   Sent from the operator's own phone to the platform number. That's it — one command, and the
   vendor's number goes live. The vendor is notified automatically, from their own new number.
3. From then on, the vendor manages everything by messaging their own number (the one their
   customers now use) — type `menu` to get the admin menu: **Orders** (view + advance status),
   **Menu/Catalog** (add/hide/delete products via a short guided chat — goods vendors are asked
   per item whether it has variants, and enter each one as `label, price, stock`), **FAQs**
   (add/delete), **Settings** (payout bank, greeting message, currency), **Billing** (subscription).
4. Customers message that same number and see the ordinary ordering flow: category → item → (if it
   has more than one variant) pick an option → quantity → cart review → checkout (subtotal +
   Paystack's fee, itemized) → Paystack payment link → paid → status updates as the vendor advances
   the order through their own chat.
5. The platform's single Paystack webhook (`/api/webhook/paystack`) confirms every payment —
   vendor orders (split straight to that vendor's subaccount) and platform subscription payments
   alike, distinguished by transaction metadata — and pings the customer and vendor's admin phone.

## Rider dispatch

Riders chat with the **platform** number. The operator manages them with `addrider <number> <name>`,
`riders` and `removerider <number>`. A rider sends `online` / `offline` / `jobs` / `release`.

A vendor sets Settings → Pickup address. When a paid order alert arrives, the vendor taps **Start
preparing**, which tells the customer and, for a delivery, calls a rider automatically (the
**Request rider** button is still there as a fallback). Free riders get the pickup, drop-off and
fee; the first to accept gets the contact numbers and taps **I've arrived**, **Picked up** and
**Delivered**. Each step updates the order and messages the vendor and customer. The vendor pays the
rider (the delivery fee settles to the vendor).

Rider sign-up (`src/lib/bot/rider-signup.ts`): anyone who messages the platform number can tap **I'm a rider**
(or type `rider`). They agree to the privacy terms, then give their name, NIN, address, areas, vehicle, plate and a
guarantor's name and phone, and confirm. The operator gets the summary with **Approve** / **Reject** buttons
(`rider_ok_N` / `rider_no_N`; the NIN is masked there, and `application N` shows it in full). Commands: `applications`,
`application N`. Approval calls `addRider`; rejection deletes the NIN, address and guarantor. The NIN is AES-256-GCM
encrypted (`src/lib/crypto.ts`) the moment it arrives, so it is never readable in conversation state or the database;
a keyed fingerprint stops one NIN being used twice. **Needs `DATA_ENCRYPTION_KEY`** (generate with
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`); without it sign-up stays closed.
Lose the key and stored NINs can't be read, so keep a copy in a password manager. Needs migration `0012_rider_applications`.
The NIN is not checked against NIMC; the operator verifies it by hand.

Rider balance (`src/lib/billing/rider-wallet.ts`): riders prepay credit and the platform takes
`RIDER_COMMISSION_PERCENT` (default 16) of each delivery fee when they tap **Delivered**. The vendor still pays
the rider the full fee directly, so no delivery money passes through the platform. A rider is only offered
(and can only accept) deliveries whose fee their balance covers. Rider commands: `balance`, `topup <amount>`
(₦500–₦50,000, paid through Paystack). Operator: `creditrider <number> <amount>` (a minus takes money off).
Every change is a row in `rider_transactions`, unique per payment reference and per delivery, so a repeated
webhook or a double tap can't count twice. Needs migration `0011_rider_wallet`.

Order progress (`src/lib/bot/order-progress.ts`): the alert's buttons (`ord_prep_N`, `ord_ready_N`,
`ord_done_N`) work from any menu. **Ready** tells the customer (a pickup customer also gets the
shop address and map pin; a delivery customer is told whether a rider is on the way) and tells a
waiting rider. Taps are conditional on the previous status, so a double tap never messages twice.

Reminders (`src/lib/bot/nudges.ts`): `GET /api/cron/nudges` with `Authorization: Bearer $CRON_SECRET`
reminds a vendor once about an order that is unstarted (10 min), late (5 min past its time) or has no
rider (5 min). The route stays closed until `CRON_SECRET` is set, and something must call it every few
minutes: Vercel Cron on a paid plan (Hobby only allows daily), or any free pinger that can send the
header. Thresholds can be changed with `NUDGE_PAID_MIN`, `NUDGE_LATE_MIN` and `NUDGE_NORIDER_MIN`.

Delivery fees: a flat fee, or (Settings → Distance pricing) base + rate per km, each vendor's own.
Distance is the straight line between the pickup and drop-off pins plus 30%, with no distance limit
(`src/lib/bot/delivery.ts`); a typed address pays the flat fee.

Subscription: ₦1,000 daily, ₦20,000 monthly, ₦100,000 yearly, or any amount from ₦1,000 at ₦1,000
per day, with the remainder kept as credit. Offers only reach riders heard from
in the last 23 hours, because of WhatsApp's 24-hour messaging window. Code: `src/lib/bot/dispatch.ts`.

## Reports and stock

The vendor's admin menu has **Reports**: sales today / 7 days / this month, completed and cancelled
orders, best sellers and stock. Stock is optional per item; a tracked count goes down when an order
is paid and the item is hidden at zero. Code: `src/lib/bot/reports.ts`.

## Item photos

A vendor sends a photo when adding an item (or from the item's screen); customers see it above the
quantity buttons. Files go to **Vercel Blob**: create a *public* Blob store in the Vercel project and
connect it, which sets the credentials. Without one, the bot simply doesn't ask for photos.
Code: `src/lib/bot/photos.ts`.

## Brand and website design

The full brand identity (strategy, logo rules, voice, colour, type, applications) is in [docs/brand-guidelines.md](docs/brand-guidelines.md). The design tokens live in `src/app/globals.css`; the logo components are in `src/app/_brand/`. Change the guidelines and the tokens together.

## Multi-tenancy & security model

- **One shared Meta App for the whole platform.** `WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN`
  are platform env vars; every vendor's (and the platform's own) number lives under this one app.
  Routing an inbound message to the right handler happens per-message via the `phone_number_id`
  Meta includes in every webhook payload.
- **One platform Paystack account, one subaccount per vendor.** The vendor never creates their own
  Paystack login — they give their bank + account number in chat (confirmed by name lookup first),
  and the platform creates a Paystack subaccount for them via API
  (`src/lib/paystack/client.ts` `createSubaccount`) with `percentage_charge: 0`, so 100% of every
  order settles straight to their own bank account. This is why the Paystack webhook is a single
  shared endpoint (`/api/webhook/paystack`) rather than per-vendor. Platform revenue comes from a
  separate flat subscription (`src/lib/billing/subscription.ts`), not a cut of vendor sales.
- **Every table is vendor-scoped** (`products`, `productVariants`, `customers`, `orders`,
  `conversation_state`, `faqs`), and admin actions are only ever executed against the vendor tied to the `phone_number_id`
  the message arrived on — verified in testing that one vendor's admin phone gets the ordinary
  *customer* flow when messaging a different vendor's number, never admin access (see below).

## One-time setup for going to production

### 1. Database
Vercel Postgres or Neon — copy the connection string into `DATABASE_URL`.

### 1b. Platform Paystack account (one-time)
Sign up at [paystack.com](https://paystack.com), then **Settings → API Keys & Webhooks** → copy the
secret key into `PAYSTACK_SECRET_KEY`. Set this account's webhook URL to
`https://<your-deployment>/api/webhook/paystack`. This one account handles every vendor's order
payments (split to their subaccount) and all subscription revenue — vendors never sign up for
Paystack themselves.

### 2. Platform Meta App + platform number (one-time)
1. Create a Meta App at [developers.facebook.com](https://developers.facebook.com/) → **My Apps →
   Create App → Business** type, add the **WhatsApp** product.
2. Under **App Settings → Basic**, copy the **App Secret** into `WHATSAPP_APP_SECRET`. Pick any
   random string for `WHATSAPP_VERIFY_TOKEN`.
3. Deploy this app so you have a public URL, then under **WhatsApp → Configuration → Webhook**,
   set the callback URL to `https://<your-deployment>/api/webhook/whatsapp`, verify token to your
   `WHATSAPP_VERIFY_TOKEN`, and subscribe to the **messages** field.
4. Under **WhatsApp → API Setup**, add a phone number for the platform itself (this is the number
   prospective vendors will message to register) — set `PLATFORM_PHONE_NUMBER_ID` and
   `PLATFORM_WHATSAPP_TOKEN` (use a permanent System User token for production).
5. Set `OPERATOR_PHONE_NUMBER` to your own WhatsApp number (digits only, no `+`).
6. Complete Meta Business verification to lift the 5-test-recipient cap.

### 3. Per-vendor setup (repeat for each new vendor — no code changes needed)
1. Vendor messages the platform number and registers (business name, currency).
2. You get notified automatically with the exact `link` command to send once you've added their
   number to the Meta App (**WhatsApp → API Setup → Add phone number**).
3. Send that command from your own phone to the platform number. Done — the vendor is live.
4. Vendor sets their payout bank from their admin **Settings** menu (bank + account number, no
   Paystack signup needed) and activates their subscription (or redeems a coupon) from **Billing**.

## Local development

```bash
npm install

docker run -d --name shawarma-postgres -e POSTGRES_PASSWORD=shawarma \
  -e POSTGRES_DB=shawarma_bot -p 5433:5432 postgres:16-alpine

cp .env.example .env.local
npm run db:generate
npm run db:migrate
npm run db:seed     # creates the demo-shawarma vendor + starter menu/FAQs
npm run dev
```

### Testing without real WhatsApp/Paystack accounts

Two mock servers stand in for Meta/Paystack, verified against a real local Postgres:

```bash
npm run mock:whatsapp   # logs every outbound WhatsApp message, port 4001
npm run mock:paystack   # fakes /bank, /bank/resolve, /subaccount, /transaction/initialize+verify, port 4002
```

Uncomment `WHATSAPP_GRAPH_BASE_URL`/`PAYSTACK_BASE_URL` in `.env.local`, restart `npm run dev`,
then drive the whole system with the included simulator — it signs requests exactly like Meta does:

```bash
export WHATSAPP_APP_SECRET=demo_app_secret_not_real

# Register a new vendor from scratch, purely over WhatsApp:
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "hi"
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "start_signup"
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "My Business Name"
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "biz_food"   # or biz_goods
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "curr_NGN"
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348055555555 "2348055555555"

# As the operator, list vendors and link the new one (use real values from Meta in production):
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348099999999 "vendors"
./scripts/simulate-whatsapp-message.sh 000000000000platform 2348099999999 "link my-business-name 111111111111demo demo-token"

# As the vendor's own admin phone, message their now-live number:
./scripts/simulate-whatsapp-message.sh 111111111111demo 2348055555555 "menu"

# As a customer, message the same number:
./scripts/simulate-whatsapp-message.sh 111111111111demo 2348066666666 "hi"
```

First argument is always the `phone_number_id` being messaged (this is what routes to the right
vendor, or to the platform flow); second is the sender's phone; third is what they typed or an
interactive reply id (`order`, `cat_shawarma`, `item_1`, `qty_2`, `checkout`, `menu_items`,
`add_item`, `orders`, `faqs`, `settings`, etc. — see `src/lib/bot/admin-flow.ts` and
`state-machine.ts` for the full id vocabulary). Give each call a distinct `[message_id]` 4th
argument if you're scripting a fast sequence — message IDs are deduplicated exactly like Meta's
real at-least-once delivery, so reusing one gets silently ignored.

For the demo vendor (seeded by `npm run db:seed`): `phone_number_id` is `000000000000demo`,
`adminPhone` is `VENDOR_PHONE_NUMBER` from `.env.local` (defaults to `2348000000001`).

### What's been verified (against a real local Postgres + mocks, not just typechecked)

- **Full vendor lifecycle purely over WhatsApp**: registration (business name → currency →
  account created) → operator notified automatically with the exact link command → operator links
  it → vendor notified from their own new number → vendor sets their payout bank via chat (bank
  pick → account number → name-match confirmation → subaccount created) → adds a menu item via a
  guided chat flow → adds an FAQ via chat.
- **Full order lifecycle** through that same freshly-registered vendor: a different phone orders
  the item the admin just added, checks out, pays (simulated Paystack webhook), vendor advances
  paid → preparing → ready from their own chat, customer gets the right message at every step.
- **Admin identity isolation**: the demo vendor's admin phone messaging a *different* vendor's
  number gets the ordinary customer flow, not admin access — confirmed directly, not assumed.
- Re-registering before being linked returns a status message instead of restarting the wizard.
- WhatsApp webhook signature rejection, GET verify handshake, and message-id deduplication.
- A concurrency caveat found and consciously left as-is (see Known limitations) rather than a
  logic bug — see the note below.

**Not verified — needs real accounts**: an actual message delivered to a real phone, and an actual
Paystack charge processed by Paystack's real servers. The mocks prove the integration code is
correct (right endpoints, right payload shapes, right signature schemes) but can't prove Meta's or
Paystack's production systems behave identically.

### End-to-end test

`scripts/e2e.mjs` drives the real built app against a local Postgres and the two mocks: onboarding,
linking, catalog, settings, billing, ordering, payment webhooks and fulfilment. The WhatsApp mock
rejects any message that breaks a Cloud API limit (e.g. list row titles over 24 characters, more
than 10 rows), which Meta would silently drop for the user.

```bash
# E2E_DATABASE_URL must point at an EMPTY database on localhost
export E2E_DATABASE_URL=postgres://postgres:shawarma@localhost:5433/e2e
DATABASE_URL=$E2E_DATABASE_URL npm run build && npm run test:e2e
```

## Deploying

```bash
vercel deploy
```

Set every var from `.env.example` in the Vercel project settings, then run the DB migration
against production (`DATABASE_URL` pointed at prod, `npm run db:migrate`). Do **not** set
`WHATSAPP_GRAPH_BASE_URL` or `PAYSTACK_BASE_URL` in production — those exist purely for local mock
testing.

## Project structure

```
src/
  app/
    api/webhook/whatsapp/route.ts   Shared webhook — routes by phone_number_id to either the
                                     platform flow or a vendor's flow
    api/webhook/paystack/route.ts   ONE Paystack webhook for every vendor order + subscription
                                     payment, routed internally by transaction metadata
    page.tsx                        Static placeholder — not a functional UI
  lib/
    db/schema.ts              vendors (adminPhone-based identity) + everything vendor-scoped
    vendor/vendor.ts          Vendor lookup/creation, WhatsApp linking, subaccount linking
    billing/subscription.ts   Flat subscription plans, coupon redemption, expiry checks
    bot/conversation.ts       Shared conversation-state helpers (used by both flows below)
    bot/state-machine.ts      Customer ordering flow; routes to admin-flow.ts by adminPhone match
    bot/admin-flow.ts         Vendor admin flow: orders, menu, FAQs, payout bank, billing — all via chat
    bot/platform.ts           Vendor registration + operator "link"/"vendors" commands
    bot/menu-flow.ts          Catalog: products/variants CRUD, starter menu, SKU generation
    bot/faq.ts, messages.ts, notify.ts
    whatsapp/client.ts        Send text/list/button messages (creds passed per-call)
    whatsapp/webhook-handler.ts   Parse + verify inbound payloads, extract phone_number_id
    paystack/client.ts        Init/verify transactions, bank list/resolve, subaccount creation —
                               all against the platform's own PAYSTACK_SECRET_KEY
    paystack/fees.ts          Passes Paystack's processing fee on to the customer at checkout
scripts/
  simulate-whatsapp-message.sh      Sends a correctly-signed fake webhook message
  mocks/mock-whatsapp-graph.js      Fake Graph API — logs outbound messages
  mocks/mock-paystack.js            Fake Paystack — banks, subaccounts, initialize/verify
  create-launch-coupons.ts          Creates single-use launch coupon codes (npm run db:coupons)
seed/menu-seed.ts             Creates the demo-shawarma vendor + starter menu/FAQs
```

## Known limitations / not built yet

- **Concurrency**: two messages from the same phone number arriving within milliseconds of each
  other (not realistic human typing speed, but theoretically possible) can race on
  `conversation_state` — the second read can see stale state from before the first write commits.
  Not fixed tonight because a correct fix (row-level locking via a Postgres transaction held for
  the duration of message handling, including the external Paystack/WhatsApp API calls in between)
  is a real architectural change worth doing carefully, not patching at 2am. Real WhatsApp usage —
  a human typing one message, waiting, typing the next — essentially never hits this window.
- **Delivery is a flat fee** per vendor — no zones or distance pricing.
- **No multi-language support.**
- **FAQ is keyword-matched, not a full NLU/LLM.**
- **Variant entry is a simple `label, price, stock` text format**, not structured size/color
  dropdowns — a vendor types e.g. "Medium Blue, 5000, 10" per option. Works, but a real UI for this
  (or an LLM parsing free text / a photo into structured variants) would be friendlier at scale.
- **No AI/LLM layer yet** — FAQ answers and catalog entry are both fully rule-based/manual. Adding
  an LLM (e.g. for open-ended product Q&A, or parsing a vendor's screenshot into catalog items) is a
  deliberate later phase, not attempted here, so it isn't a cost yet (see below).
- **No discount codes / loyalty program for customers** (the coupon system that exists is
  platform-side only — single-use launch codes for a vendor's own subscription, not customer discounts).
- **Checkout's processing-fee passthrough is an estimate** (`src/lib/paystack/fees.ts`) — it mirrors
  Paystack's published fee formula, but Paystack computes the real fee at charge time, so a vendor's
  actual settlement can land a few kobo off the order total.
- **A vendor's admin phone can't also be a test customer of its own bot** — the phone-is-the-
  identity model means that number always gets the admin flow on that vendor's number. Use a
  second phone/number to test the customer experience.
- **No platform-operator overview beyond the `vendors` command** — no way to deactivate a vendor
  without a direct database operation.
- WhatsApp free-form (non-template) messages only work within the 24-hour customer-service window.
  Every message here follows a customer- or vendor-initiated conversation, so this holds in
  practice for replies — but notices to someone who hasn't written recently (operator alerts, new-order
  pings to the vendor) can be dropped by Meta; such failures are logged by the webhook. Proactive outreach (e.g. "we're back open!") outside that window would need a
  Meta-approved Message Template.
