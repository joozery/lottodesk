import mongoose from "mongoose";
import { loadConfig } from "../config";
import { Bill } from "../models";
import { loadDiscount } from "../services/risk";
import { calculateBillDiscount } from "../shared/bill-discount";

const config = loadConfig();
const discount = await loadDiscount();
const runPercent = discount.defaults.run;

await mongoose.connect(config.MONGODB_URI, {
  dbName: config.MONGODB_DB,
  serverSelectionTimeoutMS: 8000,
});

const bills = await Bill.find({ $or: [{ specialRunDiscountPercent: { $exists: false } }, { specialRunDiscountPercent: { $ne: runPercent } }] });
let changed = 0;

for (const bill of bills) {
  const numberPercent = bill.specialNumberDiscountPercent ?? bill.discountPercent ?? 0;
  const totals = calculateBillDiscount(bill.lines, numberPercent, runPercent);
  const paidAmount = Math.max(0, bill.amount - bill.outstanding);

  bill.grossAmount = totals.grossAmount;
  bill.specialDiscountPercent = numberPercent;
  bill.specialNumberDiscountPercent = numberPercent;
  bill.specialRunDiscountPercent = runPercent;
  bill.discountAmount = totals.discountAmount;
  bill.discountPercent = totals.grossAmount > 0 ? Math.round((totals.discountAmount / totals.grossAmount) * 10000) / 100 : 0;
  bill.amount = totals.amount;
  bill.outstanding = Math.max(0, Math.round((totals.amount - paidAmount) * 100) / 100);
  await bill.save();
  changed += 1;
}

console.log(JSON.stringify({ found: bills.length, changed, runPercent }));
await mongoose.disconnect();
