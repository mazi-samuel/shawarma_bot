import { eq, and, inArray, asc } from "drizzle-orm";
import { db } from "@/lib/db";
import { products, productVariants, orderItems, type BusinessType } from "@/lib/db/schema";

export const FOOD_CATEGORY_EMOJI: Record<string, string> = {
  Shawarma: "🌯",
  Pasta: "🍝",
  Grill: "🍗",
  Rice: "🍚",
  Pastry: "🥐",
  Drink: "🥤",
  Other: "🍽️",
};

/** Purely cosmetic — falls back to the raw category text for vendor-typed (goods) categories. */
export function categoryLabel(category: string): string {
  const emoji = FOOD_CATEGORY_EMOJI[category];
  return emoji ? `${emoji} ${category}` : category;
}

export interface Variant {
  id: number;
  sku: string;
  attributes: Record<string, string>;
  priceKobo: number;
  prepMinutes: number;
  stockQuantity: number | null;
  isAvailable: boolean;
}

export interface ProductWithVariants {
  id: number;
  vendorId: number;
  name: string;
  category: string;
  description: string;
  imageUrl: string | null;
  isAvailable: boolean;
  variants: Variant[];
}

/** The text shown for a specific variant — just the label attribute if set, otherwise blank (plain single-variant food items have no label). */
export function variantLabel(variant: Pick<Variant, "attributes">): string {
  return (variant.attributes as Record<string, string>)?.label ?? "";
}

export function variantDisplayName(productName: string, variant: Pick<Variant, "attributes">): string {
  const label = variantLabel(variant);
  return label ? `${productName} (${label})` : productName;
}

const SKU_STOPWORDS = new Set(["a", "an", "the", "with", "for", "of", "and", "to", "in", "on", "by", "or"]);

function nameToSkuWord(name: string, maxLen = 8): string {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  const significant = words.find((w) => !SKU_STOPWORDS.has(w.toLowerCase())) ?? words[0] ?? "ITEM";
  return significant.toUpperCase().slice(0, maxLen);
}

function labelToSkuWord(label: string): string {
  return label
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toUpperCase().slice(0, 4))
    .join("-");
}

/** Vendor-typed codes go through this too — keeps them DB-safe and consistently matchable regardless of how a customer cases it when typing it back. */
export function normalizeSkuInput(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export async function isSkuAvailable(vendorId: number, sku: string): Promise<boolean> {
  const rows = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(and(eq(productVariants.vendorId, vendorId), eq(productVariants.sku, sku)))
    .limit(1);
  return rows.length === 0;
}

/**
 * Builds a short, recognizable code from the product name plus the variant's
 * label (size/color/etc.), e.g. "TSHIRT-MED-BLUE" — not a random string, so a
 * vendor (or customer, reading it off a photo caption) can tell at a glance
 * what it refers to. Retries with a numeric suffix on collision, scoped per
 * vendor (see schema.ts — two different vendors can reuse the same code).
 */
export async function generateSku(vendorId: number, productName: string, variantLabel?: string): Promise<string> {
  const base = nameToSkuWord(productName);
  const labelPart = variantLabel ? labelToSkuWord(variantLabel) : "";
  // The sku column holds 40 chars; leave room for a "-NN" collision suffix.
  const candidateBase = (labelPart ? `${base}-${labelPart}` : base).slice(0, 34).replace(/-+$/, "");

  let candidate = candidateBase;
  let suffix = 1;
  while (!(await isSkuAvailable(vendorId, candidate))) {
    suffix += 1;
    candidate = `${candidateBase}-${suffix}`;
  }
  return candidate;
}

async function attachVariants(productRows: (typeof products.$inferSelect)[]): Promise<ProductWithVariants[]> {
  if (productRows.length === 0) return [];
  const variantRows = await db
    .select()
    .from(productVariants)
    .where(inArray(productVariants.productId, productRows.map((p) => p.id)))
    .orderBy(asc(productVariants.id));

  return productRows.map((p) => ({
    ...p,
    variants: variantRows
      .filter((v) => v.productId === p.id)
      .map((v) => ({
        id: v.id,
        sku: v.sku,
        attributes: v.attributes as Record<string, string>,
        priceKobo: v.priceKobo,
        prepMinutes: v.prepMinutes,
        stockQuantity: v.stockQuantity,
        isAvailable: v.isAvailable,
      })),
  }));
}

export async function getAvailableCategories(vendorId: number): Promise<string[]> {
  // A category whose items are all sold out shouldn't be offered.
  const rows = await db
    .selectDistinct({ category: products.category })
    .from(products)
    .innerJoin(productVariants, eq(productVariants.productId, products.id))
    .where(and(eq(products.vendorId, vendorId), eq(products.isAvailable, true), eq(productVariants.isAvailable, true)))
    .orderBy(asc(products.category));
  return rows.map((r) => r.category);
}

/** What a customer can buy in a category: sold-out options and items are left out. */
export async function getItemsForCategory(vendorId: number, category: string): Promise<ProductWithVariants[]> {
  const rows = await db
    .select()
    .from(products)
    .where(and(eq(products.vendorId, vendorId), eq(products.category, category), eq(products.isAvailable, true)))
    .orderBy(asc(products.name), asc(products.id));
  return (await attachVariants(rows))
    .map((p) => ({ ...p, variants: p.variants.filter((v) => v.isAvailable) }))
    .filter((p) => p.variants.length > 0);
}

export async function getProductById(vendorId: number, id: number): Promise<ProductWithVariants | undefined> {
  const rows = await db
    .select()
    .from(products)
    .where(and(eq(products.id, id), eq(products.vendorId, vendorId)))
    .limit(1);
  if (!rows[0]) return undefined;
  return (await attachVariants(rows))[0];
}

type VariantRow = typeof productVariants.$inferSelect;
type ProductRow = typeof products.$inferSelect;

function mapVariantWithProduct(variant: VariantRow, product: ProductRow): Variant & { productId: number; productName: string; imageUrl: string | null } {
  return {
    id: variant.id,
    sku: variant.sku,
    attributes: variant.attributes as Record<string, string>,
    priceKobo: variant.priceKobo,
    prepMinutes: variant.prepMinutes,
    stockQuantity: variant.stockQuantity,
    // Hiding a product hides every variant of it, including via a typed code.
    isAvailable: variant.isAvailable && product.isAvailable,
    productId: product.id,
    productName: product.name,
    imageUrl: product.imageUrl,
  };
}

export async function getVariantById(
  vendorId: number,
  variantId: number
): Promise<(Variant & { productId: number; productName: string; imageUrl: string | null }) | undefined> {
  const rows = await db
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(and(eq(productVariants.id, variantId), eq(products.vendorId, vendorId)))
    .limit(1);
  const row = rows[0];
  return row ? mapVariantWithProduct(row.variant, row.product) : undefined;
}

/** Looks an item up by the short code a customer typed — see schema.ts productVariants.sku. */
export async function getVariantByCode(
  vendorId: number,
  rawCode: string
): Promise<(Variant & { productId: number; productName: string; imageUrl: string | null }) | undefined> {
  const code = normalizeSkuInput(rawCode);
  if (!code) return undefined;
  const rows = await db
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(and(eq(productVariants.vendorId, vendorId), eq(productVariants.sku, code)))
    .limit(1);
  const row = rows[0];
  return row ? mapVariantWithProduct(row.variant, row.product) : undefined;
}

/** Admin listing — includes unavailable items too, unlike getAvailableCategories/getItemsForCategory. */
export async function getAllProducts(vendorId: number): Promise<ProductWithVariants[]> {
  const rows = await db.select().from(products).where(eq(products.vendorId, vendorId)).orderBy(products.category, products.name);
  return attachVariants(rows);
}

export async function createProduct(
  vendorId: number,
  input: { name: string; category: string; description?: string }
): Promise<typeof products.$inferSelect> {
  const [created] = await db
    .insert(products)
    .values({ vendorId, name: input.name, category: input.category, description: input.description ?? "" })
    .returning();
  if (!created) throw new Error("Failed to create product");
  return created;
}

export async function createVariant(
  vendorId: number,
  productId: number,
  input: {
    productName: string;
    attributes?: Record<string, string>;
    priceKobo: number;
    prepMinutes: number;
    stockQuantity?: number | null;
    /** Vendor-chosen code, already normalized — if omitted, one is generated from productName + attributes.label. */
    sku?: string;
  }
): Promise<Variant> {
  const sku = input.sku ?? (await generateSku(vendorId, input.productName, input.attributes?.label));
  const [created] = await db
    .insert(productVariants)
    .values({
      productId,
      vendorId,
      sku,
      attributes: input.attributes ?? {},
      priceKobo: input.priceKobo,
      prepMinutes: input.prepMinutes,
      stockQuantity: input.stockQuantity ?? null,
    })
    .returning();
  if (!created) throw new Error("Failed to create variant");
  return {
    id: created.id,
    sku: created.sku,
    attributes: created.attributes as Record<string, string>,
    priceKobo: created.priceKobo,
    prepMinutes: created.prepMinutes,
    stockQuantity: created.stockQuantity,
    isAvailable: created.isAvailable,
  };
}

/** Convenience for the common case (food, or a goods item the vendor says has no variants): one product with exactly one variant. */
export async function createSingleVariantProduct(
  vendorId: number,
  input: { name: string; category: string; priceKobo: number; prepMinutes: number; sku?: string }
): Promise<{ product: typeof products.$inferSelect; variant: Variant }> {
  const product = await createProduct(vendorId, { name: input.name, category: input.category });
  const variant = await createVariant(vendorId, product.id, {
    productName: input.name,
    priceKobo: input.priceKobo,
    prepMinutes: input.prepMinutes,
    sku: input.sku,
  });
  return { product, variant };
}

export async function setProductAvailability(vendorId: number, id: number, isAvailable: boolean) {
  const [updated] = await db
    .update(products)
    .set({ isAvailable, updatedAt: new Date() })
    .where(and(eq(products.id, id), eq(products.vendorId, vendorId)))
    .returning();
  return updated;
}

/**
 * Deletes a product, unless past orders reference it — those rows must stay
 * intact for order history, so such a product is hidden instead.
 */
export async function deleteProduct(vendorId: number, id: number): Promise<"deleted" | "hidden" | "missing"> {
  const ordered = await db
    .select({ id: orderItems.id })
    .from(orderItems)
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .where(and(eq(productVariants.productId, id), eq(productVariants.vendorId, vendorId)))
    .limit(1);
  if (ordered.length > 0) {
    return (await setProductAvailability(vendorId, id, false)) ? "hidden" : "missing";
  }
  const deleted = await db
    .delete(products)
    .where(and(eq(products.id, id), eq(products.vendorId, vendorId)))
    .returning();
  return deleted.length > 0 ? "deleted" : "missing";
}

export interface CartLine {
  variantId: number;
  productId: number;
  name: string;
  unitPriceKobo: number;
  prepMinutes: number;
  quantity: number;
}

export function computeCartTotalKobo(cart: CartLine[]): number {
  return cart.reduce((sum, line) => sum + line.unitPriceKobo * line.quantity, 0);
}

/** Business rule: quoted ready time is the longest single item in the order, not the sum. */
export function computeEtaMinutes(cart: CartLine[]): number {
  return cart.reduce((max, line) => Math.max(max, line.prepMinutes), 0);
}

/**
 * A generic starter catalog any FOOD vendor can apply during setup instead
 * of building one from scratch — real prices from a real Lagos shawarma
 * spot, generalized (no restaurant-specific branding) so it's a reasonable
 * default to adopt as-is or edit/hide/delete afterward. Every item is a
 * single-variant product (no size/color variants) at a 10-minute ready time.
 * Not applicable to "goods" vendors — see admin-flow.ts sendMenuList.
 */
export const SAMPLE_MENU_TEMPLATE: Array<{ name: string; category: string; priceKobo: number }> = [
  { name: "Beef Shawarma with 1 Hotdog", category: "Shawarma", priceKobo: 200000 },
  { name: "Chicken Shawarma with 2 Hotdogs", category: "Shawarma", priceKobo: 250000 },
  { name: "Enough Chicken Shawarma with 2 Hotdogs", category: "Shawarma", priceKobo: 300000 },
  { name: "Chicken & Beef Shawarma with 3 Hotdogs", category: "Shawarma", priceKobo: 350000 },
  { name: "Enough Chicken & Beef Shawarma with 3 Hotdogs", category: "Shawarma", priceKobo: 400000 },
  { name: "Spaghetti with Chicken (Regular)", category: "Pasta", priceKobo: 270000 },
  { name: "Spaghetti with Chicken (Large)", category: "Pasta", priceKobo: 370000 },
  { name: "Spaghetti with Chicken (Extra Large)", category: "Pasta", priceKobo: 470000 },
  { name: "Spaghetti with Turkey (Regular)", category: "Pasta", priceKobo: 320000 },
  { name: "Spaghetti with Turkey (Large)", category: "Pasta", priceKobo: 370000 },
  { name: "Spaghetti with Turkey (Extra Large)", category: "Pasta", priceKobo: 470000 },
  { name: "Spaghetti with Turkey (Family Size)", category: "Pasta", priceKobo: 520000 },
  { name: "Chicken & Chips", category: "Grill", priceKobo: 400000 },
  { name: "Extra Chicken & Chips", category: "Grill", priceKobo: 650000 },
];

export async function createSampleMenu(vendorId: number): Promise<number> {
  for (const item of SAMPLE_MENU_TEMPLATE) {
    await createSingleVariantProduct(vendorId, { ...item, prepMinutes: 10 });
  }
  return SAMPLE_MENU_TEMPLATE.length;
}

export function defaultPrepMinutes(businessType: BusinessType): number {
  return businessType === "food" ? 10 : 60;
}
