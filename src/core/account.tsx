import { Hono } from "hono";
import { PasswordForm, newPassword, setPassword, startSession } from "./auth.tsx";
import { emit } from "./context.ts";
import { canEmail } from "./notify.ts";
import { mustKeepAnAdmin } from "./rbac.ts";
import type { App, AppEnv, Ctx } from "./types.ts";
import { Action, Check, Empty, Field, Heading, Pager, When, flash, page, paged } from "./ui.tsx";
import { PAGE_SIZE, UserError, audit, mustLogin, pageNumber, readForm, safePath } from "./util.ts";

/** Erases a person but keeps what they wrote, without their name. */
export async function eraseUser(ctx: Ctx, userId: number): Promise<void> {
  await mustKeepAnAdmin(ctx, userId);
  await emit(ctx, "user.deleted", { userId });
  await ctx.db.batch([
    ctx.db.prepare(
      `UPDATE users SET name = '', email = 'deleted-' || id || '@invalid', status = 'deleted', salt = NULL, password_hash = NULL WHERE id = ?`,
    ).bind(userId),
    ...["sessions", "user_roles", "notifications", "tokens"].map((table) => ctx.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)),
  ]);
}

export function accountRoutes(root: App): void {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const ctx = c.var.ctx;
    const user = mustLogin(ctx);
    return page(c, { title: ctx.t("Account") }, (
      <div class="narrow">
        <Heading title={ctx.t("Account")} sub={user.email}><Action action="/logout" label={ctx.t("Log out")} /></Heading>
        <form method="post" class="stack">
          <Field label={ctx.t("Your name")} name="name" value={user.name} required maxlength={80} />
          {canEmail(ctx) && <Check label={ctx.t("Also send me notifications by email")} name="emails" checked={Boolean(user.email_notifications)} />}
          <button>{ctx.t("Save")}</button>
        </form>
        <section>
          <h2>{ctx.t("Change password")}</h2>
          <PasswordForm ctx={ctx} kind="new" action="/account/password" button={ctx.t("Save password")}>
            <input type="hidden" name="email" value={user.email} autocomplete="username" />
          </PasswordForm>
          <p class="help">{ctx.t("This logs you out on your other devices.")}</p>
        </section>
        <section>
          <h2>{ctx.t("Delete account")}</h2>
          <p>{ctx.t("Your name, email, profile and event responses are erased. What you wrote stays, without your name.")}</p>
          <Action action="/account/delete" kind="danger" label={ctx.t("Delete my account")} confirm={ctx.t("Delete your account? This cannot be undone.")} />
        </section>
      </div>
    ));
  });

  app.post("/", async (c) => {
    const ctx = c.var.ctx;
    const user = mustLogin(ctx);
    const f = await readForm(c);
    await ctx.db.prepare("UPDATE users SET name = ?, email_notifications = ? WHERE id = ?")
      .bind(f.str("name", { required: true, max: 80 }), canEmail(ctx) ? Number(f.bool("emails")) : user.email_notifications, user.id).run();
    flash(c, ctx.t("Saved."));
    return c.redirect("/account", 303);
  });

  app.post("/password", async (c) => {
    const ctx = c.var.ctx;
    const user = mustLogin(ctx);
    await setPassword(ctx, user.id, await newPassword(await readForm(c)));
    await startSession(c, user.id);
    flash(c, ctx.t("Saved."));
    return c.redirect("/account", 303);
  });

  app.post("/delete", async (c) => {
    const ctx = c.var.ctx;
    await eraseUser(ctx, mustLogin(ctx).id);
    await audit(ctx, "account.delete");
    flash(c, ctx.t("Your account was deleted."));
    return c.redirect("/", 303);
  });

  root.route("/account", app);

  root.get("/notifications", async (c) => {
    const ctx = c.var.ctx;
    const user = mustLogin(ctx);
    const n = pageNumber(c);
    const { results } = await ctx.db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?")
      .bind(user.id, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE)
      .all<{ id: number; text: string; vars: string; created_at: number; read_at: number | null }>();
    const { rows, more } = paged(results);
    return page(c, { title: ctx.t("Notifications") }, (
      <div class="narrow">
        <Heading title={ctx.t("Notifications")}>{ctx.unread > 0 && <Action action="/notifications/read" label={ctx.t("Mark all as read")} />}</Heading>
        {!rows.length && <Empty>{ctx.t("Nothing yet. Replies, reminders and approvals show up here.")}</Empty>}
        <ul class="list">
          {rows.map((r) => (
            <li class={r.read_at ? "" : "unread"}>
              <a href={`/notifications/${r.id}`}>{ctx.t(r.text, JSON.parse(r.vars))}</a>
              <span class="meta"><When ctx={ctx} at={r.created_at} /></span>
            </li>
          ))}
        </ul>
        <Pager ctx={ctx} page={n} more={more} />
      </div>
    ));
  });

  root.post("/notifications/read", async (c) => {
    const ctx = c.var.ctx;
    await ctx.db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(Date.now(), mustLogin(ctx).id).run();
    return c.redirect("/notifications", 303);
  });

  root.get("/notifications/:id{[0-9]+}", async (c) => {
    const ctx = c.var.ctx;
    const row = await ctx.db.prepare("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ? RETURNING url")
      .bind(Date.now(), c.req.param("id"), mustLogin(ctx).id).first<{ url: string }>();
    if (!row) throw new UserError("This notification no longer exists.");
    return c.redirect(safePath(row.url));
  });
}
