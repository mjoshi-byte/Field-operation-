import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { checkLogin } from "../lib/login-limit";
import { loginHandler } from "../lib/login-gate";
import { authMiddleware } from "../middlewares/authMiddleware";
import { hashPassword } from "../lib/passwords";
import { sendEmail } from "../lib/email";
import { loginMailReady } from "../lib/google";
import router from "./auth";

vi.mock("../lib/google", () => ({ loginMailReady: vi.fn(async () => true) }));
vi.mock("node:timers/promises", async importOriginal => ({
  ...await importOriginal<typeof import("node:timers/promises")>(), setTimeout: vi.fn(async () => {}),
}));
vi.mock("../lib/email", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/email")>(), sendEmail: vi.fn(),
}));

// Use PostgreSQL's real clock, locks and queries, with temporary tables shadowing
// the application tables. No real user, session or limiter data is touched.
async function isolated(test: (tx: Pick<typeof db, "execute">) => Promise<void>) {
  await db.transaction(async tx => {
    await tx.execute(sql`create temp table login_failures (like public.login_failures including defaults) on commit drop`);
    await tx.execute(sql`alter table pg_temp.login_failures alter column id drop default`);
    await tx.execute(sql`alter table pg_temp.login_failures alter column id add generated always as identity`);
    const select = vi.spyOn(db, "select").mockImplementation(tx.select.bind(tx));
    const remove = vi.spyOn(db, "delete").mockImplementation(tx.delete.bind(tx));
    await tx.execute(sql`create temp table login_codes (like public.login_codes including defaults) on commit drop`);
    await tx.execute(sql`alter table pg_temp.login_codes alter column id drop default, alter column id add generated always as identity`);
    await tx.execute(sql`create temp table users (like public.users including defaults) on commit drop`);
    await tx.execute(sql`create temp table user_passwords (like public.user_passwords including defaults) on commit drop`);
    await tx.execute(sql`create temp table sessions (like public.sessions) on commit drop`);
    await tx.execute(sql`insert into pg_temp.users (id, name, email, city, role, last_sign_in_at)
      values (1, 'Test', ${email}, 'Test', 'viewer', now())`);
    vi.mocked(sendEmail).mockReset().mockResolvedValue(undefined);
    const spy = vi.spyOn(db, "transaction").mockImplementation(tx.transaction.bind(tx));
    try { await test(tx); } finally { spy.mockRestore(); select.mockRestore(); remove.mockRestore(); }
  });
}

const fail = async () => ({ success: false, value: null });
const pass = async () => ({ success: true, value: "listed" });
const ip = "192.0.2.1";
const email = "test@example.invalid";

describe("sign-in limits", () => {
  it("rejects excess work before cookie lookup and keeps disconnected work counted", async () => {
    async function request(address: string, cookie = false) {
      const req = { method: "POST", path: "/api/auth/password-login", ip: address,
        cookies: cookie ? { sid: "unused" } : {} } as Request;
      const status = vi.fn().mockReturnThis();
      const res = Object.assign(new EventEmitter(), { status, json: vi.fn() }) as unknown as Response;
      const next = vi.fn();
      await authMiddleware(req, res, next);
      return { req, res, next, status };
    }
    const first = await request(ip);
    const second = await request(ip);
    const third = await request("192.0.2.2");
    const fourth = await request("192.0.2.3");
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const work = loginHandler(() => pending)(first.req, first.res);
    first.res.emit("close");
    const lookup = vi.spyOn(db, "select").mockImplementation(() => { throw new Error("unexpected lookup"); });
    try {
      expect((await request("192.0.2.4", true)).status).toHaveBeenCalledWith(429);
      fourth.res.emit("close");
      expect((await request(ip, true)).status).toHaveBeenCalledWith(429);
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
      finish();
      await work;
      third.res.emit("close");
      fourth.res.emit("close");
      second.res.emit("close");
    }
    const retry = await request(ip);
    retry.res.emit("close");
    expect(retry.next).toHaveBeenCalledOnce();
  });

  it("does not wait on a competing replica's network lock", async () => {
    const bucket = createHash("sha256").update(JSON.stringify(["password", ip])).digest("hex");
    await db.transaction(async holder => {
      await holder.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bucket}, 0))`);
      await isolated(async () => {
        const verify = vi.fn(pass);
        expect(await checkLogin("password", ip, email, verify)).toEqual({ limited: true, minutes: 0 });
        expect(verify).not.toHaveBeenCalled();
      });
    });
  });

  it("commits reservations before verification and counts in-flight checks", () => isolated(async () => {
    for (let i = 0; i < 9; i++) await checkLogin("password", ip, email, fail);
    const result = await checkLogin("password", ip, email, async () => {
      expect(vi.mocked(db.transaction).mock.settledResults.at(-1)?.type).toBe("fulfilled");
      expect((await checkLogin("password", "192.0.2.2", email, pass)).limited).toBe(true);
      return pass();
    });
    expect(result.limited).toBe(false);
    expect((await checkLogin("password", ip, email, pass)).limited).toBe(false);
  }));

  it("limits successful sign-ins across emails on one network until expiry", () => isolated(async tx => {
    await checkLogin("email", ip, email, pass);
    await tx.execute(sql`insert into pg_temp.login_failures (bucket, expires_at)
      select bucket, expires_at from pg_temp.login_failures cross join generate_series(1,199)`);
    expect((await checkLogin("email", ip, "another@example.invalid", pass)).limited).toBe(true);
    await tx.execute(sql`update pg_temp.login_failures set expires_at = now() - interval '1 minute'`);
    expect((await checkLogin("email", ip, email, pass)).limited).toBe(false);
  }));

  it("caps sessions, sweeps expired rows and throttles repeated listed sign-ins", () => isolated(async tx => {
    await tx.execute(sql`insert into pg_temp.sessions values
      ('other', '{"userId":2}', now() + interval '1 day'),
      ('old', '{"userId":1}', now() + interval '1 day'),
      ('expired', '{"userId":3}', now() - interval '1 day')`);
    const code = "12345678";
    const hash = await hashPassword(code);
    const issue = () => tx.execute(sql`insert into pg_temp.login_codes (email, code_hash, expires_at) values (${email}, ${hash}, now()+interval '10 minutes')`);
    const login = router.stack.find(layer => layer.route?.path === "/auth/email-login")!.route!.stack[0]!.handle;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), cookie: vi.fn() };
    for (let i = 0; i < 25; i++) {
      await Reflect.apply(login, null, [{ ip, body: {} }, res]);
    }
    expect(res.status).toHaveBeenCalledWith(400);
    for (let i = 0; i < 25; i++) {
      await issue();
      await Reflect.apply(login, null, [{ ip, body: { email, code } }, res]);
    }
    expect(res.cookie).toHaveBeenCalledTimes(25);
    expect(res.json).toHaveBeenLastCalledWith({ status: "signed_in" });
    const sessions = await tx.execute(sql`select sid from pg_temp.sessions`);
    expect(sessions.rowCount).toBe(11);
    const ids = sessions.rows.map(row => row.sid);
    expect(ids).toContain("other");
    expect(ids).not.toContain("old");
    expect(ids).not.toContain("expired");
    expect(ids).toContain(res.cookie.mock.calls.at(-1)![1]);
    for (let i = 0; i < 6; i++) {
      await issue();
      await Reflect.apply(login, null, [{ ip: "192.0.2.2", body: { email, code } }, res]);
    }
    expect(res.status).toHaveBeenLastCalledWith(429);
    expect(res.cookie).toHaveBeenCalledTimes(30);
  }), 20000);
  async function post(body: object, path = "/auth/email-login") {
    const login = router.stack.find(layer => layer.route?.path === path)!.route!.stack[0]!.handle;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), cookie: vi.fn() };
    await Reflect.apply(login, null, [{ ip, body }, res]);
    return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0]?.[0], cookies: res.cookie.mock.calls.length };
  }
  const lastCode = () => vi.mocked(sendEmail).mock.calls.at(-1)![0].html.match(/\d{8}/)![0];
  const other = "other@example.invalid";

  it("only issues a session after mailbox proof and a People match", () => isolated(async tx => {
    expect((await post({ email: "invalid" })).status).toBe(400);
    expect(sendEmail).not.toHaveBeenCalled();
    const listed = await post({ email: ` ${email.toUpperCase()} ` });
    expect(listed).toEqual({ status: 200, body: { status: "code_sent" }, cookies: 0 });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: [email] }), true);
    const code = lastCode();
    expect(await post({ email: other })).toEqual(listed);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((await tx.execute(sql`select * from pg_temp.sessions`)).rowCount).toBe(0);
    const denied = await post({ email: other, code: lastCode() });
    expect(denied).toMatchObject({ status: 401, cookies: 0 });
    expect(await post({ email, code: "00000000" })).toEqual(denied);
    expect(await post({ email, code })).toEqual({ status: 200, body: { status: "signed_in" }, cookies: 1 });
    expect(await post({ email, code })).toEqual(denied);
    expect((await tx.execute(sql`select * from pg_temp.sessions`)).rowCount).toBe(1);
  }));

  it("bounds attempts and rejects expired codes", () => isolated(async tx => {
    await post({ email });
    for (let i = 0; i < 5; i++) await post({ email, code: "00000000" });
    expect((await post({ email, code: lastCode() })).status).toBe(401);
    await post({ email });
    await tx.execute(sql`update pg_temp.login_codes set expires_at = now() - interval '1 minute'`);
    expect((await post({ email, code: lastCode() })).status).toBe(401);
  }));

  it("reports missing Gmail for everyone", () => isolated(async () => {
    vi.mocked(loginMailReady).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    const unavailable = await post({ email });
    expect(unavailable.status).toBe(503);
    expect(await post({ email: other })).toEqual(unavailable);
    expect(sendEmail).not.toHaveBeenCalled();
  }));

  it("hides recipient failures without issuing usable codes", () => isolated(async tx => {
    vi.mocked(sendEmail).mockRejectedValue(new Error("unavailable"));
    const failure = await post({ email });
    expect(failure).toMatchObject({ status: 200, cookies: 0 });
    expect(await post({ email: other })).toEqual(failure);
    expect((await tx.execute(sql`select * from pg_temp.login_codes`)).rowCount).toBe(0);
  }));

  it("counts requests across distinct addresses and networks", () => isolated(async tx => {
    for (let i = 0; i < 3; i++) await post({ email });
    expect((await checkLogin("send-code", "192.0.2.2", email, pass)).limited).toBe(true);
    await tx.execute(sql`insert into pg_temp.users (id,name,email,city,role)
      select 10+n, 'Test', n::text || ${other}, 'Test', 'viewer' from generate_series(0,11) n`);
    for (let i = 0; i < 12; i++) expect((await post({ email: `${i}${other}` })).status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(15);
    await tx.execute(sql`insert into pg_temp.login_failures (bucket,expires_at)
      select bucket, now()+interval '10 minutes' from (select bucket from pg_temp.login_failures group by bucket having count(*)=15) network cross join generate_series(1,185)`);
    expect((await post({ email: other })).status).toBe(429);
  }));

  it("does not disclose passwordless accounts via password login", () => isolated(async () => {
    const attempt = (email: string) => post({ email, password: "test" }, "/auth/password-login");
    const denied = await attempt(other);
    expect(denied.status).toBe(401);
    expect(await attempt(email)).toEqual(denied);
  }));

  it("allows a busy office and isolates repeated failures by email and sign-in method", () => isolated(async () => {
    for (let i = 0; i < 25; i++) {
      expect((await checkLogin("email", ip, email, pass)).limited).toBe(false);
    }
    for (let i = 0; i < 10; i++) {
      expect((await checkLogin("email", ip, email, fail)).limited).toBe(false);
    }
    expect((await checkLogin("email", ip, email, pass)).limited).toBe(true);
    expect((await checkLogin("email", ip, "other@example.invalid", pass)).limited).toBe(false);
    expect((await checkLogin("password", ip, email, pass)).limited).toBe(false);
  }));

  it("enforces the network ceiling and ignores expired failures", () => isolated(async tx => {
    await checkLogin("email", ip, email, fail);
    await tx.execute(sql`insert into pg_temp.login_failures (bucket, expires_at)
      select bucket, expires_at from pg_temp.login_failures cross join generate_series(1,199)`);
    expect((await checkLogin("email", ip, "other@example.invalid", pass)).limited).toBe(true);
    await tx.execute(sql`update pg_temp.login_failures set expires_at = now() - interval '1 minute'`);
    expect((await checkLogin("email", ip, email, pass)).limited).toBe(false);
  }));

  it("retains the password account limit across networks", () => isolated(async () => {
    for (let i = 0; i < 10; i++) await checkLogin("password", ip, email, fail);
    expect(await checkLogin("password", "192.0.2.2", email, pass)).toEqual({ limited: true, minutes: 15 });
  }));

  it("issues a password session only after successful verification", () => isolated(async tx => {
    const password = "test-only";
    await tx.execute(sql`insert into pg_temp.user_passwords (user_id, hash) values (1, ${await hashPassword(password)})`);
    const login = router.stack.find(layer => layer.route?.path === "/auth/password-login")!.route!.stack[0]!.handle;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), cookie: vi.fn() };
    await Reflect.apply(login, null, [{ ip, body: { email, password: "incorrect" } }, res]);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.cookie).not.toHaveBeenCalled();
    await Reflect.apply(login, null, [{ ip, body: { email, password } }, res]);
    expect(res.cookie).toHaveBeenCalledOnce();
    expect(res.json).toHaveBeenLastCalledWith({ user: expect.objectContaining({ email }) });
  }));
});

it("does not register either retired code route", () => {
  const paths = router.stack.map(layer => layer.route?.path);
  expect(paths).toContain("/auth/email-login");
  expect(paths).not.toContain("/auth/email-code");
  expect(paths).not.toContain("/auth/email-code/verify");
});

it.each([["/training/", "/training/"], ["//example.invalid", "/"], ["/\\example.invalid", "/"], ["/\t/example.invalid", "/"]])(
  "keeps logout local for %j", async (returnTo, expected) => {
    const logout = router.stack.find(layer => layer.route?.path === "/logout")!.route!.stack[0]!.handle;
    const redirect = vi.fn();
    await Reflect.apply(logout, null, [{ query: { returnTo } }, { clearCookie: vi.fn(), redirect }]);
    expect(redirect).toHaveBeenCalledWith(expected);
  },
);
