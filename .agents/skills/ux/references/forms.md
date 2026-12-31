# Forms

How it works here: `<form method="post" class="stack">` is sent by
`public/app.js` without leaving the page. The server answers where to go, or
the message and the field it is about (`fail .Field("email", "…")`). The message
appears under the field, the focus goes there, and everything typed stays.
Without JavaScript, the server shows a page with the message and a way back.

| ID | Rule |
|---|---|
| F-1 | **Ask for less.** Each field must be needed now. One field for the full name. |
| F-2 | **A visible label above every field.** A placeholder is only an example. |
| F-3 | **Say which fields are optional**, in words. Do not count on an asterisk. |
| F-4 | **Mistakes beside the field**, in words that say how to fix them: "Informe um email válido." Use `.Field` for one field and `.User` for the rest. No blame, no codes. |
| F-5 | **Show every problem at once** and go to the first. Check when sending, not while typing. Remove the message as soon as the field is right. |
| F-6 | **Be forgiving.** Accept spaces, dots and dashes in phones and dates, and "19h30" as well as "19:30". The server cleans up. |
| F-7 | **The right keyboard and autofill**: `kind: "email"`, `autocomplete: "name"`. Never block pasting. |
| F-8 | **Passwords can be seen** ("Mostrar senha") and pasted, and are asked for as rarely as possible. No puzzles to log in. |
| F-9 | **Buttons say what they do**: "Enviar resposta", not "OK". While sending, the button says "Aguarde…" and cannot be pressed twice. |
| F-10 | **Choices in sight.** Up to about five options are buttons or radio buttons; use a list only for more. |
| F-11 | **Ask before deleting**, naming what goes and whether it can come back. Keep "Excluir" away from the main button. |
| F-12 | **Sensible starting values**, never a choice made on someone's behalf about privacy or email. |
| F-13 | **Dates** with `ui.moment`: type or pick, in the language of the site. |

A form that answers its `POST` with a page, instead of `c.go(…)`, needs
`data-page` so that the script leaves it alone.
