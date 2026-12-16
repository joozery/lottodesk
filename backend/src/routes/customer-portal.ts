import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../middleware/http";
import { Bill, Dealer, Period, PrizeResultModel, nextSeq } from "../models";
import { pubDealer, pubPeriod, pubBill, pubPrize } from "../serialize";
import { buildLedger } from "../services/ledger";
import { loadRateConfig, resolveRates } from "../services/rates";
import { linePrize, RATES } from "../shared/prize-calc";

const DIGITS = { top3: 3, tod3: 3, bottom3: 3, top2: 2, bottom2: 2, runTop: 1, runBottom: 1 } as const;
const line = z.object({ type: z.enum(["top3", "tod3", "bottom3", "top2", "bottom2", "runTop", "runBottom"]), number: z.string().regex(/^\d+$/), amount: z.number().positive().max(10_000_000), todSide: z.enum(["top", "bottom"]).optional(), useLimitedRate: z.boolean().optional() }).superRefine((l, ctx) => { if (l.number.length !== DIGITS[l.type]) ctx.addIssue({ code: "custom", message: "จำนวนหลักไม่ถูกต้อง", path: ["number"] }); });
const autoBody = z.object({ collectorId: z.string().min(1), periodId: z.string().min(1), sheet: z.number().int().min(1), lines: z.array(line).min(1).max(500), discountPercent: z.number().min(0).max(100).default(0), numberDiscountPercent: z.number().min(0).max(100).optional(), runDiscountPercent: z.number().min(0).max(100).optional() });

const allowed = (req: any, id: string) => (req.customer?.collectorIds ?? []).includes(id);
const periodList = async () => { const periods = await Period.find().sort({ drawDate: -1 }).lean(); const results = new Set((await PrizeResultModel.find({}, { periodId: 1 }).lean()).map((x) => x.periodId)); return periods.map((p) => ({ ...pubPeriod(p), status: results.has(p._id) ? "confirmed" : "pending" })); };

export function customerPortalRouter() {
  const r = Router();
  r.get("/me", (req, res) => res.json(req.customer));
  r.get("/periods", async (_req, res) => res.json(await periodList()));
  r.get("/dealers", async (req, res) => {
    const dealers = await Dealer.find({ "collectors._id": { $in: req.customer!.collectorIds } }).lean();
    res.json(dealers.map((d) => ({ ...pubDealer(d), collectors: pubDealer(d).collectors.filter((c) => req.customer!.collectorIds.includes(c.id)) })));
  });
  r.get("/ledger", async (req, res) => {
    const q = z.object({ periodId: z.string().optional(), from: z.string().default("0000-01-01"), to: z.string().default("9999-12-31") }).parse(req.query);
    const ledger = await buildLedger({ lottery: "all", periodId: q.periodId ?? null, from: q.from, to: q.to });
    const ids = new Set(req.customer!.collectorIds);
    const periodIds = [...new Set(ledger.bills.filter((b) => ids.has(b.collectorId)).map((b) => b.periodId))];
    const resultRows = await PrizeResultModel.find({ periodId: { $in: periodIds } }).lean();
    const resultByPeriod = new Map(resultRows.map((row) => [row.periodId, pubPrize(row)]));
    const bills = ledger.bills.filter((b) => ids.has(b.collectorId)).map((bill) => {
      const result = resultByPeriod.get(bill.periodId);
      const winningLines = result ? bill.lines.map((line) => {
        const rates = bill.rates ?? RATES;
        const lineRates = line.useLimitedRate === false ? rates : { ...rates, ...(bill.rateOverrides?.[line.number] ?? {}) };
        return { ...line, prize: linePrize(line, bill.lottery, result, lineRates) };
      }).filter((line) => line.prize > 0) : [];
      return { ...bill, winningLines };
    });
    res.json({ bills, payments: ledger.payments.filter((p) => ids.has(p.collectorId)), activities: ledger.activities.filter((a) => ids.has(a.collectorId)) });
  });
  r.put("/bills/auto", async (req, res) => {
    const b = parse(autoBody, req.body);
    if (!allowed(req, b.collectorId)) throw new HttpError(403, "บัญชีนี้ไม่มีสิทธิ์เข้าถึงลูกค้ารายนี้");
    if (await PrizeResultModel.exists({ periodId: b.periodId })) throw new HttpError(409, "งวดนี้ประกาศผลแล้ว ไม่สามารถแก้ไขโพยได้");
    const [period, dealer] = await Promise.all([Period.findById(b.periodId).lean(), Dealer.findOne({ "collectors._id": b.collectorId }).lean()]);
    if (!period || !dealer) throw new HttpError(400, "ไม่พบงวดหรือลูกค้า");
    const collector = dealer.collectors.find((c) => c._id === b.collectorId);
    if (!collector) throw new HttpError(400, "ไม่พบลูกค้า");
    const gross = b.lines.reduce((s, x) => s + x.amount, 0);
    const numberGross = b.lines.filter((x) => !x.type.startsWith("run")).reduce((s, x) => s + x.amount, 0);
    const runGross = gross - numberGross;
    const numberDiscount = b.numberDiscountPercent ?? b.discountPercent;
    const runDiscount = b.runDiscountPercent ?? b.discountPercent;
    const discount = Math.round((numberGross * numberDiscount + runGross * runDiscount)) / 100;
    const amount = Math.round((gross - discount) * 100) / 100;
    const existing = await Bill.findOne({ collectorId: b.collectorId, periodId: b.periodId, sheet: b.sheet });
    const bill = existing ?? new Bill({ no: `B-${Number(period.drawDate.slice(0, 4)) + 543}-${String(await nextSeq("bill")).padStart(4, "0")}`, collectorId: b.collectorId, sheet: b.sheet, lottery: period.lottery, periodId: b.periodId });
    bill.set({ sheet: b.sheet, lines: b.lines, grossAmount: gross, discountPercent: gross ? Math.round((discount / gross) * 10000) / 100 : 0, specialNumberDiscountPercent: numberDiscount, specialRunDiscountPercent: runDiscount, discountAmount: discount, amount, outstanding: amount, rates: resolveRates(await loadRateConfig(), period.rates ?? {}) });
    await bill.save();
    res.json({ ...pubBill(bill.toObject()), prize: 0 });
  });
  r.delete("/bills/:id", async (req, res) => {
    const bill = await Bill.findById(req.params.id);
    if (!bill || !allowed(req, bill.collectorId)) throw new HttpError(404, "ไม่พบบิล");
    if (await PrizeResultModel.exists({ periodId: bill.periodId })) throw new HttpError(409, "งวดนี้ประกาศผลแล้ว ไม่สามารถแก้ไขโพยได้");
    await bill.deleteOne();
    res.status(204).end();
  });
  return r;
}
