import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { vendors, type BusinessType } from "@/lib/db/schema";

export type Vendor = typeof vendors.$inferSelect;

export async function getVendorBySlug(slug: string): Promise<Vendor | undefined> {
  const rows = await db.select().from(vendors).where(eq(vendors.slug, slug)).limit(1);
  return rows[0];
}

export async function getVendorByAdminPhone(adminPhone: string): Promise<Vendor | undefined> {
  const rows = await db.select().from(vendors).where(eq(vendors.adminPhone, adminPhone)).limit(1);
  return rows[0];
}

export async function getVendorByWhatsappPhoneNumberId(
  phoneNumberId: string
): Promise<Vendor | undefined> {
  const rows = await db
    .select()
    .from(vendors)
    .where(eq(vendors.whatsappPhoneNumberId, phoneNumberId))
    .limit(1);
  return rows[0];
}

export async function listVendors(): Promise<Vendor[]> {
  return db.select().from(vendors);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export interface CreateVendorInput {
  businessName: string;
  slug: string;
  adminPhone: string;
  currency?: string;
  businessType: BusinessType;
}

/** Creates a vendor with no WhatsApp number yet — see linkVendorWhatsapp. */
export async function createVendor(input: CreateVendorInput): Promise<Vendor> {
  const [vendor] = await db
    .insert(vendors)
    .values({
      businessName: input.businessName,
      slug: input.slug,
      adminPhone: input.adminPhone,
      currency: input.currency ?? "NGN",
      businessType: input.businessType,
    })
    .returning();

  if (!vendor) throw new Error("Failed to create vendor");
  return vendor;
}

/**
 * Called from the operator's "link" command once they've manually added the
 * vendor's phone number to the platform's Meta App and have a
 * phone_number_id + access token for it. This is the one step in the whole
 * system that requires a human to have visited Meta's own console first —
 * unavoidable, since Meta has no WhatsApp-message API for provisioning a
 * new number.
 */
export async function linkVendorWhatsapp(
  slug: string,
  phoneNumberId: string,
  token: string
): Promise<Vendor | undefined> {
  const [updated] = await db
    .update(vendors)
    .set({ whatsappPhoneNumberId: phoneNumberId, whatsappToken: token, updatedAt: new Date() })
    .where(eq(vendors.slug, slug))
    .returning();
  return updated;
}

export async function updateVendorSettings(
  vendorId: number,
  patch: Partial<
    Pick<
      Vendor,
      "paystackSecretKey" | "greetingMessage" | "currency" | "businessName" | "isActive" | "offersDelivery" | "deliveryFeeKobo" | "pickupAddress" | "pickupLat" | "pickupLng" | "deliveryBaseKobo" | "deliveryPerKmKobo"
    >
  >
): Promise<Vendor | undefined> {
  const [updated] = await db
    .update(vendors)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(vendors.id, vendorId))
    .returning();
  return updated;
}

/** Records which number the vendor wants as their customer-facing WhatsApp number, ahead of the operator actually adding it in Meta. */
export async function setIntendedWhatsappNumber(slug: string, number: string): Promise<Vendor | undefined> {
  const [updated] = await db
    .update(vendors)
    .set({ intendedWhatsappNumber: number, updatedAt: new Date() })
    .where(eq(vendors.slug, slug))
    .returning();
  return updated;
}

export async function setVendorReferralCode(slug: string, code: string): Promise<Vendor | undefined> {
  const [updated] = await db
    .update(vendors)
    .set({ referralCode: code, updatedAt: new Date() })
    .where(eq(vendors.slug, slug))
    .returning();
  return updated;
}

/** Links a vendor to a freshly-created Paystack subaccount — see schema.ts on the vendors table for why this replaces a per-vendor Paystack key. */
export async function linkVendorSubaccount(
  vendorId: number,
  details: {
    subaccountCode: string;
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
  }
): Promise<Vendor | undefined> {
  const [updated] = await db
    .update(vendors)
    .set({
      paystackSubaccountCode: details.subaccountCode,
      settlementBankCode: details.bankCode,
      settlementBankName: details.bankName,
      settlementAccountNumber: details.accountNumber,
      settlementAccountName: details.accountName,
      updatedAt: new Date(),
    })
    .where(eq(vendors.id, vendorId))
    .returning();
  return updated;
}
