# Widget vs canvas parity (December 2026)

Canvas: "Huddle widget design review", page "All states" (83 tiles). Each tile was compared with the playground widget in the same state.

| Area | Canvas | Widget before this pass |
|---|---|---|
| Panel chrome | Header/footer on the panel surface; header padding 10/8; content padding 12; footer name 13px in text colour | White header/footer; padding 12/14 and 16; footer name 11px muted |
| View tabs | Active tab filled with accent | Active tab icon invisible (white on transparent) |
| Toolbar | Search, filter and page buttons all boxed 36px; filter stays visible while searching | Search unboxed; filter hidden while searching |
| List heading | "This page" with the count inline, muted | Count pushed to the right edge |
| Thread cards | 1px light border, radius 10, padding 10/12; 13px titles; mention chips in excerpts | 3px accent bar, 12px titles, plain "@name" text |
| Search | Magnifier inside, × clear; muted "N matches"; highlighted matches; page path per card | Results notice plus "Results for" header and Clear search link |
| Notices | Icon plus info, warning or error colouring | Plain tinted paragraph |
| Composer card | 272px, radius 16, 14px text; error notice with icon inside the card; spinner on send while saving; flow step tag above text | Narrower, 13px text, error outside |
| Mentions | Avatar rows; status line at the bottom | Plain names; status at the top |
| Journey list | "Opened /path", "Clicked “Label”"; × removes a step | "Viewed …", "Clicked … on …", text Remove buttons |
| + menu | Items with subtitles; + not inverted while open | No subtitles; + stays inverted |
| Thread view | Status dot + title + status text; Assignee select; Start/Stop progress + Resolve/Reopen; comments with avatar, relative time, icon actions; reaction popover; delete dialog; history as its own view; reply in a composer card | Action grid (Find, Repin, Resolve, Progress, Assign), left-barred comments, inline delete confirm, labelled textarea |
| Target moved | Warning notice with Repin comment and Open original page | Always-visible Repin |
| Page-wide comment | "Whole page" tag above a composer card in the panel | Labelled textarea |
| Flows | "Start flow from this page" opens naming with Cancel; flow cards with icon, steps, owner, status dot; detail with numbered steps, Start walkthrough, Record more steps | Always-open name field; compact cards; button grid |
| Transfer | Underlined Export/Import tabs; Download JSON, Copy Markdown, Download Markdown; "Choose what to include" disclosure; simple Choose file | Segmented tabs, format cards, step indicator, destination box |
| First visit | Full-height panel | Compact panel |
| Dock | Siblings dim while one control is hovered | Only the hovered control changes |

All rows above were brought to the canvas in this pass, except where listed below. The playground was re-screenshotted for list, composer, thread, flows, transfer and dock states and compared tile by tile.

## Deviations

Kept so features stay reachable:
- Find on page and Repin comment are icons in the thread title row. The canvas shows Repin only when the target moved, which would lose repinning a healthy or page-wide comment.
- Step reorder uses small up/down icons; Flow discussion stays as a quiet button; Thread history opens from a quiet link under the reply box. Its entries still expand to the raw record.
- Export keeps an Environments group and a Resolved only option inside "Choose what to include". Import keeps a one-line "Imports into workspace · environment" note.
- The Filter button stays in the basic-capabilities toolbar; All pages and Show resolved work without the optional capabilities.
- The recording banner names the flow ("Recording flow “X”") instead of "Recording this flow", since it also shows in the Comments view.

Kept for the 75 KiB core budget:
- Reaction chips and the picker show the stored emoji instead of outline icons (about 0.9 KB gzip).
- @mention suggestions load as a lazy chunk (`huddle-mentions.js` beside `local-embed.js`; a code-split chunk in ESM builds), preloaded once a session exists.
- Flow-only icons (reorder, play, stop) reuse core icons turned by CSS; transfer-only icons live in the transfers chunk.
- The assignee field's chevron is drawn in CSS.

Not done: the first-visit panel keeps its compact height, and the "Flows failed to load", toast and reduced-motion tiles were not re-checked. The member search has no separate Search button; Enter searches the host directory. Mention rows show no email: identities carry only an id and a name.
