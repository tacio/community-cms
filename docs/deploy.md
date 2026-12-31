# Putting the site online

At the end you have a site on Cloudflare's free plan, with no payment method needed. The first six steps are done once; after that, an update is [three commands](#updating-the-site).

Checked on 27 December 2026 against the official documentation, with Wrangler 4.177.0. Tried again with Blood 0.0.28 on 31 December. The steps on your own computer were tried on Ubuntu, including loading a backup with an uploaded file into an empty local database. The steps that need a Cloudflare or Resend account, and the ones for other systems, come from the documentation and were not run.

1. [Install the tools](#1-install-the-tools)
2. [Try it on your computer](#2-try-it-on-your-computer)
3. [Create a Cloudflare account and log in](#3-create-a-cloudflare-account-and-log-in)
4. [Deploy](#4-deploy)
5. [Claim the site](#5-claim-the-site)
6. [Check that it works](#6-check-that-it-works)

Then, when you want them: [your own domain](#your-own-domain), [email](#email), [larger uploads](#larger-uploads), [updates](#updating-the-site), [backups](#backups), [going back](#going-back-to-an-earlier-version), and [what to do when something goes wrong](#when-something-goes-wrong).

Run every command inside the project's folder, unless the step says otherwise.

## 1. Install the tools

You need Linux, or a Mac with an Apple chip and macOS 15 or later. On Windows, use Linux through [WSL](https://learn.microsoft.com/windows/wsl/install); this project was not tested there.

**Node.js 22.19 or later**, from [nodejs.org](https://nodejs.org). Check it:

```sh
node --version
```

**Clang and LLD, version 16 or later.** They turn the Blood code into WebAssembly.

| System | Command |
|---|---|
| Ubuntu, Debian | `sudo apt install clang lld` |
| Fedora | `sudo dnf install clang lld` |
| Arch | `sudo pacman -S clang lld` |
| macOS | `xcode-select --install`, then `brew install llvm lld` |

```sh
clang --version
wasm-ld --version
```

If `wasm-ld` is not found on Ubuntu or Debian, it may have a number at the end, such as `wasm-ld-18`. In that case, run `export WASM_LD=wasm-ld-18` before you build.

**Blood 0.0.28.** Use exactly this version, because Blood still changes in ways that break existing code. To move to a newer one, see [Upgrading Blood](upgrading-blood.md). Run this in any folder:

```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.28/tools/install/install.sh
sh install.sh --version 0.0.28
export PATH="$HOME/.blood/bin:$PATH"
blood --version
```

Add the `export` line to `~/.bashrc` or `~/.zshrc`, so that new terminals find `blood` too.

## 2. Try it on your computer

```sh
npm install
npm test
npm run dev
```

The tests should end with `fail 0`. Then open <http://localhost:8787>, where the setup code is `dev`. This copy has its own database, on your computer only. Stop it with Ctrl+C.

## 3. Create a Cloudflare account and log in

1. Create a free account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) and confirm your email address.
2. Connect this computer to it:

```sh
npx wrangler login
npx wrangler whoami
```

The first command opens the browser and asks for permission. The second shows the account you are using. On a computer without a browser, use `npx wrangler login --device`.

## 4. Deploy

The address will be `https://community-cms.<your-subdomain>.workers.dev`. To change the first part, edit `name` in `wrangler.jsonc` **before the first deploy**. Changing it later creates a second site.

```sh
npm run deploy
```

This compiles the code, creates the database, uploads everything and schedules the hourly work. If this is your account's first Worker, it also asks you to choose the `workers.dev` subdomain. All your Workers share it, and it appears in their addresses.

The site's address is printed at the end. A new subdomain can take a few minutes to start working.

The deploy also writes a `database_id` to `wrangler.jsonc`. It is not a secret. Commit it, so that every copy of the project uses the same database:

```sh
git add wrangler.jsonc
git commit -m "Add the database id"
```

Leave it out of pull requests to this project, because nobody else can deploy with your database.

> If the account already has a D1 database called `community-cms`, change `database_name` in `wrangler.jsonc` before you deploy, so that two sites do not share it.

## 5. Claim the site

Until someone claims the site, it has no administrator. The setup code makes sure that this is you.

```sh
npx wrangler secret put SETUP_CODE
```

Type a long code of your own when asked. It is not shown while you type.

Open the site's address. Enter the code, the site's name and language, and your own name, email and password. You are now the administrator, and the code cannot be used again. You can remove it:

```sh
npx wrangler secret delete SETUP_CODE
```

> **Keep your password safe.** Without email set up, only another administrator can give you a link to choose a new one. Under **Admin → People**, invite a second person you trust and give them the Administrator role.

## 6. Check that it works

1. In **Admin → Settings**, check the time zone and who can create an account. Choose a color and write the welcome text.
2. In **Admin → Plugins**, turn off what you do not need.
3. Create an event and answer it. Upload a small image.
4. Open the site in a private window, to see what visitors see.
5. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages → community-cms** and look for errors in its logs and metrics. Watch especially for **Exceeded CPU**: the free plan gives each request 10 ms of processor time. Occasional excesses are allowed, frequent ones are stopped.

The site is ready.

## Your own domain

Cloudflare recommends a domain of your own for anything important. The domain has to be [added to your Cloudflare account](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/), and be active there. The free plan is enough.

1. In `wrangler.jsonc`, add this line below `"main"`, with your own address:

   ```jsonc
   "routes": [{ "pattern": "community.example.org", "custom_domain": true }],
   ```

2. Run `npm run deploy`. Cloudflare creates the DNS record and the certificate. If the deploy complains about an existing record, that address already has a CNAME record: remove it under the domain's **DNS** page, if nothing else uses it.
3. Open the new address and log in again.
4. In **Admin → Settings**, change **Site address** to `https://community.example.org`. The links in emails and invitations use it.
5. Commit `wrangler.jsonc`.

From this deploy on, the `workers.dev` address stops working. To keep both, add `"workers_dev": true,` next to `routes`.

## Email

Email is optional. Without it, notifications appear on the site, and invitations and password resets give you a link to send yourself, for example over WhatsApp. With it, the site also sends those links, event reminders, waitlist news and reply notifications.

It uses [Resend](https://resend.com). The free plan allows 100 emails a day and 3,000 a month, and you need a domain of your own. A `workers.dev` address does not work for this.

1. Create an account at [resend.com](https://resend.com).
2. Under **Domains**, add your domain. Resend suggests a subdomain, such as `mail.example.org`. If your domain is on Cloudflare, choose **Sign in to Cloudflare** and the DNS records are created for you. Otherwise, copy them to where your domain is managed.
3. Wait until the domain shows as verified. It usually takes minutes, but can take up to 72 hours.
4. Under **API Keys**, create a key that can only send, for that domain only.
5. Give both values to the site. The sender must use the domain you verified:

   ```sh
   npx wrangler secret put RESEND_API_KEY   # paste the key
   npx wrangler secret put EMAIL_FROM       # Riverside Community <site@mail.example.org>
   ```

6. Test it: under **Admin → People**, invite another address of yours.

The change is immediate, with no new deploy. If nothing arrives, look at the spam folder, then at **Emails** in Resend, then at the site's log (`npx wrangler tail`), which says "Email failed" and why.

## Larger uploads

Uploads go into the database, up to 3 MB each. With an R2 bucket they can have up to 25 MB. R2 has a free allowance of 10 GB, but Cloudflare asks for a payment method and charges for what goes beyond it.

1. In the Cloudflare dashboard, open **R2** and turn it on.
2. At the end of `wrangler.jsonc`, remove the `//` in front of the line with `"r2_buckets"`.
3. Run `npm run deploy`. It creates the bucket.

Files uploaded before stay in the database and keep working. Keep the bucket connected from then on, because the new files are only there.

## Updating the site

```sh
npm run backup       # see Backups
npm test
npm run deploy
```

Changes to the database are applied by themselves the first time someone opens the new version. Your secrets and content stay as they are.

Deploy from your computer. Cloudflare's builder, which deploys from a Git repository, does not come with Blood.

Wrangler is not Cloudflare's newest tool. Since December 2026 it recommends `cf` for all projects, but projects that use Wrangler can go on doing so, and this one does. There is no need to accept the suggestion to migrate.

## Backups

```sh
npm run backup
```

This saves the online database to `backup.sql`. It holds personal data, so keep it somewhere safe, outside the project's folder. Git ignores it. Files in an R2 bucket are not included.

To see whether a backup is good, load it into a separate database on your computer:

```sh
npx wrangler d1 execute DB --local --persist-to /tmp/backup-test --file backup.sql
npx wrangler d1 execute DB --local --persist-to /tmp/backup-test --command "SELECT COUNT(*) FROM users"
```

To put a backup online, load it into a **new, empty** database, never over the current one:

1. Create the database. If Wrangler offers to add it to your configuration, say no:

   ```sh
   npx wrangler d1 create community-cms-2
   ```

2. In `wrangler.jsonc`, put the new name in `database_name` and the id it printed in `database_id`. Leave `"binding": "DB"` as it is.
3. Load the backup, then deploy. The site changes to the new database only at the deploy:

   ```sh
   npx wrangler d1 execute DB --remote --file backup.sql
   npm run deploy
   ```

4. Check the site, and commit `wrangler.jsonc`. Delete the old database only when you are sure.

## Going back to an earlier version

**The code.** `npx wrangler rollback` lists the recent versions and puts the one you choose back online. The database does not change. Fix the problem before the next deploy, which would bring it back.

**The content.** Cloudflare can return the database to any minute of the last 7 days, for example to undo a mistaken deletion:

```sh
npx wrangler d1 time-travel restore DB --timestamp=2026-12-27T14:30:00Z
```

The time is in UTC: 14:30 UTC is 11:30 in Brasília. **Everything written after that moment is lost**, for everyone. The command shows a bookmark of how things were just before; keep it, because it lets you undo the return with `--bookmark=…`.

## When something goes wrong

To watch the site's log while you repeat the problem, run `npx wrangler tail`. Earlier entries are in the dashboard, where the free plan keeps them for 7 days.

| What you see | What to do |
|---|---|
| "Blood is not installed" | Repeat the Blood part of [step 1](#1-install-the-tools) and check `blood --version`. |
| `wasm-ld: not found` | Install LLD, or set `WASM_LD`, as in [step 1](#1-install-the-tools). |
| Wrangler says it needs a newer Node.js | Install Node.js 22.19 or later. |
| The deploy uses the wrong account | `npx wrangler logout`, then `npx wrangler login`. |
| The site asks for the setup command | `SETUP_CODE` is missing. See [step 5](#5-claim-the-site). |
| "The setup code is not right" | Run `npx wrangler secret put SETUP_CODE` again with a new code. |
| "Too many attempts" | Wait: an hour for the setup code, some minutes for the rest. |
| Links in emails point to the old address | Change **Site address** in **Admin → Settings**. |
| "Something went wrong" or "The site is not available right now" | The log says what failed, and on which page. If it began with a deploy, [go back](#going-back-to-an-earlier-version) first and investigate later. |
| Error 1027, or the whole site fails until midnight UTC | A daily limit of the free plan ran out. See the limits in the [README](../README.md#free-plan-limits). |
| "Exceeded CPU" in the dashboard, often | The free plan's 10 ms are not enough. The paid plan, from 5 dollars a month, gives far more. |

## Taking the site down

This erases the site and all its content for good. Make a backup first. The last name is the `database_name` in `wrangler.jsonc`.

```sh
npx wrangler delete
npx wrangler d1 delete community-cms
```

If you turned on R2, empty and delete its bucket in the dashboard. Files left there keep using your allowance.

## Sources

Cloudflare: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [prices](https://developers.cloudflare.com/workers/platform/pricing/), [automatic creation of the database](https://developers.cloudflare.com/changelog/post/2025-10-24-automatic-resource-provisioning/), [custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [`workers.dev`](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [D1 time travel](https://developers.cloudflare.com/d1/reference/time-travel/), [log retention](https://developers.cloudflare.com/observability/pricing/), [`cf` for Wrangler users](https://developers.cloudflare.com/cf/wrangler/). Resend: [domains on Cloudflare](https://resend.com/docs/knowledge-base/cloudflare), [prices](https://resend.com/docs/knowledge-base/what-is-resend-pricing). Blood: [README](https://github.com/anomalyco/blood#get-started), [build targets](https://github.com/anomalyco/blood/blob/v0.0.28/docs/targets.md).
