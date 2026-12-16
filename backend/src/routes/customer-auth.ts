import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import type { Config } from "../config";
import { CUSTOMER_COOKIE, signCustomerToken } from "../middleware/auth";
import { CustomerAccount } from "../models";
import { HttpError, parse } from "../middleware/http";

const loginBody = z.object({ code: z.string().trim().min(1), password: z.string().min(1) });

export function customerAuthRouter(config: Config) {
  const r = Router();
  const cookieOpts = { httpOnly: true, sameSite: "lax" as const, secure: config.COOKIE_SECURE, maxAge: 7 * 24 * 3600 * 1000, path: "/" };
  r.post("/login", async (req, res) => {
    const body = parse(loginBody, req.body);
    const account = await CustomerAccount.findOne({ code: body.code.toUpperCase() }).lean();
    const ok = await bcrypt.compare(body.password, account?.passwordHash ?? "not-a-real-hash");
    if (!account || !ok) throw new HttpError(401, "รหัสลูกค้าหรือรหัสผ่านไม่ถูกต้อง");
    if (account.active === false) throw new HttpError(403, "บัญชีลูกค้านี้ถูกปิดใช้งาน");
    res.cookie(CUSTOMER_COOKIE, signCustomerToken({ id: account._id }, config.JWT_SECRET), cookieOpts).json({ id: account._id, code: account.code, name: account.name, collectorIds: account.collectorIds ?? [] });
  });
  r.post("/logout", (_req, res) => res.clearCookie(CUSTOMER_COOKIE, { ...cookieOpts, maxAge: undefined }).status(204).end());
  return r;
}
