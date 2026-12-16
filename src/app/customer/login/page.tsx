"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { customerLogin } from "@/services/customer-service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function CustomerLoginPage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setLoading(true); setError(null);
    try { await customerLogin(code, password); router.replace("/customer"); }
    catch (err) { setError(err instanceof Error ? err.message : "เข้าสู่ระบบไม่สำเร็จ"); setLoading(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4"><form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><div><p className="text-sm font-semibold text-blue-600">LottoDesk</p><h1 className="mt-1 text-2xl font-bold text-slate-900">เข้าสู่ระบบลูกค้า</h1><p className="mt-1 text-sm text-slate-500">กรอกรหัสลูกค้าเพื่อดูและคีย์โพยของคุณ</p></div>{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}<label className="block text-sm font-medium text-slate-700">รหัสลูกค้า<Input className="mt-1" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="username" autoFocus /></label><label className="block text-sm font-medium text-slate-700">รหัสผ่าน/PIN<Input className="mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><Button className="w-full" disabled={loading}>{loading ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}</Button></form></main>;
}
