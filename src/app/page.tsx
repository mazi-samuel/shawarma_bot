import Link from "next/link";
import { COMPANY } from "./_legal/company";
import { Contact } from "./_legal/legal-page";

export default function Home() {
  return (
    <main style={{ padding: "40px 20px", maxWidth: 640, margin: "0 auto", fontFamily: "sans-serif", lineHeight: 1.6 }}>
      <h1>{COMPANY.brand}</h1>
      <p>
        {COMPANY.brand} helps businesses take orders, get paid and arrange deliveries on WhatsApp. There is no app to
        install and no website to log in to: everything happens in the chat.
      </p>
      <ul>
        <li>Customers browse, order and pay by messaging a vendor&apos;s WhatsApp number, and get updates as their order moves.</li>
        <li>Vendors manage their menu, orders, reports and payouts by messaging too.</li>
        <li>Delivery riders receive jobs and report progress on WhatsApp.</li>
      </ul>
      <p>
        Want to sell with {COMPANY.brand}? Message us on WhatsApp: <a href={COMPANY.whatsappLink}>{COMPANY.whatsappDisplay}</a>.
      </p>
      <hr style={{ margin: "32px 0" }} />
      <p style={{ color: "#6b5d50", fontSize: 14 }}>
        {COMPANY.brand} is operated by {COMPANY.legalName}.<br />
        <Contact />
        <br />
        <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link>
      </p>
    </main>
  );
}
