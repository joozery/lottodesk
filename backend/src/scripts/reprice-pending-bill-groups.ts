import mongoose from "mongoose";
import { loadConfig } from "../config";
import { Bill, Period, PrizeResultModel } from "../models";
import { calculateBillDiscount, roundMoney } from "../shared/bill-discount";
import { loadDiscount } from "../services/risk";

const apply = process.argv.includes("--apply");
const explicitPeriodId = process.argv.find((arg) => arg.startsWith("--period="))?.slice("--period=".length);
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB, serverSelectionTimeoutMS: 8000 });

try {
  const [periods, confirmedPeriodIds] = await Promise.all([
    Period.find({}, { _id: 1 }).lean(),
    PrizeResultModel.distinct("periodId"),
  ]);
  const confirmed = new Set(confirmedPeriodIds);
  const pendingPeriodIds = explicitPeriodId
    ? [explicitPeriodId]
    : periods.map((period) => period._id).filter((id) => !confirmed.has(id));
  const bills = await Bill.find({ periodId: { $in: pendingPeriodIds } });
  const groups = new Map<string, typeof bills>();
  for (const bill of bills) {
    const key = `${bill.collectorId}|${bill.periodId}`;
    groups.set(key, [...(groups.get(key) ?? []), bill]);
  }
  const discounts = await loadDiscount();
  const changes: Array<{ bill: (typeof bills)[number]; gross: number; amount: number; outstanding: number; discountAmount: number; discountPercent: number; numberPercent: number; runPercent: number }> = [];
  let manualOverrideGroups = 0;
  let skippedOverpaid = 0;

  for (const group of groups.values()) {
    const numberGross = group.reduce((sum, bill) => sum + bill.lines
      .filter((line) => line.type !== "runTop" && line.type !== "runBottom")
      .reduce((lineSum, line) => lineSum + line.amount, 0), 0);
    const tierPercent = discounts.tiers.reduce((percent, tier) => numberGross >= tier.threshold ? tier.percent : percent, discounts.defaults.number);
    const overrides = group.map((bill) => bill.specialDiscountPercent);
    const uniformOverride = overrides.length > 0 && overrides.every((percent) => typeof percent === "number" && percent === overrides[0]);
    const numberPercent = uniformOverride ? overrides[0]! : tierPercent;
    if (uniformOverride) manualOverrideGroups += 1;
    const runPercent = discounts.defaults.run;

    for (const bill of group) {
      const totals = calculateBillDiscount(bill.lines, numberPercent, runPercent);
      const paidAmount = Math.max(0, roundMoney(bill.amount - bill.outstanding));
      if (paidAmount > totals.amount) { skippedOverpaid += 1; continue; }
      const outstanding = roundMoney(totals.amount - paidAmount);
      const discountPercent = totals.grossAmount > 0 ? roundMoney((totals.discountAmount / totals.grossAmount) * 10000) / 100 : 0;
      if (
        roundMoney(bill.amount) === totals.amount &&
        roundMoney(bill.discountAmount ?? 0) === totals.discountAmount &&
        bill.specialNumberDiscountPercent === numberPercent &&
        bill.specialRunDiscountPercent === runPercent &&
        bill.specialDiscountPercent === (uniformOverride ? numberPercent : undefined)
      ) continue;
      changes.push({ bill, gross: totals.grossAmount, amount: totals.amount, outstanding, discountAmount: totals.discountAmount, discountPercent, numberPercent, runPercent });
    }
  }

  if (apply) {
    for (const item of changes) {
      await Bill.updateOne(
        { _id: item.bill._id, amount: item.bill.amount, outstanding: item.bill.outstanding },
        { $set: {
          grossAmount: item.gross,
          amount: item.amount,
          outstanding: item.outstanding,
          discountAmount: item.discountAmount,
          discountPercent: item.discountPercent,
          specialNumberDiscountPercent: item.numberPercent,
          specialRunDiscountPercent: item.runPercent,
          ...(item.bill.specialDiscountPercent === undefined ? {} : { specialDiscountPercent: item.numberPercent }),
        }, ...(item.bill.specialDiscountPercent === undefined ? { $unset: { specialDiscountPercent: "" } } : {}) },
      );
    }
  }

  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", pendingPeriods: pendingPeriodIds.length, groups: groups.size, bills: bills.length, changedBills: changes.length, updated: apply ? changes.length : 0, manualOverrideGroups, skippedOverpaid, preview: changes.slice(0, 20).map((item) => ({ bill: item.bill.no, periodId: item.bill.periodId, numberPercent: item.numberPercent, runPercent: item.runPercent, oldAmount: item.bill.amount, newAmount: item.amount })) }, null, 2));
} finally {
  await mongoose.disconnect();
}
