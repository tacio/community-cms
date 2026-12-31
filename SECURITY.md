# Security

## Report a problem

Use **[Report a vulnerability](https://github.com/tacio/community-cms/security/advisories/new)**, which only the maintainer can read. Please do not open an issue about it.

Say which commit you used, what someone could do, and the steps. Try it on your own computer (`npm run dev`), never on a site that belongs to a real community, and leave out personal data. One person maintains this project in their free time, so an answer may take some days.

## What is supported

Only the newest commit of `main`. There are no older versions with separate fixes.

## What to know before you use it

- Blood is an early pre-alpha, and no one outside this project has reviewed its security. The README says [what the project does about it](README.md#before-you-use-it-for-real).
- When Blood publishes a security advisory, [Upgrading Blood](docs/upgrading-blood.md#when-to-upgrade) says when it is urgent. Whoever runs a site has to deploy the new version; sites do not update themselves.
- Plugins are part of the code and can do everything the site can. Read one before you add it.
- Backups hold personal data. Keep `backup.sql` out of Git, as `.gitignore` already does.
