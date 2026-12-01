import type { BetType, Exposure, LayoffSheet, Limits, NumberExposure } from "../shared/types";
import { AppSetting, Bill, LayOff } from "../models";

export const BET_TYPES: readonly BetType[] = ["top3", "tod3", "bottom3", "top2", "bottom2", "runTop", "runBottom"];

/** ใช้เลขตามที่คีย์จริงทุกประเภท ไม่รวมเลขโต๊ดที่สลับหลักกัน */
export const normNumber = (_type: string, number: string) => number;
const keyOf = (type: string, number: string) => `${type}:${normNumber(type, number)}`;

/** ค่าเริ่มต้นเมื่อยังไม่เคยบันทึกวงเงิน: เลข 3 ตัวรับไม่เกิน 500 บาทต่อเลข (ตั้งค่าใหม่/ล้างได้ที่ ตั้งค่า > วงเงินรับ) */
export const DEFAULT_LIMITS: Limits = { top3: 500, tod3: 500, bottom3: 500 };

export async function loadLimits(): Promise<Limits> {
  const doc = await AppSetting.findById("limits").lean();
  if (!doc) return { ...DEFAULT_LIMITS };
  const value = (doc.value ?? {}) as Record<string, unknown>;
  const limits: Limits = {};
  for (const t of BET_TYPES) if (typeof value[t] === "number" && value[t] > 0) limits[t] = value[t];
  return limits;
}

export const pubLayoff = (d: { _id: string; no: string; periodId: string; lottery: string; target?: string | null; note?: string | null; lines: readonly { type: string; number: string; amount: number }[]; total: number; actor?: string | null; at: Date }): LayoffSheet => ({
  id: d._id, no: d.no, periodId: d.periodId, lottery: d.lottery as LayoffSheet["lottery"], target: d.target ?? "", note: d.note ?? "",
  lines: d.lines.map((l) => ({ type: l.type as BetType, number: l.number, amount: l.amount })), total: d.total, actor: d.actor ?? "-", at: d.at.toISOString(),
});

/** ยอดซื้อต่อเลขของงวด เทียบวงเงิน หักยอดที่ตีออกไปแล้ว */
export async function computeExposure(periodId: string): Promise<Exposure> {
  const [limits, bills, sheets] = await Promise.all([
    loadLimits(),
    Bill.find({ periodId }, { lines: 1 }).lean(),
    LayOff.find({ periodId }).sort({ at: -1 }).lean(),
  ]);
  const bought = new Map<string, { total: number; todSides: Set<"top" | "bottom"> }>();
  for (const b of bills) for (const l of b.lines) {
    const key = keyOf(l.type, l.number);
    const current = bought.get(key) ?? { total: 0, todSides: new Set<"top" | "bottom">() };
    current.total += l.amount;
    if (l.type === "tod3" && l.todSide) current.todSides.add(l.todSide);
    bought.set(key, current);
  }
  const laid = new Map<string, number>();
  for (const s of sheets) for (const l of s.lines) laid.set(keyOf(l.type, l.number), (laid.get(keyOf(l.type, l.number)) ?? 0) + l.amount);

  const rows: NumberExposure[] = [...bought].map(([key, boughtData]) => {
    const [type, number] = key.split(":") as [BetType, string];
    const total = boughtData.total;
    const limit = limits[type] ?? null;
    const laidOff = laid.get(key) ?? 0;
    const retained = total - laidOff;
    return {
      type, number, ...(type === "tod3" && boughtData.todSides.size ? { todSides: [...boughtData.todSides] } : {}), total, limit,
      over: limit === null ? 0 : Math.max(0, total - limit),
      laidOff, retained,
      excess: limit === null ? 0 : Math.max(0, retained - limit),
    };
  });
  rows.sort((a, b) => b.excess - a.excess || b.over - a.over || b.total - a.total || a.number.localeCompare(b.number));
  const sum = (xs: Iterable<number>) => [...xs].reduce((s, n) => s + n, 0);
  return { limits, rows, sheets: sheets.map(pubLayoff), totalBought: sum([...bought.values()].map((entry) => entry.total)), totalLaidOff: sum(laid.values()) };
}

/** ส่วนลดตั้งต้นและส่วนลดขั้นบันไดแยกตามประเภทการแทง */
export interface DiscountTier { threshold: number; percent: number }
export interface DiscountDefaults { number: number; run: number }
export type DiscountTiers = DiscountTier[];
export interface DiscountConfig { defaults: DiscountDefaults; tiers: DiscountTiers }
export const DEFAULT_DISCOUNTS: DiscountDefaults = { number: 0, run: 0 };

export async function loadDiscount(): Promise<DiscountConfig> {
  const doc = await AppSetting.findById("discount").lean();
  const value = (doc?.value ?? {}) as Record<string, unknown>;
  const rawDefaults = value.defaults && typeof value.defaults === "object" ? value.defaults as Record<string, unknown> : value;
  const legacyDefault = typeof value.below === "number" ? value.below : 0;
  const legacyNumber = typeof rawDefaults.top3 === "number" ? rawDefaults.top3 : legacyDefault;
  const legacyRun = typeof rawDefaults.runTop === "number" ? rawDefaults.runTop : legacyNumber;
  const defaults: DiscountDefaults = {
    number: typeof rawDefaults.number === "number" ? rawDefaults.number : legacyNumber,
    run: typeof rawDefaults.run === "number" ? rawDefaults.run : legacyRun,
  };
  const rawTiers = value.tiers;
  const legacyTiers = rawTiers && typeof rawTiers === "object" && !Array.isArray(rawTiers) ? rawTiers as Record<string, unknown> : {};
  const rows = Array.isArray(rawTiers) ? rawTiers : Object.values(legacyTiers).find(Array.isArray) ?? [];
  const tiers = rows.filter((row): row is DiscountTier => !!row && typeof row === "object" && typeof (row as Record<string, unknown>).threshold === "number" && typeof (row as Record<string, unknown>).percent === "number").sort((a, b) => a.threshold - b.threshold);
  return { defaults, tiers };
}
