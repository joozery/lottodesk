"use client";

import Link from "next/link";
import { useState, type ComponentType } from "react";
import { BarChart3, ChevronRight, Clock3, Download, Plus, Receipt, Search, Trophy, Users, Wallet } from "@/components/icons";
import { LotteryFilter } from "@/components/dealers/lottery-filter";
import { LotteryFlag } from "@/components/dealers/lottery-flag";
import { PeriodFilter } from "@/components/dealers/period-filter";
import { TopBar } from "@/components/layout/top-bar";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/state-panels";
import { useDealersData } from "@/hooks/use-dealers-data";
import { summarize } from "@/lib/calc";
import { formatDate, formatNumber, lotteryLabel } from "@/lib/format";
import { periodRows } from "@/lib/report";
import type { Activity, Bill, Dealer, Lottery, LotteryFilter as LotteryValue, Period } from "@/lib/types";

const DEFAULT_RANGE = { from: "2026-10-01", to: "2026-10-16" };
const money = (n: number) => `฿${formatNumber(n)}`;
const formatShareNumber = (n: number) => formatNumber(Math.round(n * 100) / 100);

function downloadSummary(rows: DealerRow[], label: string) {
  const quote = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
  const lines = [
    ["เจ้ามือ", "จำนวนบิล", "ยอดซื้อ", "ถูกรางวัล", "ค้างชำระ"],
    ...rows.map((r) => [r.name, r.billCount, r.purchase, r.prize, r.outstanding]),
  ];
  const csv = `\uFEFF${lines.map((row) => row.map(quote).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `lottodesk-overview-${label}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

interface DealerRow {
  id: string;
  name: string;
  billCount: number;
  purchase: number;
  prize: number;
  outstanding: number;
}

function MetricCard({ icon: Icon, label, value, detail, tone, href }: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: string;
  detail: string;
  tone: "blue" | "green" | "orange" | "navy";
  href: string;
}) {
  const colors = {
    blue: "bg-blue-50 text-blue-600",
    green: "bg-emerald-50 text-emerald-700",
    orange: "bg-orange-50 text-orange-600",
    navy: "bg-indigo-50 text-indigo-700",
  }[tone];
  const valueColor = {
    blue: "text-blue-600",
    green: "text-emerald-700",
    orange: "text-orange-600",
    navy: "text-[#11295b]",
  }[tone];
  return (
    <Link href={href} className="group flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100 transition hover:border-blue-200 hover:shadow-md">
      <span className={`flex size-12 shrink-0 items-center justify-center rounded-xl ${colors}`}><Icon className="size-6" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-1">
          <p className="text-sm font-semibold text-[#142451]">{label}</p>
          <ChevronRight className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
        </div>
        <p className={`mt-1 text-[26px] font-bold leading-none tracking-tight tabular-nums ${valueColor}`}>{value}</p>
        <p className="mt-2 truncate text-xs text-slate-500" title={detail}>{detail}</p>
      </div>
    </Link>
  );
}

type FinanceChartRow = { period: Period; income: number; expense: number; profit: number | null };

function PeriodFinanceChart({ rows, actual = false }: { rows: FinanceChartRow[]; actual?: boolean }) {
  const width = Math.max(640, rows.length * 82);
  const top = 18;
  const bottom = 178;
  const height = bottom - top;
  const maxPositive = Math.max(1, ...rows.flatMap((row) => [row.income, row.expense, row.profit && row.profit > 0 ? row.profit : 0]));
  const maxNegative = Math.max(0, ...rows.map((row) => row.profit !== null && row.profit < 0 ? Math.abs(row.profit) : 0));
  const scale = (maxPositive + maxNegative) || 1;
  const baseline = top + (maxPositive / scale) * height;
  const valueY = (value: number) => value >= 0 ? baseline - (value / scale) * height : baseline;
  const valueHeight = (value: number) => Math.abs(value) / scale * height;
  const groupWidth = width / Math.max(rows.length, 1);
  const barWidth = Math.min(18, groupWidth / 5);
  const colors = { purchase: "#2563eb", prize: "#dc2626", profit: "#059669" };

  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#102356]">{actual ? "รายรับ–รายจ่าย–กำไรจริงแยกตามงวด" : "รายรับ–รายจ่าย–กำไรแยกตามงวด"}</h2>
          <p className="mt-0.5 text-xs text-slate-500">{actual ? "รายรับ/รายจ่ายจากรายการรับ–จ่ายเงินจริง · กำไร = รายรับจริง − รายจ่ายจริง" : "รายรับ = ยอดซื้อ · รายจ่าย = เงินรางวัล · กำไร = ยอดซื้อ − เงินรางวัล"}</p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-slate-500">
          <span><i className="mr-1.5 inline-block size-2.5 rounded-sm bg-blue-600" />รายรับ</span>
          <span><i className="mr-1.5 inline-block size-2.5 rounded-sm bg-red-600" />รายจ่าย</span>
          <span><i className="mr-1.5 inline-block size-2.5 rounded-sm bg-emerald-600" />กำไร</span>
        </div>
      </div>
      {rows.length === 0 ? <p className="py-14 text-center text-sm text-slate-500">{actual ? "ยังไม่มีรายการรับ–จ่ายเงินจริงที่ผูกกับงวดในช่วงที่เลือก" : "ยังไม่มียอดขายในช่วงที่เลือก"}</p> : (
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${width} 190`} role="img" aria-label="กราฟรายรับ รายจ่าย และกำไรแยกตามงวด" className="h-[220px] min-w-full" preserveAspectRatio="none">
            <line x1="24" x2={width - 16} y1={baseline} y2={baseline} stroke="#cbd5e1" strokeWidth="1" />
            {rows.map((row, index) => {
              const center = groupWidth * index + groupWidth / 2;
              const values = [
                { key: "purchase", label: "รายรับ", value: row.income, color: colors.purchase },
                { key: "prize", label: "รายจ่าย", value: row.expense, color: colors.prize },
                { key: "profit", label: "กำไร", value: row.profit, color: colors.profit },
              ] as const;
              return (
                <g key={row.period.id}>
                  <line x1={center} x2={center} y1={top} y2={bottom} stroke="#f1f5f9" strokeWidth="1" />
                  {values.map((item, barIndex) => {
                    if (item.value === null) return null;
                    const x = center + (barIndex - 1) * (barWidth + 3) - barWidth / 2;
                    const y = valueY(item.value);
                    const h = valueHeight(item.value);
                    return <rect key={item.key} x={x} y={item.value >= 0 ? y : baseline} width={barWidth} height={Math.max(h, 1)} rx="2" fill={item.color}><title>{`${formatDate(row.period.drawDate)} · ${item.label}: ${formatNumber(item.value)} บาท`}</title></rect>;
                  })}
                </g>
              );
            })}
          </svg>
          <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
            {rows.map((row) => (
              <div key={row.period.id} className="text-center text-[11px] leading-5">
                <p className="text-slate-500">{formatDate(row.period.drawDate)}{row.profit === null && <span className="ml-1 text-[10px] text-slate-400">(รอผล)</span>}</p>
                <p className="text-blue-600">รายรับ {formatNumber(row.income)}</p>
                <p className="text-red-600">รายจ่าย {formatNumber(row.expense)}</p>
                <p className={row.profit === null ? "text-slate-400" : "text-emerald-600"}>กำไร {row.profit === null ? "รอผล" : formatNumber(row.profit)}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function ProfitShareTable({ rows }: { rows: Array<FinanceChartRow & { systemProfit: number }> }) {
  const totals = rows.reduce((sum, row) => ({
    systemProfit: sum.systemProfit + row.systemProfit,
    actualProfit: sum.actualProfit + (row.profit ?? 0),
  }), { systemProfit: 0, actualProfit: 0 });
  const systemNat = totals.systemProfit * 0.7;
  const systemOat = totals.systemProfit * 0.3;
  const actualNat = totals.actualProfit * 0.7;
  const actualOat = totals.actualProfit * 0.3;

  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100 sm:p-5">
      <div className="mb-4">
        <h2 className="text-base font-bold text-[#102356]">แบ่งกำไรรายงวด</h2>
        <p className="mt-0.5 text-xs text-slate-500">นัท 70% · โอ๊ต 30%</p>
      </div>
      {rows.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">ยังไม่มีงวดที่ยืนยันผล</p> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-600">
                <th rowSpan={2} className="border-b border-slate-200 bg-slate-50 px-3 py-2.5">งวด</th>
                <th colSpan={3} className="border-b border-blue-200 bg-blue-50 px-3 py-2.5 text-center text-blue-800">กำไรจากระบบ</th>
                <th colSpan={3} className="border-b border-emerald-200 bg-emerald-50 px-3 py-2.5 text-center text-emerald-800">กำไรจริงที่ได้รับ</th>
              </tr>
              <tr className="text-xs font-medium text-slate-500">
                <th className="bg-blue-50/50 px-3 py-2 text-right">กำไร</th><th className="bg-blue-50/50 px-3 py-2 text-right">นัท 70%</th><th className="bg-blue-50/50 px-3 py-2 text-right">โอ๊ต 30%</th>
                <th className="bg-emerald-50/50 px-3 py-2 text-right">กำไร</th><th className="bg-emerald-50/50 px-3 py-2 text-right">นัท 70%</th><th className="bg-emerald-50/50 px-3 py-2 text-right">โอ๊ต 30%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const actualProfit = row.profit ?? 0;
                return <tr key={row.period.id}>
                  <td className="px-3 py-2.5 font-medium text-slate-700">{formatDate(row.period.drawDate)}</td>
                  <td className="bg-blue-50/30 px-3 py-2.5 text-right tabular-nums text-blue-700">{formatShareNumber(row.systemProfit)}</td>
                  <td className="bg-blue-50/30 px-3 py-2.5 text-right tabular-nums text-blue-700">{formatShareNumber(row.systemProfit * 0.7)}</td>
                  <td className="bg-blue-50/30 px-3 py-2.5 text-right tabular-nums text-blue-700">{formatShareNumber(row.systemProfit * 0.3)}</td>
                  <td className="bg-emerald-50/30 px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatShareNumber(actualProfit)}</td>
                  <td className="bg-emerald-50/30 px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatShareNumber(actualProfit * 0.7)}</td>
                  <td className="bg-emerald-50/30 px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatShareNumber(actualProfit * 0.3)}</td>
                </tr>;
              })}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="bg-slate-50 px-3 py-2.5">รวม</td>
                <td className="bg-blue-100 px-3 py-2.5 text-right tabular-nums text-blue-800">{formatShareNumber(totals.systemProfit)}</td>
                <td className="bg-blue-100 px-3 py-2.5 text-right tabular-nums text-blue-800">{formatShareNumber(systemNat)}</td>
                <td className="bg-blue-100 px-3 py-2.5 text-right tabular-nums text-blue-800">{formatShareNumber(systemOat)}</td>
                <td className="bg-emerald-100 px-3 py-2.5 text-right tabular-nums text-emerald-800">{formatShareNumber(totals.actualProfit)}</td>
                <td className="bg-emerald-100 px-3 py-2.5 text-right tabular-nums text-emerald-800">{formatShareNumber(actualNat)}</td>
                <td className="bg-emerald-100 px-3 py-2.5 text-right tabular-nums text-emerald-800">{formatShareNumber(actualOat)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

function LotterySummary({ bills, periods, label }: { bills: Bill[]; periods: Map<string, Period>; label: string }) {
  const rows: Lottery[] = ["thai", "lao"];
  return (
    <section className="flex min-w-0 flex-col rounded-xl bg-gradient-to-br from-[#172f5a] via-[#102747] to-[#0c1d39] p-5 text-white shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">สรุปตามประเภทหวย</h2>
        <span className="rounded-lg border border-white/20 px-2.5 py-1 text-xs text-slate-200">{label}</span>
      </div>
      <div className="flex-1 divide-y divide-white/15">
        {rows.map((lottery) => {
          const totals = summarize(bills.filter((b) => b.lottery === lottery), periods);
          return (
            <div key={lottery} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-3 py-4 first:pt-0">
              <div className="flex min-w-0 items-center gap-2.5 font-semibold">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white/10"><LotteryFlag lottery={lottery} className="text-xl" /></span>
                <span className="truncate text-sm">{lotteryLabel[lottery]}</span>
              </div>
              <div className="border-l border-white/20 pl-3"><p className="text-[11px] text-blue-100/80">ยอดซื้อ</p><p className="mt-1 text-lg font-bold tabular-nums">{money(totals.purchase)}</p></div>
              <div className="border-l border-white/20 pl-3"><p className="text-[11px] text-blue-100/80">รางวัลที่ยืนยันแล้ว</p><p className="mt-1 text-lg font-bold tabular-nums">{money(totals.prize)}</p></div>
            </div>
          );
        })}
      </div>
      <div className="flex items-end justify-between gap-2 border-t border-white/30 pt-3">
        <span className="text-sm font-medium text-blue-100">ยอดซื้อรวมทั้งหมด</span>
        <strong className="text-2xl tabular-nums">{money(bills.reduce((sum, b) => sum + b.amount, 0))}</strong>
      </div>
    </section>
  );
}

function DealerTable({ rows, query, onQueryChange }: { rows: DealerRow[]; query: string; onQueryChange: (value: string) => void }) {
  const matches = rows.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold text-[#102356]">สรุปยอดรายเจ้ามือ</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => onQueryChange(e.target.value)} aria-label="ค้นหาเจ้ามือ" placeholder="ค้นหาเจ้ามือ..." className="h-8 w-44 rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-blue-600 sm:w-56" />
          </label>
          <Button asChild variant="outline" size="sm" className="text-blue-600"><Link href="/dealers">ดูทั้งหมด <ChevronRight className="size-3.5" /></Link></Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[600px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
            <tr><th className="px-3 py-2.5">เจ้ามือ</th><th className="px-3 py-2.5 text-right">จำนวนบิล</th><th className="px-3 py-2.5 text-right">ยอดซื้อ</th><th className="px-3 py-2.5 text-right">ถูกรางวัล</th><th className="px-3 py-2.5 text-right">ค้างชำระ</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {matches.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70">
                <td className="px-3 py-3 font-semibold text-[#102356]"><span className="mr-2 inline-flex size-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600"><Users className="size-4" /></span>{row.name}</td>
                <td className="px-3 py-3 text-right tabular-nums text-slate-700">{formatNumber(row.billCount)}</td>
                <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-800">{money(row.purchase)}</td>
                <td className="px-3 py-3 text-right tabular-nums text-slate-700">{money(row.prize)}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums text-orange-600">{money(row.outstanding)}</td>
              </tr>
            ))}
            {matches.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-sm text-slate-500">ไม่พบเจ้ามือ</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">ยอดรางวัลแสดงเฉพาะงวดที่ยืนยันผลแล้ว</p>
    </section>
  );
}

function RecentActivity({ activities }: { activities: Activity[] }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100 sm:p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-[#102356]">กิจกรรมล่าสุด</h2>
        <Button asChild variant="outline" size="sm" className="text-blue-600"><Link href="/bills">ดูทั้งหมด</Link></Button>
      </div>
      <div className="divide-y divide-slate-100">
        {activities.slice(0, 4).map((activity) => {
          const prize = activity.text.includes("รางวัล");
          const at = new Date(activity.at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Bangkok" });
          return (
            <div key={activity.id} className="flex items-start gap-3 py-3">
              <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${prize ? "bg-orange-50 text-orange-600" : "bg-blue-50 text-blue-600"}`}>{prize ? <Trophy className="size-4" /> : <Receipt className="size-4" />}</span>
              <time className="w-11 shrink-0 pt-2 text-xs tabular-nums text-slate-500">{at}</time>
              <div className="min-w-0 flex-1 border-l border-slate-200 pl-3">
                <p className="line-clamp-2 text-sm font-semibold text-[#102356]">{activity.text}</p>
                <p className="mt-0.5 text-xs text-slate-500">{activity.actor} · {lotteryLabel[activity.lottery]}</p>
              </div>
            </div>
          );
        })}
        {activities.length === 0 && <p className="py-8 text-center text-sm text-slate-500">ไม่มีกิจกรรมในช่วงที่เลือก</p>}
      </div>
    </section>
  );
}

export function OverviewPage() {
  const [lottery, setLottery] = useState<LotteryValue>("all");
  const [range, setRange] = useState(DEFAULT_RANGE);
  const [dealerId, setDealerId] = useState("all");
  const [query, setQuery] = useState("");
  const [nonce, setNonce] = useState(0);

  const data = useDealersData(nonce, () => ({ lottery, periodId: null, ...range }), () => ({ lottery, periodId: null, from: "0000-01-01", to: "9999-12-31" }));
  const periods = new Map((data.periods ?? []).map((p) => [p.id, p]));
  const periodLabel = `${formatDate(range.from)} – ${formatDate(range.to)}`;
  const selectedDealer = data.dealers?.find((d) => d.id === dealerId);
  const collectorIds = selectedDealer ? new Set(selectedDealer.collectors.map((c) => c.id)) : null;
  const inRange = (value: string) => value.slice(0, 10) >= range.from && value.slice(0, 10) <= range.to;
  const bills = (data.ledger?.bills ?? []).filter((b) => inRange(b.createdAt) && (!collectorIds || collectorIds.has(b.collectorId)));
  const payments = (data.ledger?.payments ?? []).filter((p) => inRange(p.at) && (!collectorIds || collectorIds.has(p.collectorId)));
  const activities = (data.ledger?.activities ?? []).filter((a) => {
    if (collectorIds && !collectorIds.has(a.collectorId)) return false;
    return a.at.slice(0, 10) >= range.from && a.at.slice(0, 10) <= range.to;
  });
  const totals = summarize(bills, periods);
  const financeRows: FinanceChartRow[] = periodRows(bills, [...periods.values()], periods).map((row) => ({
    period: row.period,
    income: row.totals.confirmedPurchase,
    expense: row.totals.prize,
    profit: row.profit,
  }));
  const actualFinanceRows: FinanceChartRow[] = [...periods.values()].map((period) => {
    const mine = payments.filter((payment) => payment.periodId === period.id);
    const income = mine.filter((payment) => payment.direction === "in").reduce((sum, payment) => sum + payment.amount, 0);
    const expense = mine.filter((payment) => payment.direction === "out").reduce((sum, payment) => sum + payment.amount, 0);
    return { period, income, expense, profit: income - expense };
  }).filter((row) => row.income > 0 || row.expense > 0).sort((a, b) => a.period.drawDate.localeCompare(b.period.drawDate));
  const actualByPeriod = new Map(actualFinanceRows.map((row) => [row.period.id, row.profit ?? 0]));
  const shareRows = financeRows.filter((row): row is FinanceChartRow & { profit: number } => row.profit !== null).map((row) => ({ ...row, systemProfit: row.profit, profit: actualByPeriod.get(row.period.id) ?? 0 }));
  const paid = payments.filter((p) => p.direction === "in").reduce((sum, p) => sum + p.amount, 0);
  const dealerRows: DealerRow[] = (selectedDealer ? [selectedDealer] : data.dealers ?? []).map((dealer: Dealer) => {
    const ids = new Set(dealer.collectors.map((c) => c.id));
    const mine = bills.filter((b) => ids.has(b.collectorId));
    const summary = summarize(mine, periods);
    return { id: dealer.id, name: dealer.name, billCount: mine.length, purchase: summary.purchase, prize: summary.prize, outstanding: summary.outstanding };
  });
  const refreshing = data.ledgerLoading && !!data.ledger;

  return (
    <>
      <TopBar breadcrumb={["ภาพรวม"]} />
      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#102356]">ภาพรวมธุรกิจ</h1>
            <p className="mt-1 text-sm text-slate-500">ติดตามยอดขาย การรับ–จ่าย และข้อมูลแต่ละมือ</p>
          </div>
          <Button asChild><Link href="/entry"><Plus className="size-4" /> คีย์โพยใหม่</Link></Button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm shadow-slate-100">
          <LotteryFilter value={lottery} onChange={setLottery} />
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <PeriodFilter lottery="all" periods={data.periods ?? []} periodId={null} onPeriodChange={() => {}} from={range.from} to={range.to} onRangeChange={(from, to) => setRange({ from, to })} />
            <Select value={dealerId} onValueChange={setDealerId}>
              <SelectTrigger className="h-10 w-44" aria-label="เจ้ามือ" />
              <SelectContent>
                <SelectItem value="all">เจ้ามือทั้งหมด</SelectItem>
                {(data.dealers ?? []).map((dealer) => <SelectItem key={dealer.id} value={dealer.id}>{dealer.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" className="text-blue-600" onClick={() => downloadSummary(dealerRows, `${lottery}-${range.from}-${range.to}`)} disabled={!data.ledger || !data.dealers}>
              <Download className="size-4" /> ส่งออกรายงาน
            </Button>
          </div>
        </div>
        {lottery === "lao" && <p className="-mt-2 mb-4 text-xs text-slate-500">หวยลาวออกรางวัลทุกวันจันทร์–ศุกร์ · เลือกช่วงวันที่เพื่อดูหลายงวดพร้อมกัน</p>}

        {data.error ? <ErrorState onRetry={() => setNonce((n) => n + 1)}>โหลดข้อมูลภาพรวมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</ErrorState> : !data.ledger || !data.dealers || !data.periods ? (
          <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div><div className="grid gap-4 xl:grid-cols-3"><Skeleton className="h-72 rounded-xl xl:col-span-2" /><Skeleton className="h-72 rounded-xl" /></div></div>
        ) : (
          <div className={`space-y-4 transition-opacity ${refreshing ? "pointer-events-none opacity-60" : ""}`} aria-busy={refreshing}>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard icon={BarChart3} label="ยอดขายรวม" value={money(totals.purchase)} detail={`${formatNumber(bills.length)} บิล`} tone="blue" href="/bills" />
              <MetricCard icon={Wallet} label="รับชำระแล้ว" value={money(paid)} detail={`${formatNumber(payments.filter((p) => p.direction === "in").length)} รายการรับชำระ`} tone="green" href="/payments" />
              <MetricCard icon={Clock3} label="ค้างชำระ" value={money(totals.outstanding)} detail={`${formatNumber(bills.filter((b) => b.outstanding > 0).length)} บิลค้างชำระ`} tone="orange" href="/payments" />
              <MetricCard icon={Trophy} label="รางวัลที่ยืนยันแล้ว" value={money(totals.prize)} detail={`ยอดซื้อที่ยืนยันผล ${money(totals.confirmedPurchase)}`} tone="navy" href="/results" />
            </div>
            <div>
              <LotterySummary bills={bills} periods={periods} label={periodLabel} />
            </div>
            <PeriodFinanceChart rows={financeRows} />
            <PeriodFinanceChart rows={actualFinanceRows} actual />
            <ProfitShareTable rows={shareRows} />
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-3">
              <div className="min-w-0 xl:col-span-2"><DealerTable rows={dealerRows} query={query} onQueryChange={setQuery} /></div>
              <RecentActivity activities={activities} />
            </div>
          </div>
        )}
        <p className="mt-4 text-xs text-slate-400">ข้อมูลตัวอย่างสำหรับแสดง UI · อ้างอิงเวลา Asia/Bangkok</p>
      </main>
    </>
  );
}
