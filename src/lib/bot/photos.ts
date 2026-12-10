// Item photos. A vendor sends a picture in chat; we copy it from WhatsApp (which
// only keeps uploads for a limited time) into Vercel Blob, and show it to
// customers above the quantity buttons.
import { put, del } from "@vercel/blob";
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { products } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { downloadMedia } from "@/lib/whatsapp/client";
import { creds } from "@/lib/bot/conversation";

const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png" };
const MAX_BYTES = 5 * 1024 * 1024;

/** False until a Blob store is connected to the project, so nothing asks for photos it can't keep. */
export function photosEnabled(): boolean {
  return !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

async function deleteBlob(url: string): Promise<void> {
  // A leftover file costs next to nothing; never fail the vendor's action over it.
  await del(url).catch((err) => console.error("Failed to delete photo", err));
}

async function setImageUrl(vendorId: number, productId: number, imageUrl: string | null) {
  const [before] = await db
    .select({ imageUrl: products.imageUrl })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.vendorId, vendorId)));
  if (!before) return false;
  await db
    .update(products)
    .set({ imageUrl, updatedAt: new Date() })
    .where(and(eq(products.id, productId), eq(products.vendorId, vendorId)));
  if (before.imageUrl) await deleteBlob(before.imageUrl);
  return true;
}

/** Returns the message to show the vendor. */
export async function saveItemPhoto(vendor: Vendor, productId: number, mediaId: string): Promise<string> {
  if (!photosEnabled()) return "Photos aren't set up yet. Please try again later.";
  try {
    const { data, mimeType } = await downloadMedia(creds(vendor), mediaId);
    const extension = EXTENSIONS[mimeType];
    if (!extension || data.byteLength > MAX_BYTES) return "Please send a JPG or PNG photo under 5 MB.";

    const blob = await put(`products/${vendor.id}/${productId}.${extension}`, Buffer.from(data), {
      access: "public",
      contentType: mimeType,
      addRandomSuffix: true,
    });
    if (!(await setImageUrl(vendor.id, productId, blob.url))) {
      await deleteBlob(blob.url);
      return "That item wasn't found.";
    }
    return "📷 Photo saved. Customers will see it when they pick this item.";
  } catch (err) {
    console.error(`Failed to save photo for product ${productId}`, err);
    return "I couldn't save that photo. Please send it again.";
  }
}

export async function removeItemPhoto(vendorId: number, productId: number): Promise<void> {
  await setImageUrl(vendorId, productId, null);
}

/** For a product that has just been deleted. */
export async function discardPhoto(imageUrl: string | null | undefined): Promise<void> {
  if (imageUrl && photosEnabled()) await deleteBlob(imageUrl);
}
