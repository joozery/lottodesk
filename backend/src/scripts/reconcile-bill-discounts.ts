import mongoose from "mongoose";
import { loadConfig } from "../config";
import { Bill, Dealer } from "../models";
import { calculateBillDiscount, roundMoney } from "../shared/bill-discount";
import { loadDiscount } from "../services/risk";

const apply = process.argv.includes("--apply");
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, {
  dbName: config.MONGODB_DB,
  serverSelectionTimeoutMS: 8000,
});

try {
  const bills = await Bill.find().lean();
  const inspectGrossArg = process.argv.find((arg) => arg.startsWith("--inspect-group-gross="));
  const inspectDiscountArg = process.argv.find((arg) => arg.startsWith("--inspect-group-discount="));
  const inspectRatesArg = process.argv.find((arg) => arg.startsWith("--inspect-rates="));
  if (inspectGrossArg || inspectDiscountArg || inspectRatesArg) {
    const discountConfig = await loadDiscount();
    const targetGross = inspectGrossArg ? Number(inspectGrossArg.split("=")[1]) : undefined;
    const targetDiscount = inspectDiscountArg ? Number(inspectDiscountArg.split("=")[1]) : undefined;
    const targetRates = inspectRatesArg ? (inspectRatesArg.split("=")[1] ?? "").split(",").map(Number).sort((a, b) => a - b) : undefined;
    const groups = new Map<string, typeof bills>();
    for (const bill of bills) {
      const key = `${bill.collectorId}|${bill.periodId}`;
      groups.set(key, [...(groups.get(key) ?? []), bill]);
    }
    const dealers = await Dealer.find().lean();
    const collectorNames = new Map(dealers.flatMap((dealer) => dealer.collectors.map((collector) => [collector._id, collector.name] as const)));
    const matches = [...groups.entries()].flatMap(([key, group]) => {
      const gross = roundMoney(group.reduce((sum, bill) => sum + bill.lines.reduce((lineSum, line) => lineSum + line.amount, 0), 0));
      const amount = roundMoney(group.reduce((sum, bill) => sum + bill.amount, 0));
      const discountAmount = roundMoney(gross - amount);
      const numberRates = [...new Set(group.map((bill) => bill.specialNumberDiscountPercent ?? bill.specialDiscountPercent ?? bill.discountPercent ?? 0))].sort((a, b) => a - b);
      const currentTierPercent = discountConfig.tiers.reduce((percent, tier) => gross >= tier.threshold ? tier.percent : percent, discountConfig.defaults.number);
      if (targetGross !== undefined && Math.abs(gross - targetGross) > 0.01) return [];
      if (targetDiscount !== undefined && Math.abs(discountAmount - targetDiscount) > 0.01) return [];
      if (targetRates && JSON.stringify(numberRates) !== JSON.stringify(targetRates)) return [];
      const separator = key.indexOf("|");
      const collectorId = key.slice(0, separator);
      const periodId = key.slice(separator + 1);
      return [{
        collector: collectorNames.get(collectorId) ?? collectorId,
        periodId,
        gross,
        amount,
        discountAmount,
        currentTierPercent,
        billCount: group.length,
        numberRates,
        runRates: [...new Set(group.map((bill) => bill.specialRunDiscountPercent ?? null))],
      }];
    });
    console.log(JSON.stringify({ inspectGroupGross: targetGross, matches }, null, 2));
  }
  const changes: Array<{ id: string; no: string; gross: number; amount: number; outstanding: number; discountAmount: number; discountPercent: number }> = [];
  let skippedAmbiguousRunRates = 0;
  let skippedOverpaid = 0;

  for (const bill of bills) {
    const hasRunLines = bill.lines.some((line) => line.type === "runTop" || line.type === "runBottom");
    if (hasRunLines && typeof bill.specialRunDiscountPercent !== "number") {
      skippedAmbiguousRunRates += 1;
      continue;
    }

    const numberPercent = bill.specialNumberDiscountPercent ?? bill.specialDiscountPercent ?? bill.discountPercent ?? 0;
    const runPercent = bill.specialRunDiscountPercent ?? 0;
    const totals = calculateBillDiscount(bill.lines, numberPercent, runPercent);
    const paid = Math.max(0, roundMoney((bill.amount ?? 0) - (bill.outstanding ?? 0)));
    if (paid > totals.amount) {
      skippedOverpaid += 1;
      continue;
    }
    const outstanding = roundMoney(totals.amount - paid);
    const discountPercent = totals.grossAmount > 0
      ? roundMoney((totals.discountAmount / totals.grossAmount) * 10000) / 100
      : 0;
    if (
      roundMoney(bill.grossAmount ?? 0) === totals.grossAmount &&
      roundMoney(bill.discountAmount ?? 0) === totals.discountAmount &&
      roundMoney(bill.amount ?? 0) === totals.amount &&
      roundMoney(bill.outstanding ?? 0) === outstanding
    ) continue;

    changes.push({
      id: bill._id,
      no: bill.no,
      gross: totals.grossAmount,
      amount: totals.amount,
      outstanding,
      discountAmount: totals.discountAmount,
      discountPercent,
    });
  }

  if (apply) {
    for (const change of changes) {
      await Bill.updateOne(
        { _id: change.id },
        { $set: {
          grossAmount: change.gross,
          amount: change.amount,
          outstanding: change.outstanding,
          discountAmount: change.discountAmount,
          discountPercent: change.discountPercent,
        } },
      );
    }
  }

  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", scanned: bills.length, candidates: changes.length, updated: apply ? changes.length : 0, skippedAmbiguousRunRates, skippedOverpaid, sample: changes.slice(0, 10).map(({ id: _id, ...change }) => change) }, null, 2));
} finally {
  await mongoose.disconnect();
}
