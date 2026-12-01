"use client";

import Link from "next/link";
import { Pencil, X } from "@/components/icons";
import { useState } from "react";
import { LotteryFlag } from "@/components/dealers/lottery-flag";
import { Skeleton } from "@/components/ui/skeleton";
import { useRemote } from "@/hooks/use-remote";
import { paymentStatusOf, ratesForLine, resultOf, type BillView } from "@/lib/bills";
import { formatDate, formatDateTimeFull, formatNumber, lotteryLabel } from "@/lib/format";
import { BET_LABEL, linePrize } from "@/lib/prize-calc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { fetchPrizeResult } from "@/services/results-service";
import { PaymentBadge } from "./bill-badges";
import { BillShareActions } from "./bill-share-actions";
import { BillEditDialog } from "./bill-edit-dialog";

const formatMoney = (n: number) => formatNumber(Math.round(n));
const baht = (n: number) => `฿${formatMoney(n)}`;

const PAYMENT_BOX = {
  paid: "bg-emerald-50 text-emerald-800",
  partial: "bg-blue-50 text-blue-800",
  unpaid: "bg-orange-50 text-orange-800",
} as const;

/** แผงรายละเอียดบิล: ใช้ทั้งแบบติดข้างรายการ (จอใหญ่) และใน drawer (จอเล็ก) */
export function BillDetailPanel({ view, onClose, onSaved }: { view: BillView; onClose?: () => void; onSaved?: () => void }) {
  const [editOpen, setEditOpen] = useState(false);
  const { bill, period } = view;
  const prize = useRemote(`bill-prize-${bill.periodId}`, () => fetchPrizeResult(bill.periodId));
  const rateForLine = (line: BillView["bill"]["lines"][number]) => ratesForLine(bill, line)[line.type];
  const confirmed = resultOf(view) !== "pending";
  const status = paymentStatusOf(bill);
  const paid = bill.amount - bill.outstanding;
  const paidPct = bill.amount > 0 ? Math.round((paid / bill.amount) * 100) : 0;
  const numberGross = bill.lines.filter((line) => line.type !== "runTop" && line.type !== "runBottom").reduce((sum, line) => sum + line.amount, 0);
  const runGross = bill.lines.filter((line) => line.type === "runTop" || line.type === "runBottom").reduce((sum, line) => sum + line.amount, 0);
  const numberPercent = bill.specialNumberDiscountPercent ?? bill.discountPercent ?? 0;
  const runPercent = bill.specialRunDiscountPercent ?? 8;
  const numberDiscountAmount = Math.round(numberGross * numberPercent) / 100;
  const runDiscountAmount = Math.round(runGross * runPercent) / 100;
  const winningLines = confirmed && prize.data ? bill.lines.flatMap((line) => {
    const payout = linePrize(line, bill.lottery, prize.data!, ratesForLine(bill, line));
    return payout > 0 ? [{ type: BET_LABEL[line.type], number: line.number, stake: line.amount, payout }] : [];
  }) : [];

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">รายละเอียดบิล</h2>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="ปิด" className="-mr-1 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X />
          </button>
        )}
      </div>

      <div>
        <div className="flex items-start justify-between gap-3">
          <p className="text-2xl font-bold tracking-tight text-navy">{bill.no}</p>
          <div className="flex items-center gap-2"><PaymentBadge bill={bill} />{bill.outstanding === bill.amount && <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}><Pencil className="size-4" /> แก้ไข</Button>}</div>
        </div>
        <p className="mt-1.5 flex items-center gap-2 text-sm text-slate-700">
          <LotteryFlag lottery={bill.lottery} />
          {lotteryLabel[bill.lottery]} · งวด {period ? formatDate(period.drawDate) : "-"}
        </p>
        <p className="mt-0.5 text-sm text-slate-500">ซื้อเมื่อ {formatDateTimeFull(bill.createdAt)}</p>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-lg bg-slate-50 px-3.5 py-3 text-sm">
        <dt className="text-slate-500">ผู้ส่งโพย</dt><dd className="font-medium text-slate-900">{view.collector}</dd>
        <dt className="text-slate-500">ลูกค้าหลัก</dt><dd className="font-medium text-slate-900">{view.customer}{bill.outstanding <= 0 && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-700">ชำระแล้ว</span>}</dd>
      </dl>

      <section aria-label="รายการเลข" className="overflow-hidden rounded-lg border border-slate-200">
        <div className="grid grid-cols-[1.3fr_1fr_1fr] bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-500">
          <span>ประเภท</span><span className="text-center">เลข</span><span className="text-right">เงิน</span>
        </div>
        {confirmed && prize.loading && <Skeleton className="m-3 h-16" />}
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
          {bill.lines.map((line, i) => {
            const lineRates = ratesForLine(bill, line);
            const win = confirmed && prize.data ? linePrize(line, bill.lottery, prize.data, lineRates) : 0;
            return (
              <li key={i} className={cn("grid grid-cols-[1.3fr_1fr_1fr] items-center px-3.5 py-2 text-sm", win > 0 && "bg-emerald-50/70")}>
                <span className="text-slate-800">
                  {BET_LABEL[line.type]}
                  <span className="block text-[11px] text-slate-400">× {rateForLine(line)}</span>
                </span>
                <span className="text-center font-mono text-base font-bold tracking-wider text-slate-900">{line.number}</span>
                <span className="text-right tabular-nums text-slate-900">
                  {baht(line.amount)}
                  {win > 0 && <span className="block text-xs font-semibold text-emerald-600">ถูก +{formatMoney(win)}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-between border-t border-slate-200 px-3.5 py-2 text-sm font-semibold">
          <span>รวม ({formatNumber(bill.lines.length)} รายการ)</span>
          <span className="tabular-nums">{baht(bill.grossAmount ?? bill.amount)}</span>
        </div>
        {numberDiscountAmount > 0 && <div className="flex justify-between border-t border-slate-100 px-3.5 py-2 text-sm"><span>ส่วนลดเลข {formatNumber(numberPercent)}%</span><span className="tabular-nums">− {baht(numberDiscountAmount)}</span></div>}
        {runDiscountAmount > 0 && <div className="flex justify-between border-t border-slate-100 px-3.5 py-2 text-sm"><span>ส่วนลดวิ่ง {formatNumber(runPercent)}%</span><span className="tabular-nums">− {baht(runDiscountAmount)}</span></div>}
        {confirmed && (
          <div className="flex justify-between border-t border-slate-100 px-3.5 py-2 text-sm">
            <span className="text-slate-500">เงินรางวัล</span>
            <span className={cn("font-semibold tabular-nums", bill.prize > 0 ? "text-emerald-600" : "text-slate-400")}>{baht(bill.prize)}</span>
          </div>
        )}
      </section>

      {confirmed && prize.data && (
        <section aria-label="เลขที่ถูกรางวัล" className="overflow-hidden rounded-lg border border-emerald-200 bg-emerald-50/60">
          <div className="border-b border-emerald-200 px-3.5 py-2.5 text-sm font-semibold text-emerald-900">เลขที่ถูกรางวัล</div>
          {winningLines.length ? (
            <div className="divide-y divide-emerald-100">
              {winningLines.map((winner, index) => <div key={`${winner.type}-${winner.number}-${index}`} className="grid grid-cols-[1.2fr_.8fr_1fr_1.2fr] items-center gap-2 px-3.5 py-2 text-sm"><span className="font-medium text-emerald-900">{winner.type}</span><span className="font-mono font-bold text-emerald-900">{winner.number}</span><span className="text-right tabular-nums text-emerald-800">{baht(winner.stake)}</span><span className="text-right font-semibold tabular-nums text-emerald-700">+ {baht(winner.payout)}</span></div>)}
            </div>
          ) : <p className="px-3.5 py-3 text-sm text-slate-500">ไม่มีเลขถูกรางวัล</p>}
          {winningLines.length > 0 && <div className="flex justify-between border-t border-emerald-200 px-3.5 py-2 text-sm font-semibold text-emerald-900"><span>รวมเงินรางวัล</span><span>{baht(winningLines.reduce((sum, winner) => sum + winner.payout, 0))}</span></div>}
        </section>
      )}

      <div className="flex items-center justify-between rounded-lg bg-navy px-4 py-3 text-white">
        <span className="font-semibold">ยอดสุทธิ</span>
        <span className="text-2xl font-bold tabular-nums">{baht(bill.amount)}</span>
      </div>

      <div className={cn("rounded-lg px-3.5 py-3 text-sm", PAYMENT_BOX[status])}>
        <p className="font-semibold">รับแล้ว {baht(paid)} · ค้าง {baht(bill.outstanding)}</p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/70" role="progressbar" aria-valuenow={paidPct} aria-valuemin={0} aria-valuemax={100} aria-label="สัดส่วนที่ชำระแล้ว">
          <div className="h-full rounded-full bg-current opacity-60" style={{ width: `${paidPct}%` }} />
        </div>
      </div>

      <BillShareActions view={view} prizeResult={prize.data ?? null} />

      <BillEditDialog bill={bill} open={editOpen} onOpenChange={setEditOpen} onSaved={() => onSaved?.()} />

      <div className="flex justify-between text-sm">
        {bill.outstanding > 0 ? <Link href={`/payments?receive=1&billId=${encodeURIComponent(bill.id)}&collectorId=${encodeURIComponent(bill.collectorId)}&amount=${encodeURIComponent(String(bill.outstanding))}&lottery=${bill.lottery}`} className="font-medium text-blue-700 hover:underline">ไปรับเงิน</Link> : <span />}
        <Link href="/entry" className="font-medium text-blue-700 hover:underline">คีย์โพยเพิ่ม</Link>
      </div>
    </div>
  );
}
