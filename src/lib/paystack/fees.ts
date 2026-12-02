/**
 * Paystack Nigeria's standard local-card fee: 1.5% + ₦100, with the ₦100
 * waived under ₦2,500 and the total fee capped at ₦2,000. This computes how
 * much to actually charge the customer so that after Paystack deducts its
 * real fee from the vendor's subaccount share, the vendor still nets exactly
 * `orderTotalKobo` — i.e. the customer bears the processing fee, not the
 * vendor or the platform.
 *
 * This is an estimate (Paystack calculates the real fee at charge time), so
 * the vendor's actual settlement may land a few kobo off `orderTotalKobo`.
 */
export function calculateCustomerChargeKobo(orderTotalKobo: number): {
  customerChargeKobo: number;
  feeKobo: number;
} {
  const orderTotalNaira = orderTotalKobo / 100;

  const toResult = (chargeNaira: number) => {
    const customerChargeKobo = Math.round(chargeNaira * 100);
    return { customerChargeKobo, feeKobo: customerChargeKobo - orderTotalKobo };
  };

  // Bracket 1: no flat ₦100 fee if the charged amount itself stays under ₦2,500.
  const noFlatFeeCharge = orderTotalNaira / 0.985;
  if (noFlatFeeCharge < 2500) {
    return toResult(noFlatFeeCharge);
  }

  // Bracket 2: 1.5% + ₦100, uncapped.
  const withFlatFeeCharge = (orderTotalNaira + 100) / 0.985;
  const impliedFee = withFlatFeeCharge * 0.015 + 100;
  if (impliedFee <= 2000) {
    return toResult(withFlatFeeCharge);
  }

  // Bracket 3: fee capped at ₦2,000 flat.
  return toResult(orderTotalNaira + 2000);
}
