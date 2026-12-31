# Roadmap

What comes next, in the order that seems most useful. There are no dates. To take something on, or to disagree with the order, open an issue.

## Next: easier for people over 60

| | What people will notice | Size |
|---|---|---|
| 1 | **One-tap actions.** Phone numbers call, addresses open a map, events and news can be shared on WhatsApp | Medium |
| 2 | **Clearer confirmations.** After answering an event, people see the event, the day and how many are coming, and how to change it | Small |
| 3 | **Large shortcuts on the home page** for the three or four most common things | Medium |
| 4 | **A simpler writing box.** Formatting buttons stay out of the way, and closing the page does not lose the text | Medium |
| 5 | **Login by email link**, without a password. Needs email turned on | Large |

## Later, when there is a reason

| What | When |
|---|---|
| Test each new Blood version automatically | Now possible, with the checks on GitHub |
| Check Blood's security advisories automatically | Now possible too |
| Keep ready-made pages for visitors | If the logs often show "Exceeded CPU" |
| Use [blood-web](https://github.com/anomalyco/blood-web), by Blood's own authors, to reach Cloudflare | When they stop warning not to rely on it |
| Give plugins declared, limited access to data | Before accepting plugins that nobody here has read |

## Not planned

- **Installing plugins from the admin pages.** Plugins are compiled into the site, which keeps it small and lets the compiler check them.
- **Trackers, advertising, or fonts and scripts from other companies.**
- **Other hosting.** The site is built around Cloudflare Workers and D1.
