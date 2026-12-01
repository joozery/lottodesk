export type Lottery = "thai" | "lao";
export type LotteryFilter = "all" | Lottery;

export interface Period {
  id: string;
  lottery: Lottery;
  /** YYYY-MM-DD */
  drawDate: string;
  status: "confirmed" | "pending";
  limitedNumbers?: string[];
  closedNumbers?: string[];
  limitedAmounts?: Record<string, number>;
  limitedRates?: Record<string, Partial<Rates>>;
  limitedRate?: Partial<Rates>;
  rates?: Partial<Rates>;
}

export interface Collector {
  id: string;
  name: string;
}

export interface Dealer {
  id: string;
  name: string;
  collectors: Collector[];
}

export type BetType = "top3" | "tod3" | "bottom3" | "top2" | "bottom2" | "runTop" | "runBottom";

export interface BetLine {
  type: BetType;
  number: string;
  amount: number;
  /** For tod3: omit/top = compare with 3-digit top result; bottom = compare with last3 results. */
  todSide?: "top" | "bottom";
  /** true = use the period's limited-number rate; false = use the normal rate */
  useLimitedRate?: boolean;
}

/** อัตราจ่าย (จ่ายกี่เท่าของยอดแทง) ของแต่ละประเภทการแทง */
export type Rates = Record<BetType, number>;

export interface Bill {
  id: string;
  no: string;
  collectorId: string;
  sheet: number;
  lottery: Lottery;
  periodId: string;
  /** ผลรวมของ lines */
  amount: number;
  grossAmount?: number;
  discountPercent?: number;
  /** ส่วนลดพิเศษที่ผู้ใช้กำหนดเฉพาะบิลนี้ */
  specialDiscountPercent?: number;
  specialNumberDiscountPercent?: number;
  specialRunDiscountPercent?: number;
  discountAmount?: number;
  lines: BetLine[];
  /** เงินรางวัล คำนวณจากผลรางวัลของงวด (0 ถ้ายังไม่มีผล) */
  prize: number;
  /** อัตราจ่ายที่ใช้คำนวณบิลนี้ (ตามเจ้ามือ/ลูกค้า) — ไม่ระบุ = อัตราเริ่มต้น */
  rates?: Rates;
  rateOverrides?: Record<string, Partial<Rates>>;
  /** ยอดค้างชำระของบิลนี้ (0 = ชำระแล้ว) */
  outstanding: number;
  createdAt: string;
}

export interface Activity {
  id: string;
  at: string;
  actor: string;
  text: string;
  collectorId: string;
  lottery: Lottery;
}

export interface Payment {
  id: string;
  at: string;
  collectorId: string;
  lottery: Lottery;
  periodId: string;
  direction: "in" | "out";
  amount: number;
  note: string;
  billId?: string | null;
  /** true = ผู้ใช้บันทึกเอง (เก็บในเบราว์เซอร์), ไม่มี = ข้อมูลตัวอย่าง */
  recorded?: boolean;
}

export interface Ledger {
  bills: Bill[];
  activities: Activity[];
  payments: Payment[];
}

export interface LedgerFilter {
  lottery: LotteryFilter;
  /** ระบุงวดเดียว; null ใช้ช่วงวันที่กับประเภทหวยที่เลือก */
  periodId: string | null;
  /** YYYY-MM-DD ใช้เมื่อ periodId เป็น null */
  from: string;
  to: string;
}

/** วงเงินรับสูงสุดต่อเลข แยกตามประเภท (ไม่ตั้ง = ไม่จำกัด) */
export type Limits = Partial<Record<BetType, number>>;

export interface NumberExposure {
  type: BetType;
  number: string;
  /** ฝั่งที่เลขโต๊ดถูกคีย์ไว้ ใช้แยกโต๊ดบน/โต๊ดล่างตอนแสดงผล */
  todSides?: ("top" | "bottom")[];
  /** ยอดซื้อรวมของเลขนี้ในงวด */
  total: number;
  limit: number | null;
  /** ยอดที่เกินวงเงิน (ก่อนหักที่ตีออก) */
  over: number;
  laidOff: number;
  /** ยอดที่เรารับเอง = ยอดซื้อ − ตีออก */
  retained: number;
  /** ยอดที่ยังเกินวงเงินอยู่หลังหักที่ตีออกแล้ว */
  excess: number;
}

export interface LayoffSheet {
  id: string;
  no: string;
  periodId: string;
  lottery: Lottery;
  target: string;
  note: string;
  lines: BetLine[];
  total: number;
  actor: string;
  at: string;
}

export interface Exposure {
  limits: Limits;
  rows: NumberExposure[];
  sheets: LayoffSheet[];
  totalBought: number;
  totalLaidOff: number;
}

/** แจ้งเตือนตอนคีย์โพยว่าเลขไหนเกินวงเงิน */
export interface BillWarning {
  type: BetType;
  number: string;
  total: number;
  limit: number;
  excess: number;
}
