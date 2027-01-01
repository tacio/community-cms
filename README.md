# Community CMS

[![Check](https://github.com/tacio/community-cms/actions/workflows/check.yml/badge.svg)](https://github.com/tacio/community-cms/actions/workflows/check.yml)
[![Community CMS on BloodBuilds](https://bloodbuilds.com/badge/community-cms.svg)](https://bloodbuilds.com/tools/community-cms?ref=badge)

A small website for a community: pages, news, events with attendance confirmation, forum, polls, document library, member directory, org chart and contact form. Each of those is a plugin you can turn off, and you can add your own.

The server side is written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly. It runs on Cloudflare Workers with a D1 database, inside the free plan, with no payment method needed. The site is available in English and Brazilian Portuguese.

<p>
  <img src="docs/images/home.png" width="70%" alt="The home page of an invented community, with news, forum topics, upcoming events and a poll">
  <img src="docs/images/phone.png" width="25%" alt="An event on a phone, with the largest of the three sizes of text">
</p>

[Put it online](#put-it-online) · [Write a plugin](docs/plugins.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Before you use it for real

Blood is young. Its authors call it an early pre-alpha, warn that new versions may break existing code, and say not to use its cryptography in production. So:

- This project names the exact Blood version it uses, 0.0.28 (`toolchain` in `package.blood`). [Upgrading Blood](docs/upgrading-blood.md) says how to move to a newer one, and when it is urgent.
- The site does not use Blood's cryptography. Random codes and digests come from Cloudflare's own functions.
- The compiled site serves one visitor at a time, and its memory is erased before the next one. So even a memory error in Blood should not show one person's data to another. `npm test` checks that nothing stays behind.
- Keep backups, and try changes on your computer before you deploy.

## What you need

- macOS or Linux, [Node.js](https://nodejs.org) 22.19 or later, and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).
- Blood 0.0.28, with the commands below. It also needs Clang and LLD 16 or later, which provide `wasm-ld`.

```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.28/tools/install/install.sh
sh install.sh --version 0.0.28
```

## Put it online

The [deployment guide](docs/deploy.md) goes through every step, from installing the tools to your own domain, email, backups and what to do when something goes wrong. In short:

```sh
npm install
npx wrangler login
npm run deploy                          # creates the database too, and prints the site's address
npx wrangler secret put SETUP_CODE      # type a long code of your own
```

Open the address, enter the same code, and create your account. You are the administrator.

## Try it on your computer

```sh
npm install
npm run dev      # http://localhost:8787, the setup code is "dev"
```

## Email (optional)

Without email, everything still works: notifications show up on the site, and invitations and password resets give you a link to send yourself, for example over WhatsApp.

With email, the site also sends those links, event reminders, waitlist news and reply notifications. It uses [Resend](https://resend.com), whose free plan allows 100 emails a day. You need a domain that you verify there.

```sh
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM       # Riverside Community <site@example.org>
```

## Comfortable for everyone

Every page has three sizes of text (**A**, **A+**, **A++**), kept on each device in a cookie, and a **Need help?** block in the same place. Write a phone and a WhatsApp number for it under **Admin → Settings**; the contact form is offered there too while its plugin is on.

The interface follows the rules in [`.agents/skills/ux`](.agents/skills/ux/SKILL.md), written with people over 60 in mind. Coding assistants that read skills can use them to build or review a page.

## Who can do what

People get permissions through roles. Everyone who visits has what **Visitor** allows, every active account adds what **Member** allows, and other roles add to that. **Moderator** and **Editor** are there to start with; change them, or make your own, under **Admin → Roles**.

Nobody can give away a permission they do not have, or reset the password of someone with more power than them. The site always keeps at least one administrator.

## Free plan limits

Checked in December 2026.

| | Free per day | What uses it |
|---|---|---|
| Requests | 100,000 | One per page. Images, styles and scripts that ship with the site are not counted; uploaded files are. |
| Database rows read | 5 million | Each page reads tens to a few hundred rows |
| Database rows written | 100,000 | Each post, vote or response writes a few |
| Database size | 500 MB in total | Mostly uploads. Photos are shrunk to about 100–400 KB before they are sent. |

If a daily limit runs out, the site shows an error until midnight UTC. Nothing is charged.

Uploads go up to 3 MB each. For files up to 25 MB, turn on R2 storage in `wrangler.jsonc`; it has a free allowance too, but Cloudflare asks for a payment method. Large documents can also be links to Google Drive or similar.

Each request also gets 10 ms of processor time. On a test computer a page used 3 to 4 ms, and the first one after a quiet period about 30 ms, most of it spent by the platform itself. Cloudflare tolerates that now and then, but watch for "exceeded CPU" errors in the dashboard after you deploy. That is why passwords are strengthened in the browser and not on the server (see the note in `src/core/auth.blood`), and why logging in needs JavaScript.

Deploys use Wrangler. Cloudflare now recommends a newer tool, `cf`, but existing Wrangler projects can keep using Wrangler, and this one does.

## Backups

```sh
npm run backup   # saves everything to backup.sql
```

Cloudflare also lets you return the database to any moment in the last 7 days: `npx wrangler d1 time-travel restore DB --timestamp=…`. A backup holds personal data, so keep it somewhere safe.

## Changing the code

| | |
|---|---|
| `src/plugins/` | The plugins |
| `src/plugins.blood` | The list of plugins, in menu order |
| `src/core/` | Accounts, roles, settings, files, notifications, page layout |
| `src/words/` | Translations of the core |
| `worker/index.js` | The small JavaScript part that connects Blood to Cloudflare: requests, database, files, email |
| `public/` | Styles, fonts and the browser script |

- `npm run new-plugin -- recipes` creates a working plugin. See [docs/plugins.md](docs/plugins.md).
- `npm run check` checks the code and missing translations.
- `npm test` runs the site in Cloudflare's own engine, with an empty database, and tries the important paths.

Database changes are applied by themselves the first time the new version is opened.

[CONTRIBUTING.md](CONTRIBUTING.md) says what a change needs, and [AGENTS.md](AGENTS.md) has the instructions for coding agents.

## Personal data

People can delete their own account. That erases their name, email, profile, votes and event responses, and leaves what they wrote without a name. The site sets only the cookies it needs to work, and loads nothing from other companies unless someone embeds an outside image. Polls never show who voted for what, but the database does keep it, so that people can change their vote.

## License

[MIT](LICENSE). The fonts in `public/fonts/` are Atkinson Hyperlegible Next, under their own [license](public/fonts/LICENSE.txt).
