import { app } from "./core/app.tsx";
import { createCtx } from "./core/context.ts";
import type { Env } from "./core/types.ts";
import { DAY } from "./core/util.ts";

export default {
  fetch: app.fetch,

  async scheduled(_event, env, execution) {
    const ctx = await createCtx(env, { system: true, waitUntil: (p) => execution.waitUntil(p) });
    const now = Date.now();
    await ctx.db.batch([
      ctx.db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
      ctx.db.prepare("DELETE FROM tokens WHERE expires_at < ?").bind(now),
      ctx.db.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now),
      ctx.db.prepare("DELETE FROM users WHERE status = 'unverified' AND created_at < ?").bind(now - 7 * DAY),
      ctx.db.prepare("DELETE FROM notifications WHERE created_at < ?").bind(now - 180 * DAY),
      ctx.db.prepare("DELETE FROM audit_log WHERE created_at < ?").bind(now - 365 * DAY),
    ]);
    for (const plugin of ctx.plugins) {
      try {
        await plugin.scheduled?.(ctx);
      } catch (e) {
        // One plugin failing must not stop the others.
        console.error(`Scheduled work failed in ${plugin.id}`, e);
      }
    }
  },
} satisfies ExportedHandler<Env>;
