# Contributing

Bug reports, translations, plugins and corrections to the documentation are welcome. For anything larger than a small fix, open an issue first, so that nobody builds something that cannot be merged. [ROADMAP.md](ROADMAP.md) says what is planned and what is not.

Security problems go through [SECURITY.md](SECURITY.md), not through an issue.

## Prepare your computer

Install Node.js, Clang, LLD and Blood 0.0.28 as in the [deployment guide](docs/deploy.md#1-install-the-tools). You do not need a Cloudflare account. Then:

```sh
npm install
npm run dev      # http://localhost:8787, the setup code is "dev"
npm run check    # types, and missing translations
npm test         # the whole site, in Cloudflare's own engine
```

GitHub runs the last two on every push and pull request. Blood 0.0.28 is the version that counts: do not change `toolchain` along with something else. [Upgrading Blood](docs/upgrading-blood.md) has the steps for that.

## Where things go

| You want to | Look at |
|---|---|
| Add a feature | A plugin, almost always. `npm run new-plugin -- recipes` makes one that works, and [docs/plugins.md](docs/plugins.md) explains the rest |
| Change a page or a form | The [UX rules](.agents/skills/ux/SKILL.md), written with people over 60 in mind |
| Add or correct a translation | `src/words/` for the core, and the `words` function of each plugin |
| Add a language | List it in `src/words/words.blood`, in the choices of `src/core/auth.blood`, and in each plugin |
| Change how Blood reaches Cloudflare | `worker/index.js` and `src/core/host.blood`. Keep it small, and open an issue first |

## What a change needs

- **A test**, when it changes what the site does. Tests in `test/` use the site as a visitor would; those in `src/**/*_tests.blood` check single functions.
- **Permission checks in every route.** `test/access.test.js` fails if a stranger can open an address that is not on its list.
- **Database changes that only add.** Never edit a migration that was already released; add another.
- **Both languages.** Write the Portuguese for Brazilians instead of translating word by word.
- **No new packages**, in Blood or in the browser, without an issue about it first. The site has two Blood packages and loads nothing from other companies.
- **No `database_id`.** Your first deploy writes one to `wrangler.jsonc`. It belongs to your copy, and others could not deploy with it.

## Commits and pull requests

- One subject per pull request. The title says what people will notice, as in "Show dates and numbers in the language of the site".
- Explain why in the description, and how you checked it.
- Larger changes start with a written specification. See [specs/README.md](specs/README.md).

## Working with coding agents

Agents are welcome here, and part of this project was written with them. [AGENTS.md](AGENTS.md) has their instructions. The person who opens the pull request answers for it: read the whole change, run it, and be ready to explain it.
