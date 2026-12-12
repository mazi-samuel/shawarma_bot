import type { Metadata } from "next";
import { COMPANY } from "../_legal/company";
import { LegalPage, Contact } from "../_legal/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy — OGA MAZI",
  description: "What OGA MAZI collects, why, who sees it, and how to ask us to delete it.",
};

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        {COMPANY.brand} lets businesses (&quot;vendors&quot;) take orders, payments and deliveries on WhatsApp. It is run by{" "}
        {COMPANY.legalName}, a company in Nigeria (&quot;we&quot;, &quot;us&quot;). This page explains what personal information
        we handle and why. We follow the Nigeria Data Protection Act 2023.
      </p>

      <h2>What we collect</h2>
      <h3>If you order from a vendor (customers)</h3>
      <ul>
        <li>Your WhatsApp phone number and the name on your WhatsApp profile.</li>
        <li>The messages you send to the vendor&apos;s number, such as the items you pick and your answers to our questions.</li>
        <li>Your orders: items, quantities, totals, delivery fees and status.</li>
        <li>Your delivery address, or the location pin you share, when you choose delivery.</li>
        <li>
          Whether a payment succeeded and its payment reference. Payments are handled by Paystack. We never see or store
          your card number.
        </li>
      </ul>
      <h3>If you are a vendor</h3>
      <ul>
        <li>Your name, business name, WhatsApp numbers and the details you give us when you sign up.</li>
        <li>Your menu or catalogue: items, prices, descriptions, stock counts and the photos you upload.</li>
        <li>Your pickup address or location pin and your delivery pricing.</li>
        <li>Your settlement bank name and account number, so your sales money is paid to you.</li>
        <li>Your subscription payments to us.</li>
        <li>
          The access token that lets our system send WhatsApp messages from your business number. It is stored securely and
          used only for that purpose.
        </li>
      </ul>
      <h3>If you are a delivery rider</h3>
      <ul>
        <li>Your name and WhatsApp number, whether you are online, and the deliveries you accept and complete.</li>
        <li>Your prepaid balance, your top-ups and the platform fees taken from it. Card details are handled by Paystack.</li>
        <li>
          When you apply to ride: your full name, your National Identification Number (NIN), your home address, the areas
          you deliver in, your vehicle and plate number, and the name and phone number of a guarantor. Please make sure
          your guarantor is happy for you to give us their details.
        </li>
        <li>
          Your NIN is stored encrypted and is used only to check who you are. Our team reviews your application. If we
          don&apos;t approve it, we delete your NIN, address and guarantor details. If we do, we keep them for as long as
          you ride with us, and then for as long as the law or our records require.
        </li>
      </ul>
      <h3>If you are a referral partner</h3>
      <ul>
        <li>Your name, your phone number if you gave one, your referral code and what you have earned.</li>
      </ul>

      <h2>What we use it for</h2>
      <ul>
        <li>Taking and confirming orders, and telling you about their progress.</li>
        <li>Processing payments and paying vendors.</li>
        <li>Arranging and tracking deliveries.</li>
        <li>Running vendor subscriptions and billing.</li>
        <li>Giving vendors reports on their own sales and stock.</li>
        <li>Keeping the service secure, preventing fraud and fixing problems.</li>
        <li>Meeting legal and tax obligations.</li>
      </ul>
      <p>We do not sell personal information, and we do not use it to show you adverts.</p>

      <h2>Who else sees it</h2>
      <ul>
        <li>
          <strong>The vendor you order from</strong> sees your WhatsApp number, name, order and delivery address. They use
          it to prepare and deliver your order.
        </li>
        <li>
          <strong>A delivery rider</strong> sees the pickup and drop-off locations. Once they accept a delivery they also
          get the vendor&apos;s and your phone numbers.
        </li>
        <li>
          <strong>Paystack</strong> processes payments and settlements.
        </li>
        <li>
          <strong>Meta (WhatsApp)</strong> carries the messages. WhatsApp&apos;s own privacy policy applies to that part.
        </li>
        <li>
          <strong>Vercel and Neon</strong> host our application, database and uploaded item photos, on our behalf.
        </li>
        <li>Authorities, where the law requires it.</li>
      </ul>
      <p>
        Item photos that vendors upload are available to anyone who has the picture&apos;s link, because customers need to
        see them.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep order and payment records for as long as they are needed to run the service and meet accounting and legal
        duties. Conversation data is kept only as long as it is needed to continue your order. You can ask us to delete
        your information at any time (see below). We may have to keep some records, such as payment records, where the law
        requires.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask to see the information we hold about you, correct it, delete it, or object to how we use it. If you
        are unhappy with our response, you can complain to the Nigeria Data Protection Commission.
      </p>

      <h2 id="delete">How to ask us to delete your data</h2>
      <p>
        Contact us using the details below, from the WhatsApp number or email address the data relates to, and say
        &quot;delete my data&quot;. We will confirm it is you, delete what we can, tell you what we must keep and why, and
        reply within 30 days. Deleting your data means we can no longer show your past orders to you or the vendor.
      </p>

      <h2>Security</h2>
      <p>
        Connections are encrypted, messages from WhatsApp and Paystack are verified before we act on them, and access to
        our systems is restricted. No system is perfectly secure, so please do not send us card numbers, PINs or passwords
        in chat.
      </p>

      <h2>Children</h2>
      <p>{COMPANY.brand} is not directed at children, and we do not knowingly collect their information.</p>

      <h2>Changes</h2>
      <p>If we change this policy we will update the date at the top of this page.</p>

      <h2>Contact</h2>
      <p>
        {COMPANY.legalName}
        <br />
        <Contact />
      </p>
    </LegalPage>
  );
}
