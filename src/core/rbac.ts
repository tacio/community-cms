import type { Ctx } from "./types.ts";
import { Denied, UserError } from "./util.ts";

/**
 * Nobody can hand out, or act on someone who has, more power than they hold.
 * Without this, "manage accounts" would be enough to reset an administrator's
 * password and become one.
 */
export const covers = (ctx: Ctx, permissions: Iterable<string>) => {
  for (const p of permissions) if (!ctx.can(p) || (p === "*" && !ctx.permissions.has("*"))) return false;
  return true;
};

export async function rolePermissions(ctx: Ctx, roleId: string): Promise<string[]> {
  const { results } = await ctx.db.prepare("SELECT permission FROM role_permissions WHERE role_id = ?")
    .bind(roleId).all<{ permission: string }>();
  return results.map((r) => r.permission);
}

export async function mustOutrank(ctx: Ctx, userId: number): Promise<void> {
  const { results } = await ctx.db.prepare(
    "SELECT DISTINCT permission FROM role_permissions WHERE role_id IN (SELECT role_id FROM user_roles WHERE user_id = ?)",
  ).bind(userId).all<{ permission: string }>();
  if (!covers(ctx, results.map((r) => r.permission))) throw new Denied("outranked");
}

/** SQL condition that is true while at least one other active administrator exists. */
export const OTHER_ADMIN = `EXISTS (SELECT 1 FROM user_roles ur JOIN users a ON a.id = ur.user_id
  WHERE ur.role_id = 'admin' AND a.status = 'active' AND a.id != ?1)`;

export async function mustKeepAnAdmin(ctx: Ctx, userId: number): Promise<void> {
  const row = await ctx.db.prepare(
    `SELECT ${OTHER_ADMIN} OR NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ?1 AND role_id = 'admin') AS ok`,
  ).bind(userId).first<{ ok: number }>();
  if (!row?.ok) throw new UserError("The site needs at least one administrator.");
}
