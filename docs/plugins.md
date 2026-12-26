# Writing a plugin

```sh
npm run new-plugin -- recipes
npm run dev
```

This creates `src/plugins/recipes.blood`, which already lists, adds and deletes items at `/recipes`, and adds it to `src/plugins.blood`. Change it from there.

Plugins are part of the code, so a new one needs a deploy. After that, administrators turn it on and off under **Admin → Plugins**.

New to [Blood](https://github.com/anomalyco/blood)? `blood guide language` prints a tour of the language, and `src/plugins/contact.blood` is a short plugin to read first.

## The parts

A plugin is a layer of the service `cms.Plugin`. Only `info` is required, and in it only `id`, `name` and `description`.

```blood
namespace recipes

pub layer Recipes: cms.Plugin needs { cms.Host } {
    fn info() -> cms.Info {
        cms.Info {
            id: "recipes"                 // also the address: /recipes and /admin/recipes
            name: "Recipes"
            description: "Shown in the list of plugins."
            permissions: [cms.Permission { key: "recipes.manage", label: "Add recipes", roles: ["editor"] }]
            settings: [cms.Setting { key: "intro", label: "Introduction", kind: .Markdown }]
            migrations: [cms.Migration { id: "001", sql: ["CREATE TABLE recipes_items (…)"] }]
            nav: [cms.NavItem { href: "/recipes", label: "Recipes" }]
            admin_nav: [cms.NavItem { href: "/admin/recipes", label: "Recipes", permission: "recipes.manage" }]
        }
    }

    fn routes(mut c: cms.Ctx) -> cms.Reply fails { cms.Stop } {
        if c.on("GET", "/") { return ui.page(mut c, "Recipes", markup"<p>Hello</p>")? }
        if c.on("GET", "/{id}") { /* c.id() is the number */ }
        fail .NotFound
    }
}
```

| In `info` | What it does |
|---|---|
| `permissions` | Appear in the role editor. `roles` get the permission once, when the site first sees it; administrators decide from then on. |
| `settings` | Get a form by themselves. Read them with `c.setting("recipes.intro")`, or `c.setting_on(…)` for yes/no. |
| `migrations` | Run once each, in order. **Never edit one that is online**; add another. Start table names with the plugin's id. |
| `home_aside` | Puts the plugin's block on the home page in the narrow column. |

| Function | What it does |
|---|---|
| `routes`, `admin` | Answer the pages under `/recipes` and `/admin/recipes`. The site answers "not found" while the plugin is off. |
| `menu` | Menu entries that depend on the database. |
| `home` | A block on the home page. `.None` shows nothing. |
| `search` | Results for the site's search. Leave out what this visitor may not see. |
| `todo` | Counts on the admin overview, such as reports to review. |
| `scheduled` | Runs every hour. |
| `user_activated`, `user_deleted` | If you store anything about people, erase it in `user_deleted`. |
| `words` | Translations: pairs of English text and translated text. |

## What you work with

`c` is the visit in progress:

- `c.user_id()` is the person logged in, or 0. `c.must_login()?` sends others to the login page.
- `c.can("recipes.manage")` says whether they may; `c.must("recipes.manage")?` stops the request if not.
- `c.t("Hello")` translates, and `c.tv("Hello {name}", [("name", name)])` also fills in values.
- `c.form()` reads what was sent, `c.query("q")` reads the address, `c.go("/recipes")` sends the visitor on, `c.flash(…)` shows a message on the next page.
- `c.notify(…)` tells people something, `c.limited(…)` stops floods, `c.audit(…)` records an action.

`db` is the database, `ui` has the parts pages are made of, and `kit` has small helpers:

```blood
@derive(std.Json)
priv struct Item { id: i64, title: str }

let rows: Vec<Item> = db.sql("SELECT * FROM recipes_items WHERE title = ?").text(title).all()?
```

`.all()?` answers every row, `.first()?` one or none, `.found()?` one or the "not found" page, `.run()?` how many rows changed.

## Rules that keep the site safe

1. **Check the permission in every route**, including the `POST` behind a button that is hidden. Hiding is not protection.
2. **Pass values to SQL with `.text(…)`, `.int(…)` and `.flag(…)`**, never inside the SQL string. Blood lets you write `"… $title"` in any string, so this one is easy to get wrong.
3. **Read forms with `c.form()`**, which enforces lengths and types. Use `fail .User("…")` for mistakes people can fix.
4. **Write pages with `markup"…"`**, which escapes every value, and use `ui.prose` for Markdown.
5. **Change data only on `POST`**. The site refuses posts from other sites by itself.

If a template has a mistake, such as an element that is never closed, the page answers "Something went wrong" and the log says where the template starts.

## Limits to keep in mind

A request gets 10 ms of processor time on the free plan. Waiting for the database is free, so let SQL do the work, use `LIMIT`, and add an index for what you filter by. Group statements with `db.batch`. Avoid `LIKE` for search, since D1 refuses patterns over 50 bytes; use `instr` as the other plugins do.
