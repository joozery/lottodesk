import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Pencil, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useRemote } from "@/hooks/use-remote";
import { fetchDealers } from "@/services/dealers-service";
import { createCustomerAccount, deleteCustomerAccount, fetchCustomerAccounts, updateCustomerAccount, type CustomerAccount } from "@/services/customer-service";

export function CustomerAccountsPanel() {
  const [nonce, setNonce] = useState(0);
  const [editing, setEditing] = useState<CustomerAccount | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accounts = useRemote(`customer-accounts-${nonce}`, fetchCustomerAccounts);
  const dealers = useRemote("customer-account-dealers", fetchDealers);
  const refresh = () => setNonce((n) => n + 1);
  const collectorNames = new Map((dealers.data ?? []).flatMap((dealer) => dealer.collectors.map((collector) => [collector.id, collector.name] as const)));

  async function remove(account: CustomerAccount) {
    if (!window.confirm(`ลบบัญชี ${account.name} ใช่หรือไม่?`)) return;
    try { await deleteCustomerAccount(account.id); refresh(); } catch (e) { setError(e instanceof Error ? e.message : "ลบไม่สำเร็จ"); }
  }

  return <section className="mt-8 space-y-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900">บัญชีลูกค้า</h2><p className="text-sm text-slate-500">ชื่อบัญชีใช้เป็น Username สำหรับเข้าสู่ระบบ</p></div><Button onClick={() => { setEditing(null); setError(null); setOpen(true); }}><Plus /> เพิ่มบัญชีลูกค้า</Button></div>{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}<div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">{accounts.data?.map((account) => { const names = account.collectorIds.map((id) => collectorNames.get(id) ?? "ไม่พบรายชื่อ"); return <div key={account.id} className="flex flex-wrap items-center gap-3 p-4"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><b>{account.name}</b>{!account.active && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">ปิดใช้งาน</span>}</div><p className="mt-1 text-xs text-slate-500">เห็น {names.length} รายชื่อ{names.length > 0 ? ` · ${names.join(" · ")}` : " · ยังไม่ได้เลือกรายชื่อ"}</p></div><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => { setEditing(account); setError(null); setOpen(true); }}><Pencil /> แก้ไข</Button><Button variant="outline" size="sm" onClick={() => void remove(account)} aria-label={`ลบ ${account.name}`}><Trash2 /></Button></div></div>; })}{accounts.data?.length === 0 && <p className="p-6 text-center text-sm text-slate-500">ยังไม่มีบัญชีลูกค้า</p>}</div><CustomerAccountDialog open={open} onOpenChange={setOpen} account={editing} dealers={dealers.data ?? []} onSaved={refresh} /></section>;
}

function CustomerAccountDialog({ open, onOpenChange, account, dealers, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; account: CustomerAccount | null; dealers: Awaited<ReturnType<typeof fetchDealers>>; onSaved: () => void }) {
  const [name, setName] = useState(account?.name ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [active, setActive] = useState(account?.active ?? true);
  const [selected, setSelected] = useState<Set<string>>(new Set(account?.collectorIds ?? []));
  const [failure, setFailure] = useState<string | null>(null);
  const editing = !!account;

  useEffect(() => {
    if (!open) return;
    setName(account?.name ?? "");
    setPassword("");
    setShowPassword(false);
    setActive(account?.active ?? true);
    setSelected(new Set(account?.collectorIds ?? []));
    setFailure(null);
  }, [open, account]);

  function toggle(id: string) {
    setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function submit(e: FormEvent) {
    e.preventDefault(); setFailure(null);
    try {
      const body = { name: name.trim(), collectorIds: [...selected], ...(password ? { password } : {}) };
      if (account) await updateCustomerAccount(account.id, { ...body, active });
      else { if (password.length < 4) throw new Error("รหัสผ่านต้องมีอย่างน้อย 4 ตัว"); await createCustomerAccount({ ...body, password }); }
      onSaved(); onOpenChange(false);
    } catch (e) { setFailure(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ"); }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent>{open && <form onSubmit={(e) => void submit(e)} className="space-y-4"><div><DialogTitle>{editing ? "แก้ไขบัญชีลูกค้า" : "เพิ่มบัญชีลูกค้า"}</DialogTitle><DialogDescription>ชื่อบัญชีนี้ใช้เป็น Username และบัญชีจะเห็นเฉพาะรายชื่อที่เลือก</DialogDescription></div><label className="block text-sm font-medium">ชื่อบัญชี<Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" /></label><label className="block text-sm font-medium">{editing ? "รหัสผ่านใหม่ (เว้นว่างถ้าไม่เปลี่ยน)" : "รหัสผ่าน/PIN"}<span className="relative mt-1 block"><Input className="pr-10" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /><button type="button" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500 hover:text-slate-800" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}>{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></span></label><fieldset className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-medium">รายชื่อลูกค้าที่เข้าถึงได้</legend>{dealers.flatMap((d) => d.collectors.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="size-4 accent-blue-600" />{c.name}<span className="text-xs text-slate-400">· {d.name}</span></label>))}</fieldset>{editing && <label className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">เปิดใช้งาน<Switch checked={active} onCheckedChange={setActive} /></label>}{failure && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{failure}</p>}<div className="flex justify-end gap-2"><DialogClose asChild><Button type="button" variant="outline">ยกเลิก</Button></DialogClose><Button type="submit">บันทึก</Button></div></form>}</DialogContent></Dialog>;
}
