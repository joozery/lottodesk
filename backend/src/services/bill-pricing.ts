import { Bill, Period, PrizeResultModel } from "../models";
import { calculateBillDiscount, roundMoney } from "../shared/bill-discount";
import { loadDiscount } from "./risk";

export async function repriceBillGroup(collectorId: string, periodId: string) {
  const bills = await Bill.find({ collectorId, periodId });
  if (!bills.length) return;
  const numberGross = bills.reduce((sum, bill) => sum + bill.lines
    .filter((line) => line.type !== "runTop" && line.type !== "runBottom")
    .reduce((lineSum, line) => lineSum + line.amount, 0), 0);
  const config = await loadDiscount();
  const tierPercent = config.tiers.reduce((percent, tier) => numberGross >= tier.threshold ? tier.percent : percent, config.defaults.number);
  const overrides = bills.map((bill) => bill.specialDiscountPercent);
  const hasUniformOverride = overrides.every((percent) => typeof percent === "number" && percent === overrides[0]);
  const numberPercent = hasUniformOverride ? overrides[0]! : tierPercent;
  const runPercent = config.defaults.run;

  for (const bill of bills) {
    const totals = calculateBillDiscount(bill.lines, numberPercent, runPercent);
    const paidAmount = Math.max(0, roundMoney(bill.amount - bill.outstanding));
    if (paidAmount > totals.amount) continue;
    const outstanding = roundMoney(totals.amount - paidAmount);
    const discountPercent = totals.grossAmount > 0
      ? roundMoney((totals.discountAmount / totals.grossAmount) * 10000) / 100
      : 0;
    const currentOverride = hasUniformOverride ? numberPercent : undefined;
    if (
      roundMoney(bill.amount) === totals.amount &&
      roundMoney(bill.discountAmount ?? 0) === totals.discountAmount &&
      bill.specialNumberDiscountPercent === numberPercent &&
      bill.specialRunDiscountPercent === runPercent &&
      bill.specialDiscountPercent === currentOverride
    ) continue;

    bill.set({
      grossAmount: totals.grossAmount,
      discountAmount: totals.discountAmount,
      discountPercent,
      specialNumberDiscountPercent: numberPercent,
      specialRunDiscountPercent: runPercent,
      specialDiscountPercent: currentOverride,
      amount: totals.amount,
      outstanding,
    });
    await bill.save();
  }
}

export async function repricePendingBillGroups() {
  const [periods, confirmedPeriodIds] = await Promise.all([
    Period.find({}, { _id: 1 }).lean(),
    PrizeResultModel.distinct("periodId"),
  ]);
  const confirmed = new Set(confirmedPeriodIds);
  const pendingIds = periods.map((period) => period._id).filter((id) => !confirmed.has(id));
  const groupKeys = await Bill.distinct("collectorId", { periodId: { $in: pendingIds } });
  const periodGroups = await Bill.distinct("periodId", { periodId: { $in: pendingIds } });
  await Promise.all(periodGroups.flatMap((periodId) => groupKeys.map((collectorId) => repriceBillGroup(collectorId, periodId))));
}
