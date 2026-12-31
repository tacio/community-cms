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
| `menu_sql`, `menu` | Menu entries that depend on the database. The statements run on every visit, before the site knows who is visiting, so `menu` must leave out what this visitor may not see. |
| `home_sql`, `home` | A block on the home page. `.None` shows nothing. |
| `search_sql`, `search` | Results for the site's search. Leave out what this visitor may not see. |
| `todo` | Counts on the admin overview, such as reports to review. |
| `scheduled` | Runs every hour. |
| `user_activated`, `user_deleted` | If you store anything about people, erase it in `user_deleted`. |
| `words` | Translations: a function that finds the translated text for an English one. |

`menu`, `home` and `search` come in two steps, so that the statements of all plugins make a single trip to the database. The first lists them, and the second receives the answers in the same order:

```blood
fn home_sql(c: cms.Ctx) -> Vec<db.Sql> { [db.sql("SELECT * FROM recipes_items ORDER BY id DESC LIMIT 3")] }
fn home(c: cms.Ctx, found: db.Answers) -> Option<html.Html> fails { cms.Stop } {
    let rows: Vec<Item> = found.rows(0)?
    if rows.len() == 0 { return .None }
    .Some(markup"<section class='block'><h2>${c.t("Recipes")}</h2><ul class='list'>${rows.map { r => markup"<li>${r.title}</li>" }}</ul></section>")
}
```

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

1. **Check the permission in every route**, including the `POST` behind a button that is hidden. Hiding is not protection. `npm test` tries every address without permission, and fails if one is open that is not on the lists in `test/access.test.js`. Add yours there only if it is meant to be open.
2. **Pass values to SQL with `.text(…)`, `.int(…)` and `.flag(…)`**, never inside the SQL string. Blood lets you write `"… $title"` in any string, so this one is easy to get wrong.
3. **Read forms with `c.form()`**, which enforces lengths and types. Use `fail .Field("title", "…")` for a mistake in one field, which is shown beside it, and `fail .User("…")` for other mistakes people can fix.
4. **Write pages with `markup"…"`**, which escapes every value, and use `ui.prose` for Markdown.
5. **Change data only on `POST`**. The site refuses posts from other sites by itself.

Each request starts from scratch: who is visiting and what they may do is read from the database again, and the memory the last visitor used is erased. A plugin cannot keep anything between requests except in the database.

If a template has a mistake, such as an element that is never closed, the page answers "Something went wrong" and the log says where the template starts.

## Dates and numbers

Show them in the language of the site: `c.date(ms)`, `c.date_time(ms)`, and `c.number(n)`, or `c.tn` for a count with a word. Ask for a date with `ui.moment` and read it with `Form.moment`. A plain `datetime-local` field follows the language of the browser, not of the site.

## Forms and buttons

- Write forms as `<form method="post" class="stack">`, with the fields of `ui`. The browser script sends them without leaving the page: mistakes appear beside their field, and nothing typed is lost. Answer a `POST` with `c.go(…)`. If yours answers with a page instead, add `data-page` to the form.
- Give every icon a word, and use `button`, `.button` or `ui.action` for things to press. They are at least 44 pixels tall, which matters to people with less steady hands.
- Use `rem` for sizes and `@container` instead of `@media` for widths, so that the page follows the size of text that the visitor chose.
- The rules behind these, and a checklist, are in `.agents/skills/ux/`.

## Limits to keep in mind

A request gets 10 ms of processor time on the free plan. Waiting for the database is free, so let SQL do the work, use `LIMIT`, and add an index for what you filter by. Each trip to the database has a cost, so group statements with `db.batch`; the site's own pages make two trips, one of them for the settings and the session, and only two admin pages make more. Avoid `LIKE` for search, since D1 refuses patterns over 50 bytes; use `instr` as the other plugins do.
