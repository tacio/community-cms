# Words and help

| ID | Rule |
|---|---|
| W-1 | **Everyday words, short sentences, "você".** Say "entrar", not "autenticar"; "enviar arquivo", not "upload". Technical words only in the admin area, and explained there. |
| W-2 | **Portuguese and English change together.** `npm run check` lists what is missing. |
| W-3 | **One name for each thing** everywhere: menu, title, button, email. |
| W-4 | **Dates in full where a decision depends on them**: "terça-feira, 5 de janeiro de 2027, 13:27". Use `c.long_date`, `c.date_time`. |
| W-5 | **Say what will happen** before a big step, and **what happened** after it: `c.flash(c.t("Presença confirmada…"))`. |
| W-6 | **An empty page teaches**: what will be here, and what to do now. |
| W-7 | **Whole sentences** with places for values (`c.tv`), never pieces glued together. Counts with `c.tn`. |
| W-8 | **Errors offer a way out**: what happened, what to do, and never the visitor's fault. |

## Help

"Precisa de ajuda?" is the last thing on every page, and "Ajuda" in the header
goes to it. It offers a phone, WhatsApp and the contact form, from
**Admin → Settings** (`site.help_phone`, `site.help_whatsapp`).

| ID | Rule |
|---|---|
| H-1 | Same place, same order, on every page, including login and error pages (WCAG 3.2.6). |
| H-2 | The number is written out, not only behind a button: people copy it to paper or call from another phone. |
| H-3 | Phones are `tel:` links and WhatsApp is `wa.me`; build them with `kit.phone`. |

## Notifications and email

- Say who and what in the first line, and link straight to it.
- One notice for one event. `c.notify` already skips repeated unread ones.
- Email looks plain and tells how to stop it. Never ask for a password by email.
- Never use a warning tone for ordinary news: people over 60 are frequent targets of scams.
