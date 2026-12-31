import mongoose from "mongoose";
import { loadConfig } from "../config";
import { Bill, Dealer } from "../models";
import { calculateBillDiscount, roundMoney } from "../shared/bill-discount";
import { loadDiscount } from "../services/risk";

const apply = process.argv.includes("--apply");
const collectorName = process.argv.find((arg) => arg.startsWith("--collector="))?.slice("--collector=".length);
const periodId = process.argv.find((arg) => arg.startsWith("--period="))?.slice("--period=".length);
if (!collectorName || !periodId) throw new Error("Pass --collector and --period");
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB, serverSelectionTimeoutMS: 8000 });

try {
  const dealer = await Dealer.findOne({ "collectors.name": collectorName }).lean();
  const collector = dealer?.collectors.find((item) => item.name === collectorName);
  if (!collector) throw new Error("Collector not found");
  const bills = await Bill.find({ collectorId: collector._id, periodId });
  if (!bills.length) throw new Error("No bills found for the group");
  const discounts = await loadDiscount();
  const numberGross = roundMoney(bills.reduce((sum, bill) => sum + bill.lines
    .filter((line) => line.type !== "runTop" && line.type !== "runBottom")
    .reduce((lineSum, line) => lineSum + line.amount, 0), 0));
  const numberPercent = discounts.tiers.reduce((percent, tier) => numberGross >= tier.threshold ? tier.percent : percent, discounts.defaults.number);
  const runPercent = discounts.defaults.run;
  const manualOverrides = bills.filter((bill) => typeof bill.specialDiscountPercent === "number");
  const changes = bills.flatMap((bill) => {
    if (typeof bill.specialDiscountPercent === "number") return [];
    const totals = calculateBillDiscount(bill.lines, numberPercent, runPercent);
    const paidAmount = Math.max(0, roundMoney(bill.amount - bill.outstanding));
    if (paidAmount > totals.amount) return [];
    const outstanding = roundMoney(totals.amount - paidAmount);
    const discountPercent = totals.grossAmount > 0 ? roundMoney((totals.discountAmount / totals.grossAmount) * 10000) / 100 : 0;
    if (roundMoney(bill.amount) === totals.amount && roundMoney(bill.discountAmount ?? 0) === totals.discountAmount) return [];
    return [{ bill, totals, outstanding, discountPercent }];
  });

  if (apply) {
    for (const item of changes) {
      await Bill.updateOne(
        { _id: item.bill._id, amount: item.bill.amount, outstanding: item.bill.outstanding },
        { $set: {
          grossAmount: item.totals.grossAmount,
          amount: item.totals.amount,
          outstanding: item.outstanding,
          discountAmount: item.totals.discountAmount,
          discountPercent: item.discountPercent,
          specialNumberDiscountPercent: numberPercent,
          specialRunDiscountPercent: runPercent,
        } },
      );
    }
  }

  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", collector: collector.name, periodId, billCount: bills.length, gross: numberGross, numberPercent, runPercent, manualOverrides: manualOverrides.length, changes: changes.length, updated: apply ? changes.length : 0, oldAmount: roundMoney(bills.reduce((sum, bill) => sum + bill.amount, 0)), newAmount: roundMoney(bills.reduce((sum, bill) => sum + (changes.find((item) => item.bill._id === bill._id)?.totals.amount ?? bill.amount), 0)), sampleBills: changes.slice(0, 12).map((item) => item.bill.no) }, null, 2));
} finally {
  await mongoose.disconnect();
}
