// Who runs the platform, shown on the public pages. The email and address are
// optional env vars so they can be set in Vercel without a code change.
export const COMPANY = {
  brand: "OGA MAZI",
  legalName: "Juruanya Technologies Limited",
  whatsappDisplay: "+234 916 437 5493",
  whatsappLink: "https://wa.me/2349164375493",
  email: process.env.CONTACT_EMAIL?.trim() || null,
  address: process.env.COMPANY_ADDRESS?.trim() || null,
};

export const LAST_UPDATED = "12 December 2026";

/** Opens a WhatsApp chat with the platform number, with the first message already typed. */
export function chatLink(text: string): string {
  return `${COMPANY.whatsappLink}?text=${encodeURIComponent(text)}`;
}
