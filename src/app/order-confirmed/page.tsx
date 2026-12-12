import type { Metadata } from "next";
import { SiteHeader } from "../_brand/site-chrome";
import { LogoMark } from "../_brand/logo";
import s from "./confirmed.module.css";

export const metadata: Metadata = { title: "Payment received", robots: { index: false } };

// Where Paystack sends the customer's browser after checkout (callback_url).
// Confirmation itself happens in the webhook; this page only points them back.
export default function OrderConfirmed() {
  return (
    <>
      <SiteHeader />
      <main className={s.main}>
        <LogoMark tone="forest" className={s.mark} title="" />
        <h1 className={s.title}>Thanks, you&apos;re all set.</h1>
        <p className={s.text}>
          You can close this page and go back to WhatsApp. We&apos;ll message you there as soon as your payment is
          confirmed, and again at every step of your order.
        </p>
      </main>
    </>
  );
}
