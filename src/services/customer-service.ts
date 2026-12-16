import type { BetLine, Bill, Dealer, Period } from "@/lib/types";
import { api } from "./api";

export interface CustomerSession { id: string; code: string; name: string; collectorIds: string[] }
export interface CustomerAccount { id: string; code: string; name: string; collectorIds: string[]; active: boolean; createdAt: string | null }
export interface CustomerLedger { bills: (Bill & { prize: number; winningLines?: (BetLine & { prize: number })[] })[]; payments: unknown[]; activities: unknown[] }
export const customerLogin = (code: string, password: string) => api<CustomerSession>("/customer-auth/login", { method: "POST", body: { code, password }, noRedirect: true });
export const customerLogout = () => api<void>("/customer-auth/logout", { method: "POST", noRedirect: true });
export const customerMe = () => api<CustomerSession>("/customer/me", { noRedirect: true });
export const fetchCustomerPeriods = () => api<Period[]>("/customer/periods");
export const fetchCustomerDealers = () => api<Dealer[]>("/customer/dealers");
export const fetchCustomerLedger = (periodId?: string) => api<CustomerLedger>("/customer/ledger", { query: { periodId } });
export const autoSaveCustomerBill = (body: { collectorId: string; periodId: string; sheet: number; lines: BetLine[]; discountPercent?: number; numberDiscountPercent?: number; runDiscountPercent?: number }) => api<Bill & { prize: number }>("/customer/bills/auto", { method: "PUT", body });
export const deleteCustomerBill = (billId: string) => api<void>(`/customer/bills/${billId}`, { method: "DELETE" });
export const fetchCustomerAccounts = () => api<CustomerAccount[]>("/customer-accounts");
export const createCustomerAccount = (body: { code: string; name: string; password: string; collectorIds: string[] }) => api<CustomerAccount>("/customer-accounts", { method: "POST", body });
export const updateCustomerAccount = (id: string, body: Partial<{ code: string; name: string; password: string; collectorIds: string[]; active: boolean }>) => api<CustomerAccount>(`/customer-accounts/${id}`, { method: "PATCH", body });
export const deleteCustomerAccount = (id: string) => api<void>(`/customer-accounts/${id}`, { method: "DELETE" });
