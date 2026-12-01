// Service เจ้ามือ งวด และ ledger — เรียก API จริง
import type { BetLine, Bill, BillWarning, Dealer, Ledger, LedgerFilter, Lottery, Period } from "@/lib/types";
import { api } from "./api";

export const fetchDealers = () => api<Dealer[]>("/dealers");

/** งวดที่มีผลรางวัลแล้ว = ยืนยันผลแล้ว */
export const fetchPeriods = () => api<Period[]>("/periods");
export const createPeriod = (lottery: Lottery, drawDate: string) =>
  api<Period>("/periods", { method: "POST", body: { lottery, drawDate } });
export const updateLimitedNumbers = (periodId: string, numbers: string[], limits: Record<string, number> = {}, rates: Record<string, number> = {}, limitedRates: Record<string, Record<string, number>> = {}, limitedRate: Record<string, number> = {}, closedNumbers: string[] = []) => api<Period>(`/periods/${periodId}/limited-numbers`, { method: "PATCH", body: { numbers, closedNumbers, limits, rates, limitedRates, limitedRate } });

export const fetchLedger = (filter: LedgerFilter) =>
  api<Ledger>("/ledger", { query: { lottery: filter.lottery, periodId: filter.periodId ?? undefined, from: filter.from || undefined, to: filter.to || undefined } });

/** คืนเจ้ามือที่อัปเดตแล้ว (รวมลูกค้าใหม่) */
export interface NewBill {
  collectorId: string;
  periodId: string;
  lines: BetLine[];
  paid?: boolean;
  discountPercent?: number;
  specialDiscountPercent?: number;
  paidAmount?: number;
}
export const createBill = (bill: NewBill) => api<Omit<Bill, "prize" | "rates"> & { warnings?: BillWarning[] }>("/bills", { method: "POST", body: bill });
export const autoSaveBill = (bill: { collectorId: string; periodId: string; sheet: number; lines: BetLine[]; discountPercent: number; numberDiscountPercent: number; runDiscountPercent: number; paidAmount: number }) =>
  api<Bill>("/bills/auto", { method: "PUT", body: bill });
export const updateBillLines = (billId: string, lines: BetLine[]) => api<Bill>(`/bills/${billId}/lines`, { method: "PATCH", body: { lines } });
export const updateBillDiscount = (billId: string, numberDiscountPercent: number, runDiscountPercent: number) => api<Bill>(`/bills/${billId}/discount`, { method: "PATCH", body: { numberDiscountPercent, runDiscountPercent } });
export const deleteBill = (billId: string) => api<void>(`/bills/${billId}`, { method: "DELETE" });

export const createDealer = (name: string) => api<Dealer>("/dealers", { method: "POST", body: { name } });

export const createCollector = (dealerId: string, name: string) =>
  api<Dealer>(`/dealers/${dealerId}/collectors`, { method: "POST", body: { name } });

export const renameCollector = (dealerId: string, collectorId: string, name: string) =>
  api<Dealer>(`/dealers/${dealerId}/collectors/${collectorId}`, { method: "PATCH", body: { name } });
