import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Child } from "hono/jsx";
import { SESSION_DAYS, emit, saveSettings } from "./context.ts";
import { canEmail, notify, sendMail, usersWho } from "./notify.ts";
import { LOCALES } from "./registry.ts";
import { covers, rolePermissions } from "./rbac.ts";
import { validTimeZone } from "./time.ts";
import type { App, C, Ctx } from "./types.ts";
import { Field, Heading, Select, flash, page } from "./ui.tsx";
import {
  DAY, Form, HOUR, MINUTE, NotFound, UserError, clientIp, limited, randomToken, readForm, safePath, sameSecret, sha256,
} from "./util.ts";

/*
 * Passwords
 *
 * The free plan gives each request 10 ms of CPU, far too little for a slow password
 * hash on the server. So the browser does the slow part (PBKDF2, 600,000 rounds, see
 * public/app.js) and sends the resulting 256-bit key. The server stores only the
 * SHA-256 of that key. Someone who steals the database still has to run the full
 * PBKDF2 for every guess, and the password itself never leaves the browser.
 */

const secure = (c: C) => new URL(c.req.url).protocol === "https:";
const cookieName = (c: C) => (secure(c) ? "__Host-session" : "session");

export const sessionToken = (c: C) => getCookie(c, cookieName(c));

export async function startSession(c: C, userId: number): Promise<void> {
  const token = randomToken();
  await c.var.ctx.db.prepare("INSERT INTO sessions VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, Date.now() + SESSION_DAYS * DAY).run();
  setCookie(c, cookieName(c), token, { path: "/", httpOnly: true, secure: secure(c), sameSite: "Lax", maxAge: 400 * 86_400 });
}

export type TokenKind = "invite" | "reset" | "verify";

/** Creates a single-use link. Only its hash is stored. */
export async function createLink(ctx: Ctx, kind: TokenKind, options: { userId?: number; data?: object; ttl: number }): Promise<string> {
  const token = randomToken();
  await ctx.db.prepare("INSERT INTO tokens (token_hash, kind, user_id, data, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(await sha256(token), kind, options.userId ?? null, JSON.stringify(options.data ?? {}), ctx.user?.id ?? null, Date.now() + options.ttl).run();
  return `${ctx.origin}/${kind}/${token}`;
}

interface Token { user_id: number | null; data: string }

async function readToken(ctx: Ctx, kind: TokenKind, token: string): Promise<Token> {
  const row = await ctx.db.prepare("SELECT user_id, data FROM tokens WHERE token_hash = ? AND kind = ? AND expires_at > ?")
    .bind(await sha256(token), kind, Date.now()).first<Token>();
  if (!row) throw new UserError("This link has expired or was already used. Ask for a new one.");
  return row;
}

/** Deletes the token and says whether this call was the one that used it. */
async function useToken(ctx: Ctx, token: string): Promise<void> {
  const { meta } = await ctx.db.prepare("DELETE FROM tokens WHERE token_hash = ?").bind(await sha256(token)).run();
  if (!meta.changes) throw new UserError("This link has expired or was already used. Ask for a new one.");
}

/** What the browser sends in place of a new password. */
async function newPassword(form: Form): Promise<{ salt: string; hash: string }> {
  const salt = form.str("salt"), key = form.str("key");
  if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{64}$/.test(key)) {
    throw new UserError("JavaScript is needed to protect your password. Turn it on and try again.");
  }
  return { salt, hash: await sha256(key) };
}

const PasswordForm = ({ ctx, kind, action, button, children }:
  { ctx: Ctx; kind: "new" | "login"; action: string; button: string; children?: Child }) => (
  <form method="post" action={action} data-password={kind} class="stack"
    data-short={ctx.t("Use at least 10 characters.")} data-error={ctx.t("Something went wrong. Please try again.")}>
    {children}
    <label class="field">
      <span class="label">{ctx.t("Password")}</span>
      {/* No name attribute, so the password itself is never submitted. */}
      <input type="password" required minlength={kind === "new" ? 10 : undefined} autocomplete={kind === "new" ? "new-password" : "current-password"} />
      {kind === "new" && <span class="help">{ctx.t("At least 10 characters. A few random words work well.")}</span>}
    </label>
    <input type="hidden" name="salt" /><input type="hidden" name="key" />
    <button>{button}</button>
    <noscript><p class="flash">{ctx.t("JavaScript is needed to protect your password. Turn it on and try again.")}</p></noscript>
  </form>
);

const Narrow = ({ children }: { children?: Child }) => <div class="narrow">{children}</div>;

async function insertUser(ctx: Ctx, u: { email: string; name: string; status: string; salt: string; hash: string }): Promise<number> {
  const row = await ctx.db.prepare(
    `INSERT INTO users (email, name, status, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
  ).bind(u.email, u.name, u.status, u.salt, u.hash, Date.now()).first<{ id: number }>();
  if (!row) throw new UserError("There is already an account with this email. Try logging in.");
  return row.id;
}

export const isClaimed = async (ctx: Ctx) =>
  Boolean(await ctx.db.prepare("SELECT 1 FROM user_roles WHERE role_id = 'admin' LIMIT 1").first());

export function authRoutes(app: App): void {
  // ----- First run -----

  app.get("/setup", async (c) => {
    const ctx = c.var.ctx;
    if (await isClaimed(ctx)) return c.redirect("/");
    return page(c, { title: "Set up", bare: true }, (
      <Narrow>
        <Heading title="Set up your site" sub="Configure o seu site" />
        {!ctx.env.SETUP_CODE ? (
          <div class="prose">
            <p>Choose a setup code, so that nobody else can claim this site. Run this command, type any code you like, then reload this page.</p>
            <pre>npx wrangler secret put SETUP_CODE</pre>
          </div>
        ) : (
          <PasswordForm ctx={ctx} kind="new" action="/setup" button="Create site">
            <Field label="Setup code" help="The value of SETUP_CODE" name="code" type="password" required autocomplete="off" />
            <Field label="Site name" name="site" required />
            <Select label="Language" name="locale" value={c.req.header("accept-language")?.startsWith("pt") ? "pt-BR" : "en"} options={LOCALES} />
            <input type="hidden" name="tz" data-timezone />
            <Field label="Your name" name="name" required autocomplete="name" />
            <Field label="Your email" name="email" type="email" required autocomplete="username" />
          </PasswordForm>
        )}
      </Narrow>
    ));
  });

  app.post("/setup", async (c) => {
    const ctx = c.var.ctx;
    if (await isClaimed(ctx)) throw new NotFound();
    if (await limited(ctx, `setup:${clientIp(c)}`, 10, HOUR)) throw new UserError("Too many attempts. Wait a few minutes and try again.");
    const f = await readForm(c);
    if (!ctx.env.SETUP_CODE || !(await sameSecret(f.str("code"), ctx.env.SETUP_CODE))) throw new UserError("The setup code is not right.");
    const password = await newPassword(f);
    const tz = f.str("tz");
    const settings = {
      "site.name": f.str("site", { required: true }),
      "site.locale": f.oneOf("locale", LOCALES.map(([l]) => l)),
      "site.tz": tz && validTimeZone(tz) ? tz : "UTC",
      "site.url": new URL(c.req.url).origin,
    };
    const id = await insertUser(ctx, { email: f.email(), name: f.str("name", { required: true, max: 80 }), status: "active", ...password });
    await ctx.db.prepare("INSERT INTO user_roles VALUES (?, 'admin')").bind(id).run();
    await saveSettings(ctx, settings);
    await startSession(c, id);
    return c.redirect("/admin", 303);
  });

  // ----- Log in and out -----

  app.get("/login", (c) => {
    const ctx = c.var.ctx;
    const next = safePath(c.req.query("next"));
    if (ctx.user) return c.redirect(next);
    return page(c, { title: ctx.t("Log in") }, (
      <Narrow>
        <Heading title={ctx.t("Log in")} />
        <PasswordForm ctx={ctx} kind="login" action="/login" button={ctx.t("Log in")}>
          <input type="hidden" name="next" value={next} />
          <Field label={ctx.t("Email")} name="email" type="email" required autocomplete="username" />
        </PasswordForm>
        <p class="after-form">
          <a href="/forgot">{ctx.t("I forgot my password")}</a>
          {ctx.setting("site.registration") !== "closed" && <a href="/register">{ctx.t("Create an account")}</a>}
        </p>
      </Narrow>
    ));
  });

  app.post("/login/salt", async (c) => {
    const ctx = c.var.ctx;
    const email = (await readForm(c)).email();
    const row = await ctx.db.prepare("SELECT salt FROM users WHERE email = ?").bind(email).first<{ salt: string | null }>();
    // Unknown addresses get a stable made-up salt, so this does not reveal who has an account.
    return c.json({ salt: row?.salt ?? (await sha256(`${await siteSecret(ctx)}:${email}`)).slice(0, 32) });
  });

  app.post("/login", async (c) => {
    const ctx = c.var.ctx;
    const f = await readForm(c);
    const email = f.email();
    const ip = clientIp(c);
    if (await limited(ctx, `login:${ip}`, 30, 15 * MINUTE) || await limited(ctx, `login:${ip}:${email}`, 10, 15 * MINUTE)
      || await limited(ctx, `login:${email}`, 100, HOUR)) {
      throw new UserError("Too many attempts. Wait a few minutes and try again.");
    }
    const user = await ctx.db.prepare("SELECT id, status, password_hash FROM users WHERE email = ?")
      .bind(email).first<{ id: number; status: string; password_hash: string | null }>();
    if (!user?.password_hash || !(await sameSecret(await sha256(f.str("key")), user.password_hash))) {
      throw new UserError("The email or password is not right.");
    }
    if (user.status === "pending") throw new UserError("Your account is waiting for approval.");
    if (user.status === "unverified") throw new UserError("Open the link we sent to your email first.");
    if (user.status !== "active") throw new UserError("This account is suspended.");
    await ctx.db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(`login:${ip}:${email}`).run();
    await startSession(c, user.id);
    return c.redirect(safePath(f.str("next", { max: 500 })), 303);
  });

  app.post("/logout", async (c) => {
    const token = sessionToken(c);
    if (token) await c.var.ctx.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    deleteCookie(c, cookieName(c), { path: "/", secure: secure(c) });
    return c.redirect("/", 303);
  });

  // ----- New accounts -----

  app.get("/register", (c) => {
    const ctx = c.var.ctx;
    if (ctx.user) return c.redirect("/");
    const mode = ctx.setting("site.registration");
    return page(c, { title: ctx.t("Create an account") }, (
      <Narrow>
        <Heading title={ctx.t("Create an account")}
          sub={mode === "approval" ? ctx.t("Someone from the team will approve your account before you can log in.") : undefined} />
        {mode === "closed" ? <p>{ctx.t("You need an invitation to join. Ask someone from the team.")}</p> : (
          <PasswordForm ctx={ctx} kind="new" action="/register" button={ctx.t("Create account")}>
            <Field label={ctx.t("Your name")} name="name" required maxlength={80} autocomplete="name" />
            <Field label={ctx.t("Email")} name="email" type="email" required autocomplete="username" />
            <Honeypot />
          </PasswordForm>
        )}
      </Narrow>
    ));
  });

  app.post("/register", async (c) => {
    const ctx = c.var.ctx;
    const mode = ctx.setting("site.registration");
    if (mode === "closed") throw new NotFound();
    const f = await readForm(c);
    if (await limited(ctx, `register:${clientIp(c)}`, 5, HOUR)) throw new UserError("Too many attempts. Wait a few minutes and try again.");
    if (f.str("website")) return c.redirect("/", 303);
    const email = f.email(), name = f.str("name", { required: true, max: 80 });
    const status = mode === "approval" ? "pending" : canEmail(ctx) ? "unverified" : "active";
    const id = await insertUser(ctx, { email, name, status, ...(await newPassword(f)) });
    if (status === "active") {
      await emit(ctx, "user.activated", { userId: id });
      await startSession(c, id);
      return c.redirect("/", 303);
    }
    if (status === "pending") {
      await notify(ctx, await usersWho(ctx, "users.approve"), { text: "{name} asked to join", vars: { name }, url: "/admin/users?status=pending", email: true });
      flash(c, ctx.t("Thank you! You can log in as soon as your account is approved."));
    } else {
      const link = await createLink(ctx, "verify", { userId: id, ttl: 2 * DAY });
      ctx.waitUntil(sendMail(ctx, [{
        to: email, subject: ctx.t("Confirm your email"), text: `${ctx.t("Open this link to finish creating your account:")}\n\n${link}`,
      }]));
      flash(c, ctx.t("We sent you an email. Open the link in it to finish."));
    }
    return c.redirect("/login", 303);
  });

  // Asks for a click, so that mail scanners that open links do not use them up.
  app.get("/verify/:token", async (c) => {
    const ctx = c.var.ctx;
    await readToken(ctx, "verify", c.req.param("token"));
    return page(c, { title: ctx.t("Confirm your email") }, (
      <Narrow><Heading title={ctx.t("Confirm your email")} /><form method="post"><button>{ctx.t("Confirm")}</button></form></Narrow>
    ));
  });

  app.post("/verify/:token", async (c) => {
    const ctx = c.var.ctx;
    const token = await readToken(ctx, "verify", c.req.param("token"));
    await useToken(ctx, c.req.param("token"));
    const { meta } = await ctx.db.prepare("UPDATE users SET status = 'active' WHERE id = ? AND status = 'unverified'").bind(token.user_id).run();
    if (!meta.changes) throw new UserError("This link has expired or was already used. Ask for a new one.");
    await emit(ctx, "user.activated", { userId: token.user_id! });
    await startSession(c, token.user_id!);
    return c.redirect("/", 303);
  });

  app.get("/invite/:token", async (c) => {
    const ctx = c.var.ctx;
    const invite = JSON.parse((await readToken(ctx, "invite", c.req.param("token"))).data) as { email?: string };
    return page(c, { title: ctx.t("Create an account") }, (
      <Narrow>
        <Heading title={ctx.t("You are invited to {site}", { site: ctx.setting("site.name") })} />
        <PasswordForm ctx={ctx} kind="new" action={ctx.path} button={ctx.t("Create account")}>
          <Field label={ctx.t("Your name")} name="name" required maxlength={80} autocomplete="name" />
          <Field label={ctx.t("Email")} name="email" type="email" required value={invite.email} autocomplete="username" />
        </PasswordForm>
      </Narrow>
    ));
  });

  app.post("/invite/:token", async (c) => {
    const ctx = c.var.ctx;
    const invite = JSON.parse((await readToken(ctx, "invite", c.req.param("token"))).data) as { role?: string };
    const f = await readForm(c);
    const password = await newPassword(f);
    const id = await insertUser(ctx, { email: f.email(), name: f.str("name", { required: true, max: 80 }), status: "pending", ...password });
    try {
      await useToken(ctx, c.req.param("token"));
    } catch (e) {
      await ctx.db.prepare("DELETE FROM users WHERE id = ?").bind(id).run();
      throw e;
    }
    await ctx.db.batch([
      ctx.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(id),
      ctx.db.prepare("INSERT INTO user_roles SELECT ?, id FROM roles WHERE id = ? AND id NOT IN ('guest', 'member')").bind(id, invite.role ?? ""),
    ]);
    await emit(ctx, "user.activated", { userId: id });
    await startSession(c, id);
    return c.redirect("/", 303);
  });

  // ----- Forgotten passwords -----

  app.get("/forgot", (c) => {
    const ctx = c.var.ctx;
    return page(c, { title: ctx.t("I forgot my password") }, (
      <Narrow>
        <Heading title={ctx.t("I forgot my password")} />
        {canEmail(ctx) ? (
          <form method="post" class="stack">
            <Field label={ctx.t("Email")} name="email" type="email" required autocomplete="username" />
            <button>{ctx.t("Send me a link")}</button>
          </form>
        ) : <p>{ctx.t("Ask someone from the team for a link to choose a new password.")}</p>}
      </Narrow>
    ));
  });

  app.post("/forgot", async (c) => {
    const ctx = c.var.ctx;
    const email = (await readForm(c)).email();
    if (await limited(ctx, `forgot:${clientIp(c)}`, 5, HOUR) || await limited(ctx, `forgot:${email}`, 3, HOUR)) {
      throw new UserError("Too many attempts. Wait a few minutes and try again.");
    }
    const user = await ctx.db.prepare("SELECT id FROM users WHERE email = ? AND status = 'active'").bind(email).first<{ id: number }>();
    if (user && canEmail(ctx)) {
      const link = await createLink(ctx, "reset", { userId: user.id, ttl: HOUR });
      ctx.waitUntil(sendMail(ctx, [{
        to: email, subject: ctx.t("Choose a new password"),
        text: `${ctx.t("Open this link to choose a new password. If you did not ask for it, ignore this message.")}\n\n${link}`,
      }]));
    }
    flash(c, ctx.t("If there is an account with that email, we sent a link to it."));
    return c.redirect("/login", 303);
  });

  app.get("/reset/:token", async (c) => {
    const ctx = c.var.ctx;
    await readToken(ctx, "reset", c.req.param("token"));
    return page(c, { title: ctx.t("Choose a new password") }, (
      <Narrow>
        <Heading title={ctx.t("Choose a new password")} />
        <PasswordForm ctx={ctx} kind="new" action={ctx.path} button={ctx.t("Save password")} />
      </Narrow>
    ));
  });

  app.post("/reset/:token", async (c) => {
    const ctx = c.var.ctx;
    const { user_id } = await readToken(ctx, "reset", c.req.param("token"));
    const password = await newPassword(await readForm(c));
    await useToken(ctx, c.req.param("token"));
    await setPassword(ctx, user_id!, password);
    flash(c, ctx.t("Your new password is saved. Log in with it."));
    return c.redirect("/login", 303);
  });
}

/** Saves a password and logs the person out everywhere. */
export async function setPassword(ctx: Ctx, userId: number, p: { salt: string; hash: string }): Promise<void> {
  await ctx.db.batch([
    ctx.db.prepare("UPDATE users SET salt = ?, password_hash = ? WHERE id = ?").bind(p.salt, p.hash, userId),
    ctx.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    ctx.db.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'reset'").bind(userId),
  ]);
}

/** Random value kept in the database, created the first time it is needed. */
async function siteSecret(ctx: Ctx): Promise<string> {
  const saved = ctx.setting<string | undefined>("site.secret");
  if (saved) return saved;
  await ctx.db.prepare("INSERT OR IGNORE INTO settings VALUES ('site.secret', ?)").bind(JSON.stringify(randomToken())).run();
  const row = await ctx.db.prepare("SELECT value FROM settings WHERE key = 'site.secret'").first<{ value: string }>();
  return JSON.parse(row!.value) as string;
}

/** Invitations can only carry a role whose powers the inviter already has. */
export async function mayInviteAs(ctx: Ctx, role: string): Promise<boolean> {
  return !role || (ctx.can("roles.assign") && covers(ctx, await rolePermissions(ctx, role)));
}

/** People never see this field. Programs that fill in every field do. */
export const Honeypot = () => (
  <div class="trap" aria-hidden="true"><label>Website <input name="website" tabindex={-1} autocomplete="off" /></label></div>
);

export { PasswordForm, newPassword };
