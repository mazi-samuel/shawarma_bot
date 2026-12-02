import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { processedMessages } from "@/lib/db/schema";
import { verifySignature, parseIncomingBatches, parseDeliveryFailures } from "@/lib/whatsapp/webhook-handler";
import { handleIncomingMessage } from "@/lib/bot/state-machine";
import { handlePlatformMessage } from "@/lib/bot/platform";
import { getVendorByWhatsappPhoneNumberId } from "@/lib/vendor/vendor";
import { sendText } from "@/lib/whatsapp/client";

// One shared Meta App serves every vendor on the platform — each vendor's
// WhatsApp number is added as a phone number under this single app, so
// there's one webhook URL and one verify token/app secret for everyone.
// Routing happens per-message via phone_number_id: messages to the
// platform's own number go to the registration/linking flow, everything
// else routes to the matching vendor's customer/admin flow.

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new NextResponse(challenge ?? "", { status: 200 });
  }

  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) {
    console.error("WHATSAPP_APP_SECRET is not set");
    return new NextResponse("Server misconfigured", { status: 500 });
  }

  const signature = req.headers.get("x-hub-signature-256");
  if (!verifySignature(rawBody, signature, appSecret)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }
  // Meta reports many send failures (e.g. outside the 24h window) only here.
  for (const failure of parseDeliveryFailures(payload)) {
    console.error("WhatsApp delivery failed:", failure);
  }
  const batches = parseIncomingBatches(payload);

  for (const batch of batches) {
    const isPlatformNumber = batch.phoneNumberId === process.env.PLATFORM_PHONE_NUMBER_ID;
    const vendor = isPlatformNumber ? null : await getVendorByWhatsappPhoneNumberId(batch.phoneNumberId);

    if (!isPlatformNumber && (!vendor || !vendor.isActive)) {
      console.warn("No active vendor for phone_number_id", batch.phoneNumberId);
      continue;
    }

    for (const msg of batch.messages) {
      try {
        // De-dupe: Meta may retry webhook delivery for the same message. Only
        // the request that successfully inserts the message id gets to process it.
        const inserted = await db
          .insert(processedMessages)
          .values({ messageId: msg.messageId })
          .onConflictDoNothing()
          .returning();
        if (inserted.length === 0) continue;

        if (isPlatformNumber) {
          await handlePlatformMessage(msg);
        } else {
          await handleIncomingMessage(vendor!, msg);
        }
      } catch (err) {
        console.error("Failed to process WhatsApp message", msg.messageId, err);
        // Don't leave the sender staring at silence.
        const token = isPlatformNumber ? process.env.PLATFORM_WHATSAPP_TOKEN : vendor?.whatsappToken;
        if (token) {
          await sendText(
            { phoneNumberId: batch.phoneNumberId, token },
            msg.from,
            `Sorry, something went wrong on our side. Please try that again, or type "${isPlatformNumber ? "hi" : "menu"}" to start over.`
          ).catch(() => {});
        }
      }
    }
  }

  return NextResponse.json({ received: true });
}
