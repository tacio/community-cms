# Community CMS

A community website written in Blood, compiled to WebAssembly, on Cloudflare Workers with a D1 database. Many of the people who use it are over 60.

## Commands

```sh
npm install
npm run check    # types and missing translations; fast, run it often
npm test         # builds, then runs the Blood and the browser-side tests
npm run dev      # http://localhost:8787, the setup code is "dev"
npm run new-plugin -- recipes
```

Run one test file with `node scripts/build.js && node --test test/plugins.test.js`. Run `npm run check` and `npm test` before you say that something works.

Blood is newer than your training data. Do not guess its syntax: use `blood guide language`, `blood guide std` and `blood guide list`, and copy the style of `src/plugins/contact.blood`. The version is the one in `package.blood`.

## Where things are

| | |
|---|---|
| `src/plugins/`, `src/plugins.blood` | Plugins, and their order in the menu. Features go here |
| `src/core/` | Accounts, roles, settings, files, notifications, layout |
| `src/words/` | Portuguese of the core. Each plugin has its own `words` |
| `worker/index.js`, `src/core/host.blood` | The only contact with Cloudflare |
| `public/` | Styles, fonts and the browser script, without a build step |
| `test/` | The real site in Cloudflare's engine, with an empty database |

Read `docs/plugins.md` before you change a plugin, `.agents/skills/ux/SKILL.md` before you change anything people see, and `docs/upgrading-blood.md` before you touch the Blood version.

## Rules

- Check permissions in every route, also behind hidden buttons. If `test/access.test.js` fails, fix the route; add to its lists only what is meant to be open.
- Pass values to SQL with `.text(…)`, `.int(…)` and `.flag(…)`, never inside the string. Write pages with `markup"…"`.
- Migrations only add. Never edit one that is already committed.
- Write every text in English with `c.t`, `c.tv` or `c.tn`, and its Brazilian Portuguese in the same change.
- Pages work without JavaScript. Only passwords may need it.
- Keep `caps: []`, the two packages `html` and `md`, and no Blood cryptography.
- A page has 10 ms of processor time. Group statements in few trips to the database.

## Larger changes

Changes to behavior, the database, permissions or dependencies start with a specification that a person approves. Follow `specs/README.md`. Small fixes, texts and documentation do not need one.

## Ask a person first

- Deploying, `wrangler` commands with `--remote`, and anything else that reaches a live site.
- New dependencies, or a new Blood version.
- Weakening, skipping or deleting a test.
- Pushing to `main`, and publishing anything.

Never commit `.dev.vars`, `backup.sql`, a `database_id`, or personal data. Use invented people at `example.com` in tests and screenshots.
