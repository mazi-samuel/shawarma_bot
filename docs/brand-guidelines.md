# OGA MAZI brand guidelines

Owner: Juruanya Technologies Limited. Version 1.0, 12 December 2026.

This is the one reference for how OGA MAZI looks, sounds and behaves, on the website, in WhatsApp, on print and on social media. The tokens in section 4 are the same ones used in `src/app/globals.css`. If this document and the code disagree, fix whichever is wrong and keep them matching.

---

## 1. Strategy

### What we are
OGA MAZI turns a business's own WhatsApp number into a shop. Customers browse, order and pay inside the chat. The vendor gets paid straight into their own bank account. Riders can be called with one tap.

### Who it is for
| Audience | What they care about | What they need from us |
|---|---|---|
| **Vendors** (food sellers, small shops, service sellers) | Not missing orders, getting paid, keeping their own customers | Proof it is simple, honest pricing, no commission |
| **Customers** | Ordering without installing anything, knowing the order is real | Clear totals before paying, updates at every step |
| **Riders** | Steady jobs, knowing what they earn | Clear offers, fees shown before they accept |

### The one idea
**Chat. Order. Paid.**

Everything we make should feel as quick and plain as that. We do not ask people to learn a new app. We work inside the one they already have open.

### Positioning
For Nigerian vendors who already sell on WhatsApp, OGA MAZI is the ordering and payment layer that sits on their own number. Unlike marketplaces, we take no cut of sales and we do not own the customer. Unlike a website or app, there is nothing to build or download.

### What we will not claim
Brand trust here depends on being exactly true.
- We take **no commission on sales or delivery fees**. We charge a flat vendor subscription.
- Riders pay a platform fee from a prepaid balance. Never say riders are "free to join" without that detail.
- We do not promise delivery times, rider counts or earnings.
- Example numbers and names in designs are always labelled as examples.

### Personality
| We are | We are not |
|---|---|
| Plain-spoken, like a trusted shop neighbour | Corporate or "fintech slick" |
| Warm and quick | Cute, jokey or over-excited |
| Practical, we show the real thing | Vague, we do not hide behind "solutions" |
| Local, we speak Lagos and Abuja as they are | Imported, we do not use Silicon Valley copy |

---

## 2. Name and logo

### Name
Write **OGA MAZI** in capitals in the logo and in headings. In running text, "OGA MAZI" is fine. Never "Ogamazi", "Oga-Mazi" or "OgaMazi". The legal company is Juruanya Technologies Limited, used in legal pages and the footer.

### The mark
A shopping bag whose handle sits above a WhatsApp-style speech bubble, with a tick inside. It says three things at once: a shop, a conversation, and a confirmed order.

- The **handle** is amber. The **bubble** is forest green. The **tick** is cream.
- The handle is also the brand's main structural device: on the website the phone hangs from a bag handle.

### Versions and files
Master files live in `oga-mazi-brand/` beside the repository. Web copies are in `public/brand/`.

| File | Use |
|---|---|
| `oga-mazi-logo` | Mark with wordmark, on light backgrounds |
| `oga-mazi-logo-reversed` | Mark with wordmark, on forest or ink backgrounds |
| `oga-mazi-icon` | Mark alone: app icons, favicons, stickers |
| `oga-mazi-profile-green` | WhatsApp and social profile picture, forest background |
| `oga-mazi-profile-cream` | Profile picture where a light version is needed |

### Rules
- **Clear space:** keep at least the height of the bag handle free on every side.
- **Minimum size:** 24 px high for the full logo on screen, 16 px for the mark alone. Under that, use the mark only.
- **Backgrounds:** forest on cream, white or sage. Cream on forest or ink. Never place the logo on amber or on a photograph without a solid panel behind it.
- **Do not** stretch, rotate, outline, add shadows, recolour the tick or change the wordmark's typeface.

---

## 3. Voice

### Principles
1. **Say what it does.** "Customers browse, order and pay in the chat" beats "a seamless commerce experience".
2. **Short sentences.** One idea each. Plain verbs.
3. **Talk to the vendor as "you".** Say "your customers", "your bank account".
4. **Show real moments.** A 1:07 pm lunch rush, a 2 am order, a Sunday cook-up.
5. **Be exact about money.** Always the ₦ sign, thousands separators, and what a fee covers.

### Do and don't
| Do | Don't |
|---|---|
| "You get paid straight into your bank." | "Unlock frictionless settlements." |
| "Tap Start preparing and a rider is called." | "Our intelligent dispatch engine handles logistics." |
| "No cut of your sales." | "Zero fees!!" (we do charge a subscription) |
| "Top up any amount from ₦1,000. Every ₦1,000 buys a day." | "Flexible, affordable plans for everyone." |

### Pidgin and local phrases
"Oga" in the name and in the hero headline is the brand's one deliberate local touch. Use Pidgin sparingly and only where a Nigerian reader would say it naturally, for example "pay small small" for part-payments. Do not use it for legal text, errors, prices or anything involving money being at risk. Do not mock accents or write phonetic spellings.

### Writing rules
- Sentence case for headings, buttons and labels. Capitals only for the OGA MAZI name.
- Buttons say what happens: "Start selling on WhatsApp", "Apply to ride", "Pay now". Keep the same word for the same action everywhere.
- Errors say what went wrong and what to do next. They do not apologise at length and are never vague.
- Avoid: seamless, effortless, revolutionary, unlock, leverage, supercharge, solution.
- No exclamation marks in prices, errors or legal text. One at most in a celebration.

### WhatsApp message style
The bot is the brand's most-seen surface, so it follows the same voice.
- Open with the useful fact, then the next step. Example: "Payment received for order #214. We're getting started, ready for delivery in about 20 min."
- One emoji as a signpost at the start of a line (🔔 new order, 🛵 rider, ✅ done), not scattered through sentences.
- Buttons: three at most, titles under 20 characters, verbs first.
- Always show the total and what it includes before asking anyone to pay.
- Tell the customer what happens next at every step: preparing, rider assigned, picked up, delivered.

---

## 4. Visual identity

### Colour
**Core palette** (from the logo)
| Name | Hex | Role |
|---|---|---|
| Forest | `#0E4B3A` | Primary. Headlines, logo, buttons, dark sections |
| Amber | `#F6A821` | Action and highlight. Main button, handle, price tags |
| Cream | `#FFF8EC` | Page background. Warm, never pure white for large areas |

**Support palette**
| Name | Hex | Role |
|---|---|---|
| Ink | `#0A2A21` | Footer, deepest dark, body text on light |
| Sage | `#DCEBDD` | Calm panels, tinted sections |
| Leaf | `#1B7A5A` | Secondary green, accents inside dark sections |
| Muted | `#4F6B5E` | Secondary text |
| Chilli | `#BF361C` | Errors and warnings only |
| Paper | `#FFFFFF` | Chat bubbles and cards |
| Amber deep | `#C98410` | The pressed edge under amber buttons |

**Contrast rules**
- Amber is never used for text on cream (contrast 1.89, unreadable). Amber text appears only on forest or ink.
- Forest text on amber is fine (5.05).
- Chilli is for problems only. Do not use it for decoration or sales.
- Keep body text at 4.5:1 or better against its background.

**Proportion:** roughly 60% cream and white, 25% forest and ink, 10% sage and leaf, 5% amber. Amber is for the one thing a person should tap or notice on a screen.

### Typography
| Role | Typeface | Use |
|---|---|---|
| **Display** | Bricolage Grotesque, weight 700–800, condensed width | Headlines, prices, big numbers |
| **Body** | Instrument Sans | Paragraphs, buttons, interface text, legal pages |

Both are open-source and self-hosted through Fontsource, so no external font request is made.

- Headlines are tight (line height about 0.95) and slightly condensed. They should look like a hand-painted shop sign made modern.
- Body text is 17–18 px with 1.6 line height. Keep lines under 70 characters.
- Do not accent a single word in a headline with a different colour or italic.
- Do not set labels in all capitals or add small eyebrow labels above every heading.

### Shape and structure
Every structural device comes from the subject, not decoration.
- **Bag handle:** the amber arc over the hero phone. Use it to show "carry it with you" or "hanging" objects, not as ornament.
- **Perforated ticket:** the dashed tear line on the "Chat. Order. Paid." cards, like an order slip.
- **Menu-board leaders:** dotted lines between item and price, like a chalkboard menu.
- **Speech bubbles:** the "moments" cards use bubble tails because the product is a conversation.
- **Price tag:** the amber tag that "lands" on the hero phone.
- **Radii:** buttons are fully rounded pills. Cards use 18–28 px. Chat bubbles use WhatsApp-like radii. Do not use one radius for everything.

### Imagery
- Use real product moments: genuine bot messages, real order slips, a vendor at a counter.
- Do not use stock handshake photos or abstract 3D blobs.
- Show example data clearly labelled "An example order, as the vendor sees it".
- Photos of food and vendors should be natural light and uncropped to a perfect square. Never place text across a face.
- Icons are simple, rounded, 2 px strokes. The tick is the brand's signature symbol.

### Motion
- One orchestrated moment per page: the hero chat plays once, ending with the price tag landing.
- Motion that responds to a person is welcome: button press, accordion open.
- No fade-and-slide on every section. No hover wobble on cards.
- Always respect reduced-motion. The hero shows its finished state instantly in that case.

### Accessibility
- Visible keyboard focus on every interactive element.
- Touch targets at least 44 px.
- Do not rely on colour alone to convey meaning.
- Language is set to `en-NG`.

---

## 5. Applications

### Website
Structure of the landing page, and what each section's job is:
1. **Hero:** "Oga, an order just landed." with the phone showing a real vendor alert.
2. **Chat. Order. Paid.:** three order-slip tickets explaining the customer side.
3. **Moments:** four speech bubbles showing when it matters: lunch rush, Sunday cook-up, 2 am, rainy afternoon.
4. **Menu board:** "On the menu" (what is included) and "On the bill" (pricing).
5. **Riders:** how to apply, with a real job offer example.
6. **Questions:** honest answers, including cost and what we do not do.
7. **Closing call to action** with a QR code that opens WhatsApp.

Legal pages (`/privacy`, `/terms`) use the same header, footer and type but a narrow, calm reading layout.

### WhatsApp business profile
- Profile picture: `oga-mazi-profile-green`.
- Business name: OGA MAZI.
- About line: "Run your shop on WhatsApp. Chat. Order. Paid."
- Description: what we do in one sentence, then the website.
- Vendor profile pictures are the vendor's own, not ours. Their name should appear first, then "on OGA MAZI" only where space allows.

### Social media
- Profile: the green profile picture, bio matching the WhatsApp about line.
- Posts: one idea each. Real screenshots of bot conversations on a forest or cream background, with the logo in a corner.
- Captions follow the voice rules. Do not post customer details, even blurred.

### Print and in-shop materials
- Counter sign: forest background, cream "Order on WhatsApp" headline, a large QR code, the vendor's name, and "Powered by OGA MAZI" in small type.
- The QR code links to the vendor's own number. Add a short typed fallback beside it.
- Rider handouts: amber background, forest text, the four application steps.

### Email and documents
- Plain layouts, cream or white background, forest headings.
- Footer: Juruanya Technologies Limited, address and contact email.
- Keep the voice as above. Avoid heavy templates.

### Presentations and sales material
- Lead with a live or realistic chat, not a feature list.
- Show pricing exactly: ₦1,000 daily, ₦20,000 monthly (30 days), or any top-up from ₦1,000 at ₦1,000 a day.

---

## 6. Messaging bank

| Use | Line |
|---|---|
| Tagline | Chat. Order. Paid. |
| Hero | Oga, an order just landed. |
| One-liner | OGA MAZI turns your WhatsApp number into a shop. |
| For vendors | Customers browse, order and pay in the chat. You get paid straight into your bank. |
| Pricing | ₦1,000 a day. ₦20,000 for 30 days. Or top up any amount and pay small small. |
| Trust | No cut of your sales. No app or website to build. |
| For riders | Apply on WhatsApp, get approved, and accept the jobs that suit you. |

---

## 7. Governance

- **Before publishing** anything public, check: correct name, real prices, example data labelled, no banned words, contrast, and a clear next step.
- **Changing prices or fees:** update the website pricing section, the FAQ, `/terms`, the WhatsApp bot copy and this document together.
- **Changing colours or fonts:** edit the tokens in `src/app/globals.css` and section 4 here in the same change.
- **New markets or languages:** keep the structure and the "say what it does" rule. Translate meaning, not word for word.
- **Review owner:** the operator at Juruanya Technologies Limited approves any change to the logo, palette or tagline.

## 8. Known gaps
- The Creator Kit PDF predates the current pricing and features (daily and monthly prices, photos in chat, delivery and riders). Update it before sharing.
- The yearly plan price is undecided and is left off the website until it is.
- Legal pages are drafts and should be reviewed by a Nigerian lawyer.
- A trademark search and registration for OGA MAZI has not been done.
