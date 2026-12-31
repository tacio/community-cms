# Layout and style

The look: white or near-black page, one main color chosen by the community, thin
lines between items, Atkinson Hyperlegible Next (made for low vision). All
of it is in `public/style.css`, without a framework.

## Size and space

| ID | Rule |
|---|---|
| L-1 | **Everything in `rem`.** The normal size is 17 px; A+ is 20 and A++ is 24, times what the browser is set to. Never fix a text size in `px`. |
| L-2 | **`@container`, not `@media`, for widths.** The body is a container, so at A++ a small computer screen gets the phone layout. |
| L-3 | **Running text at least the normal size.** Dates and help 0.9375rem. Nothing under 0.8rem. |
| L-4 | **Targets at least 44 × 44 px**, with 8 px or more between neighbours. A link inside a sentence is the exception; one that stands alone is not. WCAG asks for 24; we ask for more. |
| L-5 | **No sideways scrolling** at 320 px with A++. Tables scroll inside their own box. |
| L-6 | **Lines up to about 75 characters** (`.narrow`), left-aligned, never justified. |

## Navigation

| ID | Rule |
|---|---|
| N-1 | **Icons always with a word** in sight (`tool` in `src/core/ui.blood`). An icon is `aria-hidden`; the word does the work. |
| N-2 | **On a phone**, the bar has at most five items: Menu, Buscar, Notificações, Conta, Ajuda. Its words stop growing at the size where five still fit. New sections go in the menu. |
| N-3 | **Menu open on wide screens.** Never a "hamburger" where there is room for words. |
| N-4 | **Say where you are**: `aria-current` in the menu, one `h1`, and links back that name the place ("Fórum"), not "Voltar". |
| N-5 | **Links look like links**: underlined, not only colored. |

## Color and motion

| ID | Rule |
|---|---|
| C-1 | **Only the variables** (`--text`, `--muted`, `--bad`…). They cover light and dark. The main color is the community's: use `--on-accent` on top of it and `--link` for links. |
| C-2 | **Contrast** 4.5:1 for text, 3:1 for borders of fields and icons. For body text aim at 7:1. |
| C-3 | **Never color alone.** A state is a word in a badge; a mistake has a message and a bar. |
| C-4 | **Focus always visible** (`:focus-visible` is set for everything; never remove it). |
| C-5 | **No movement** that carries meaning or starts by itself. |

Contrast of the variables, measured against the page and the raised panel:

| | Light page | Light panel | Dark page | Dark panel |
|---|---|---|---|---|
| `--text` | 17.1 | 15.7 | 15.0 | 13.5 |
| `--muted` | 6.4 | 5.8 | 7.9 | 7.1 |
| `--good` | 6.5 | 5.9 | 10.3 | 9.3 |
| `--warn` | 6.8 | 6.2 | 10.5 | 9.5 |
| `--bad` | 6.5 | 6.0 | 9.0 | 8.1 |
