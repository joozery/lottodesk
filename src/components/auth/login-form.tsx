"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { homeFor } from "@/lib/permissions";
import { login } from "@/services/auth-service";
import { customerLogin } from "@/services/customer-service";
import { LoadingScreen } from "./loading-screen";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<"staff" | "customer">("customer");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "customer") {
        await customerLogin(email.trim(), password);
        setEntering(true);
        router.replace("/customer");
        return;
      }
      const user = await login(email.trim(), password);
      // คงหน้า loading ไว้จนกว่าหน้าถัดไปจะขึ้น (AuthGate ใช้หน้า loading เดียวกันต่อ)
      setEntering(true);
      router.replace(homeFor(user));
    } catch (err) {
      setError(err instanceof Error ? err.message : "เข้าสู่ระบบไม่สำเร็จ");
      setBusy(false);
    }
  }

  return (
    <>
    {entering && <LoadingScreen />}
    <form onSubmit={submit} className="mt-5 space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
        <button type="button" className={`rounded-md px-3 py-2 text-sm font-medium ${mode === "staff" ? "bg-white text-blue-700 shadow-sm" : "text-slate-500"}`} onClick={() => { setMode("staff"); setError(""); }}>Admin / เจ้าหน้าที่</button>
        <button type="button" className={`rounded-md px-3 py-2 text-sm font-medium ${mode === "customer" ? "bg-white text-blue-700 shadow-sm" : "text-slate-500"}`} onClick={() => { setMode("customer"); setError(""); }}>ลูกค้า</button>
      </div>
      <label className="block text-sm font-medium text-slate-700">
        {mode === "customer" ? "รหัสลูกค้า" : "อีเมล"}
        <Input type={mode === "customer" ? "text" : "email"} autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1" />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        รหัสผ่าน
        <span className="relative mt-1 block"><Input type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="pr-10" /><button type="button" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500 hover:text-slate-800" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}>{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></span>
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ..." : mode === "customer" ? "เข้าสู่หน้าลูกค้า" : "เข้าสู่ระบบ"}</Button>
    </form>
    </>
  );
}
