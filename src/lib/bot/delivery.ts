// Delivery pricing by distance: base fee + rate per km, each vendor's own rates.
// Distance is the straight line between the two location pins plus an allowance
// for roads, so it needs no maps service and can't be cut off by a quota.
import type { Vendor } from "@/lib/vendor/vendor";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export const DEFAULT_BASE_KOBO = 50_000;
export const DEFAULT_PER_KM_KOBO = 15_000;
const ROAD_FACTOR = 1.3;

/** Estimated road distance in km, to one decimal place. */
export function estimateRoadKm(from: Coordinates, to: Coordinates): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(rad(to.latitude - from.latitude) / 2) ** 2 +
    Math.cos(rad(from.latitude)) * Math.cos(rad(to.latitude)) * Math.sin(rad(to.longitude - from.longitude) / 2) ** 2;
  const straightKm = 2 * 6371 * Math.asin(Math.sqrt(a));
  return Math.round(straightKm * ROAD_FACTOR * 10) / 10;
}

/** The vendor's distance rates and pickup pin, or null if they only charge the flat fee. */
export function distancePricing(vendor: Vendor) {
  const { pickupLat, pickupLng, deliveryBaseKobo, deliveryPerKmKobo } = vendor;
  if (pickupLat == null || pickupLng == null || deliveryBaseKobo == null || deliveryPerKmKobo == null) return null;
  return {
    pickup: { latitude: pickupLat, longitude: pickupLng },
    baseKobo: deliveryBaseKobo,
    perKmKobo: deliveryPerKmKobo,
  };
}

/**
 * The fee for one delivery. Falls back to the vendor's flat fee (km is null)
 * when they have no distance rates or the customer typed an address.
 */
export function quoteDelivery(vendor: Vendor, dropOff?: Coordinates): { feeKobo: number; km: number | null } {
  const pricing = distancePricing(vendor);
  if (!pricing || !dropOff) return { feeKobo: vendor.deliveryFeeKobo ?? 0, km: null };
  const km = estimateRoadKm(pricing.pickup, dropOff);
  // Rounded up to the nearest ₦10 so customers don't see odd kobo.
  return { feeKobo: Math.ceil((pricing.baseKobo + pricing.perKmKobo * km) / 1000) * 1000, km };
}
