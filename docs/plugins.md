# Writing a plugin

```sh
npm run new-plugin -- recipes
npm run dev
```

This creates `src/plugins/recipes.tsx`, which already lists, adds and deletes items at `/recipes`, and adds it to `src/plugins.ts`. Change it from there.

Plugins are part of the code, so a new one needs a deploy. After that, administrators turn it on and off under **Admin → Plugins**.

## The parts

Only `id`, `name` and `description` are required.

```tsx
import { definePlugin, page, must } from "../plugin-api.ts";

export default definePlugin({
  id: "recipes",                 // also the address: /recipes and /admin/recipes
  name: "Recipes",
  description: "Shown in the list of plugins.",

  permissions: [{ key: "recipes.manage", label: "Add recipes", roles: ["editor"] }],
  settings: [{ key: "intro", label: "Introduction", type: "markdown", default: "" }],
  migrations: [{ id: "001", sql: ["CREATE TABLE recipes_items (…)"] }],
  nav: [{ href: "/recipes", label: "Recipes" }],
  adminNav: [{ href: "/admin/recipes", label: "Recipes", permission: "recipes.manage" }],

  routes(app) { app.get("/", (c) => page(c, { title: "Recipes" }, <p>Hello</p>)); },
  admin(app) { /* pages under /admin/recipes */ },

  home: { column: "main", render: async (ctx) => null },
  search: async (ctx, query) => [],
  todo: async (ctx) => [],
  scheduled: async (ctx) => {},
  on: { "user.deleted": async (ctx, { userId }) => {} },
  locales: { "pt-BR": { "Recipes": "Receitas" } },
});
```

| Part | What it does |
|---|---|
| `permissions` | Appear in the role editor. `roles` get the permission once, when the site first sees it; administrators decide from then on. |
| `settings` | Get a form by themselves. Read them with `ctx.setting("recipes.intro")`. |
| `migrations` | Run once each, in order. **Never edit one that is online**; add another. Start table names with the plugin's id. |
| `routes`, `admin` | [Hono](https://hono.dev) apps. They answer "not found" while the plugin is off. |
| `home` | A block on the home page. Return `null` when there is nothing to show. |
| `search` | Results for the site's search. Leave out what this visitor may not see. |
| `todo` | Counts on the admin overview, such as reports to review. |
| `scheduled` | Runs every hour. |
| `on` | `user.activated` and `user.deleted`. If you store anything about people, erase it on `user.deleted`. |
| `locales` | Translations. The English text is the key. |

## The context

Every page has `const ctx = c.var.ctx`:

- `ctx.user` is the person logged in, or `null`.
- `ctx.can("recipes.manage")` says whether they may; `must(ctx, "recipes.manage")` stops the request if not.
- `ctx.db` is the [D1 database](https://developers.cloudflare.com/d1/worker-api/).
- `ctx.t("Hello {name}", { name })` translates.

`src/plugin-api.ts` lists the rest: form fields, lists, page numbers, `notify` to tell people something, `limited` to stop floods, `audit` to record an action.

## Rules that keep the site safe

1. **Check the permission in every route**, including the `POST` behind a button that is hidden. Hiding is not protection.
2. **Pass values to SQL with `bind`**, never by joining strings.
3. **Read forms with `readForm`**, which enforces lengths and types. Throw `UserError("…")` for mistakes people can fix.
4. **Show text as it is** and let the page escape it, or use `<Prose>` for Markdown. Do not use `raw`.
5. **Change data only on `POST`**. The site refuses posts from other sites by itself.
6. **Do not nest a form in a `<p>`**; browsers close the paragraph early.

## Limits to keep in mind

A request gets 10 ms of processor time on the free plan. Waiting for the database is free, so let SQL do the work, use `LIMIT`, and add an index for what you filter by. Group statements with `ctx.db.batch`. Avoid `LIKE` for search, since D1 refuses patterns over 50 bytes; use `instr` as the other plugins do.
