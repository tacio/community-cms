---
name: ux
description: Design, build or review the interface of this community site (pages, forms, navigation, messages, styles) so that people over 60 can use it with confidence on a phone or a computer. Use when adding or changing a page, a form, a plugin's screens, public/style.css or public/app.js, or when asked to review or audit usability or accessibility. Not for changes only to the database, the worker or deployment.
---

# UX for the community site

The site serves a community where many people are over 60. They must be able to
read a notice, confirm attendance, answer a poll, write in the forum and ask for
help without fear of doing something wrong. What works for them works for everyone.

Optional input: `[build|review] [page, plugin or flow]`, such as
`review the event page`. Without a mode, **build** when changing files and
**review** when asked for an opinion. Without a target, use the files in the
current diff.

## 1. Orient

Read `references/people-60-plus.md` first, always. Then only what applies:

| Working on | Read |
|---|---|
| A form, a field, a message about a mistake, login | `references/forms.md` |
| Header, menu, layout, sizes, touch, colors, icons | `references/layout-and-style.md` |
| Words, dates, help, notifications, confirmations | `references/words-and-help.md` |
| A review, or the last check of a build | `references/checklist.md` |

`docs/plugins.md` explains how pages and plugins are written. It wins over this
skill on how the code works.

## 2. Build

1. Say in one sentence who is on this page and the **one** thing they came to do.
   That thing gets the only filled button.
2. List the states before writing markup: empty, wrong input, done, no
   permission, not logged in, closed or past, and long names and texts.
3. Start at 390 px wide with **A++** on. If it works there, widen it.
4. Reuse `ui.*` (`heading`, `field`, `editor`, `moment`, `select`, `check`,
   `action`, `link_button`, `empty`, `badge`, `pager`) and the classes already in
   `public/style.css` before inventing any.
5. Write each text in English with `c.t`, `c.tv` or `c.tn`, and its Portuguese in the
   same change. Write the Portuguese for Brazilians instead of translating word by word.
6. Keep it working without JavaScript. Only passwords may need it.
7. Walk `references/checklist.md`, then run `npm run check` and `npm test`.
   Mention any rule you set aside, and why.

## 3. Review

Do not change files in a review.

1. Read the page's Blood code, and the parts of `public/style.css` and `public/app.js` it uses.
2. Look at it running (`npm run dev`) in Portuguese, at 390 and 1280 px wide,
   with A and with A++, logged out and logged in as a member. If it cannot run,
   say that the review comes from the source only.
3. Walk the checklist. Merge findings that have the same cause.
4. Report, most serious first:

```
## UX review: <page> (<date>)
Checked: <widths, text sizes, who was logged in, or "source only">

- [Blocks | Hurts | Annoys] RULE — file:line — what is wrong.
  Who it affects and when. Fix: what to change.

Passes: <rules>     Not checked: <rules, and why>
```

**Blocks**: someone cannot finish, or loses what they wrote. **Hurts**: many will
hesitate, make mistakes or give up, or it fails WCAG 2.2 AA. **Annoys**: a detail
with an easy way around. Between two, choose the lower and say why. Leave out
what you cannot point to.

## Limits

- No tracking, no outside fonts or scripts, no invented urgency or numbers.
- Do not change addresses, field names or permissions for the sake of looks.
- Rules have reasons. When one is wrong for a page, set it aside and say so.
- An automated check finds only part of the problems. Watching two or three
  members use the page finds more.
