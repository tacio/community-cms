import type { Ctx, Vars } from "./types.ts";

export interface Mail { to: string; subject: string; text: string }

export const canEmail = (ctx: Ctx) => Boolean(ctx.env.RESEND_API_KEY && ctx.env.EMAIL_FROM);

/** Sends through Resend in groups of 100. Does nothing when email is not set up. */
export async function sendMail(ctx: Ctx, mails: Mail[]): Promise<boolean> {
  if (!canEmail(ctx)) return false;
  let ok = true;
  for (let i = 0; i < mails.length; i += 100) {
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(mails.slice(i, i + 100).map((m) => ({
        from: ctx.env.EMAIL_FROM, to: [m.to], subject: m.subject.replace(/\s+/g, " "), text: m.text,
      }))),
    });
    if (!res.ok) {
      ok = false;
      console.error("Email failed", res.status, await res.text());
    }
  }
  return ok;
}

interface Notice {
  /** English text; it is translated when shown. */
  text: string;
  vars?: Vars;
  /** Path on this site. */
  url: string;
  /** Also send by email to people who accept email. */
  email?: boolean;
}

/** Tells people something. Skips anyone who already has the same unread notice. */
export async function notify(ctx: Ctx, userIds: number[], notice: Notice): Promise<void> {
  const ids = [...new Set(userIds)].filter((id) => id !== ctx.user?.id);
  if (!ids.length) return;
  const { results } = await ctx.db.prepare(
    `INSERT INTO notifications (user_id, text, vars, url, created_at)
     SELECT u.id, ?2, ?3, ?4, ?5 FROM users u
     WHERE u.id IN (SELECT value FROM json_each(?1)) AND u.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL AND n.url = ?4 AND n.text = ?2)
     RETURNING user_id`,
  ).bind(JSON.stringify(ids), notice.text, JSON.stringify(notice.vars ?? {}), notice.url, Date.now()).all<{ user_id: number }>();

  if (!notice.email || !canEmail(ctx) || !results.length) return;
  const { results: people } = await ctx.db.prepare(
    "SELECT email FROM users WHERE email_notifications = 1 AND id IN (SELECT value FROM json_each(?))",
  ).bind(JSON.stringify(results.map((r) => r.user_id))).all<{ email: string }>();
  const subject = ctx.t(notice.text, notice.vars);
  await sendMail(ctx, people.map((p) => ({
    to: p.email, subject,
    text: `${subject}\n\n${ctx.origin}${notice.url}\n\n—\n${ctx.setting("site.name")}\n${ctx.t("To stop these emails, change your account settings: {url}", { url: `${ctx.origin}/account` })}`,
  })));
}

/** Ids of active people who hold a permission through any of their roles. */
export async function usersWho(ctx: Ctx, permission: string): Promise<number[]> {
  const { results } = await ctx.db.prepare(
    `SELECT DISTINCT ur.user_id AS id FROM user_roles ur
     JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.permission IN (?, '*')
     JOIN users u ON u.id = ur.user_id AND u.status = 'active'`,
  ).bind(permission).all<{ id: number }>();
  return results.map((r) => r.id);
}
