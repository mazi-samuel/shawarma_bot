import type { Metadata } from "next";
import QRCode from "qrcode";
import { chatLink, COMPANY } from "./_legal/company";
import { HeroPhone } from "./_brand/hero-phone";
import { SiteHeader, SiteFooter } from "./_brand/site-chrome";
import { Tick } from "./_brand/logo";
import chat from "./_brand/chat.module.css";
import s from "./landing.module.css";

export const metadata: Metadata = {
  title: "OGA MAZI: turn your WhatsApp into a shop",
  description:
    "Customers browse, order and pay in WhatsApp. You get paid straight into your bank account, with riders, stock and sales reports built in. No app, no website.",
};

const FEATURES = [
  "Menu and catalogue, with photos",
  "Card, transfer and USSD payments",
  "Delivery priced by distance, or one flat fee",
  "Riders called when you start preparing",
  "Stock that counts down and hides sold-out items",
  "Sales reports for today, this week and this month",
  "Order history, cancelled orders included",
];

const FAQ = [
  {
    q: "Do my customers need to download anything?",
    a: "No. They message your WhatsApp number and do everything in the chat: browse, order, pay and track.",
  },
  {
    q: "Do I need a website or an app?",
    a: "No. You set up and run your shop by chatting, from the phone you sign up with. Your menu, orders, reports and settings are all a tap away.",
  },
  {
    q: "How do I get paid?",
    a: "Customers pay through Paystack by card, bank transfer or USSD. Your sales go straight into the bank account you add during setup. We take no cut of your sales or your delivery fees.",
  },
  {
    q: "What does it cost?",
    a: "₦1,000 a day, or ₦20,000 for 30 days. You can also pay small small: top up any amount from ₦1,000 and every ₦1,000 gives you a day. Anything left over carries forward.",
  },
  {
    q: "Can I use the number I already have?",
    a: "The number has to be new, or moved off regular WhatsApp first. We walk you through it during setup, and most vendors are live the same day.",
  },
  {
    q: "What if I deliver myself?",
    a: "Then don't use riders. Set one flat delivery fee, or let the fee follow the distance. It's your shop, so your rules.",
  },
];

export default async function Home() {
  const qr = await QRCode.toString(chatLink("hi"), {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#0E4B3A", light: "#FFF8EC" },
  });

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SiteHeader />

      <main id="main">
        {/* Hero */}
        <section className={s.hero}>
          <div className={s.heroGrid}>
            <div className={s.heroText}>
              <h1 className={s.h1}>Oga, an order just landed.</h1>
              <p className={s.lede}>
                OGA MAZI turns your WhatsApp number into a shop. Customers browse, order and pay in the chat, and you get
                paid straight into your bank account.
              </p>
              <div className={s.actions}>
                <a href={chatLink("hi")} className={`${s.btn} ${s.btnAmber}`}>
                  Start selling on WhatsApp
                </a>
                <a href="#how" className={`${s.btn} ${s.btnLine}`}>
                  See how it works
                </a>
              </div>
              <ul className={s.ticks}>
                <li>
                  <Tick className={s.tickIcon} />
                  No app or website
                </li>
                <li>
                  <Tick className={s.tickIcon} />
                  No cut of your sales
                </li>
                <li>
                  <Tick className={s.tickIcon} />
                  Paid into your own bank
                </li>
              </ul>
            </div>
            <div className={s.heroArt}>
              <HeroPhone />
              <p className={s.caption}>An example order, as the vendor sees it.</p>
            </div>
          </div>
        </section>

        {/* Chat. Order. Paid. */}
        <section id="how" className={s.flow}>
          <div className={s.container}>
            <div className={s.flowHead}>
              <h2 className={s.bigH2}>Chat. Order. Paid.</h2>
              <p className={s.flowIntro}>
                That&apos;s the whole job for your customer. It all happens in the WhatsApp they already have open.
              </p>
            </div>

            <ol className={s.tickets}>
              <li className={s.ticket}>
                <div className={s.ticketTop}>
                  <h3 className={s.ticketTitle}>Chat</h3>
                  <p>
                    Customers message your number. They see your menu with photos and prices. No app, no sign-up, no
                    scrolling back through old messages.
                  </p>
                </div>
                <div className={s.perf} aria-hidden="true" />
                <div className={s.ticketBottom} aria-hidden="true">
                  <div className={`${chat.bubble} ${chat.out}`}>hi</div>
                  <div className={`${chat.bubble} ${chat.in}`}>
                    Welcome to Mama Tolu&apos;s Kitchen 🌯{"\n"}What would you like?
                    <span className={chat.action}>Order</span>
                  </div>
                </div>
              </li>

              <li className={s.ticket}>
                <div className={s.ticketTop}>
                  <h3 className={s.ticketTitle}>Order</h3>
                  <p>
                    They pick items and see the full total before they pay: the food, the delivery, the fees. No more
                    &ldquo;how much to Ikeja?&rdquo; messages.
                  </p>
                </div>
                <div className={s.perf} aria-hidden="true" />
                <div className={s.ticketBottom} aria-hidden="true">
                  <div className={`${chat.bubble} ${chat.in}`}>
                    <span className={chat.strong}>Your order</span>
                    {"\n2x Chicken shawarma  ₦7,000\n1x Zobo  ₦500\nDelivery (4.2 km)  ₦700\n"}
                    <span className={chat.strong}>Total  ₦8,200</span>
                    <span className={chat.action}>Pay now</span>
                  </div>
                </div>
              </li>

              <li className={s.ticket}>
                <div className={s.ticketTop}>
                  <h3 className={s.ticketTitle}>Paid</h3>
                  <p>
                    They pay by card, transfer or USSD. Your phone shows the order the moment it&apos;s paid, and the
                    money goes to your bank.
                  </p>
                </div>
                <div className={s.perf} aria-hidden="true" />
                <div className={s.ticketBottom} aria-hidden="true">
                  <div className={`${chat.bubble} ${chat.in}`}>
                    <span className={chat.paid}>Payment received for order #214! ✅</span>
                    {"\nTotal: ₦8,200.\nWe're getting started, ready for delivery in about 20 min."}
                  </div>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* Moments */}
        <section className={s.moments}>
          <div className={s.container}>
            <h2 className={s.h2}>Orders don&apos;t wait for you to check your phone.</h2>
            <div className={s.bubbles}>
              <article className={`${s.moment} ${s.momentForest}`}>
                <h3 className={s.momentTime}>1:07 pm. Lunch rush.</h3>
                <p>
                  Six shawarmas for the office, paid for before you&apos;ve wrapped the last one. Your phone shows the
                  order, the total and where it&apos;s going.
                </p>
              </article>
              <article className={`${s.moment} ${s.momentAmber}`}>
                <h3 className={s.momentTime}>Sunday, 9 pm.</h3>
                <p>
                  Small chops for forty. Stock counts down as orders are paid, and anything that sells out disappears from
                  the menu, so nobody orders what you don&apos;t have.
                </p>
              </article>
              <article className={`${s.moment} ${s.momentSage}`}>
                <h3 className={s.momentTime}>2 am.</h3>
                <p>
                  A customer scrolls your photos, picks the green gele and pays. You wake up to the money and an address
                  to send it to.
                </p>
              </article>
              <article className={`${s.moment} ${s.momentLeaf}`}>
                <h3 className={s.momentTime}>Rain, 4 pm.</h3>
                <p>
                  Tap Start preparing and a rider is called. When one accepts, you and your customer both get their name
                  and number. No more ringing around.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* The menu board: features and price */}
        <section id="price" className={s.board}>
          <div className={s.container}>
            <div className={s.boardFrame}>
              <div className={s.boardCol}>
                <h2 className={s.boardH2}>On the menu</h2>
                <ul className={s.rows}>
                  {FEATURES.map((f) => (
                    <li key={f} className={s.row}>
                      <span>{f}</span>
                      <span className={s.leader} aria-hidden="true" />
                      <Tick className={s.rowTick} />
                    </li>
                  ))}
                </ul>
              </div>

              <div className={s.boardCol}>
                <h2 className={s.boardH2}>On the bill</h2>
                <ul className={s.rows}>
                  <li className={s.row}>
                    <span>Daily</span>
                    <span className={s.leader} aria-hidden="true" />
                    <span className={s.price}>₦1,000</span>
                  </li>
                  <li className={s.row}>
                    <span>Monthly, 30 days</span>
                    <span className={s.leader} aria-hidden="true" />
                    <span className={s.price}>₦20,000</span>
                  </li>
                  <li className={s.row}>
                    <span>Pay small small</span>
                    <span className={s.leader} aria-hidden="true" />
                    <span className={s.price}>from ₦1,000</span>
                  </li>
                </ul>
                <p className={s.boardNote}>
                  Top up any amount from ₦1,000. Every ₦1,000 buys a day, and what&apos;s left over carries to your next
                  top-up.
                </p>
                <p className={s.boardNote}>
                  We take no commission on your sales or your delivery fees. Customers pay Paystack&apos;s small
                  processing fee at checkout.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Riders */}
        <section id="riders" className={s.riders}>
          <div className={s.container}>
            <div className={s.ridersGrid}>
              <div>
                <h2 className={s.h2Dark}>Deliver for vendors near you.</h2>
                <p className={s.ridersLede}>
                  Vendors need riders every day. Apply in WhatsApp, get approved, and accept the jobs that suit you. Every
                  offer shows the pickup, the drop-off and what you keep before you say yes.
                </p>
                <ol className={s.steps}>
                  <li>
                    <strong>Apply.</strong> Send &ldquo;rider&rdquo; to our WhatsApp number and answer a few questions.
                  </li>
                  <li>
                    <strong>Get approved.</strong> We check your details, usually within a day.
                  </li>
                  <li>
                    <strong>Top up.</strong> Keep a small balance. The platform fee comes out of it after each delivery.
                  </li>
                  <li>
                    <strong>Accept jobs.</strong> The vendor pays you the delivery fee directly.
                  </li>
                </ol>
                <a href={chatLink("rider")} className={`${s.btn} ${s.btnForest}`}>
                  Apply to ride
                </a>
              </div>

              <div className={s.offerWrap} aria-hidden="true">
                <div className={s.offer}>
                  <div className={`${chat.bubble} ${chat.in} ${s.offerBubble}`}>
                    <span className={chat.strong}>🛵 New delivery, order #214</span>
                    {"\n\n📍 Pickup: Mama Tolu's Kitchen\n5 Awolowo Road, Ikeja\n\n🏁 Drop-off:\n12 Allen Avenue, Ikeja\n\n💵 Delivery fee: ₦1,200 (the vendor pays you)\n🏷️ Platform fee: ₦192, from your balance\n"}
                    <span className={chat.paid}>✅ You keep: ₦1,008</span>
                    <span className={chat.action}>✅ Accept</span>
                  </div>
                </div>
                <p className={s.offerCaption}>An example offer, as the rider sees it.</p>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className={s.faq}>
          <div className={s.container}>
            <div className={s.faqGrid}>
              <h2 className={s.h2}>Questions, answered.</h2>
              <div className={s.faqList}>
                {FAQ.map((item) => (
                  <details key={item.q} className={s.qa}>
                    <summary className={s.q}>{item.q}</summary>
                    <p className={s.a}>{item.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className={s.closing}>
          <div className={s.container}>
            <div className={s.closeGrid}>
              <div>
                <h2 className={s.closeH2}>Ready, Oga?</h2>
                <p className={s.closeLede}>Say hi on WhatsApp and we&apos;ll set up your shop with you, step by step.</p>
                <a href={chatLink("hi")} className={`${s.btn} ${s.btnAmber}`}>
                  Say hi on WhatsApp
                </a>
                <p className={s.closeNumber}>{COMPANY.whatsappDisplay}</p>
              </div>
              <figure className={s.qr}>
                <div className={s.qrBox} dangerouslySetInnerHTML={{ __html: qr }} />
                <figcaption>On a computer? Scan to chat on your phone.</figcaption>
              </figure>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
