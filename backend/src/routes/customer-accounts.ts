import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../middleware/http";
import { CustomerAccount } from "../models";

const body = z.object({ code: z.string().trim().min(1).max(40).regex(/^\d+$/).optional(), name: z.string().trim().min(1).max(100), password: z.string().min(4).max(200), collectorIds: z.array(z.string()).max(500).default([]) });
const update = body.partial().extend({ active: z.boolean().optional() });
const pub = (x: any) => ({ id: x._id, code: x.code, name: x.name, collectorIds: x.collectorIds ?? [], active: x.active !== false, createdAt: x.createdAt?.toISOString?.() ?? null });

export function customerAccountsRouter() {
  const r = Router();
  r.get("/", async (_req, res) => res.json((await CustomerAccount.find().sort({ createdAt: 1 }).lean()).map(pub)));
  r.post("/", async (req, res) => {
    const b = parse(body, req.body);
    if (await CustomerAccount.exists({ name: b.name })) throw new HttpError(409, "ชื่อบัญชีนี้มีอยู่แล้ว");
    const account = await CustomerAccount.create({ ...b, code: b.code ?? String(Date.now()), passwordHash: await bcrypt.hash(b.password, 12) });
    res.status(201).json(pub(account.toObject()));
  });
  r.patch("/:id", async (req, res) => {
    const b = parse(update, req.body);
    if (b.name && await CustomerAccount.exists({ name: b.name, _id: { $ne: req.params.id } })) throw new HttpError(409, "ชื่อบัญชีนี้มีอยู่แล้ว");
    const updateDoc: Record<string, unknown> = { ...b, ...(b.code ? { code: b.code.toUpperCase() } : {}), ...(b.password ? { passwordHash: await bcrypt.hash(b.password, 12) } : {}) };
    delete updateDoc.password;
    const account = await CustomerAccount.findByIdAndUpdate(req.params.id, updateDoc, { returnDocument: "after" }).lean();
    if (!account) throw new HttpError(404, "ไม่พบบัญชีลูกค้า");
    res.json(pub(account));
  });
  r.delete("/:id", async (req, res) => { const gone = await CustomerAccount.findByIdAndDelete(req.params.id); if (!gone) throw new HttpError(404, "ไม่พบบัญชีลูกค้า"); res.status(204).end(); });
  return r;
}
