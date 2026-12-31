"use client";

import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeftRight, ImageDown, Keyboard, Pencil, Plus, Printer, Trash2, Upload } from "@/components/icons";
import { EditCollectorDialog } from "@/components/dealers/entity-dialogs";
import { LotteryFilter } from "@/components/dealers/lottery-filter";
import { TopBar } from "@/components/layout/top-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/state-panels";
import { useRemote } from "@/hooks/use-remote";
import { DEFAULT_DISCOUNT_CONFIG, discountAmountForGroups, discountForLinesAtAggregate, discountPercentsForAggregate, normalizeDiscounts } from "@/lib/discount";
import { describeBill } from "@/lib/bills";
import { openImagePrintWindow, printImage, renderBillImage, saveImageToDevice } from "@/lib/bill-image";
import { formatDate, formatNumber } from "@/lib/format";
import type { BetLine, Lottery, Period } from "@/lib/types";
import { fetchDiscountTier } from "@/services/risk-service";
import { autoSaveBill, createCollector, deleteBill, fetchDealers, fetchLedger, fetchPeriods } from "@/services/dealers-service";
import { autoSaveCustomerBill, deleteCustomerBill, fetchCustomerDealers, fetchCustomerLedger, fetchCustomerPeriods } from "@/services/customer-service";

type EntryType = "2" | "3" | "run";
type EntryRow = { id: string; number: string; type: EntryType; top: number; tod: number; bottom: number; todSide?: "top" | "bottom"; useLimitedRate?: boolean };
type SheetMap = Record<string, EntryRow[]>;
const EMPTY_ROWS: EntryRow[] = [];

async function prepareOcrImage(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1.5, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const brightness = pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114;
    const value = brightness < 185 ? 0 : 255;
    pixels.data[i] = value;
    pixels.data[i + 1] = value;
    pixels.data[i + 2] = value;
  }
  context.putImageData(pixels, 0, 0);
  return new Promise<Blob | File>((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), "image/png", 1));
}

const STORAGE_KEY = "lottodesk.entry-sheets.v1";
const initialSheets: SheetMap = {};
const money = (n: number) => `฿${formatNumber(n)}`;
const rowTotal = (row: EntryRow) => row.top + row.tod + row.bottom;
const numberTone = (type: EntryType) => type === "run" ? "text-emerald-700" : type === "2" ? "text-amber-700" : "text-blue-700";
const numberRowTone = (type: EntryType) => type === "run" ? "bg-emerald-50 hover:bg-emerald-100" : type === "2" ? "bg-amber-50 hover:bg-amber-100" : "bg-blue-50 hover:bg-blue-100";
function entryId(prefix: string, suffix = "") {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${suffix ? `-${suffix}` : ""}`;
}
const sheetKey = (lottery: Lottery, periodId: string, dealerId: string, collectorId: string, sheet: number) =>
  [lottery, periodId, dealerId, collectorId, sheet].join("|");

function uniquePermutations(value: string) {
  const result = new Set<string>();

  function visit(prefix: string, remaining: string[]) {
    if (remaining.length === 0) {
      result.add(prefix);
      return;
    }
    remaining.forEach((digit, index) => {
      visit(prefix + digit, [...remaining.slice(0, index), ...remaining.slice(index + 1)]);
    });
  }

  visit("", value.split(""));
  return [...result];
}

function amountsFor(rows: EntryRow[]) {
  return rows.reduce((totals, row) => ({
    top: totals.top + row.top,
    tod: totals.tod + row.tod,
    bottom: totals.bottom + row.bottom,
    total: totals.total + rowTotal(row),
  }), { top: 0, tod: 0, bottom: 0, total: 0 });
}

function rowsFromBill(lines: BetLine[]): EntryRow[] {
  const rows = new Map<string, EntryRow>();
  for (const line of lines) {
    const type: EntryType = line.type.startsWith("run") ? "run" : line.type.endsWith("3") ? "3" : "2";
    const row = rows.get(`${type}:${line.number}`) ?? { id: `bill-${line.number}-${type}`, number: line.number, type, top: 0, tod: 0, bottom: 0, todSide: line.todSide, useLimitedRate: line.useLimitedRate };
    if (line.useLimitedRate !== undefined) row.useLimitedRate = line.useLimitedRate;
    if (line.type === "tod3" && line.todSide !== undefined) row.todSide = line.todSide;
    if (line.type === "top3" || line.type === "top2" || line.type === "runTop") row.top += line.amount;
    if (line.type === "tod3") row.tod += line.amount;
    if (line.type === "bottom3" || line.type === "bottom2" || line.type === "runBottom") row.bottom += line.amount;
    rows.set(`${type}:${line.number}`, row);
  }
  return [...rows.values()];
}

function linesOfRows(sheetRows: EntryRow[]): BetLine[] {
  const types = { "2": { top: "top2", bottom: "bottom2" }, "3": { top: "top3", tod: "tod3", bottom: "bottom3" }, run: { top: "runTop", bottom: "runBottom" } } as const;
  return sheetRows.flatMap((row) => {
    const map: Partial<Record<"top" | "tod" | "bottom", BetLine["type"]>> = types[row.type];
    return (["top", "tod", "bottom"] as const).flatMap((field) => {
      const type = map[field];
      const todSide = field === "tod" ? (row.todSide ?? (row.top > 0 ? "top" : "bottom")) : undefined;
      return type && row[field] > 0 ? [{ type, number: row.number, amount: row[field], ...(todSide ? { todSide } : {}), ...(row.useLimitedRate === undefined ? {} : { useLimitedRate: row.useLimitedRate }) }] : [];
    });
  });
}

function localDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function entryTypeForNumber(value: string): EntryType {
  return value.length === 1 ? "run" : value.length === 2 ? "2" : "3";
}

function preferredPeriod(periods: Period[], lottery: Lottery) {
  const choices = periods.filter((p) => p.lottery === lottery).sort((a, b) => a.drawDate.localeCompare(b.drawDate));
  return choices.find((p) => p.status === "pending" && p.drawDate >= localDate()) ?? choices.at(-1);
}

function parseImportedRows(content: string): EntryRow[] {
  return content.split(/\r?\n/).slice(0, 300).map((line, i) => {
    const [number, top, tod, bottom] = line.trim().split(/[\t,;]/).map((part) => part.trim());
    if (!/^\d+$/.test(number ?? "")) return null;
    const parsed = { top: Number(top || 0), tod: Number(tod || 0), bottom: Number(bottom || 0) };
    if (Object.values(parsed).some((n) => !Number.isFinite(n) || n < 0) || Object.values(parsed).every((n) => n === 0)) return null;
    const inferred: EntryType = number.length === 1 ? "run" : number.length === 2 ? "2" : "3";
    if (number.length !== Number(inferred === "run" ? 1 : inferred)) return null;
    const amounts = { ...parsed, tod: inferred === "3" ? parsed.tod : 0 };
    if (Object.values(amounts).every((n) => n === 0)) return null;
    return { id: `import-${Date.now()}-${i}`, number, type: inferred, ...amounts };
  }).filter((row): row is EntryRow => row !== null);
}

type AutoMode = "top" | "bottom" | "both";
type ParsedAutoRow = Omit<EntryRow, "id">;

function parseAutoEntry(content: string): { rows: ParsedAutoRow[]; ignored: string[] } {
  let mode: AutoMode = "top";
  const rows: ParsedAutoRow[] = [];
  const ignored: string[] = [];
  const add = (number: string, top: number, tod: number, bottom: number) => {
    const current = rows.find((row) => row.number === number && row.type === (number.length === 3 ? "3" : "2"));
    if (current) { current.top += top; current.tod += tod; current.bottom += bottom; return; }
    rows.push({ number, type: number.length === 3 ? "3" : "2", top, tod, bottom });
  };
  const addNumber = (number: string, amount: number, extra: number | undefined, activeMode: AutoMode = mode) => {
    if (number.length === 3) {
      add(number, activeMode === "top" ? amount : 0, extra ?? 0, activeMode === "bottom" ? amount : 0);
      return;
    }
    if (activeMode === "both") { add(number, amount, 0, extra ?? amount); return; }
    add(number, activeMode === "top" ? amount : 0, 0, activeMode === "bottom" ? amount : 0);
    if (extra !== undefined && extra > 0) {
      const reverse = number.split("").reverse().join("");
      add(reverse, activeMode === "top" ? extra : 0, 0, activeMode === "bottom" ? extra : 0);
    }
  };

  for (const source of content.split(/\r?\n/)) {
    const line = source.trim();
    if (!line) continue;
    const normalized = line.replace(/\s+/g, " ");
    if (/^บน(?:\s*[-/]\s*ล่าง|ล่าง)$/.test(normalized)) { mode = "both"; continue; }
    if (/^บน$|^2\s*ตัวบน$|^3\s*ตัว(?:ตรง|บน)?$/i.test(normalized)) { mode = "top"; continue; }
    if (/^ล่าง$|^2\s*ตัวล่าง$/i.test(normalized)) { mode = "bottom"; continue; }

    let lineMode = mode;
    let lineText = normalized;
    const inlineMode = normalized.match(/^(.*?)\s*(บน|ล่าง)\s*(.+)$/);
    if (inlineMode) {
      lineMode = inlineMode[2] === "บน" ? "top" : "bottom";
      lineText = `${inlineMode[1]} ${inlineMode[3]}`.trim();
    }

    const shared = lineText.match(/ตัวละ\s*(\d+(?:\.\d+)?)\s*(?:[x*]\s*(\d+(?:\.\d+)?))?/i);
    const sharedAmount = shared ? Number(shared[1]) : undefined;
    const sharedExtra = shared?.[2] ? Number(shared[2]) : undefined;
    const todOnly = /โต๊ด|6\s*กลับ/i.test(lineText);
    const numberTokens = [...lineText.matchAll(/(?<!\d)(\d{2,3})(?!\d)/g)].map((match) => match[1]);
    if (sharedAmount !== undefined && numberTokens.length > 0) {
      numberTokens.forEach((number) => {
        if (number.length === 3 && todOnly) { add(number, 0, sharedAmount, 0); return; }
        const reverseIncluded = number.length === 2 && numberTokens.includes(number.split("").reverse().join(""));
        addNumber(number, sharedAmount, reverseIncluded ? undefined : sharedExtra, lineMode);
      });
      continue;
    }

    const tripleAmounts = lineText.match(/^(\d{3})\s*=\s*(\d+(?:\.\d+)?)\s*[x*]\s*(\d+(?:\.\d+)?)\s*[x*]\s*(\d+(?:\.\d+)?)$/);
    if (tripleAmounts) {
      const [, number, topAmount, todAmount, bottomAmount] = tripleAmounts;
      add(number, Number(topAmount), Number(todAmount), Number(bottomAmount));
      continue;
    }

    const pairedAmounts = lineText.match(/^(\d{2,3})\s*=\s*(\d+(?:\.\d+)?)\s*[x*]\s*(\d+(?:\.\d+)?)$/);
    if (pairedAmounts) {
      const [, number, first, second] = pairedAmounts;
      if (number.length === 3) add(number, Number(first), Number(second), 0);
      else add(number, Number(first), 0, Number(second));
      continue;
    }

    const match = lineText.match(/^(\d{2,3})\s*(?:=\s*)?(\d+(?:\.\d+)?)\s*(?:[x*]\s*(\d+(?:\.\d+)?))?$/);
    if (match) {
      addNumber(match[1], Number(match[2]), match[3] ? Number(match[3]) : undefined, lineMode);
      continue;
    }
    const compact = lineText.match(/^(\d{4,6})(?:\s*[x*]\s*(\d+(?:\.\d+)?))?$/);
    if (compact) {
      const digits = compact[1];
      const numberLength = digits.length >= 5 ? 3 : 2;
      addNumber(digits.slice(0, numberLength), Number(digits.slice(numberLength)), compact[2] ? Number(compact[2]) : undefined, lineMode);
      continue;
    }
    ignored.push(line);
  }
  return { rows, ignored };
}

export function EntryPage({ customerMode = false, selectedPeriodId, onPeriodChange }: { customerMode?: boolean; selectedPeriodId?: string; onPeriodChange?: (periodId: string) => void }) {
  const storageKey = customerMode ? "lottodesk.customer-entry-sheets.v1" : STORAGE_KEY;
  const [nonce, setNonce] = useState(0);
  const dealersRemote = useRemote(`entry-dealers-${nonce}-${customerMode ? "customer" : "admin"}`, customerMode ? fetchCustomerDealers : fetchDealers, { keepPrevious: true });
  const periodsRemote = useRemote(`entry-periods-${nonce}-${customerMode ? "customer" : "admin"}`, customerMode ? fetchCustomerPeriods : fetchPeriods, { keepPrevious: true });
  const dealers = dealersRemote.data ?? [];
  const periods = periodsRemote.data ?? [];

  const [lottery, setLottery] = useState<Lottery>("thai");
  const [periodChoice, setPeriodChoice] = useState<string | null>(null);
  const [, setDealerChoice] = useState("");
  const [collectorChoice, setCollectorChoice] = useState("");
  const [sheet, setSheet] = useState(0);
  const [sheetPickerOpen, setSheetPickerOpen] = useState(false);
  const [autoText, setAutoText] = useState("");
  const [autoEntryOpen, setAutoEntryOpen] = useState(false);
  const [keyPanelHeight, setKeyPanelHeight] = useState(220);
  const keyPanelRef = useRef<HTMLElement | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [entryType, setEntryType] = useState<EntryType>("3");
  const [number, setNumber] = useState("");
  const [useLimitedRate, setUseLimitedRate] = useState(false);
  const [top, setTop] = useState("");
  const [tod, setTod] = useState("");
  const [bottom, setBottom] = useState("");
  const [reverse, setReverse] = useState(false);
  const [lockAmount, setLockAmount] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [newCollector, setNewCollector] = useState("");
  const [addingCollector, setAddingCollector] = useState(false);
  const [editCollectorOpen, setEditCollectorOpen] = useState(false);
  const [paidInput, setPaidInput] = useState("");
  const [customerNumberDiscount, setCustomerNumberDiscount] = useState<number | null>(null);
  const [customerRunDiscount, setCustomerRunDiscount] = useState<number | null>(null);
  const customerDiscountKeyRef = useRef<string | null>(null);
  const [customerImageName, setCustomerImageName] = useState("");
  const customerImageNameKeyRef = useRef<string | null>(null);
  const [customerImageBusy, setCustomerImageBusy] = useState(false);
  const [sheets, setSheets] = useState<SheetMap>(initialSheets);
  const [, setAutoSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const numberRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLInputElement>(null);
  const todRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLInputElement>(null);
  const rowsTableRef = useRef<HTMLDivElement>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  // Keep the existing admin entry screen in sync with customer autosaves while
  // preserving the local draft already being edited in this browser.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setNonce((value) => value + 1);
    }, 2500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!customerMode) return;
    const media = window.matchMedia("(max-width: 1023px)");
    const applyMobilePosition = () => {
      document.querySelectorAll<HTMLElement>(".customer-entry-mode .entry-key-panel").forEach((panel) => {
        if (media.matches) {
          panel.style.position = "fixed";
          panel.style.left = "0.75rem";
          panel.style.right = "0.75rem";
          panel.style.bottom = "env(safe-area-inset-bottom)";
          panel.style.top = "auto";
        } else {
          panel.style.removeProperty("position");
          panel.style.removeProperty("left");
          panel.style.removeProperty("right");
          panel.style.removeProperty("bottom");
          panel.style.removeProperty("top");
        }
      });
    };
    applyMobilePosition();
    media.addEventListener("change", applyMobilePosition);
    return () => media.removeEventListener("change", applyMobilePosition);
  }, [customerMode, nonce]);

  useEffect(() => {
    if (!customerMode) return;
    const root = document.querySelector<HTMLElement>(".customer-entry-mode");
    if (!root) return;
    const hideCustomerOnlyControls = () => {
      root.querySelectorAll<HTMLElement>(".entry-key-panel h2").forEach((heading) => {
        if (heading.textContent?.includes("3.") || heading.textContent?.includes("คีย์เลข")) heading.style.display = "none";
      });
      root.querySelectorAll<HTMLButtonElement>(".entry-key-panel button").forEach((button) => {
        if (button.textContent?.includes("แปลงข้อความ")) button.style.display = "none";
      });
      root.querySelectorAll<HTMLElement>("section").forEach((section) => {
        if (section.querySelector("kbd") || section.textContent?.includes("คำสั่งลัด")) section.style.display = "none";
      });
    };
    hideCustomerOnlyControls();
    const observer = new MutationObserver(hideCustomerOnlyControls);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [customerMode, nonce]);


  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          const parsed = JSON.parse(stored) as SheetMap;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            setSheets((current) => ({ ...parsed, ...current }));
          }
        }
      } catch {
        setNotice("อ่านแผ่นที่บันทึกในเบราว์เซอร์ไม่สำเร็จ");
      }
    });
    return () => { active = false; };
  }, []);

  const collectorOptions = dealers.flatMap((d) => d.collectors.map((collector) => ({ dealer: d, collector })));

  useEffect(() => {
    if (!customerMode || collectorChoice || collectorOptions.length === 0) return;
    setCollectorChoice(collectorOptions[0].collector.id);
    setSheet(1);
  }, [customerMode, collectorChoice, collectorOptions.length]);

  const selectedCollector = collectorChoice ? collectorOptions.find((item) => item.collector.id === collectorChoice) : undefined;
  const dealer = selectedCollector?.dealer ?? dealers[0];
  const collector = selectedCollector?.collector ?? dealer?.collectors[0];
  const periodOptions = periods.filter((p) => p.lottery === lottery).sort((a, b) => b.drawDate.localeCompare(a.drawDate));
  const period = periodOptions.find((p) => p.id === (customerMode ? selectedPeriodId : periodChoice)) ?? preferredPeriod(periods, lottery);
  // โหลดบิลของงวดพร้อมกับรายการงวดเลย (ไม่รอ) — "open" ให้เซิร์ฟเวอร์เลือกงวดที่เปิดรับอยู่ให้ตรงกับ preferredPeriod
  const ledgerRemote = useRemote(`entry-ledger-${nonce}-${lottery}-${period?.id ?? "open"}-${customerMode ? "customer" : "admin"}`, period ? (customerMode ? () => fetchCustomerLedger(period.id) : () => fetchLedger({ lottery, periodId: period.id, from: "", to: "" })) : null, { keepPrevious: true });
  const open = Boolean(period) && !(customerMode && period?.status === "confirmed");
  const prefix = [lottery, period?.id ?? "", dealer?.id ?? "", collector?.id ?? ""].join("|");
  const key = sheetKey(lottery, period?.id ?? "", dealer?.id ?? "", collector?.id ?? "", sheet);
  const rows = sheets[key] ?? EMPTY_ROWS;

  useEffect(() => {
    const panel = keyPanelRef.current;
    if (!panel) return;
    const updateHeight = () => setKeyPanelHeight(panel.getBoundingClientRect().height);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [sheet]);

  useEffect(() => {
    if (!rows.length) return;
    const frame = window.requestAnimationFrame(() => {
      const table = rowsTableRef.current;
      if (table) table.scrollTop = table.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key, rows.length]);

  useEffect(() => {
    if (!dealer || !period || !collector || !open) return;
    const focusTimer = window.setTimeout(() => numberRef.current?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [dealer?.id, period?.id, collector?.id, open]);

  const totals = amountsFor(rows);
  const allRows = Object.entries(sheets).filter(([k]) => k.startsWith(`${prefix}|`)).flatMap(([, value]) => value);
  const allTotals = amountsFor(allRows);
  const collectorPrefix = [lottery, period?.id ?? "", dealer?.id ?? "", collector?.id ?? ""].join("|");
  const collectorDraftRows = Object.entries(sheets).filter(([k]) => k.startsWith(`${collectorPrefix}|`)).flatMap(([, value]) => value);
  // Customer accounts do not have access to the internal settings API. They
  // use the same default discount calculation without making that request.
  const { data: discountTier } = useRemote("entry-discount-tier", customerMode ? null : fetchDiscountTier);
  // ส่วนลดตั้งต้น: ถ้าลูกค้ามีส่วนลดที่บันทึกไว้ใช้ค่านั้น ไม่เช่นนั้นคิดตามยอดบิล (เกณฑ์ตั้งได้ที่ ตั้งค่า > วงเงินรับ); พิมพ์แก้เองได้
  const discountConfig = normalizeDiscounts(discountTier ?? DEFAULT_DISCOUNT_CONFIG);
  const collectorBills = (ledgerRemote.data?.bills ?? []).filter((bill) => bill.collectorId === collector?.id && bill.periodId === period?.id);
  const collectorExistingLines = collectorBills.flatMap((bill) => bill.lines);
  const collectorAggregateLines = [...collectorExistingLines, ...linesOfRows(collectorDraftRows)];
  const discountAmount = discountForLinesAtAggregate(linesOfRows(rows), collectorAggregateLines, discountConfig);
  const { numberPercent: numberDiscountPercent, runPercent: runDiscountPercent } = discountPercentsForAggregate(collectorAggregateLines, discountConfig);
  const appliedNumberDiscount = customerMode && customerNumberDiscount !== null ? customerNumberDiscount : numberDiscountPercent;
  const appliedRunDiscount = customerMode && customerRunDiscount !== null ? customerRunDiscount : runDiscountPercent;
  const numberGross = linesOfRows(rows).filter((line) => !line.type.startsWith("run")).reduce((sum, line) => sum + line.amount, 0);
  const runGross = linesOfRows(rows).filter((line) => line.type.startsWith("run")).reduce((sum, line) => sum + line.amount, 0);
  const appliedDiscountAmount = customerMode
    ? discountAmountForGroups(numberGross, runGross, appliedNumberDiscount, appliedRunDiscount)
    : discountAmount;
  const discountPercent = totals.total > 0 ? (appliedDiscountAmount / totals.total) * 100 : 0;
  const netAmount = Math.round((totals.total - appliedDiscountAmount) * 100) / 100;
  const paidAmount = Number(paidInput || 0);
  const remainingAmount = Math.round((netAmount - paidAmount) * 100) / 100;
  const customerBills = collectorBills;
  const customerBilled = customerBills.reduce((sum, bill) => sum + bill.amount, 0);
  const customerOwed = customerBills.reduce((sum, bill) => sum + bill.outstanding, 0);
  const customerReceived = customerBilled - customerOwed;

  useEffect(() => {
    if (!customerMode || customerDiscountKeyRef.current === key) return;
    customerDiscountKeyRef.current = key;
    try {
      const stored = localStorage.getItem(`lottodesk.customer-discounts.v1.${key}`);
      const parsed = stored ? JSON.parse(stored) as { number?: number; run?: number } : null;
      setCustomerNumberDiscount(typeof parsed?.number === "number" ? parsed.number : null);
      setCustomerRunDiscount(typeof parsed?.run === "number" ? parsed.run : null);
    } catch {
      setCustomerNumberDiscount(null);
      setCustomerRunDiscount(null);
    }
  }, [customerMode, key]);

  useEffect(() => {
    if (!customerMode || customerDiscountKeyRef.current !== key) return;
    try {
      localStorage.setItem(`lottodesk.customer-discounts.v1.${key}`, JSON.stringify({ number: customerNumberDiscount, run: customerRunDiscount }));
    } catch {
      // Keep the values in memory if browser storage is unavailable.
    }
  }, [customerMode, key, customerNumberDiscount, customerRunDiscount]);

  useEffect(() => {
    if (!customerMode || customerImageNameKeyRef.current === key) return;
    customerImageNameKeyRef.current = key;
    try {
      const stored = localStorage.getItem(`lottodesk.customer-image-name.v1.${key}`);
      setCustomerImageName(stored ?? collector?.name ?? "");
    } catch {
      setCustomerImageName(collector?.name ?? "");
    }
  }, [customerMode, key, collector?.name]);

  useEffect(() => {
    if (!customerMode || customerImageNameKeyRef.current !== key) return;
    try {
      localStorage.setItem(`lottodesk.customer-image-name.v1.${key}`, customerImageName);
    } catch {
      // Keep the value in memory if browser storage is unavailable.
    }
  }, [customerMode, key, customerImageName]);

  async function renderCustomerImage() {
    if (!customerMode || !period || !collector || !rows.length) return;
    const existing = collectorBills.find((bill) => bill.sheet === sheet);
    const source = existing ?? {
        id: `customer-draft-${sheet}`,
        no: `แผ่นที่-${sheet}`,
        collectorId: collector.id,
        sheet,
        lottery,
        periodId: period.id,
        amount: netAmount,
        prize: 0,
        outstanding: Math.max(0, remainingAmount),
        createdAt: new Date().toISOString(),
        lines: linesOfRows(rows),
    };
    const bill = {
        ...source,
        lottery,
        periodId: period.id,
        amount: netAmount,
        grossAmount: totals.total,
        discountPercent,
        specialNumberDiscountPercent: appliedNumberDiscount,
        specialRunDiscountPercent: appliedRunDiscount,
        discountAmount: appliedDiscountAmount,
        outstanding: Math.max(0, remainingAmount),
        lines: linesOfRows(rows),
    };
    const billView = describeBill(bill, dealers, period);
    const blob = await renderBillImage({ ...billView, customer: customerImageName.trim() || collector.name });
    return { bill, blob };
  }

  async function downloadCustomerImage() {
    setCustomerImageBusy(true);
    try {
      const result = await renderCustomerImage();
      if (!result) return;
      const { bill, blob } = result;
      const outcome = await saveImageToDevice(blob, `${bill.no}.png`);
      setNotice(outcome === "shared" ? `เปิดเมนูบันทึกภาพบิล ${bill.no} แล้ว` : outcome === "cancelled" ? "ยกเลิกการบันทึกภาพแล้ว" : `ดาวน์โหลดภาพบิล ${bill.no} แบบ 1:1 แล้ว`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "สร้างภาพบิลไม่สำเร็จ");
    } finally {
      setCustomerImageBusy(false);
    }
  }

  async function printCustomerImage() {
    // Android Chrome can block a new tab opened after async image rendering.
    const printWindow = openImagePrintWindow();
    if (!printWindow) {
      setNotice("อนุญาตการเปิดหน้าต่างป๊อปอัปเพื่อพิมพ์บิล");
      return;
    }
    setCustomerImageBusy(true);
    try {
      const result = await renderCustomerImage();
      if (!result) {
        printWindow.close();
        return;
      }
      printImage(result.blob, printWindow);
      setNotice(`เตรียมพิมพ์บิล ${result.bill.no} แบบเดียวกับภาพ 1:1 แล้ว`);
    } catch (error) {
      printWindow.close();
      setNotice(error instanceof Error ? error.message : "สร้างภาพบิลไม่สำเร็จ");
    } finally {
      setCustomerImageBusy(false);
    }
  }

  useEffect(() => {
    const bill = collectorBills.find((item) => item.sheet === sheet);
    if (!bill) return;
    const restoredRows = rowsFromBill(bill.lines);

    // A locally edited draft is newer than the bill snapshot returned by the
    // API. Do not let a slow ledger response overwrite a row the user just
    // added to the current sheet.
    let hasLocalDraft = false;
    try {
      const stored = localStorage.getItem(storageKey);
      const parsed = stored ? JSON.parse(stored) as SheetMap : null;
      // Empty cached pages must not hide an existing bill from the server.
      hasLocalDraft = Array.isArray(parsed?.[key]) && parsed[key].length > 0;
    } catch {
      // Fall back to the server snapshot if local storage cannot be read.
    }
    if (hasLocalDraft) return;

    queueMicrotask(() => {
      setSheets((current) => {
        const currentRows = current[key] ?? EMPTY_ROWS;
        return JSON.stringify(currentRows) === JSON.stringify(restoredRows) ? current : { ...current, [key]: restoredRows };
      });
      setPaidInput(String(Math.max(0, bill.amount - bill.outstanding)));
    });
  }, [collectorBills, key, sheet]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  // API data can contain numeric values or accidental surrounding spaces.
  // Normalize before comparing with the string entered in the key form.
  const limitedNumbers = (period?.limitedNumbers ?? []).map((value) => String(value).trim()).filter(Boolean);
  const limitedSet = new Set(limitedNumbers);
  const closedSet = new Set((period?.closedNumbers ?? []).map((value) => String(value).trim()).filter(Boolean));

  useEffect(() => {
    if (!open || !dealer || !period || !collector) return;
    function captureNumberKey(event: globalThis.KeyboardEvent) {
      if (!/^\d$/.test(event.key)) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target?.tagName ?? "")) return;
      event.preventDefault();
      setNumber(event.key);
      setEntryType(entryTypeForNumber(event.key));
      setUseLimitedRate(limitedSet.has(event.key));
      numberRef.current?.focus();
    }
    window.addEventListener("keydown", captureNumberKey);
    return () => window.removeEventListener("keydown", captureNumberKey);
  }, [dealer?.id, period?.id, collector?.id, open, limitedNumbers.join(",")]);

  const limitedAmounts: Record<string, number> = {};
  const purchasedByNumber = new Map<string, number>();
  for (const bill of ledgerRemote.data?.bills ?? []) for (const line of bill.lines) purchasedByNumber.set(line.number, (purchasedByNumber.get(line.number) ?? 0) + line.amount);
  const draftByNumber = new Map<string, number>();
  for (const row of allRows) draftByNumber.set(row.number, (draftByNumber.get(row.number) ?? 0) + rowTotal(row));
  const exceededNumbers = new Set([...draftByNumber.keys()].filter((value) => limitedAmounts[value] !== undefined && (purchasedByNumber.get(value) ?? 0) + (draftByNumber.get(value) ?? 0) > limitedAmounts[value]));
  const excessByNumber = (value: string) => Math.max(0, Math.round(((purchasedByNumber.get(value) ?? 0) + (draftByNumber.get(value) ?? 0) - (limitedAmounts[value] ?? 0)) * 100) / 100);
  const sheetNumbers = Array.from(new Set([1, sheet, ...collectorBills.map((bill) => bill.sheet), ...Object.entries(sheets).filter(([k]) => k.startsWith(`${prefix}|`)).map(([k]) => Number(k.split("|").at(-1)))]))
    .filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  const sheetPickerNumbers = Array.from({ length: Math.max(48, ...sheetNumbers, 1) }, (_, index) => index + 1);

  function addSheet() {
    if (customerMode && !open) {
      setNotice("งวดนี้ปิดรับแล้ว ไม่สามารถแก้ไขโพยได้");
      return;
    }
    if (!rows.length && sheet !== 0) {
      setNotice("กรุณาเพิ่มรายการในแผ่นปัจจุบันก่อนเพิ่มแผ่นใหม่");
      numberRef.current?.focus();
      return;
    }
    const usedSheets = new Set(sheetNumbers);
    const lastSheet = Math.max(...sheetNumbers, 1);
    const lastSheetKey = sheetKey(lottery, period?.id ?? "", dealer?.id ?? "", collector?.id ?? "", lastSheet);
    const lastBill = collectorBills.find((bill) => bill.sheet === lastSheet);
    const lastHasData = Boolean(sheets[lastSheetKey]?.length || lastBill?.lines.length);
    let next = 1;
    if (sheet === 0 && !lastHasData) next = lastSheet;
    else while (usedSheets.has(next)) next += 1;
    const nextKey = sheetKey(lottery, period?.id ?? "", dealer?.id ?? "", collector?.id ?? "", next);
    const nextSheets = { ...sheets, [nextKey]: sheets[nextKey] ?? [] };
    setSheets((current) => ({ ...current, [nextKey]: current[nextKey] ?? [] }));
    setSheet(next);
    clearEntry(true);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextSheets));
    } catch {
      // Keep the sheet in memory if browser storage is unavailable.
    }
    // Let the new sheet render, then place the cursor in the number field so
    // keyboard entry can continue without an extra click.
    window.requestAnimationFrame(() => {
      numberRef.current?.focus();
      numberRef.current?.select();
    });
  }

  async function removeSheet() {
    if (customerMode && !open) {
      setNotice("งวดนี้ปิดรับแล้ว ไม่สามารถแก้ไขโพยได้");
      return;
    }
    if (!collector || !period) return;
    const bill = collectorBills.find((item) => item.sheet === sheet);
    if (!window.confirm(`ล้างข้อมูลแผ่นที่ ${sheet} ใช่หรือไม่? รายการในแผ่นนี้จะถูกลบทั้งหมด แต่หมายเลขแผ่นจะยังอยู่`)) return;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    try {
      if (bill) {
        if (customerMode) await deleteCustomerBill(bill.id);
        else await deleteBill(bill.id);
      }
      const nextSheets = { ...sheets };
      nextSheets[key] = [];
      setSheets(nextSheets);
      localStorage.setItem(storageKey, JSON.stringify(nextSheets));
      clearEntry(true);
      setNonce((value) => value + 1);
      setNotice(`ล้างข้อมูลแผ่นที่ ${sheet} แล้ว`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "ล้างข้อมูลแผ่นไม่สำเร็จ");
    }
  }

  useEffect(() => {
    if (!open) return;
    function onAddSheetKey(event: globalThis.KeyboardEvent) {
      if (event.key !== "+" && event.key !== "=") return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      addSheet();
    }
    window.addEventListener("keydown", onAddSheetKey);
    return () => window.removeEventListener("keydown", onAddSheetKey);
  }, [open, key, rows.length, sheetNumbers, sheets]);

  if (!dealersRemote.loading && !periodsRemote.loading && !dealersRemote.error && !periodsRemote.error && (!dealer || !period)) {
    return (
      <>
        {!customerMode && <TopBar breadcrumb={["คีย์โพยด่วน"]} />}
        <main className="mx-auto w-full max-w-[1700px] flex-1 p-3 sm:p-4">
          <section className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center">
            <h1 className="font-bold text-amber-900">ยังไม่มีข้อมูลสำหรับคีย์โพย</h1>
            <p className="mt-1 text-sm text-amber-800">{!dealer ? "กรุณาเพิ่มเจ้ามือและลูกค้าหลักก่อนเริ่มคีย์โพย" : "กรุณาสร้างงวดที่เปิดรับรายการก่อนเริ่มคีย์โพย"}</p>
             {!dealer ? (customerMode ? <button type="button" onClick={() => setNonce((n) => n + 1)} className="mt-4 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100">ตรวจสอบอีกครั้ง</button> : <Link href="/dealers" className="mt-4 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">ไปหน้าเจ้ามือและลูกค้า</Link>) : <button type="button" onClick={() => setNonce((n) => n + 1)} className="mt-4 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100">ตรวจสอบอีกครั้ง</button>}
          </section>
        </main>
      </>
    );
  }

  function updateRows(next: EntryRow[]) {
    if (customerMode && !open) {
      setNotice("งวดนี้ปิดรับแล้ว ไม่สามารถแก้ไขโพยได้");
      return;
    }
    const nextSheets = { ...sheets, [key]: next };
    setSheets(nextSheets);
    setNotice("");

    // Keep the draft locally before attempting the server sync. This makes
    // the sheet update immediately and prevents a temporary API/auth error
    // from discarding entries that the user has just keyed.
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextSheets));
    } catch {
      // The server remains the source of truth when browser storage is unavailable.
    }

    if (!collector || !period || !next.length || !linesOfRows(next).length) return;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      setAutoSaving(true);
     void (customerMode ? autoSaveCustomerBill({ collectorId: collector.id, periodId: period.id, sheet, lines: linesOfRows(next) }) : autoSaveBill({ collectorId: collector.id, periodId: period.id, sheet, lines: linesOfRows(next), discountPercent, numberDiscountPercent, runDiscountPercent, paidAmount }))
        .then(() => {
          setNotice(`แผ่นที่ ${sheet} บันทึกอัตโนมัติแล้ว`);
        })
        .catch((error) => setNotice(error instanceof Error ? `${error.message} — เก็บรายการไว้ในเครื่องแล้ว รอเชื่อมต่อเพื่อซิงก์` : "บันทึกอัตโนมัติไม่สำเร็จ — เก็บรายการไว้ในเครื่องแล้ว"))
        .finally(() => setAutoSaving(false));
    }, 500);
  }

  function applyAutoEntry() {
    if (!open) { setNotice("งวดนี้ปิดรับแล้ว กรุณาเลือกงวดที่เปิดรับ"); return; }
    const parsed = parseAutoEntry(autoText);
    if (!parsed.rows.length) { setNotice("ยังอ่านรายการไม่ออก ลองใช้รูปแบบ เช่น บน แล้วพิมพ์ 7350 หรือ 524 30x30"); return; }
    const allowed = parsed.rows.filter((row) => !closedSet.has(row.number));
    const blocked = parsed.rows.length - allowed.length;
    const next = allowed.map((row, index) => ({ ...row, id: entryId("auto", String(index)) }));
    updateRows([...rows, ...next]);
    setAutoText("");
    const notes = [
      `แปลงลงตารางแล้ว ${next.length} รายการ`,
      blocked ? `ข้ามเลขปิดรับ ${blocked} รายการ` : "",
      parsed.ignored.length ? `อ่านไม่ได้ ${parsed.ignored.length} บรรทัด` : "",
    ].filter(Boolean);
    setNotice(notes.join(" · "));
    setAutoEntryOpen(false);
  }

  async function readImage(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setNotice("กรุณาเลือกไฟล์รูปภาพเท่านั้น");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setNotice("รูปภาพต้องมีขนาดไม่เกิน 10 MB");
      return;
    }

    setImagePreviewUrl(URL.createObjectURL(file));
    setOcrBusy(true);
    setNotice("กำลังอ่านตัวเลขจากรูปภาพ… อาจใช้เวลาสักครู่ในครั้งแรก");
    try {
      setNotice("กำลังเตรียมรูปและโหลด OCR ฟรี…");
      const preparedImage = await prepareOcrImage(file);
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker(["tha", "eng"], 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr",
        workerBlobURL: false,
        logger: (message) => {
          if (message.status === "loading language traineddata") setNotice(`กำลังโหลดชุดภาษา OCR ${Math.round(message.progress * 100)}%`);
        },
      });
      try {
        await worker.setParameters({
          preserve_interword_spaces: "1",
          tessedit_pageseg_mode: "6" as import("tesseract.js").PSM,
          user_defined_dpi: "300",
        });
        const { data } = await worker.recognize(preparedImage);
        const text = data.text.trim();
        if (!text) {
          setNotice("ยังอ่านตัวเลขจากรูปไม่ได้ ลองถ่ายใหม่ให้ภาพชัดและตรงขึ้น");
          return;
        }
        setAutoText(text);
        setNotice("อ่านรูปแล้ว กรุณาตรวจข้อความด้านล่าง แล้วกดแปลงลงตาราง");
      } finally {
        await worker.terminate();
      }
    } catch (error) {
      console.error("OCR failed", error);
      setNotice("อ่านรูปไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง");
    } finally {
      setOcrBusy(false);
      if (imageRef.current) imageRef.current.value = "";
    }
  }

  function clearEntry(clearAmounts = false) {
    setNumber("");
    setEntryType("3");
    setUseLimitedRate(false);
    setEditingId(null);
    if (clearAmounts) { setTop(""); setTod(""); setBottom(""); }
    numberRef.current?.focus();
  }

  function addEntry(event: FormEvent) {
    event.preventDefault();
    if (!open) { setNotice("งวดนี้ปิดรับแล้ว กรุณาเลือกงวดที่เปิดรับ"); return; }
    const digits = entryType === "run" ? 1 : Number(entryType);
    if (!new RegExp(`^\\d{${digits}}$`).test(number)) { setNotice(`กรุณากรอกเลข ${digits} หลัก`); numberRef.current?.focus(); return; }
    const topAmount = Number(top || 0);
    const todAmount = entryType === "3" ? Number(tod || 0) : 0;
    const reverseVariants = reverse && !editingId ? uniquePermutations(number) : [number];
    const variants = reverseVariants;
    const closedVariant = variants.find((value) => closedSet.has(value));
    if (closedVariant) { setNotice(`เลข ${closedVariant} ปิดรับในงวดนี้ ไม่สามารถซื้อได้`); return; }
    const amounts = { top: topAmount, tod: todAmount, bottom: Number(bottom || 0) };
    if (Object.values(amounts).some((n) => !Number.isFinite(n) || n < 0) || Object.values(amounts).every((n) => n === 0)) {
      setNotice("กรุณากรอกยอดเงินที่มากกว่า 0"); return;
    }
    const existingRow = editingId ? rows.find((row) => row.id === editingId) : undefined;
    const todSide = topAmount > 0 ? "top" : amounts.bottom > 0 ? "bottom" : existingRow?.todSide ?? "top";
    const nextRow: EntryRow = { id: editingId ?? entryId("entry"), number, type: entryType, ...amounts, todSide, useLimitedRate: limitedSet.has(number) ? useLimitedRate : false };
    if (editingId) {
      updateRows(rows.map((row) => row.id === editingId ? nextRow : row));
      if (exceededNumbers.has(number)) setNotice(`เลข ${number} เกินวงเงิน ${money(excessByNumber(number))} กรุณาตรวจสอบก่อนออกบิล`);
      else if (limitedSet.has(number)) setNotice(`เลข ${number} เป็นเลขอั้นงวดนี้ กรุณาตรวจสอบก่อนออกบิล`);
      clearEntry(!lockAmount);
      return;
    }
    const rowsByNumber = new Map<string, EntryRow>();
    for (const variant of variants) {
      rowsByNumber.set(variant, {
        id: entryId("entry", variant),
        number: variant,
        type: entryType,
        todSide: topAmount > 0 ? "top" : amounts.bottom > 0 ? "bottom" : "top",
        useLimitedRate: limitedSet.has(variant) ? useLimitedRate : false,
        top: reverseVariants.includes(variant) ? amounts.top : 0,
        tod: amounts.tod,
        bottom: reverseVariants.includes(variant) ? amounts.bottom : 0,
      });
    }
    const next = [...rows, ...rowsByNumber.values()];
    updateRows(next);
    setReverse(false);
    if (exceededNumbers.has(number)) setNotice(`เลข ${number} เกินวงเงิน ${money(excessByNumber(number))} กรุณาตรวจสอบก่อนออกบิล`);
    else if (limitedSet.has(number)) setNotice(`เลข ${number} เป็นเลขอั้นงวดนี้ กรุณาตรวจสอบก่อนออกบิล`);
    clearEntry(!lockAmount);
  }

  function editRow(row: EntryRow) {
    setEditingId(row.id);
    setEntryType(row.type);
    setUseLimitedRate(row.useLimitedRate ?? limitedSet.has(row.number));
    setNumber(row.number);
    setTop(row.top ? String(row.top) : "");
    setTod(row.tod ? String(row.tod) : "");
    setBottom(row.bottom ? String(row.bottom) : "");
    numberRef.current?.focus();
  }

  async function addCollector(event: FormEvent) {
    event.preventDefault();
    const name = newCollector.trim();
    if (!name || !dealer) return;
    try {
       if (customerMode) return;
       const updated = await createCollector(dealer.id, name);
      const created = updated.collectors.at(-1);
      if (created) { setCollectorChoice(created.id); setPaidInput(""); setSheet(0); }
      setNewCollector("");
      setAddingCollector(false);
      setNonce((n) => n + 1);
      setNotice(`เพิ่มลูกค้าหลัก ${name} แล้ว`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "เพิ่มลูกค้าหลักไม่สำเร็จ");
    }
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    const imported = parseImportedRows(await file.text());
    if (!imported.length) { setNotice("ไม่พบรายการที่นำเข้าได้ ใช้คอลัมน์ เลข,บน,โต๊ด,ล่าง"); return; }
    const allowed = imported.filter((row) => !closedSet.has(row.number));
    updateRows([...rows, ...allowed]);
    setNotice(allowed.length === imported.length ? `นำเข้า ${formatNumber(allowed.length)} รายการแล้ว กรุณาตรวจสอบและบันทึกแผ่น` : `นำเข้า ${formatNumber(allowed.length)} รายการแล้ว ข้ามเลขปิด ${formatNumber(imported.length - allowed.length)} รายการ`);
    if (fileRef.current) fileRef.current.value = "";
  }

  function handleShortcut(key: string) {
    if (key === "F8") { setLockAmount((value) => !value); return true; }
    if (key === "F9") { setReverse((value) => !value); return true; }
    const shortcuts: Record<string, { type: EntryType; field: "top" | "tod" | "bottom" }> = {
    };
    const shortcut = shortcuts[key];
    if (!shortcut) return false;
    setEntryType(shortcut.type);
    setNumber("");
    queueMicrotask(() => {
      const target = shortcut.field === "top" ? topRef : shortcut.field === "tod" ? todRef : bottomRef;
      target.current?.focus();
    });
    return true;
  }

  function moveOnEnter(event: KeyboardEvent<HTMLInputElement>, next: RefObject<HTMLInputElement | null>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    next.current?.focus();
    next.current?.select();
  }

  function selectAmountOnFocus(event: FocusEvent<HTMLInputElement>) {
    event.currentTarget.select();
  }

  const categories = [
    ["2 บน", (row: EntryRow) => row.type === "2" ? row.top : 0],
    ["3 บน", (row: EntryRow) => row.type === "3" ? row.top : 0],
    ["2 ล่าง", (row: EntryRow) => row.type === "2" ? row.bottom : 0],
    ["3 ล่าง", (row: EntryRow) => row.type === "3" ? row.bottom : 0],
    ["3 โต๊ด", (row: EntryRow) => row.type === "3" ? row.tod : 0],
    ["วิ่งบน", (row: EntryRow) => row.type === "run" ? row.top : 0],
    ["วิ่งล่าง", (row: EntryRow) => row.type === "run" ? row.bottom : 0],
  ] as const;

  return (
    <>
      {!customerMode && <TopBar breadcrumb={["คีย์โพยด่วน"]} />}
      <main className={`mx-auto w-full max-w-[1700px] flex-1 bg-white p-3 sm:p-4 ${customerMode ? `customer-entry-mode${!open ? " customer-period-closed" : ""}` : ""}`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-3"><h1 className="text-xl font-bold text-[#102356]">คีย์โพยและรับเงิน</h1></div>
            <p className="mt-0.5 text-xs text-slate-500">เลือกงวด → เลือกลูกค้า → คีย์เลข → ตรวจยอด → บันทึกบิล</p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-3">
            <LotteryFilter value={lottery} onChange={(value) => { if (value !== "all") { setLottery(value); setPeriodChoice(null); setPaidInput(""); } }} includeAll={false} />
            {!customerMode && <Select value={period?.id ?? ""} onValueChange={(id) => { setPeriodChoice(id); setPaidInput(""); }}>
              <SelectTrigger className="w-40 flex-1 sm:w-44" aria-label="งวดหวย" />
              <SelectContent>{periodOptions.map((p) => <SelectItem key={p.id} value={p.id}>{formatDate(p.drawDate)}{p.status === "confirmed" ? " · ยืนยันผลแล้ว" : ""}</SelectItem>)}</SelectContent>
            </Select>}
            <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${period?.status === "confirmed" ? "bg-blue-50 text-blue-700" : open ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}><span className={`mr-1.5 inline-block size-2 rounded-full ${period?.status === "confirmed" ? "bg-blue-500" : open ? "bg-emerald-500" : "bg-slate-400"}`} />{period?.status === "confirmed" ? "ออกผลแล้ว" : open ? "เปิดรับ" : "ปิดรับ"}</span>
          </div>
        </div>

        {dealersRemote.error || periodsRemote.error ? <ErrorState onRetry={() => setNonce((n) => n + 1)}>โหลดข้อมูลคีย์โพยไม่สำเร็จ</ErrorState> : !dealer || !period ? <Skeleton className="h-[660px] rounded-xl" /> : !collector || sheet === 0 ? (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[200px_120px_minmax(0,1fr)] xl:grid-cols-[200px_120px_minmax(0,1fr)_260px]">
            <aside className="min-w-0 space-y-3 max-lg:order-1"><section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><h2 className="font-bold text-[#102356]">ลูกค้าหลัก</h2><p className="mt-0.5 text-xs text-slate-500">เลือกลูกค้าที่ต้องการคีย์โพย</p><div className="mt-2 space-y-1 pr-1">{collectorOptions.map(({ collector: c, dealer: d }) => <button key={c.id} type="button" onClick={() => { setCollectorChoice(c.id); setSheet(0); setPaidInput(""); }} className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${c.id === collector?.id ? "border-blue-600 bg-blue-600 font-semibold text-white" : "border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50"}`}><span className="block truncate">{c.name}</span>{dealers.length > 1 && <span className={`block truncate text-[11px] ${c.id === collector?.id ? "text-blue-100" : "text-slate-400"}`}>{d.name}</span>}</button>)}</div></section></aside>
            <aside className="min-w-0 space-y-3 max-lg:order-2"><section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><h2 className="font-bold text-[#102356]">แผ่นโพย</h2><p className="mt-0.5 text-xs text-slate-500">{collectorChoice ? "เลือกแผ่นโพยเอง" : "เลือกลูกค้าก่อน"}</p>{collectorChoice && <><div className="mt-2.5 flex flex-wrap gap-1.5">{sheetNumbers.map((n) => <button key={n} type="button" onClick={() => setSheet(n)} className="size-8 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50">{n}</button>)}</div><Button type="button" variant="outline" size="sm" className="mt-3 w-full" onClick={addSheet}><Plus className="size-4" /> เพิ่มแผ่น</Button></>}</section></aside>
            <section className="min-h-[660px] min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm max-lg:order-3" aria-label="พื้นที่คีย์โพยว่าง" />
            {false && <>
            <h2 className="font-bold text-[#102356]">เลือกข้อมูลก่อนคีย์โพย</h2>
            <p className="mt-1 text-sm text-slate-500">เลือกลูกค้า แล้วเลือกแผ่นโพยเอง ข้อมูลจะแสดงหลังจากเลือกครบ</p>
            {collectorOptions.length > 0 ? <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{collectorOptions.map(({ collector: c, dealer: d }) => <button key={c.id} type="button" onClick={() => { setCollectorChoice(c.id); setSheet(0); setPaidInput(""); }} className={`rounded-lg border px-3 py-2 text-left text-sm ${c.id === collector?.id ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50"}`}><span className="block font-semibold">{c.name}</span>{dealers.length > 1 && <span className="block text-xs text-slate-400">{d.name}</span>}</button>)}</div> : <form onSubmit={(e) => { void addCollector(e); }} className="mt-3 flex max-w-md gap-2"><Input value={newCollector} onChange={(e) => setNewCollector(e.target.value)} placeholder="ชื่อลูกค้าหลัก" aria-label="ชื่อลูกค้าหลักใหม่" /><Button type="submit">เพิ่ม</Button></form>}
            {collector && <div className="mt-5 border-t border-slate-100 pt-4"><p className="text-sm font-semibold text-[#102356]">เลือกแผ่นโพยของ {collector.name}</p><div className="mt-2 flex flex-wrap gap-2">{sheetNumbers.map((n) => <button key={n} type="button" onClick={() => setSheet(n)} className="size-9 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:border-blue-400 hover:bg-blue-50">{n}</button>)}</div></div>}
            </>}
          </div>
        ) : (
          <>
            <div className="hidden mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => setAddingCollector((value) => !value)}><Plus className="size-4" /> เพิ่มลูกค้าหลัก</Button>
              {addingCollector && <form onSubmit={(e) => { void addCollector(e); }} className="flex min-w-56 flex-1 gap-2"><Input value={newCollector} onChange={(e) => setNewCollector(e.target.value)} placeholder="ชื่อลูกค้าหลัก" aria-label="ชื่อลูกค้าหลักใหม่" /><Button type="submit" size="sm">บันทึก</Button></form>}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[200px_120px_minmax(0,1fr)] xl:grid-cols-[200px_120px_minmax(0,1fr)_260px]">
              <aside className="min-w-0 space-y-3 max-lg:order-1">
                <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <h2 className="font-bold text-[#102356]">ลูกค้าหลัก</h2>
                  <p className="mt-0.5 text-xs text-slate-500">เลือกลูกค้าที่ต้องการคีย์โพย</p>
                  <div className="mt-2 space-y-1 pr-1">
                    {collectorOptions.map(({ collector: c, dealer: d }) => (
                      <div key={c.id} className="flex items-center gap-1">
                        <button type="button" onClick={() => { setCollectorChoice(c.id); setSheet(0); setPaidInput(""); }} className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-left text-sm transition ${c.id === collector.id ? "border-blue-600 bg-blue-600 font-semibold text-white" : "border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50"}`}><span className="block truncate">{c.name}</span>{dealers.length > 1 && <span className={`block truncate text-[11px] ${c.id === collector.id ? "text-blue-100" : "text-slate-400"}`}>{d.name}</span>}</button>
                        {c.id === collector.id && <button type="button" onClick={() => setEditCollectorOpen(true)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-blue-600" aria-label={`แก้ไขชื่อลูกค้า ${c.name}`}><Pencil className="size-4" /></button>}
                      </div>
                    ))}
                  </div>
                  <Button type="button" variant="outline" size="sm" className="mt-3 w-full" onClick={() => setAddingCollector((value) => !value)}><Plus className="size-4" /> เพิ่มลูกค้าหลัก</Button>
                  {addingCollector && <form onSubmit={(e) => { void addCollector(e); }} className="mt-2 flex gap-2"><Input value={newCollector} onChange={(e) => setNewCollector(e.target.value)} placeholder="ชื่อลูกค้าหลัก" aria-label="ชื่อลูกค้าหลักใหม่" /><Button type="submit" size="sm">บันทึก</Button></form>}
                </section>
              </aside>
              <aside className="min-w-0 space-y-3 max-lg:order-2">
                <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <h2 className="font-bold text-[#102356]">แผ่นโพย</h2><p className="mt-0.5 text-xs text-slate-500">ลูกค้าเดียวมีหลายแผ่นได้</p>
                   <div className="mt-2.5 grid grid-cols-3 gap-1.5">{sheetNumbers.map((n) => <button key={n} type="button" onClick={() => setSheet(n)} className={`size-7 rounded-lg border text-xs font-semibold ${n === sheet ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-700 hover:border-blue-300"}`}>{n}</button>)}<button type="button" onClick={addSheet} disabled={!open || !rows.length} className="col-span-3 inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-blue-200 px-2 text-xs font-medium text-blue-600 disabled:cursor-not-allowed disabled:opacity-40"><Plus className="size-3" /> เพิ่มแผ่น <span className="text-[10px] text-blue-400">(+)</span></button></div>
                </section>
              </aside>

              <div className="min-w-0 flex flex-col gap-3 max-lg:order-3">
                <section ref={keyPanelRef} className="entry-key-panel order-2 fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-xl border border-slate-300 bg-slate-100 p-2 text-slate-900 shadow-lg backdrop-blur sm:inset-x-4 sm:p-2.5 xl:left-[calc(580px+max(0px,(100vw-1920px)/2))] xl:right-[calc(288px+max(0px,(100vw-1920px)/2))] xl:bottom-3">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-bold text-[#102356]">3. คีย์เลข</h2><div className="flex items-center gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setAutoEntryOpen(true)} disabled={!open}><Plus className="size-4" /> แปลงข้อความ</Button><span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-700 shadow-sm">ระบบเลือกอัตโนมัติ: {entryType === "run" ? "วิ่ง" : `${entryType} ตัว`}</span></div></div>
                  <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2">
                    <p className="mb-2 text-xs font-semibold text-slate-700">คีย์เลขและยอดเงิน</p>
                    <form onSubmit={addEntry} onKeyDown={(e) => { if (handleShortcut(e.key)) e.preventDefault(); if (e.key === "Escape") { e.preventDefault(); clearEntry(); } }} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(80px,1.2fr)_repeat(3,minmax(65px,0.8fr))_auto]">
                    <label className="text-xs font-medium text-slate-600">เลข<Input ref={numberRef} value={number} onChange={(e) => { const value = e.target.value.replace(/\D/g, "").slice(0, 3); setNumber(value); setEntryType(entryTypeForNumber(value)); setUseLimitedRate(limitedSet.has(value)); }} onKeyDown={(e) => moveOnEnter(e, topRef)} maxLength={3} inputMode="numeric" autoComplete="off" disabled={!open} className={`mt-1 h-9 font-mono text-lg ${numberTone(entryType)}`} aria-label="เลข" /></label>
                    <label className="text-xs font-semibold text-violet-700">บน<Input ref={topRef} value={top} onChange={(e) => setTop(e.target.value)} onFocus={selectAmountOnFocus} onKeyDown={(e) => moveOnEnter(e, entryType === "3" ? todRef : bottomRef)} type="number" min="0" inputMode="numeric" disabled={!open} className="mt-1 border-violet-300 bg-violet-50 text-violet-900 focus-visible:ring-violet-500" aria-label="บน" /></label>
                    <label className="text-xs font-semibold text-blue-700">โต๊ด<Input ref={todRef} value={tod} onChange={(e) => setTod(e.target.value)} onFocus={selectAmountOnFocus} onKeyDown={(e) => moveOnEnter(e, bottomRef)} type="number" min="0" inputMode="numeric" disabled={!open || entryType !== "3"} className="mt-1 border-blue-300 bg-blue-50 text-blue-900 focus-visible:ring-blue-500" aria-label="โต๊ด" /></label>
                    <label className="text-xs font-semibold text-orange-700">ล่าง<Input ref={bottomRef} value={bottom} onChange={(e) => setBottom(e.target.value)} onFocus={selectAmountOnFocus} type="number" min="0" inputMode="numeric" disabled={!open} className="mt-1 border-orange-300 bg-orange-50 text-orange-900 focus-visible:ring-orange-500" aria-label="ล่าง" /></label>
                    <Button type="submit" disabled={!open} className="col-span-2 sm:col-span-1"><Plus className="size-4" /> {editingId ? "อัปเดตรายการ" : "เพิ่มรายการ"}</Button>
                    </form>
                  </div>
                  {limitedSet.has(number) && <div className={`mt-2 inline-flex items-center gap-2 text-xs font-medium ${useLimitedRate ? "text-red-700" : "text-slate-500"}`}><Switch checked={useLimitedRate} onCheckedChange={setUseLimitedRate} disabled={!open} aria-label="ใช้อัตราเลขอั้น" className="data-[state=checked]:bg-red-600" /> {useLimitedRate ? "อัตราอั้น" : "จ่ายเต็ม"} <span className="font-normal text-slate-500">(เปิดอัตโนมัติ)</span></div>}
                  <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs text-slate-600"><label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} disabled={!open} className="accent-blue-600" /> กลับเลข <span className="text-slate-400">(F9)</span></label><label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={lockAmount} onChange={(e) => setLockAmount(e.target.checked)} disabled={!open} className="accent-blue-600" /> ล็อกยอดเงิน <span className="text-slate-400">(F8)</span></label><span className="ml-auto text-slate-400">Enter เพิ่มรายการ · Tab ช่องถัดไป · Esc ล้างช่อง</span></div>
                </section>
                <Dialog open={autoEntryOpen} onOpenChange={setAutoEntryOpen}>
                  <DialogContent className="max-w-2xl">
                    <DialogTitle>แปลงข้อความลงตาราง</DialogTitle>
                    <DialogDescription>วางข้อความหลายบรรทัดหรืออ่านจากรูปโพย แล้วกดแปลงลงตาราง</DialogDescription>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <input ref={imageRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(event) => void readImage(event.target.files?.[0])} />
                    <Button type="button" variant="outline" size="sm" onClick={() => imageRef.current?.click()} disabled={!open || ocrBusy}><Upload className="size-4" /> {ocrBusy ? "กำลังอ่านรูป…" : "อ่านจากรูปภาพ"}</Button>
                  </div>
                  {imagePreviewUrl && <div className="mb-2 flex items-start gap-2 rounded-lg border border-blue-100 bg-white p-2"><Image src={imagePreviewUrl} alt="ตัวอย่างรูปโพยที่เลือก" width={160} height={112} unoptimized className="max-h-28 w-40 rounded object-contain" /><button type="button" onClick={() => setImagePreviewUrl(null)} className="text-xs text-slate-500 underline">ล้างรูป</button></div>}
                  <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-blue-900">วางข้อความหลายบรรทัดแล้วแปลงอัตโนมัติ</p></div>
                  <div className="mt-2 grid gap-1 rounded-lg border border-blue-200 bg-white/80 p-2 text-[11px] text-blue-950 sm:grid-cols-2">
                    <p><strong>แยกบน/ล่าง:</strong> <code>บน</code> แล้ว <code>7350</code></p>
                    <p><strong>หลายเลขเท่ากัน:</strong> <code>ตัวละ 20</code> แล้ว <code>123 456</code></p>
                    <p><strong>โต๊ด:</strong> <code>ตัวละ 20 โต๊ด</code> แล้ว <code>123 456</code></p>
                    <p><strong>2 บน+ล่าง:</strong> <code>12=50x50</code></p>
                    <p><strong>3 บน+โต๊ด:</strong> <code>123=50x50</code></p>
                    <p><strong>3 บน+โต๊ด+ล่าง:</strong> <code>123=50x50x50</code></p>
                    <p><strong>ไฟล์:</strong> <code>เลข,บน,โต๊ด,ล่าง</code></p>
                  </div>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row"><textarea value={autoText} onChange={(event) => setAutoText(event.target.value)} placeholder="วางตรงนี้" aria-label="ข้อความคีย์โพยอัตโนมัติ" className="min-h-20 min-w-0 flex-1 resize-y rounded-lg border border-blue-200 bg-white px-3 py-2 font-mono text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600" /><Button type="button" size="sm" onClick={applyAutoEntry} disabled={!open || !autoText.trim()} className="sm:self-end">แปลงลงตาราง</Button></div>
                  </DialogContent>
                </Dialog>
                <section className="entry-sheet-table order-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" style={{ "--entry-key-height": `${keyPanelHeight + 12}px` } as CSSProperties}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5"><div className="flex items-center gap-2"><h2 className="text-base font-bold text-blue-700">แผ่นที่ {sheet}</h2><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">{formatNumber(rows.length)} รายการ</span></div><div className="customer-mobile-sheet-nav hidden items-center gap-1.5"><Button type="button" variant="outline" size="icon" aria-label="แผ่นก่อนหน้า" onClick={() => setSheet(Math.max(1, sheet - 1))} disabled={sheet <= 1}>‹</Button><Button type="button" variant="outline" onClick={() => setSheetPickerOpen(true)} className="h-10 px-3 text-xs">เลือกแผ่น⌄</Button><Button type="button" variant="outline" size="icon" aria-label="แผ่นถัดไป" onClick={() => setSheet(sheet + 1)}>›</Button></div><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => updateRows(rows.map((row) => ({ ...row, number: row.number.split("").reverse().join("") })))} disabled={!rows.length || !open}><ArrowLeftRight className="size-4" /> กลับเลข</Button><input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => void importFile(e.target.files?.[0])} /><Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={!open}><Upload className="size-4" /> นำเข้า</Button><Button variant="outline" size="sm" onClick={() => customerMode ? void printCustomerImage() : window.print()} disabled={customerMode && customerImageBusy}><Printer className="size-4" /> พิมพ์บิล</Button>{customerMode && <Button variant="outline" size="sm" onClick={() => void downloadCustomerImage()} disabled={!rows.length || customerImageBusy}><ImageDown className="size-4" /> {customerImageBusy ? "กำลังสร้างภาพ..." : "ดาวน์โหลดภาพ 1:1"}</Button>}{(!customerMode || open) && <Button variant="outline" size="sm" onClick={() => void removeSheet()} disabled={!open} className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"><Trash2 className="size-4" /> ล้างข้อมูลแผ่นนี้</Button>}</div></div>
                   <Dialog open={sheetPickerOpen} onOpenChange={setSheetPickerOpen}><DialogContent className="max-w-md" aria-label="เลือกแผ่นโพย"><DialogTitle>เลือกแผ่นโพย</DialogTitle><div className="mt-3 grid grid-cols-6 gap-2">{sheetPickerNumbers.map((number) => <Button key={number} type="button" variant={number === sheet ? "default" : "outline"} onClick={() => { setSheet(number); setSheetPickerOpen(false); }} className="h-9 min-h-0 px-0 text-xs">{number}</Button>)}</div></DialogContent></Dialog>
                   <div className="customer-mobile-row-cards hidden max-h-[45vh] space-y-2 overflow-y-auto p-3 sm:hidden">
                    {rows.length === 0 && <p className="py-5 text-center text-sm text-slate-500">ยังไม่มีเลขในแผ่นนี้ เริ่มคีย์เลขด้านบน</p>}
                    {rows.map((row, i) => <article key={row.id} className={`rounded-lg border p-3 ${exceededNumbers.has(row.number) ? "border-red-400 bg-red-50" : limitedSet.has(row.number) ? "border-amber-300 bg-amber-50" : `border-slate-200 ${numberRowTone(row.type)}`}`}>
                      <div className="flex items-start justify-between gap-2"><div><p className="text-xs text-slate-500">รายการ {i + 1} · {row.type === "run" ? "วิ่ง" : `${row.type} ตัว`}</p><p className={`text-xl font-bold tracking-wider ${numberTone(row.type)}`}>{row.number}</p></div><div className="text-right"><p className="text-lg font-bold tabular-nums text-blue-700">{money(rowTotal(row))}{limitedSet.has(row.number) && <span className={`ml-2 rounded px-1.5 py-0.5 align-middle text-xs tracking-normal ${row.useLimitedRate !== false ? "bg-red-100 text-red-700" : "bg-slate-200 text-slate-600"}`}>เลขอั้น</span>}</p>{limitedSet.has(row.number) && <div className={`mt-1 inline-flex items-center gap-1 text-[11px] font-medium ${row.useLimitedRate !== false ? "text-red-700" : "text-slate-500"}`}><Switch checked={row.useLimitedRate !== false} onCheckedChange={(checked) => updateRows(rows.map((item) => item.id === row.id ? { ...item, useLimitedRate: checked } : item))} aria-label={`ใช้อัตราเลขอั้นสำหรับเลข ${row.number}`} className="h-5 w-9 data-[state=checked]:bg-red-600 [&_[data-state=checked]]:data-[state=checked]:translate-x-[18px]" /> {row.useLimitedRate !== false ? "อัตราอั้น" : "จ่ายเต็ม"}</div>}</div></div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">{row.top > 0 && <span>บน {money(row.top)}</span>}{row.tod > 0 && <span>โต๊ด {money(row.tod)}</span>}{row.bottom > 0 && <span>ล่าง {money(row.bottom)}</span>}{exceededNumbers.has(row.number) && <span className="font-semibold text-red-700">เกินวงเงิน {money(excessByNumber(row.number))}</span>}</div>
                      <div className="mt-2 flex justify-end gap-2 border-t border-slate-200 pt-2"><Button type="button" variant="outline" size="sm" onClick={() => editRow(row)} disabled={!open} aria-label={`แก้ไขเลข ${row.number}`}><Pencil className="size-4" /> แก้ไข</Button>{(!customerMode || open) && <Button type="button" variant="outline" size="sm" onClick={() => updateRows(rows.filter((item) => item.id !== row.id))} disabled={!open} aria-label={`ลบเลข ${row.number}`}><Trash2 className="size-4" /> ลบ</Button>}</div>
                    </article>)}
                  </div>
                   <div ref={rowsTableRef} className="customer-desktop-row-table hidden max-h-[46vh] overflow-auto sm:block"><table className="w-full text-center text-sm"><thead className="sticky top-0 z-10 bg-pink-100 text-xs font-semibold text-pink-800"><tr><th className="px-1.5 py-1.5">ลำดับ</th><th className="px-1.5 py-1.5">เลข</th><th className="px-1.5 py-1.5">บน</th><th className="px-1.5 py-1.5">โต๊ด</th><th className="px-1.5 py-1.5">ล่าง</th><th className="px-1.5 py-1.5">รวม</th><th className="px-1.5 py-1.5">อัตราจ่าย</th><th className="px-1.5 py-1.5">จัดการ</th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map((row, i) => <tr key={row.id} className={exceededNumbers.has(row.number) ? "bg-red-50" : limitedSet.has(row.number) ? "bg-amber-50" : numberRowTone(row.type)}><td className="px-1.5 py-1.5 text-slate-500">{i + 1}</td><td className={`px-1.5 py-1.5 text-[15px] font-bold ${numberTone(row.type)}`}>{row.number}</td><td className="px-1.5 py-1.5 tabular-nums">{row.top ? formatNumber(row.top) : "—"}</td><td className="px-1.5 py-1.5 tabular-nums">{row.tod ? formatNumber(row.tod) : "—"}</td><td className="px-1.5 py-1.5 tabular-nums">{row.bottom ? formatNumber(row.bottom) : "—"}</td><td className="px-1.5 py-1.5 font-bold tabular-nums text-blue-700">{formatNumber(rowTotal(row))}{limitedSet.has(row.number) && <span className={`ml-1 rounded px-1 text-[10px] ${row.useLimitedRate !== false ? "bg-red-100 text-red-700" : "bg-slate-200 text-slate-600"}`}>อั้น</span>}</td><td className="px-1.5 py-1.5"><div className={`flex items-center justify-center gap-1 text-[10px] font-medium ${row.useLimitedRate !== false ? "text-red-700" : "text-slate-500"}`}>{limitedSet.has(row.number) && <><Switch checked={row.useLimitedRate !== false} onCheckedChange={(checked) => updateRows(rows.map((item) => item.id === row.id ? { ...item, useLimitedRate: checked } : item))} aria-label={`ใช้อัตราเลขอั้นสำหรับเลข ${row.number}`} className="h-5 w-9 data-[state=checked]:bg-red-600 [&_[data-state=checked]]:data-[state=checked]:translate-x-[18px]" />{row.useLimitedRate !== false ? "อัตราอั้น" : "จ่ายเต็ม"}</>}</div></td><td className="px-1 py-0.5"><div className="flex justify-center"><button type="button" aria-label={`แก้ไขเลข ${row.number}`} onClick={() => editRow(row)} className="rounded p-1.5 text-blue-600 hover:bg-blue-50 max-md:p-2.5"><Pencil className="size-4" /></button><button type="button" aria-label={`ลบเลข ${row.number}`} onClick={() => updateRows(rows.filter((item) => item.id !== row.id))} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 max-md:p-2.5"><Trash2 className="size-4" /></button></div></td></tr>)}<tr className="bg-blue-50/30"><td className="px-1.5 py-1.5 text-slate-500">{rows.length + 1}</td><td colSpan={7} className="px-1.5 py-1.5 text-left text-xs text-slate-400">เพิ่มรายการใหม่ในช่องคีย์ด้านบน</td></tr></tbody></table></div>
                  <div className="grid gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-sm sm:grid-cols-[auto_1fr_1fr_1fr]"><span className="font-semibold">{formatNumber(rows.length)} รายการ</span><span>บน <strong className="ml-2 text-blue-700">{money(totals.top)}</strong></span><span>โต๊ด <strong className="ml-2 text-blue-700">{money(totals.tod)}</strong></span><span>ล่าง <strong className="ml-2 text-blue-700">{money(totals.bottom)}</strong></span></div>
                </section>

                {notice && <p role="status" className="order-6 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800">{notice}</p>}
              </div>

              <aside className="min-w-0 space-y-3 max-lg:order-4 xl:col-start-4 xl:row-start-1">
                {customerMode && <section className="rounded-xl border border-violet-200 bg-violet-50 p-3.5 shadow-sm"><h2 className="font-bold text-violet-900">ส่วนลดบิลลูกค้า</h2><p className="mt-1 text-xs text-violet-700">กำหนดแยก 2 กลุ่มได้เอง เฉพาะบิลลูกค้า ไม่เปลี่ยนการคำนวณฝั่ง Admin</p><div className="mt-3 grid grid-cols-2 gap-2"><label className="text-xs font-medium text-violet-900">กลุ่มเลข (%)<Input type="number" min="0" max="100" step="any" inputMode="decimal" value={customerNumberDiscount ?? numberDiscountPercent} onFocus={(event) => event.currentTarget.select()} onInput={(event) => { const input = event.currentTarget; const normalized = input.value.replace(/^0+(?=\d)/, ""); input.value = normalized; setCustomerNumberDiscount(Math.min(100, Math.max(0, Number(normalized) || 0))); }} onChange={(event) => { const normalized = event.target.value.replace(/^0+(?=\d)/, ""); setCustomerNumberDiscount(Math.min(100, Math.max(0, Number(normalized) || 0))); }} className="mt-1 bg-white" /></label><label className="text-xs font-medium text-violet-900">กลุ่มวิ่ง (%)<Input type="number" min="0" max="100" step="any" inputMode="decimal" value={customerRunDiscount ?? runDiscountPercent} onFocus={(event) => event.currentTarget.select()} onInput={(event) => { const input = event.currentTarget; const normalized = input.value.replace(/^0+(?=\d)/, ""); input.value = normalized; setCustomerRunDiscount(Math.min(100, Math.max(0, Number(normalized) || 0))); }} onChange={(event) => { const normalized = event.target.value.replace(/^0+(?=\d)/, ""); setCustomerRunDiscount(Math.min(100, Math.max(0, Number(normalized) || 0))); }} className="mt-1 bg-white" /></label></div><p className="mt-2 text-[11px] text-violet-700">บันทึกอัตโนมัติพร้อมบิล · กลุ่มเลขรวม 2 ตัว/3 ตัว/โต๊ด</p><label className="mt-3 block text-xs font-medium text-violet-900">ชื่อที่แสดงบนรูปบิล<Input value={customerImageName || collector.name} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setCustomerImageName(event.target.value)} className="mt-1 bg-white" placeholder={collector.name} /></label><div className="customer-mobile-discount-actions mt-3"><Button type="button" variant="outline" onClick={() => void downloadCustomerImage()} disabled={!rows.length || customerImageBusy} className="w-full"><ImageDown className="size-4" /> ดาวน์โหลดภาพ 1:1</Button></div></section>}
                {customerMode && <section className="customer-mobile-total-footer rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"><div className="flex items-center justify-between gap-3"><div><p className="text-xs text-slate-500">ยอดสุทธิหลังส่วนลด</p><p className="text-3xl font-bold tabular-nums text-blue-600">{money(Math.max(0, totals.total - appliedDiscountAmount))}</p></div><div className="text-right text-xs text-slate-500"><p>ยอดก่อนส่วนลด <strong className="text-slate-800">{money(totals.total)}</strong></p><p>ส่วนลด <strong className="text-slate-800">{money(appliedDiscountAmount)}</strong></p></div></div></section>}
                <section className="rounded-xl bg-gradient-to-br from-[#152b50] to-[#0a1832] p-3.5 text-white shadow-sm"><div className="flex items-center justify-between text-sm"><h2 className="font-semibold">ยอดแผ่นนี้</h2><span>{formatNumber(rows.length)} รายการ</span></div><p className="mt-2 text-3xl font-bold tabular-nums">{money(totals.total)}</p></section>
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"><h2 className="font-bold text-[#102356]">5. {collector.name} · ทุกบิลในงวด</h2><p className="mt-1 text-xs text-slate-500">{formatNumber(customerBills.length)} บิลที่บันทึกแล้ว</p><dl className="mt-3 space-y-2 text-sm"><div className="flex justify-between"><dt>ยอดบิลสุทธิ</dt><dd className="font-semibold tabular-nums">{money(customerBilled)}</dd></div><div className="flex justify-between text-emerald-700"><dt>รับแล้ว</dt><dd className="font-semibold tabular-nums">{money(customerReceived)}</dd></div><div className="flex justify-between border-t pt-2 text-orange-700"><dt>คงเหลือ</dt><dd className="font-bold tabular-nums">{money(customerOwed)}</dd></div></dl>{customerBills.length > 0 && <div className="mt-3 max-h-56 space-y-2 overflow-y-auto border-t pt-3">{customerBills.map((bill) => <div key={bill.id} className="rounded-lg bg-slate-50 p-2 text-xs"><div className="flex justify-between font-semibold"><span>{bill.no}</span><span>{money(bill.amount)}</span></div><div className="mt-1 flex justify-between text-slate-500"><span>รับ {money(bill.amount - bill.outstanding)}</span><span>ค้าง {money(bill.outstanding)}</span></div>{bill.prize > 0 && <p className="mt-1 text-emerald-700">รางวัลต้องจ่าย {money(bill.prize)}</p>}</div>)}</div>}</section>
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"><h2 className="mb-2 font-bold text-[#102356]">สรุปยอด</h2><table className="w-full text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr><th className="px-2 py-1.5 text-left">ประเภท</th><th className="px-2 py-1.5 text-right">แผ่นนี้</th><th className="px-2 py-1.5 text-right">ลูกค้านี้</th></tr></thead><tbody>{categories.map(([label, getAmount]) => { const here = rows.reduce((sum, row) => sum + getAmount(row), 0); const all = allRows.reduce((sum, row) => sum + getAmount(row), 0); return <tr key={label} className="border-b border-slate-100"><th className="px-2 py-1 text-left text-[13px] font-medium">{label}</th><td className={`px-2 py-1 text-right tabular-nums ${here ? "" : "text-slate-300"}`}>{formatNumber(here)}</td><td className={`px-2 py-1 text-right tabular-nums ${all ? "" : "text-slate-300"}`}>{formatNumber(all)}</td></tr>; })}</tbody><tfoot className="bg-blue-50 font-bold text-blue-700"><tr><td className="px-2 py-1.5">รวม</td><td className="px-2 py-1.5 text-right tabular-nums">{formatNumber(totals.total)}</td><td className="px-2 py-1.5 text-right tabular-nums">{formatNumber(allTotals.total)}</td></tr></tfoot></table></section>
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"><h2 className="flex items-center gap-2 font-bold text-[#102356]"><Keyboard className="size-4" /> คำสั่งลัด</h2><div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">{[["F2", "หน้าคีย์โพย"], ["F4", "หน้ายอดซื้อ/ตีออก"], ["+", "เพิ่มแผ่น"], ["F8", "ล็อกยอดเงิน"], ["F9", "กลับเลข"]].map(([key, label]) => <div key={key} className="flex items-center gap-2"><kbd className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono">{key}</kbd><span className="text-slate-600">{label}</span></div>)}</div></section>
              </aside>
            </div>
            <p className="mt-3 text-right text-xs text-slate-400">ร่างแผ่นโพยเก็บในเบราว์เซอร์นี้ · บิลที่บันทึกแล้วอยู่ในหน้ารายการบิล</p>
            <EditCollectorDialog open={editCollectorOpen} onOpenChange={setEditCollectorOpen} dealer={dealer} collector={collector} onSaved={() => setNonce((n) => n + 1)} />
          </>
        )}
      </main>
    </>
  );
}
