import type { Metadata } from "next";
import { COMPANY } from "../_legal/company";
import { LegalPage, Contact } from "../_legal/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service — OGA MAZI",
  description: "The terms for vendors, customers and riders who use OGA MAZI.",
};

export default function Terms() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms apply when you use {COMPANY.brand}, run by {COMPANY.legalName} (&quot;we&quot;, &quot;us&quot;). By
        registering as a vendor, ordering from a vendor, or delivering as a rider through {COMPANY.brand}, you agree to
        them. Please read our <a href="/privacy">Privacy Policy</a> too.
      </p>

      <h2>What we do, and what we don&apos;t</h2>
      <p>
        We provide software that lets vendors take orders and payments and arrange deliveries on WhatsApp. We are a
        technology provider only. We do not sell, prepare, pack or deliver anything, and we are not a party to the sale
        between a vendor and a customer. The vendor is responsible for their products, prices, service and delivery.
      </p>

      <h2>For vendors</h2>
      <ul>
        <li>
          <strong>Your account.</strong> You must be authorised to run the business and to use the WhatsApp number you
          connect. You are responsible for what happens under your account and for keeping your phone secure.
        </li>
        <li>
          <strong>Subscription.</strong> Using {COMPANY.brand} requires an active subscription. Current plans and prices are
          shown in the Billing menu of the bot, and you can pay for a plan or any amount toward daily use. Subscriptions
          are paid in advance. We may change prices with notice in the bot, and a change does not affect time you have
          already paid for. Fees already paid are not refundable, except where the law requires.
        </li>
        <li>
          <strong>No commission.</strong> We do not take a share of your sales or delivery fees. Payment processing charges
          set by Paystack are added at checkout.
        </li>
        <li>
          <strong>When a subscription ends,</strong> customers cannot place new orders until you renew. Orders already paid
          should still be fulfilled.
        </li>
        <li>
          <strong>Your obligations.</strong> Sell only lawful goods and services. Keep your menu, prices, stock and prep
          times accurate. Prepare and deliver the orders customers have paid for, and deal with complaints and refunds
          fairly. Follow food-safety, consumer-protection and tax rules that apply to you, and WhatsApp&apos;s Business and
          Commerce policies.
        </li>
        <li>
          <strong>Our access.</strong> You allow us to send WhatsApp messages from your business number to run your orders,
          and to use your settlement account details to pay you through Paystack.
        </li>
        <li>
          <strong>Your content.</strong> You keep ownership of your menu, photos and business information. You allow us to
          store and display them to your customers. You promise you have the right to use them.
        </li>
      </ul>

      <h2>For customers</h2>
      <ul>
        <li>Your order is a purchase from the vendor, not from us.</li>
        <li>
          Check your items, delivery address and total before you pay. Delivery fees may be estimated from distance, and
          the fee shown at checkout is the fee you pay.
        </li>
        <li>
          For problems with an order, such as a missing item, a delay or a refund, contact the vendor first. We can help
          where we reasonably can, but the vendor decides.
        </li>
      </ul>

      <h2>For riders</h2>
      <ul>
        <li>You are an independent courier. You are not our employee or agent, and not the vendor&apos;s employee.</li>
        <li>
          <strong>Applying.</strong> Everything you tell us when you apply must be true and your own, including your NIN.
          We decide whether to approve you, and we may refuse or end your access, for example if details can&apos;t be
          verified or a delivery is handled dishonestly.
        </li>
        <li>The vendor pays you the delivery fee shown on the job. We do not pay riders.</li>
        <li>
          <strong>Platform fee.</strong> We charge riders a platform fee, which is a percentage of each delivery fee. Every
          delivery offer shows the fee and what you keep before you accept.
        </li>
        <li>
          <strong>Your balance.</strong> You prepay a balance by topping up. The platform fee is taken from it when you mark
          a delivery as delivered, and you only receive deliveries your balance can cover. You can ask us to refund your
          unused balance, less any bank or transfer charges.
        </li>
        <li>
          Deliver safely and honestly. Use customers&apos; phone numbers and addresses only to complete the delivery.
        </li>
      </ul>

      <h2>Acceptable use</h2>
      <p>
        Do not misuse the service: no illegal items, fraud, harassment, spam, attempts to break or overload our systems, or
        use of other people&apos;s information beyond what is needed for an order. We may suspend or end access if these
        terms are broken or if we must by law or because of WhatsApp or payment-provider rules.
      </p>

      <h2>Availability</h2>
      <p>
        We work to keep the service running, but it depends on third parties such as WhatsApp, Paystack and our hosting
        providers. We cannot promise it will always be available or error-free, and the service is provided &quot;as
        is&quot;. WhatsApp only lets businesses message people who have written to them in the previous 24 hours, so some
        notifications may not arrive.
      </p>

      <h2>Our responsibility</h2>
      <p>
        To the extent the law allows, we are not responsible for the quality, safety or delivery of vendors&apos; goods, for
        losses caused by third-party services being unavailable, or for indirect losses such as lost profit. Nothing here
        limits liability that cannot be limited by law.
      </p>

      <h2>Ending your use</h2>
      <p>
        You can stop using {COMPANY.brand} at any time. We can end or suspend access as described above. Terms that are
        meant to continue, such as those about payments already made, continue after that.
      </p>

      <h2>Changes and law</h2>
      <p>
        We may update these terms and will change the date at the top. If you keep using the service after that, you accept
        the new terms. These terms are governed by the laws of the Federal Republic of Nigeria.
      </p>

      <h2>Contact</h2>
      <p>
        {COMPANY.legalName}
        <br />
        <Contact />
      </p>
    </LegalPage>
  );
}
