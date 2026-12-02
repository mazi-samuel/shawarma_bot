// Where Paystack sends the customer's browser after checkout (callback_url).
// Confirmation itself happens in the webhook; this page only points them back.
export default function OrderConfirmed() {
  return (
    <main style={{ padding: 40, maxWidth: 560, fontFamily: "sans-serif" }}>
      <h1>Thanks!</h1>
      <p>You can close this page and go back to WhatsApp. We&apos;ll message you there once your payment is confirmed.</p>
    </main>
  );
}
