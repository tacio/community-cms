# Upgrading Blood

Blood is an early pre-alpha. It released five versions between 0.0.23 and 0.0.28 alone, and none before 1.0 promises to keep old code working. This project keeps that manageable by using little of the language's library.

## When to upgrade

- **Soon**, when a [security advisory](https://github.com/anomalyco/blood/security/advisories) names the version in `package.blood` and the problem can happen in a running site. Memory errors "in safe code" count. Problems with building other people's projects matter less here, because this project uses only Blood's own packages.
- **Otherwise, every month or two.** Small steps are easier than one large one, and Blood's migration rules go from one version to the next.
- **Not on the day of a release.** Version 0.0.25 came out to repair five problems in 0.0.24.

Look at the advisories once a month. The site does not check them for you.

## How to upgrade

Commit your work first, so that you can go back. With `X` as the new version:

1. Read the notes of every version in between, in [`releases/`](https://github.com/anomalyco/blood/tree/main/releases). Look for **silent** changes: code that still compiles but does something else.
2. Install it, as in the [deployment guide](deploy.md#1-install-the-tools), and write it in `package.blood` under `toolchain`.
3. Update the two packages, and see what the migration rules say about our code. Repeat the second command for each version in between. Without `--apply` it changes nothing:

   ```sh
   BLOOD_TOOLCHAIN=local blood pkg update
   blood rewrite --to X --from <the version before>
   ```

4. Check and test:

   ```sh
   npm run check
   npm test
   npm run dev
   ```

5. Change the version in `README.md` and `docs/deploy.md`, and commit.
6. Make a backup, then deploy. If something is wrong, `npx wrangler rollback` brings the old version back at once.

`npm test` covers what a new version could change unnoticed: what the compiled site asks of the platform and its size (`build.test.js`), that nothing of a visitor stays in memory, that people who visit at the same time never see each other's pages, and who may open each address (`access.test.js`).

## What keeps upgrades small

Keep to these when you change the code:

- **Only two packages, `html` and `md`**, both Blood's own. Every other package is one more thing that can break, and one more whose code runs with ours.
- **The platform stays in `worker/index.js`.** The database, the network, the clock, random numbers and digests come from Cloudflare through four functions in `src/core/host.blood`. In the release notes, most breaking changes are in Blood's own packages for these, which this site does not use.
- **`caps: []` in `package.blood`.** The code has no access to files, network, clock or random numbers, and the compiler enforces it.
- **No Blood cryptography.** It is unaudited, and how it is used changed in 0.0.26, 0.0.27 and 0.0.28.
- **Plain language features.** Prefer structs, enums, functions and `match` to the newest features, which change most.
- **Database changes only add.** Never rename or remove a column in the same release that stops using it, or going back to the earlier version of the code will fail.

## History

| Date | From | To | What it took |
|---|---|---|---|
| 31 December 2026 | 0.0.23 | 0.0.28 | No changes in the code. The compiled site became 10% smaller. Repairs at least four memory errors in safe code, all in 0.0.23 and earlier: [3fm7](https://github.com/anomalyco/blood/security/advisories/GHSA-3fm7-8g2x-5g6g), [g3q9](https://github.com/anomalyco/blood/security/advisories/GHSA-g3q9-9p8c-499c), [7v7q](https://github.com/anomalyco/blood/security/advisories/GHSA-7v7q-6j9q-867j), [grfh](https://github.com/anomalyco/blood/security/advisories/GHSA-grfh-x6xf-757m). |
