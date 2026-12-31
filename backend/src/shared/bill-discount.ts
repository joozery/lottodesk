export interface BillDiscountTotals {
  grossAmount: number;
  numberGross: number;
  runGross: number;
  discountAmount: number;
  amount: number;
}

/** Keep bill totals in cents and calculate the two discount groups from their own lines. */
export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateBillDiscount(
  lines: Iterable<{ type: string; amount: number }>,
  numberPercent: number,
  runPercent: number,
): BillDiscountTotals {
  let numberGross = 0;
  let runGross = 0;
  for (const line of lines) {
    if (line.type === "runTop" || line.type === "runBottom") runGross += line.amount;
    else numberGross += line.amount;
  }
  const grossAmount = roundMoney(numberGross + runGross);
  const discountAmount = roundMoney((numberGross * numberPercent + runGross * runPercent) / 100);
  return {
    grossAmount,
    numberGross: roundMoney(numberGross),
    runGross: roundMoney(runGross),
    discountAmount,
    amount: roundMoney(grossAmount - discountAmount),
  };
}
