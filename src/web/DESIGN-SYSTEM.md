# CreatorPantry visual system

## Direction

CreatorPantry is a focused production workspace for food bloggers and content creators—not a recipe index. Its audience writes for the web, so the product should feel like the kind of food blog they run, with a working tool underneath: an editorial voice where they read, productivity-tool density where they work. Fredoka gives every heading the same friendly, rounded display voice as the wordmark, set large and confident the way a food blog sets its headlines; DM Sans keeps controls, labels and data highly legible. The surfaces are paper and warm ink — an off-white page, white sheets with hairline edges, layered soft shadows — and the [logo](public/images/logo.png) and the food photography bring the colour, never flattened into a muted corporate palette. In the dark theme the paper becomes charcoal — neutral greys from a `#202020` page, never tinted — so on a dark page too the only colour is the accents' and the photographs'. Evergreen (drawn from the mixing bowl in the mark) is the action color. Pink, orange, purple, and blue—each saturated enough to read as fresh tomato, carrot, eggplant, and blueberry rather than a desaturated tint—distinguish tools and states without competing with primary actions.

## Layers

1. Primitive tokens define scale: spacing, type, radii, motion (including the entrance, `--cp-duration-enter`, `--cp-enter-distance`, `--cp-enter-stagger`, the loading bar's and a skeleton's sweep, `--cp-duration-sweep`, and a busy button's spinner, `--cp-duration-spinner`), z-index (`--cp-z-topbar` < `--cp-z-sidebar` < `--cp-z-overlay` < `--cp-z-modal`), and the page frame (`--cp-page-gutter`; `--cp-page-width-reading`, `-standard`, `-wide`) — see "Composing a page" — the drawer's two widths (`--cp-drawer-width`, `--cp-drawer-width-wide`), and a sheet's inside edge (`--cp-card-padding`, `--cp-space-6`, `--cp-space-4` at `40rem` and narrower) — see "On a phone".
2. Semantic theme tokens define intent: background, surface, text, border, primary, status, `--cp-ink-on-accent` (readable text/icon color for any solid accent background), `--cp-scrim` (modal backdrop), `--cp-ink-on-scrim` (text set over a photograph under the scrim), `--cp-border-control` and `--cp-field-bg` (a control's edge and a field's fill; the edge — of a field, a select, a checkbox's box, a radio's mark, a secondary button — holds 3:1 against the fill and every surface, WCAG 1.4.11, and specs check it as a token and as each control paints it), `--cp-card-edge` (the edge of a sheet — card, dialog, lightbox — a hairline in light and a stronger line in dark, where the sheet's fill barely stands off the page), `--cp-focus` (the focus ring — opaque, and held at 3:1 against every surface it is drawn over by the same rule and its own specs; see "The focus ring"), three shadows (`-sm` resting, `-md` lifted on hover, `-lg` floating), each accent as text (`--cp-pink-text`, `--cp-orange-text`, `--cp-purple-text`, `--cp-blue-text`, beside `--cp-primary-text`), and a tool's tone (`--cp-tone`, `--cp-tone-soft`, `--cp-tone-text`, `--cp-tone-on`, selected by `data-cp-tone`; see "Warmth inside the app"), and a skeleton's resting shape and the band of shine that sweeps across it (`--cp-skeleton-base`, `--cp-skeleton-shine`), seen on the page and a sheet but held to no text ratio, since a skeleton is decorative.
3. Angular primitives implement interaction and accessibility. A new one — and a new feature component — keeps its template and styles in their own files beside its class (`name.component.html` and `name.component.css`, through `templateUrl` and `styleUrl`), as `cp-field`, `cp-spinner` and `cp-loading-bar` do. A spec's test host may stay inline, and the older parts whose templates are inline are not moved for this alone.
4. Feature compositions combine primitives for recipe editing, AI writing, image production, planning, and analytics.

## Theme contract

Set `data-cp-theme="light|dark"` on `<html>`. `CpThemeService` manages this attribute, respects system preference, and persists the user's explicit choice. Never create separate component markup for dark mode.

Print is always light. Browsers leave backgrounds off a printed page, so `themes.scss` puts a dark theme back on the light palette under `@media print`; a feature never needs to know which theme it was printed from. The shell hides its sidebar, top bar and page title on paper, and `styles.scss` sets the sheet margins with `@page`. A feature that prints lays out only its own content: sizes in points, outlines rather than fills, `break-inside: avoid` on anything that must not split across sheets, and a `screen-only` class on its own controls. `RecipeKitchenViewComponent` is the reference, and `PrintService` opens the dialog.

## Content hierarchy

- Display rounded sans (Fredoka): page titles, card and section headings, editorial quotes. Weight 500, untracked (`--cp-tracking-display`).
- Sans semibold: controls, labels, item titles, metrics. A button's label is `--cp-font-size-control`.
- Muted sans: metadata and supporting copy.
- Uppercase micro-label, tracked at `--cp-tracking-kicker`: a category line, as a blog sets one over a headline. The breadcrumb (`cpBackLink`) and the sidebar's group labels are the two places it appears; it is not for emphasis.
- The page title is one size on every page: `--cp-font-size-title` (fluid, about 2.1rem on a phone to 2.9rem on a wide screen), Fredoka at weight 500. It is the `h1` `CpPageHeadComponent` prints, over a hairline that closes the head off from the page, and a card heading on the same page sits a step below it at `--cp-font-size-xl`.
- A public page's one headline — the landing hero's `h1` — is the exception, and the only one: `--cp-font-size-display` (40px on a phone to 76px on a wide screen) at `--cp-leading-display`, Fredoka at weight 600, still untracked. It never appears inside the app shell. One phrase in it may carry a hand-drawn underline in a fruit accent; the underline is decoration and the sentence reads the same without it.
- **A public page reads at one size.** Every piece of body copy on the landing page — a card's paragraph, a
  section's intro, a bullet, the proof note under the CTAs, the footer's links — is `--cp-font-size-lg`, the size
  of the hero's lede. A marketing page is skimmed, and a section that shrinks its text to fit more in reads as
  busy and is harder to read, so nothing on it steps down to `--cp-font-size-sm`, `-md` or `-xs`. Headings step
  up from that body size, not down to meet it: a section heading is `--cp-font-size-title`, and a card, step or
  panel heading `--cp-font-size-xl`. A figure the page is built around — a price — may be larger still. What is
  exempt is anything that is not body copy: a control keeps the control scale (a button's label, a tab), and so
  does a one-word status in a `cp-badge`. A badge carrying a whole sentence is body copy and takes the body
  size. This is the public page only; inside the shell the scale above applies.

- **A public page stays paper, and its sections are told apart by a hairline.** A long marketing page read by
  scrolling needs its sections separated, and the way to do that here is a 1px `--cp-border` rule between them,
  not a colour behind them. Colour-blocked bands in the soft fruit tokens were built and taken out again: the
  logo and the food photography are what carry colour on this page, and a tinted section competed with both and
  read as pastel. So every section sits on `--cp-bg`, cards stay `--cp-surface`, and the rule between sections
  is drawn by the page, once, rather than by each section. A section that renders nothing draws no rule — the
  catalogue sections render no content at all where a deployment publishes no plans, and an empty host with a
  top border is a stray line across the page.
  If a band is ever reconsidered, the measurement that went with it is worth keeping: against all four soft
  tokens in both themes, `--cp-text` clears 11.08:1 and `--cp-text-muted` 5.57:1, while `--cp-text-faint` falls
  to 3.37–4.10:1 on every dark tint and fails AA.

A public page's data sections answer to the same states as any other, with one deliberate exception, written
down here so it reads as a decision rather than an omission: **the pricing section renders nothing at all when
the catalogue is empty.** A deployment that publishes no plans and a gateway that cannot be reached are the
same thing to a visitor — there is no pricing to show — and a marketing page that showed a visitor an error
about a catalogue would be telling them something they can neither use nor act on. The failure is the
operator's to see, not the reader's.

## Composing a page

### The frame

Every signed-in page sits in one frame, and the app shell owns it. `AppShellComponent` wraps its router outlet in a single `.page-frame`, so every page — its title included — starts from the same left edge and none decides its own.

- **The gutter is the shell's.** The frame pads itself with `--cp-page-gutter` on both sides and at the bottom: `--cp-space-8`, dropping to `--cp-space-4` at `40rem` and narrower. A routed page does not set `padding` on its `:host`. One that does puts a second gutter inside the first.
- **The width is the shell's, in three steps.** `--cp-page-width-reading` (`52rem`) for a page that is one column of prose or one short form; `--cp-page-width-standard` (`80rem`), which is what a page gets by saying nothing; `--cp-page-width-wide` (`90rem`) for a page that lays tools or columns side by side — the recipe editor, the kitchen view, the concept studio and Image Studio. The widths include the gutter. A routed page does not set `max-width` on its `:host`; a measure inside the page (`--cp-measure-field`, `--cp-measure-prose`) is still the page's own.
- **A route picks its width beside its title.** `data: { title: 'Edit recipe', pageWidth: 'wide' }`. The shell reads `pageWidth` from the deepest matched route that names one and ignores a value that is not one of the three steps. There is no fourth step and no per-page number: a page that seems to need one needs a different layout inside the frame.
- **The frame is left-aligned.** A page keeps its edge against the sidebar at every window width; it is not centred in whatever is left over.
- **A page may still be a container.** `container:` on a `:host` is the page measuring the space the frame gave it, and it stays. The editor, the kitchen view and the concept studio size themselves that way.
- **On paper the frame is nothing.** Under `@media print` it gives up its padding and its width, as `<main>` gives up its own offsets, so a feature's print rules lay out the content and nothing else.

`scripts/check-page-contract.mjs` runs first in `npm test`. Its `frame` rule follows every route the shell mounts to its component's stylesheet and fails when a `:host` rule sets `padding`, `margin`, `width` or `max-width`. Sign-in, sign-up and confirm-email sit outside the shell and are not in the frame; the public pages have a frame of their own ("The public page"). The rest of what it holds a page to is under "What the build checks".

### The head stays, the page body scrolls

A page is two parts: its `cp-page-head`, and everything under it inside one `cp-page-body`. On a screen at least
`901px` wide and `40rem` tall the head stays where it is and the body scrolls in the space left, with its scrollbar
at the window's edge. On a smaller or shorter screen, at 200% zoom and on paper, the page scrolls as a whole, so a
tall head never leaves a slot too small to read in.

- **A page shown inside another has no scroll box.** Where the head is left out because a step or a drawer hosts the
  page, the body takes `[scrolls]="false"` on the same condition and takes no part in the layout.
- **It is a block, unless `stacked`.** A page whose `:host` spaces its parts with a grid gap marks the body
  `stacked`, which takes that gap.
- **Inside the box the top bar is not there.** `--cp-topbar-height` is nothing within it, so a sticky part and a
  `scroll-margin-top` measured from the token are right without a change. A value worked out from it on `:host` is
  declared on `cp-page-body` as well.
- **A page with drag lists marks the body `cdkScrollable`**, so a drag near its edge scrolls it.

### On a phone

A phone is not the main way CreatorPantry is used, but everything a creator does at a desk must still be possible
on one. The app adapts at two lines, and nothing else needs a phone layout of its own.

- **At `900px` and narrower the sidebar is a menu.** The shell's `SHELL_COMPACT_QUERY` and its stylesheet share
  that line. The menu slides in over the page behind a scrim, and while it is open the bar and the page are
  `inert` and the page does not scroll. Choosing a section closes it (the page already showing included) and
  focus goes to the page. Its close button, a tap on the scrim and Escape also close it, and focus then goes
  back to the menu button. A closed menu is `visibility: hidden`, so its links are not in the Tab order. Its
  links are 44px tall. Widening the window past the line closes it.
- **The bar holds only the menu, "+" and the theme there.** The account — name, the AI allowance and Sign out —
  moves to the foot of the menu. An allowance pill that needs attention stays in the bar.
- **At `40rem` and narrower the frame tightens.** The gutter drops to `--cp-space-4`, the bar to `3.5rem`
  (`--cp-topbar-height`, which every sticky offset already reads), the frame's top to `--cp-space-5`, and a
  sheet's inside edge (`--cp-card-padding`, read by `cp-card`, `cp-topic-card` and `cp-dialog`) to
  `--cp-space-4`. Cards nest in flows and forms, and the wider edge was being paid twice. A dialog keeps a
  `--cp-space-3` margin and is held to the dynamic viewport height, and a toast spans the screen less a margin.
- **A page does not add phone rules of its own** for the gutter, the bar or a card's padding. A page that does
  not fit a phone usually has a row that should wrap, or a fixed width that should be a measure. Check it at
  393px wide for sideways scrolling before reaching for a media query.

### The public page

The landing page (`''` and `/pricing`) and the legal documents (`/privacy`, `/terms`, `/acceptable-use`) are read
by people who have not signed in, so there is no shell around them to own a gutter, a width or a heading. A
public page is not a fourth shape of signed-in page; it is the one shape outside the app, and it divides the
work like this.

**What a public page draws itself:**

- **The hero.** The landing page's first screen is its own: the one `h1` at `--cp-font-size-display`, the lede,
  the CTAs and the collage, sized however the composition needs. It is the only part of a public page that may
  size its own parts with literal lengths (the lede's measure, the collage's box, the logo).
- **Its sections.** Each section is a component under `features/landing/`, with its own `h2` at
  `--cp-font-size-title`, its own intro and its own layout inside. The page draws the hairline between
  sections once (`landing.component.css`), and a section that rendered nothing draws none.
- **Its gutter and widths — but only from the public tokens.** With no shell, each section frames itself, and
  every frame comes from the same five tokens in `tokens.scss`: `--cp-public-gutter` at the sides,
  `--cp-public-section-space` above and below, and one of three widths — `--cp-public-width-narrow` (one
  centred column: trust, the final CTA), `--cp-public-width` (a section) and `--cp-public-width-wide` (the hero,
  whose copy sits beside its collage). A document read as prose, the FAQ or a legal page, frames itself at
  `--cp-measure-prose` instead, and an intro inside a section is held to the same measure. The widths include
  the gutter. A section's `:host` sets no padding, margin or width: the hairline is drawn against the host.
- **One headline per page.** The landing hero's `h1`, or the legal document's title. Every section starts at
  `h2`.

**What a public page takes from the library**, exactly as a signed-in page does: every button is `cpButton`
(on a `<button>` or an `<a>`); a surface is `cp-card`; a short status is `cp-badge`; a list of cards is
`ul[cpCardGrid]`; a field is `cp-field`; a choice is `cp-choice-group`; tabs are `cp-tabs`; colour, type,
space, radius, shadow and motion are tokens. Every part rule in "What the build checks" applies to the public
pages unchanged, so a public section that calls something `.board` or `.steps` is renamed for what it is —
the credit menu is `.menu`, how-it-works is `.sequence`.

The typography and colour rules for a public page are under "Content hierarchy": one body size, paper, and a
hairline between sections.

### The page head

A page has one `h1`, and `CpPageHeadComponent` prints it; the shell prints none. From the top: the breadcrumb, the title, badges, a lede only where it carries live information (the date, the week) or the record’s own words (a recipe’s description), and the one primary action. Any of the four around the title may be absent, and an absent one takes no room.

- **The breadcrumb is one link, to the page this one sits under**, drawn with `cpBackLink` on the page's own `<a>` in the head's breadcrumb slot. The rule, which replaced twelve wordings:
  - A page has a breadcrumb only if it sits under another page. Brand settings, Workspace settings and the AI allowance page sit under nothing and have none.
  - It is one link, to the parent in the route tree — not to wherever the creator happened to come from, which a link cannot know.
  - Its text is the parent's route `title`, exactly: "DAM", "Prompt Library", "Brand library", "Brand settings", "Guide history", "Workspace settings". Never "Back to…", and no typed arrow: `cpBackLink` draws one and hides it from a screen reader.
  - It is there in every state. A page that could not find its record still knows what it sits under, so not-found and failed-to-load keep the link and need no "Back to the library" button of their own.
  - Where the page it sits under is itself the record that could not be found — the kitchen view of a recipe that is gone — the link goes one further up, to the nearest page that exists.
- **The title is the route's name, or the record's.** A page about one record prints that record's own title; every other page prints its route's `title` through `injectRouteTitle()`, so the tab and the page cannot disagree. A page whose state changes what it is — not found, removed — changes the head's `heading` rather than printing a second heading somewhere else.
- **Focus goes to the title when the page replaces what was being acted on.** `focusHeading()`; the ring shows on `:focus`, because script focus after a pointer click is not keyboard focus to a browser.
- **On paper a head is its words.** Under `@media print` the head leaves off the record's picture and the tool's tile and gives the title back the full width, so a page that prints — the kitchen view — prints as it did before either existed.
- **A page head carries `--cp-space-6` beneath it.** A page laid out as a grid, whose gap is already that space, zeroes the margin.

### A grid of cards

A library is a list, and `CpCardGridComponent` lays that list out: `cpCardGrid` on the page's own `<ul>`, one `<li>` per card. It fits as many columns as the frame allows and drops to one at a narrow width or high zoom, because the floor is `min(16rem, 100%)` and never wider than its container. It fills rather than fits, so a library with two things in it shows two card-sized cards. Raise `minColumn` for cards that need more room to be read; do not set a column count.

`flow="masonry"` lets each card keep its own height. A grid's rows are as tall as the tallest card in them,
which is right for a library of like things — a row of pictures, a row of figures — and wrong for a set of
topics that are each as long as they need to be, where it strands a short card in a gap. Masonry lays the same
list out in as many columns as fit and lets each card end where it ends. It is columns, so the eye reads down
one before it reads across, while the DOM order — which the Tab key and a screen reader follow — is unchanged.
Use it where the cards are independent of one another and their order is a ranking rather than a sequence read
in turn: the dashboard's topics, and the Workflows hub's goals — a catalogue of things to start, where one card
carrying a notice would otherwise stretch its whole row. A library of cards stays a grid, because a creator
scanning a shelf of pictures reads along the rows.

### A board: a library in columns

Some libraries are sorted before they are listed: every thing in them is in exactly one of a few named, ordered states, and the page is about moving things between those. That is still a library — the same head, the same toolbar, the same list shell — whose list is laid out by `[cpBoard]` instead of `ul[cpCardGrid]`. It is not a fourth shape.

- **`[cpBoard]`** goes on the page's own element and sets its `cp-board-column` children side by side in the order they are written. Columns that do not fit move below, four across to two by two to one, so the page never scrolls sideways; `minColumn` (default `15rem`) widens the floor. A route that holds a board asks for `pageWidth: 'wide'`.
- **`cp-board-column`** is a region named by its `heading`. `count` is the number of things in the column including any not yet loaded, shown as a figure and read with `countLabel`'s noun ("3 cards"). The default slot takes the feature's own `<ul>`, one `<li>` per card; `[cpBoardColumnFooter]` takes "Load more". `busy` sets `aria-busy` while the column is read or changed.
- **The card in a column** is a `cp-card` holding an `article`: the title as the link at the heading level below the column's, state as `cp-status-pill` then kind as `cp-badge`, measured and dated values as `dl[cpFacts]` with `layout="inline"`, and its actions last in `.cp-actions`. A card whose state _is_ the column it sits in — My Week's, where Waiting is the column and not a property of the card — carries no pill for it; a pill that repeats the heading above it is noise. It is not a `cp-media-card`, whose picture panel is for a library shown by its pictures.
- **Moving is the feature's, and has two paths.** A pointer drag, with whatever the feature uses for it, and a control on every card that does the same thing from the keyboard: it names the column and the place. The second is the complete path and the first is a shortcut for it; a move that can only be dragged is a defect (SC 2.5.7). Every move is announced in a polite live region, in words: what moved, where to, and whether it was kept.
- **A line in a form moves the same two ways, on one handle.** An ingredient line or a method step is moved by a `⠿` handle at the start of its line (a ghost `cpButton`, `cdkDragHandle`): dragged by the pointer, or, while it has focus, moved by Up and Down one place and by Home and End to the top or the bottom of its group. Up from the top of a group goes to the end of the one above, and Down from the bottom to the start of the one below, as a drag between groups does. The handle is named for the line it moves ("Move step 2"), described once for every handle by a visually hidden sentence saying how, and keeps focus as its line moves; each move is said in the editor's polite live region, and a key at either end says "Already at the top." No up and down buttons beside it. `RecipeIngredientEditorComponent` and `RecipeInstructionsSectionComponent` are the references.
- **A column that is empty says why,** in a sentence the feature projects: nothing here yet, or nothing matches the filters. The heading and a count of zero stay.
- **Loading is the board arriving.** The page projects `[cpListShellLoading]` into its list shell: the same `[cpBoard]` with every column under its real name, no count (no number is claimed before the server gives one), and a few skeleton cards in each — uneven, so it reads as work in columns rather than a table. Each is a `cp-card` holding `cp-skeleton` lines. The shell hides the projection from a screen reader (the page may mark it too); it says "Loading…" once and keeps the body busy, and the columns are named to a screen reader when they are real. A board with more than one view draws the view it is in, and a column named after something the server decides is named without it: My Week's Days view loads as Monday to Sunday, not dated, and compact's This week holds a skeleton row per day.
- **An empty board is drawn; an empty column is a quiet line.** The first use is `cp-empty-state` with the `board` drawing and the first action (My Week's, a week of tasks, is `calendar`), and a filter that matches nothing is the compact `search` one. A column with nothing in it keeps its heading, its count of zero and its list to drop onto, with one muted sentence saying why — "Nothing here yet.", or that nothing here matches the filters — never an empty state of its own. A named part of a column, such as one of My Week's days, does the same, and says it once: the line, with no totals line above it that says the same thing again.
- **No card is featured.** Every card on a board is one of many in its column, so none takes `featured`; the one featured card a page may have belongs on a page of topics, not in a column.
- **The order and the rules are the server's.** A board shows the order it was given and asks for a move; it does not decide which moves are allowed or where a card ends up. When the answer is "no" the card goes back and the page says so.

`ContentBoardComponent` is the reference.

### A card for one thing in a library

`CpMediaCardComponent` is one thing shown by its picture. The picture is the feature's own component, projected, because the feature authorises and loads it; where there is none a drawn panel holds the same 4:3 shape, so a row of cards stays even. Hovering or focusing the title leans the picture in a little inside its rounded frame — the card answers its link — and under reduced motion it stays still. The whole card presses the title’s link and lifts under the pointer (`cp-card`’s `interactive` look, still under reduced motion), with `[cpMediaCardActions]` above it and pressed as themselves. The title is still the only link: one link named by the title is what a screen reader should find. Facts go inline under the badges, and an action that does not open the thing goes last.

What goes in each slot is the same on every library, so a creator who has read one card can read them all:

- **Picture** — the thing itself, when the list response carries one and the feature can load it by id. Where there is none the card takes the panel (AU.2.6): a faint gingham on `--cp-tone-panel` with the kind's `cp-illustration` at 5rem in `--cp-tone-panel-ink` — the tool's tint and colour on a toned page, the neutral subtle surface and muted ink on an untoned one, never the action colour. Name the drawing with `illustration` (`picture`, `recipe`, `prompt`, `brand`, or any other in the set). The four glyphs a library passed before the set existed still work and draw theirs — `▣` a picture, `⌘` a recipe, `❝` a prompt, `◆` a brand example — and any other glyph shows as text; a library moves from its glyph to the name when its own empty state is drawn. The panel is decoration, hidden from a screen reader. A card never borrows a picture from something related to stand in for its own. A picture still on its way shows the panel too (AU.6.1): the feature marks its projected element `data-cp-picture-pending` until the bytes are in hand, and the card keeps that element laid out but unseen under the panel — a loader watching for the card to near the screen needs a box to watch — so a library of pictures arriving reads as designed panels rather than grey boxes. The card announces nothing per picture; the list loading around it already has, so DAM's thumbnail takes `[announce]="false"` on a card and says "Loading this picture…" only where a picture stands alone. A picture that cannot be shown is a fault, said on the card with a notice, and is never hidden under the panel.
- **Title** — the thing's own name, as the link to its page. Nothing else on the card is a link to that page.
- **Description** — the creator's own words about it, or the start of it: a recipe's description, the opening of a prompt. One run of plain text; line breaks are kept where the whole thing is shown, not here. End it with an ellipsis only when the text really is cut. A thing with no words of its own has no description, not a placeholder.
- **Badges** — what state it is in, then what kind of thing it is. State is a `cp-status-pill`, because a state has a tone and a glyph (Draft, Approved, "Ingredients need review", "Text ready"); kind is a `cp-badge` (channel, document type, source). State comes first. What a model made takes `cp-generated-label` in the badges slot in place of a kind badge ("Made by AI" for a picture), never a purple badge of the page's own; Pictures does this, on the card and in the picture page's head. A fact with a number or a date in it is not a badge.
- **Facts** — what is measured or dated: file and size, version, tags, when it was updated. `dl[cpFacts]` with `layout="inline"`, a handful at most, and a fact with nothing to say is left out rather than shown empty. Tags are one fact, comma-separated.
- **Actions** — `[cpMediaCardActions]`, for the rare thing that can be done from the list without opening the card: the Prompt Library's Preview. Small, secondary, and named for its card (`aria-label="Preview Chili hero"`) since every card has one. Editing, deleting and anything that needs the whole record belong on the thing's own page.

### Choosing between options

`CpOptionCardComponent` is one choice among several that the creator compares before picking one — a studio's
concepts, a post's variants (AU.3.2, APP-007). The cards sit in `ul[cpCardGrid]` (raise `minColumn` to about
`18rem`) and are read across, not down:

- **The name**, in a real heading at `headingLevel`; the card is an `article` named by it.
- **Up to three key facts as tags**, which the feature picks for comparing ("Time · 30 min", "Skill ·
  Weeknight"). Each is a term-and-value pair, so it is read as one. A fourth fact or more moves into the disclosure
  rather than being dropped: nothing on an option is cut without a way to read it.
- **One sentence** about it, then whatever must always be seen — a caution about this option goes in the default
  slot and is never put behind the disclosure.
- **The rest on request**, in a native `<details>` (`[cpOptionCardDetail]`, its summary `detailLabel` named with the
  option's name too): the
  assumptions, the full ingredient list. A list of sentences is a list there, not a comma-joined line.
- **One button** that says what choosing does (`chooseLabel`, "Choose this concept"), named with the option's
  name as well so a grid of them never offers three identical buttons. It emits `chosen`; what happens is the
  feature's.

The chosen card says so three ways: a 2px edge in the action colour (`--cp-primary-text`, a picked choice tile's
edge colour), a ✓, and "Chosen" beside the name. Its button then reads "Chosen" at full strength — not faded like an
unavailable button — stays focusable with `aria-disabled`, and does nothing, so focus is not moved at the moment
the creator acted; the feature says what happens next in its own place. Which card is chosen is the feature's
state, one at a time. It takes no tone: selection is a state, not the tool.

**An option card or a choice group.** If picking it is a value a Save submits, it is a field, and a field's tiles
are `CpChoiceGroupComponent`: short options, arrow keys between them, its label and error owned by the
`cp-field` or `cp-form-section` around it. If picking it is an action that happens now — start a draft from this
concept, take this variant — it is an option card. An option card is never a form control: it has no value, no
radio and no arrow keys between cards.

### A card for one topic on a detail page

`CpTopicCardComponent` is a `cp-card` with a heading that names its region, a body held to `--cp-measure-prose`, and its actions underneath. The heading can take focus by script and is never a tab stop (`focusHeading()`), for a card that has just replaced the one the creator was working in. Its ring shows only on `:focus-visible`: a flow moves focus there on every step, and after a click on Continue a ring round the step's title reads as something selected; a screen reader still starts there, and a keyboard still shows where it is. A card stretches to the frame; a paragraph that did too would be unreadable, so the measure is the default and `wide` is the exception, for a table or a preview. A table wider than a phone scrolls inside its own focusable `role="region"`, and that region is `position: relative`: a column header hidden for sight (`.cp-sr-only`) is absolutely positioned, and in a region nobody positioned it escapes the scroll and widens the page — AU.0's picture page was 550px at a 375px viewport for exactly this. `cp-list-shell`'s own region does the same. Its heading is a step below the page title, at `--cp-font-size-xl`.

### Facts

Term-and-value pairs are a `<dl>` with `cpFacts`, one `<div cpFact label="…">` per pair. `stacked` on a page about the thing, where a value may run to a paragraph; `inline` on a card, where there are a few short ones; `across` for a strip of a few short figures a page is read by first — a recipe's yield and times under its head — each a small term over a bold value, side by side and wrapping; `aligned` for a few facts read down as a column — the terms share one column and every value starts at the same edge, so badges and words line up whatever the length of the term beside them (the brand card on a guided step). A value that is the creator's own words takes `prose` and keeps its line breaks.

### Search and filters in a toolbar

A search in a toolbar's search slot has a line to itself and is up to `32rem` long, with the filters and the sort on the line below. A library's toolbar holds `cp-search-field` around the page's own search input and `cp-select-field` around a `cp-combobox`. Their labels are announced and not shown: the placeholder, the chosen answer and the toolbar's place on the page already say what each is, and four visible labels above a row of four small controls is noise. That is a property of a toolbar, not a licence — a field in a form still shows its label through `CpFieldComponent`. The one exception in a form is a field its place already names: a recipe's method step, whose number stands in a gutter beside it, takes `labelHidden`, so "Step 3" is still its accessible name and its error and required state are wired as for any field. The control itself is drawn the same in both places — edge, fill and focus ring come from one library sheet, `native-control.scss`, that `cp-field` and both toolbar fields load — so only the size differs: 40px in a toolbar, a form field's own height in a form.

### The steps of a flow

`CpStepperComponent` lists a flow's steps in order and says where the creator is. Each row is the step's name with its state under it in a word — "Not started", "You are here", "Done", "Skipped" — beside a glyph (○ ● ✓ ↷), and the current row is bordered, filled and carries `aria-current="step"`. The word is what a screen reader hears; the glyph is hidden from it. A step the flow marks `selectable` is a button named “Go to” the step, emitting `stepSelected` with its id; the current step never is, and the stepper moves nothing itself. The border, the fill and the done glyph are the tool's tone, so a toned flow's steps take its colour; the flow's own `cp-progress` matches with `tone="tool"`, which a meter that is not the flow's progress never takes.

It is a read-out. A row is not a link and takes no click: a flow moves by its own Back and Continue, which know what has to be saved and what the step still needs, and a stepper that let the creator jump would have to know that too. Use it for a flow whose steps are taken in order. Do not use it as tabs, as page navigation, or as a progress bar — `cp-progress` is the bar, and the two sit together. The consumer owns the `<nav>` it sits in and whether it folds away when the page is narrow.

### Telling the creator what is wrong

A form says what is wrong in two places, and they are one stream of messages: the field's own line, and an optional summary that gathers them. `FormValidator` (`src/app/core/forms/`) is where they come from, and it is why a message is the same sentence in both.

**One issue shape.** A `FormIssue` is `{ path, severity, code, message, source }`. `path` is the server's own key (`title`, `ingredientGroups[0].ingredients[2].quantity`), so a refused save lands on the field it names with no translation table. A client rule and a server refusal produce the same shape, and a field never asks which it was.

**Three severities, one of which blocks.** An `error` stops a save; a `warning` and an `info` never do. A warning says something the creator may want to know — a total that disagrees with its parts, an unusually large batch — and leaves the decision to them. Only a _client_ error blocks: the server stays the authority, so a client rule that passes proves nothing and a refusal is shown whatever the client thought. Rules are conveniences that answer sooner or say something the server does not; do not mirror a server validator into them, since two copies of a rule drift.

**When a message shows.** A warning shows as soon as it is true, because live help is its whole point. A client error shows after the creator tries to save or leaves that field, so a blank form is not shouted at before anyone has typed. A server error shows until the creator changes that field.

**The parts.**

- `CpFieldComponent` takes `error` and `warning`. An error is a disc and `role="alert"`, marks the control `aria-invalid`, and is described to it; a warning is a triangle, is announced as "Heads up:", is described to the control, and never marks it invalid. The two differ in shape and not only in hue, and neither relies on colour alone.
- `CpFormSectionComponent`'s `problem` is still the server's word about a whole part. A part that is one item of an ordered list — an outline's sections — carries its move-up, move-down and remove buttons (`cp-icon` `arrow-up` / `arrow-down` / `trash`, each named for the item) beside its heading, in the `cpFormSectionActions` slot, so each item is one block rather than a block with a row of buttons under it.
- `CpValidationSummaryComponent` gathers the visible issues as a plain bulleted list with no heading: errors first, then advice, which says so in a word and is not announced, so a form with only advice still reads as one that can be saved. Each line is a button, and the form — which alone knows where its fields are — selects the tab, scrolls and focuses. A form that has just refused a save either calls `focus()` on the summary or, as the recipe editor does, reveals the first field itself; a form whose save banner is already a live region sets `announce` to false so one refusal is not read out twice. A summary is optional: a form that already shows each message at its field and holds Save back may not need one, and drawing it above the form on a blur moves the page under the creator. The recipe editor keeps its summary switched off (`SHOW_VALIDATION_SUMMARY` in `recipe-editor.component.ts`); switched on, it lists only errors, since a warning appears and goes while the creator types and stays beside its own field. Brand settings shows one **below its Save**, which it holds back while a rule fails: a long, single-column form whose problems can be screens apart. That list names every rule holding Save back whether or not its field shows it yet — a field waits for the creator to leave it, and a disabled Save with nothing on screen to explain it is a dead end — and then whatever the server last refused. A refusal goes from the field and the list the moment the creator changes that field. Being under the button, the list grows below it rather than pushing the form down.

The summary is presentation only. Which issues exist, what each is called and what selecting one does are the form's, which is also why it takes `labelOf` rather than reading labels from anywhere.

### A chip or a dropdown

A filter in a toolbar is one of two controls, and what decides is how many answers it has and where they come from.

**A chip** (`button[cpChip]` in a `[cpChipGroup]`) is for a filter with a few fixed answers that the creator should see all at once: a recipe's status, "Mine", Active or Archived. Every answer is on screen, the ones in force are visibly on, and changing one is a single press. A chip says it is on with `aria-pressed`, a border, a fill and a heavier label, so the state is never colour alone. The group is named by its `label`, which is announced and not shown, for the same reason a toolbar field's is. Whether one chip may be on or several is the page's rule: the chip takes `pressed` and leaves `(click)` to the page.

**A dropdown** (`cp-combobox` in `cp-select-field`) is for everything else: a filter with more answers than fit in a row, answers read from the server (channels), a filter where "any" is the usual state, and every sort. A row of twelve chips is a wall, and a chip for a channel that has not loaded yet is a control that appears late.

Chips are not tabs, not a choice in a form (`CpChoiceGroupComponent`) and not a badge that can be clicked. A chip never navigates and never removes itself.

### One dropdown

Every choice from a list is `cp-combobox`: a form field (inside `cp-field`), a toolbar filter or sort (inside `cp-select-field`) and the sidebar's workspace switcher. There is no native `<select>` and no second dropdown component. A native select's open list is painted by the operating system, in the OS's colours, shape and type, so it differs between browsers and between themes and no stylesheet can change it.

Typing is the one thing that varies, and the length of the list decides it:

- **A short list** takes `[searchable]="false"`. Nothing can be typed into it, a phone opens no keyboard, a click, `Space` or `Enter` opens it, and typing a letter jumps to the next answer that starts with it.
- **A long list** — units, ingredients, recipe steps and lines, a vocabulary of cuisines — stays searchable, so typing filters it.

Both look and behave the same otherwise: the list opens on the chosen answer, marks it with a fill, a heavier label and a ✓, lies above any card, drawer or dialog, and flips upward when there is no room below. On a phone it is this list, not the system picker.

A choice the page owns binds `[selectedId]` and `(selectedIdChange)`: the box shows the answer the page passes back, so a refused change leaves the old one showing. An entry that does something rather than being a value ("+ Create workspace…") is the list's last option, and the page passes the old answer back. An answer a form needs none of ("No channel", "All channels") is an option with an empty id, not an empty box.

`cp-overflow-menu` is for the extras of a card that are optional and not its point — a brief to attach to a step, the settings of a run — behind one three-dot button in the card's top-right corner, placed by `cp-topic-card`'s `[cpTopicCardMenu]` slot. A step asks everyone the same few things and puts anything else here, so the page holds what it asks and nothing that has to be marked optional; an extra that has been used shows on the page (a brief that is attached is a line with Change and Remove), so it is never something hidden in a drawer and forgotten. Each item does something — usually opens a `cp-drawer` — rather than choosing a value, which is a dropdown's. The button is named by its `label` because three dots say nothing, and the menu returns focus to it before it says which item was picked, so a drawer the item opens gives focus back there. It draws nothing when it has no items, and a feature draws no ellipsis button or popup of its own.

### A sheet to read down

A recipe's ingredients and method are read down the page, a line at a time, so they sit on a **sheet** (`cp-sheet`): raised paper, like an index card pinned to the page. It is `--cp-surface-subtle` with a chunky 2px outline in `--cp-border-strong`, a hard un-blurred edge under it, rounded corners, a margin rule down the left and a few punched holes in it, like a page from a ring binder drawn for a picture book — warm paper in the light theme and a slightly lifted charcoal in the dark one, which stays neutral, so the same tokens carry both. A **ruled list** (`ul[cpRuledList]`, `ol[cpRuledList]`) puts a dashed rule under each row, under its last line when it wraps; a plain list gets a round dot in the tool's colour and an ordered one a numbered bubble in the tool's soft fill, both from `--cp-tone*`, so they follow the route's tone and both themes. `cp-recipe-sheet` adds the part labels (a rounded tag in the tool's colours), a highlighter stroke under a group's title and a sticky note for the recipe's notes. It is playful and no more: no torn edge, texture or handwriting, because the product is a food blog with a working tool underneath and anything further is decoration the creator reads past on every recipe. A literal notepad was considered and left out — the dark theme cannot hold warm paper, and ruled lines drawn at a fixed pitch cut through every row that wraps.

The recipe's two lists have one home in the product: `cp-recipe-sheet` (`src/app/shared/recipe-sheet/`), which the Quick Recipe review and the "Create a recipe" workflow's draft preview both use. It takes a small view model — groups of lines, each with its text, an optional note, an optional duration, an Optional badge, a unit warning and a flag for a line that still carries the model's own question — and a page maps its own draft with `ingredientSheetGroups` and `stepSheetGroups`, so what is shown is the same everywhere and a line is never rewritten. It lays the two lists side by side or stacked by its own width, not the window's. It **shows**: a page where each line is edited in place (the full draft review, the recipe editor) is a form and does not use it, and the Kitchen View, which ticks ingredients off, numbers steps through its sections and prints, keeps its own list.

### The two shapes: a library and a detail page

Most pages are one of two things, and DAM is the reference for both. Build a new one from the same parts in the same order rather than from a feature stylesheet.

**A library** lists many things of one kind (`DamLibraryComponent`):

1. `cp-page-head` — the library's name and the one primary action (add, upload, new). It is in the head and not beside the list, so a list that failed to load never takes it away.
2. `cp-toolbar` — `cp-search-field` in the search slot; in the filters slot a `[cpChipGroup]` for a filter with a few fixed answers and a `cp-select-field` for each of the rest ("A chip or a select"); the sort and "Clear filters" in the actions slot.
3. A `cp-notice` under the toolbar when a filter's own data could not be loaded, so the list is still shown.
4. `cp-list-shell` — it owns loading, error and empty; `cp-empty-state` distinguishes "nothing here yet" from "nothing matches these filters".
5. `ul[cpCardGrid]` of `cp-media-card` — the picture projected by the feature or the panel in its place, the title as the link, state and kind in the badges slot, and `dl[cpFacts]` with `layout="inline"` ("A card for one thing in a library" says what goes in each slot). Raise `minColumn` where the card's main content is text, as the Prompt Library does.
6. The pager in the list shell's pagination slot: a result summary in a polite live region and "Load more", which moves focus to the first new card's title. Pages are appended, never replaced: there is no Previous, Next or page number. A later page that fails keeps the cards and says so in a `cp-notice` beside the button; a first page that fails after cards were on screen may keep them too, with a notice that they are from a moment ago and no "Load more" until the search in force has answered.

The four libraries are the references: `DamLibraryComponent` for cards with pictures, `RecipeLibraryComponent` for chips, `BrandLibraryComponent` for chips beside selects and the kept-cards notice, and `PromptLibraryComponent` for a card action that opens a drawer. A library opens a card's own page from its title; a preview beside the grid is the exception, and where there is one it is a drawer (`PromptPreviewComponent`), never a dialog, so the grid, its filters and the creator's place in it stay in view.

**A detail page** is about one thing (`DamAssetDetailComponent`):

1. `cp-page-head` — a `cpBackLink` breadcrumb to the page it sits under, the thing's own name as the title, and its badges: state as `cp-status-pill` first, then kind as `cp-badge`, the order a card in the library gives them. One head for every state: not found and removed change the heading, they do not add a second one.
2. One fixed place for messages, directly under the head: a `cp-notice` that is always in the DOM (`quiet` until it has something to say) for what the page just did, then any problem, then what this person may not change here. A message about one card's own content — a list that could not load, a note on who may use an action — stays in that card.
3. A column of `cp-topic-card`, one per topic, each with its actions underneath: what it is, about it (`dl[cpFacts]`, stacked), where it came from, then anything tabular with `wide`. Every topic is on the page at once. Tabs are not used to file a record's topics: the Brand example page had four and now has four cards, and what was "switch to the Text tab" brings the text card into view.
4. An action sits at the bottom of the card it acts on, not in the head: "Replace file" under Versions, "Download" under what is being downloaded. The head's action slot is for a way out of the page, as Brand settings uses it.
5. The action that takes the thing away — remove, put on the shelf — is last, in a topic card of its own that says what it does before the button.
6. Editing the record happens in a drawer opened from the card it edits, and focus returns to that button ("Inline, a drawer or a dialog").

`DamAssetDetailComponent`, `PromptDetailComponent` and `BrandSourceDetailComponent` are the references.

**A settings page** is a detail page whose main topic is a form. It takes the same head and the same fixed place for messages, and then:

- **The form is one card, and stays one.** A form that one Save writes is a `cp-card` holding the legend, its `CpFormSectionComponent` sections and its Save, exactly as "The shape of a form" describes. It is not split into a topic card per section: a topic card names a region the creator reads, a form section names a part of one thing they submit, and a Save that sat under six cards would not say which of them it writes.
- **A topic card does not replace a form section.** A settings form's card is a plain `cp-card`: giving it a topic card's heading as well as its sections' would name one thing twice. The one place a topic card holds form sections is a step of a flow, where the card is named for the step and the sections are the parts of it ("The third shape: a flow").
- **Everything around the form is a topic card:** the first-use introduction above it, the link to a sibling page below it (Workspace settings' "Themed days").
- **A form's own save state stays beside its Save.** "Saved", "Unsaved changes" and a refused save are about the form, so they are announced where the creator's hands are. The fixed place under the head is for what is true of the whole page — it could not be loaded, this person may only read it, someone else changed it meanwhile.
- **The guards do not move.** A page with a `canDeactivate` guard or kept-through-errors edits has exactly the guard it had; the shape changes what is drawn, not when the creator is asked.

`BrandSettingsComponent`, `BrandGuideEditorComponent`, `WorkspaceSettingsComponent` and `ThemedDaysComponent` are the references.

**A dashboard** is a detail page about the workspace (`DashboardComponent`). It keeps that shape's head — no
back link, because it is top-level — and its one place for what is true of the whole page (when it was read,
and which day "today" is). The one difference: its topics are many and short, so its `cp-topic-card`s sit in a
`ul[cpCardGrid]` (`minColumn="22rem"`) rather than one column, two or three across on a wide screen and one on a
phone, ordered from what needs the creator now to what is worth a glance.

- **Every number is the server's.** A dashboard shows the counts its read model gives and derives none — no
  total added up in the browser — and draws no chart that does not change a decision.
- **Each topic stands alone.** A topic whose part of the read model could not be read keeps its card and says so
  inside it with a way to try again; the others are untouched. An empty topic says what empty means in its own
  words.
- **Every item opens where it can be dealt with**, by its title: a blocked recipe on its Readiness tab
  (`?area=readiness`), a test issue on Test kitchen (`?area=tests`), a post on its card, a guided workflow at its
  run (which resumes on the step it is on), a task in My Day at itself (`?task=`). An item with nowhere of its own
  to go is listed without a link.
- **A topic that is the reader's own comes first.** Most of a dashboard is the workspace — the same for every
  member — but the work _this_ person was in the middle of and what their own day holds are theirs alone, and they
  are what they came to the page for. Those topics lead, the workspace's follow, and the page says whose a topic is
  in its own words ("Carry on where you left off", "Your day") rather than leaving two members to wonder why their
  dashboards differ.

### The third shape: a flow

A flow takes the creator through a piece of work in order, keeping what they enter as they go (`ContentPipelineShellComponent`, `BrandSetupShellComponent`):

1. `cp-page-head` — the flow's name and the breadcrumb to the page it sits under. No action: a flow's actions belong to its steps.
2. A polite live region that is always in the DOM, for what a step change or a save just did.
3. Beside each other where there is room, stacked where there is not: the progress, and the step.
   - **The progress** is the flow's own `cp-progress` (`tone="tool"`) over a `cp-stepper` in the flow's own `<nav>`. The stepper says where the creator is. In a workflow run it is also a way to move: a step behind the one on screen, or one ahead that the run has already reached, is a button (`selectable`, `stepSelected`), and the shell goes there by the run’s own commands — Backs to an earlier step, which reopen the steps between, or completions to a later one, kept and checked as Continue does, stopping and saying why at a step that still needs something. A step never reached is not on offer, and the other flows keep a read-out. A flow may fold the stepper into a disclosure at a narrow width ("Step 2 of 4: all steps"), as Brand setup and a workflow run do; `injectFlowNarrow()` (`src/app/shared/workflow-shell/flow-narrow.ts`) is the run's width.
   - **The step** is one `cp-topic-card`, `wide`, headed by the step's name. In a workflow run, a screen that opens on one question hands the shell that question as its `lead` (`WorkflowStepPort`), and while it asks, the question heads the card in place of the step's name — said once, not under a heading that says the same; the stepper keeps the step's name. It holds the step's `CpFormSectionComponent` sections, then a footer ruled off from them, the same in every flow: what the step still needs, the save status where the flow keeps one, then one row — Back at the start, Continue (or Finish) at the end, nothing else (`FlowMovesComponent`, `cp-flow-moves`, in `src/app/shared/flow-moves/`). Back is `secondary` and absent on the first step, where Continue stays at the end of the row; the way on is `primary` when the step is ready. **Everything else is in the card's ellipsis menu** (`cp-overflow-menu` in `[cpTopicCardMenu]`): Skip for now on an optional step, Save and exit, and anything that throws work away — Start over, Start a new piece, Stop this run — and, in a workflow run, the step's own extras first. A flow draws no "More options" disclosure, no second row of buttons and no quiet link beside the steps. A workflow run has no Save and exit: the step saves itself, the save line says when, and leaving by any route tells the run where they were (`saveAndExit`, from the route’s leave guard). Stop this run asks about it in its dialog, which offers Start over too, since starting over is stopping and beginning again. When the step changes, focus goes to the card's heading (`headingId`, or `focusHeading()`), so the new step is announced and reading starts at its top. The title is ringed only for keyboard focus, never after a click.
   - **Continue is never disabled** in a workflow run, the Content Pipeline or Long-form. It is `primary` when the step is ready and `secondary` with `aria-disabled="true"` when it is not; pressed early it stays put, keeps its focus and announces what the step still needs. A disabled button would drop focus and say nothing. What it says is the thing to do, in the words on screen ("Give your recipe a name, so it can be kept."), never the record the server found missing: in a workflow run the step's screen hands the shell its `needs` (`WorkflowStepPort`), which Continue says without asking the server, and then reveals — focus moves to what is missing, marked with its own field error where it is a field.
   - **Loading is drawn, not said.** The flow's own loading state is the frame in `cp-skeleton`s — a line and a block where the steps go, a card of lines and a block where the step goes — `aria-busy`, under one always-present status sentence. A step's own reads do the same, and where a step can start with nothing yet made (the looks, a plan) it is an illustrated first-use `cp-empty-state` with the one action that makes it.
4. **No help and no legend.** A step is its heading and its fields: no sentence or disclosure saying what the step is for, and none saying what is optional. A consequence the creator would otherwise get wrong ("Pictures you don't save aren't kept.") is one short line on the screen it is about. Whether a workflow step can be passed over is said by "Skip for now" in the card's menu, where it can be acted on, and a required step says it is needed only when the creator asks to skip it.
5. **What stands in the way is said above the buttons it is about** — "Pick an idea to carry on" — not after them.
6. Before the first step and after the last, a topic card of its own: "Pick up where you left off" with Continue and Start over, `featured` because it is the only thing on the page; "Setup finished." with the stepper as a summary. Each takes focus on its heading when it replaces the step.
7. A flow keeps its steps, their order, what is saved as the creator goes and how it resumes. The shape changes what is drawn, never when something is written.

**A guided workflow run is drawn by the shared shell, not by its journey.** `WorkflowShellComponent`
(`src/app/shared/workflow-shell/`) is this shape for a server-side workflow run (13A): the progress and stepper, the
step card headed by the step's name (or its screen's question), the save status, Back / Continue (or Finish), and the card's menu holding Skip for now, Start over and Stop this run; leaving by any route keeps the place, so there is no Save and exit. It reads the run and moves it only by the run's own
commands, so the server's current step is the one on screen and there is no step in the address. A journey gives it
a screen per step as `<ng-template cpWorkflowStep="key">` and talks to it only through `WorkflowStepPort` —
registering what it holds and a `flush()` the shell calls before every move; a step with no screen yet links to the
page where it is done. The hosting page prints the `cp-page-head` from the shell's `described` output,
because a routed page owns its one heading. `WorkflowRunPageComponent`
(`/:ws/workflows/runs/:runId`) is the reference. The two flows above predate it and keep their own shells until their
journeys move onto it; the Content Pipeline and Long-form draw the run's footer and fold (AU.5.4), so the three read
alike while their steps, saving and addresses stay their own.

A page that is none of the three — the recipe editor, the kitchen view, a studio that is one long form — still takes the frame and the page head, and owes nothing more to these shapes:

- **The recipe editor** is one form under one Save, so its head carries what acts on the whole recipe: the breadcrumb to Recipes, the recipes icon, the recipe's lead picture (its Hero link, described by the asset's stored alt text), the recipe's name, and in the action slot the "Unsaved changes" and "Total time will be recalculated" notes, Print, Kitchen view, Archive and Save. Under the head is a `dl[cpFacts]` `across` strip of the yield and times **as saved** — it moves when a saved recipe arrives (a save, a restore, an apply), never on a keystroke, and Total is the stored total. Everything under that is the form, and "Tabs, anchor navs, and one Save" governs it.
- **A studio that is one form** (Image Studio, the recipe concept studio's brief) keeps that form in one `cp-card` with its sections, as "The shape of a form" has it. Its results — a chosen concept, what the model flagged — are topic cards under the list they belong to.
- **The kitchen view** is a page to cook from and to print. Its head is the recipe's name and description, with the recipes icon and the lead picture as the editor has them; the way back, the controls, the icon and the picture are for the screen only. On paper the head is the title and the description at the sizes the page has always printed them, which is the one place a feature stylesheet reaches into `cp-page-head` (under `@media print`, with `::ng-deep`), because a printed recipe sets its own type.
- **A long draft to review** (the first-draft review) keeps its own sections with a sticky anchor nav: each section's heading is a jump target that has to clear the nav, and each holds cards of its own, so the sections are not topic cards.

### Inline, a drawer or a dialog

Three ways to change something on a detail or settings page, and which one is not a matter of taste.

- **Inline** when the page is the form. Fields the page's own Save writes are on the page, in its form card, and never leave it for a drawer or a dialog. An inline form stays inline.
- **A drawer** when the creator is changing or adding to _the record on screen_ and is better off seeing it while they do: editing a picture's details, logging a use of it, adding a version, replacing an example's file, correcting its text. The drawer has its own Save in its footer and writes on its own.
- **A dialog** when the task does not need the page: a short question with a field or two ("Write with version 3?" and why), picking one thing from a list (a logo), or creating something that does not exist yet (upload a picture, add an example). A yes-or-no with nothing to type is `ConfirmService`, not a dialog.

What a form owes the drawer it sits in:

- **It confirms before it discards.** `closeRequested` and the footer's Cancel go to one handler, which asks through `ConfirmService` when something has been typed and closes at once when nothing has.
- **Its opener is focused before it opens.** The drawer gives focus back to whatever held it at open, and a click does not focus a button in every browser, so the handler that opens the drawer focuses the button first.
- **It finds its own fields from the document.** An open drawer moves its content to `<body>`, so the form's host element no longer contains its inputs: focus an invalid field with `ownerDocument.getElementById(...)`, not `host.querySelector(...)`. A spec finds them from `document.body` for the same reason.
- **Escape that a control inside has used is marked handled.** The drawer ignores an Escape whose default was prevented, so a picker inside the form that keeps Escape for itself calls `preventDefault()` on it.

### A drawer, a dialog or a page

Three surfaces can hold a task, and which one is decided by what the creator needs to see while doing it.

**A page** is where the task is the destination. Use it when the creator would link to it, come back to it or leave it half done; when it is more than one screen of fields or more than one step; or when it needs the full width. A form the page's own Save writes is part of that page and never leaves it.

**A drawer** (`CpDrawerComponent`) holds one task the creator does _about the page while still reading it_: a small edit to the record on screen, a preview of something in a library, a tool run beside the thing it works on. It has its own actions in its footer, and they finish the task. `standard` (`--cp-drawer-width`, `30rem`) for a short form; `wide` (`--cp-drawer-width-wide`, `48rem`) for a comparison or a preview. A drawer never holds a form the page's Save writes, a confirmation, navigation or a multi-step flow, and it is not a way to tidy a busy page. It may open on a choice of _which_ task — the recipe editor's Tools drawer lists its seven tools first — because choosing the task is not a second task; what it may not do is lead from one finished task into another. The "Create a recipe" workflow's recipe concepts are the other reference: they open `wide` beside the brief the moment the request is taken, because comparing them and choosing one is one task, and choosing closes the drawer — drafting the chosen concept is the next task, and it waits on the page, never in the drawer (`RecipeStudioHost.conceptsInDrawer`). So do the findings of "Improve a recipe"'s "Check it over": they open `wide` the moment the review is taken, reading them and picking which to fix is one task, and asking for the fixes closes the drawer — the suggested changes come back on the page, never in the drawer (`findingsInDrawer` on `cp-recipe-review-request`, off on the recipe page). The suggested changes of "Get suggestions", and the suggestions left waiting from before, open the same way (`suggestionsInDrawer` on `cp-recipe-revision-request`): reading what would change and saying yes or no to each is one task, a decision closes the drawer, and the page keeps one line saying what was decided and the way back in. Nothing opens on top of a drawer except a confirmation.

**A dialog** (`CpDialogComponent`) hosts one short thing that does not need the page in view: creating something new from a few fields, or picking one thing from a list. It interrupts, so it is brief.

**A lightbox** (`CpLightboxComponent`) shows one picture larger than the page has room for, and nothing else: no form, no task, no second picture beside it. The picture is the consumer's own `<img>`, held to the window's height and to its own pixels, so it is never scaled past the size it was made at. What is known about the picture goes in its caption, and a consumer with a set of pictures puts Previous and Next in its footer and moves between them itself. The control that opens it is a magnifying-glass button (`cp-icon` `zoom`) in the picture's top-right corner, named "View larger" (or "View larger: picture 2 of 3" in a set) by its `aria-label`, not the picture itself: a picture can hold a control of its own, and its alt text is not the name of an action. The glass is a sibling of the picture, drawn only once the picture has loaded — `ContentPipelineStagedImageComponent` draws it from its `zoomLabel` and says `zoomRequested` — and takes focus before the lightbox opens so closing returns there. There is no separate "View larger" text button. `QuickRecipeComponent` is the reference for one picture, `ContentPipelineImageLightboxComponent` for a set.

**A confirmation** is none of these. It is `ConfirmService`; see "Confirmations".

When two fit, ask in order: does the creator need to see the page to do this? Then a drawer. Would they want its address? Then a page. Otherwise a dialog.

What a drawer does, so a feature does not have to:

- **It asks to close; it does not close.** Escape, the scrim and the close control each emit `closeRequested` with which one it was, and the drawer stays open until the consumer sets `open` to false. A drawer holding unsaved edits answers through `ConfirmService` and closes only on "Discard"; one holding nothing closes at once. A Cancel button in the footer goes through the same handler.
- **The page behind is inert, not merely covered.** While open, the drawer moves its scrim and panel to `<body>` and makes everything else there `inert`, so nothing underneath can be clicked, tabbed to or read out. That move is also what puts it above the sidebar and the top bar: the scrim is on `--cp-z-overlay` and the panel on `--cp-z-modal`, and it adds no layer of its own. A spec finds an open drawer from `document.body`, not from its fixture.
- **A toast raised while a drawer is open is not announced,** because the toast region is part of what is inert. What a drawer's own task has to say — saved, refused — goes in a `cp-notice` inside the drawer.
- **Focus goes in, stays in, and comes back.** It lands on the panel, so the heading and description are read, or on an element in the body carrying `autofocus`. Tab wraps inside. If focus is lost to the page body while the drawer is open — a task inside removed or disabled the control that held it — Escape still asks to close and Tab comes back to the panel, unless a confirmation is raised over the drawer, whose keys are its own. On close it returns to the control that opened the drawer — including when the close came from "Discard" in a confirmation, which is holding focus at that moment. A page that wants focus somewhere else moves it after the drawer has closed.
- **Only the body scrolls.** The header and footer stay put, the page behind is locked, and the `<body>` styles it changed to do that are put back exactly as they were.
- **At `40rem` and narrower it is a full-screen sheet,** for both widths. That is the breakpoint `--cp-page-gutter` drops at, and where a 1280px window lands at 200% zoom. A media query cannot read a token, so the number is written in the component and here.
- **It slides on `--cp-duration-normal` and `--cp-ease`,** and does not move at all under `prefers-reduced-motion`.

`CpDialogComponent` and `CpLightboxComponent` share the focus return, the Tab trap and the scroll lock (`modal-surface.ts`, internal to the library). Each stays where it is in the DOM and does not make the page inert. They are two components: a drawer is not a dialog variant, and neither takes an input that turns it into the other.

### Warmth inside the app

The app takes the landing page's accents, imagery, hierarchy and finish, and leaves its marketing behind: no
scroll reveal, no hero collage, no colour-blocked bands, no decorative photography. It stays a tool that scans
fast. The owner settled five questions on 2026-10-25 (`docs/prompts/creatorpantry-app-ux-uplift-scrub-prompts.md`,
D1–D5). Each part named here is built by the AU prompt in brackets, and until it is built no page draws the look
by hand.

**A tool has one tone (D1).** Five creative tools wear a fruit accent, and nothing else does:

| Tool                                                                                    | Tone                                                  |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| AI Recipe Studio                                                                        | purple                                                |
| Image Studio                                                                            | pink                                                  |
| Social Studio                                                                           | blue                                                  |
| Long-form, Content Pipeline                                                             | orange                                                |
| Recipes, Pictures, Content Board, Brand, Prompt Library, My Day, My Week, the dashboard | none: evergreen                                       |
| Workflows hub, a guided run, Quick Recipe, Workspace settings, AI allowance             | none: evergreen (not named by D1; untoned by default) |

- **The route owns it.** A route declares `data: { tone }` — on a section's parent route, so every page below it
  inherits the tone — and the shell's page frame sets `data-cp-tone` inside `<main>`, the deepest route that
  names one winning, as with `pageWidth`. A feature stylesheet or template neither sets `data-cp-tone` nor
  declares a `--cp-tone*`; the page contract's `tone` rule fails one that does.
- **A drawer keeps the tone of the page that opened it.** `cp-drawer` moves its panel to `<body>` while open,
  outside the frame, so the panel copies the nearest `data-cp-tone` above it as it goes. A dialog and a lightbox
  stay where they are and inherit it. The nav and the top bar sit outside the frame and never take a tone.
- **Parts draw with four tokens.** These are `--cp-tone` (a fill or an edge), `--cp-tone-soft` (a tint),
  `--cp-tone-text` (the tone as text) and `--cp-tone-on` (text or a glyph on a `--cp-tone` fill). With no tone set
  they are the primary's four, so on the page a part written against them looks as it did on an untoned page.
  Two pairs are the exception, neutral rather than the primary's when no tone is set, because evergreen there would
  put the action colour where no action is: the rule under a page head (`--cp-tone-rule`) and a media card's
  no-picture panel and its drawing (`--cp-tone-panel`, `--cp-tone-panel-ink`).
- **Sparingly.** The tone marks where you are: the head's icon tile and hairline (D3), a toned flow's progress and
  stepper, an illustration (D5) and the panel a card without a picture draws it on (AU.2.6). It is never the primary action — Save, Generate and Continue stay evergreen,
  the action colour on every page — and never the nav, body text, a field, or a section's background. The one
  exception to the last is the single featured card a page may have (AU.3.3), whose surface is
  `--cp-tone-soft` mixed four parts to one with the sheet.
- **At most one featured card per page.** `featured` on `cp-card` (or `cp-topic-card`) marks the one topic that
  matters most there — the dashboard's most urgent, say, or My Day's top three or "Up next" — with the tool's tint (the primary's on an untoned page)
  and an edge in the tool's colour. Two of them feature nothing, so a page never has a second, and a list never
  features its items. Hold its actions to primary, secondary and text buttons: a ghost button's edge is lost on the
  tint. Under forced colours the tint goes, so its edge doubles. The tint is mixed with the sheet because the pure tint put an evergreen link at 4.41:1 on
  light pink; mixed, ink, muted ink and evergreen all clear 4.5:1 on it in every tone and both themes, which
  `design-system.spec.ts` measures.
- **A tone is not a status.** The accents still colour badges and status pills, where a word and a glyph carry
  the state, so the Direction's "tools and states" stands. The tone is the accent picked for a tool's identity,
  and nothing reads as success, warning or "made by AI" because of it.
- **One tool, one tone, everywhere it appears.** A dashboard link into Image Studio is pink there too.
- **Measured.** In both themes, `--cp-tone-text` clears 4.5:1 on `--cp-bg`, every surface, `--cp-field-bg` and its
  own soft tint (4.53:1 at worst, primary on the raised surface in light). `--cp-tone-on` clears 4.5:1 on
  `--cp-tone` (5.01:1 at worst). Orange's text in the light theme is a step darker than its fill (`--cp-orange-text`):
  the carrot itself is 4.25:1 on the raised surface. `design-system.spec.ts` measures every pair.

**A dark card is a charcoal sheet (D2)** (AU.2.2). The dark theme is charcoal — neutral greys from a `#202020`
page — and a `cp-card` in it is `--cp-surface` (`#2a2a2a`) edged in `--cp-card-edge`: a sheet raised off the
page, sharing its fill and edge with `cp-dialog` and `cp-lightbox`, not a light island on it. It re-declares no
token, so everything inside reads the page's own colours at the page's own ratios: error text 5.63:1 (it was
1.97:1 on parchment), ink on the danger tint 10.57:1 (1.17:1), the accents as text 5.49–6.96:1 (1.60–2.02:1), and
any tone's text 7.67:1 untoned. The fill stands 1.14:1 off the page, so the edge (1.93:1) draws the sheet; the
dark shadow adds little. `design-system.spec.ts`, "inside a card", measures every pair inside an untoned frame
and each toned one, in both themes.

**The page head says which tool (D3)** (AU.2.5). A page projects its section's own nav icon into
`[cpPageHeadIcon]`, and the head draws it on a 3rem tile of `--cp-tone` in `--cp-tone-on`, beside the title. It is
a slot, not a name, because the nav's icons are the shell's and the library names no section; the tile is
`aria-hidden`, and the heading stays the name. The rule under the head is `--cp-tone-rule`: a 2px line in the tool's
colour on a toned page, and the neutral hairline on an untoned one — not evergreen, which would put the action
colour under a title where no action is. A detail page may project its record's own `<img>` into
`[cpPageHeadMedia]` — never a URL, so the feature authorises and loads its own bytes — framed at 4:3, beside the
title once the head is 34rem wide (a container query on the head, not the window) and above it below that. The
title keeps `--cp-font-size-title` and stays the one `h1`. The display size and the brush underline stay the public
hero's (Content hierarchy, above). The media slot holds the thing itself or nothing, never a stand-in or a
decoration: the picture, or one wrapper around it, and never a control. Its `alt` is the feature's to give — the
asset's stored alt text, describing what is visible, never a filename or the recipe's name dressed up as a
description; `alt=""` only where the title beside it already says everything the picture shows. The icon slot holds
a decorative, non-focusable icon, because the tile around it is hidden from assistive technology.

**Content arrives once, gently (D4)** (AU.3.4). The first time a route's content or a result renders, it fades
in and rises `--cp-enter-distance` over `--cp-duration-enter`. Several things arriving together land
`--cp-enter-stagger` apart, in the order they were built — a group of option cards, each its own arrival; not the
rows inside one list, which rise as the one block the shell marks. The library applies it where it is always
right — a list shell's ready content, a generated result arriving, a group of options — and pages do not apply
it themselves. It does not replay on a filter change, a save or a re-render.
There is no scroll reveal, and under `prefers-reduced-motion` nothing moves and nothing waits. `global.scss` zeroes
durations but not delays, so the entrance clears its stagger delay there too; otherwise a list item would sit
invisible for its turn.

`CpEnterDirective` (`[cpEnter]`) is how that is done. It marks an arriving element `data-cp-enter`, and
`global.scss` holds the `cp-enter` keyframes keyed on that attribute, because a directive carries no styles of
its own. The marking is the only thing that hides anything: nothing in the sheet touches an element the
directive has not marked, so a sheet that never loaded, a page without script and an entrance that has finished
all leave content that was never hidden — the same way round as `LandingRevealDirective`, and the reason neither
is written as CSS that hides and script that reveals. Everything created in one change-detection pass is one
arrival and lands in creation order, capped at five steps, so a group of cards staggers without a page counting
them. It animates once: a CSS animation declares the once, the input is read in `ngOnInit` and never again, and
the attribute comes off when the animation ends, so a later DOM move cannot restart it. Hiding an element mid-arrival
cancels its animation without ending it, so a cancelled animation clears the mark too, or a `[hidden]` tab panel
would arrive again when it was shown. Focus arriving ends it early: `global.scss`'s `:focus-within` stops the
animation in the same style recalculation, synchronously, and the directive's `focusin` then clears the mark on
the change detection that follows — two mechanisms because a signal written in a handler is a frame late, and
`cp-list-shell`'s ready region is focusable, so a creator tabbing into a list that has just landed must not find
the focus ring on something transparent. Print turns it off outright: paper renders the whole document at once and need not run an animation,
and the animation fills backwards. `[cpEnter]="false"` writes nothing at all, which is how the list shell arrives
on its first ready and not on a reload — once per shell, so a shell reused for another record's list does not
arrive again either. Of the three, only the list shell is on a page today: `cp-generated` and `cp-option-card`
are built and placed by AU.4.1 onwards, and the entrance switches on with them.

The page contract's `enter` rule guards the three entrance tokens, the `cp-enter` keyframes and
`data-cp-enter` — the parts a feature would reach for to rebuild this. It does not claim every fade-and-rise:
a tab panel's switch and the public hero's collage are motion about something else. Nor does it forbid
`[cpEnter]` in a feature template, so that a later document can hand pages the entrance without a check being
loosened to let them through.

**An empty state is drawn (D5)** (AU.2.4). `cp-illustration` holds a small set of line drawings — `recipe` (a
recipe card and a bowl), `picture` (a plated dish under steam), `post` (a phone and a speech bubble), `article` (a
page and a pen), `calendar`, `board`, `prompt` (a quote card), `brand` (a chef's hat), `search` and `sparkle` —
drawn for this library as inline SVG in `currentColor`, on a faint wash of the same colour, so each takes the tone
it sits in and both themes. They are `aria-hidden`: the title and sentence beside one say everything it shows.
They are not stock, not traced, not generated by a model, and no drawing of food carries a claim. Give
`cp-empty-state` an `illustration` and a first-use state becomes the roomy layout — the drawing at 7rem in
`--cp-tone-text`, the title at `--cp-font-size-xl`, the sentence at `--cp-font-size-md`, then its one action — while
a no-results state stays compact with a small `search`. A part of a form with nothing in it yet — a recipe picker
over an empty library (AU.5.2) — is compact too, but draws what is missing (`recipe`) rather than a search: nothing
was searched for. So is a topic with nothing in it on a page of topics, drawn as what that topic is about (the
dashboard's quiet topics). My Day's lead card shows both sizes (AU.6.2). Under its own "Up next", an empty day is
the roomy `calendar` with "Open My Week". A day whose work is all done or all waiting is the compact `calendar`,
because the Done or Waiting card follows it. The card keeps its heading id, so focus that was in it has somewhere
to land, and it is not featured: nothing to do next is not what matters most. Without one it keeps the older glyph in a disc, so a page
changes only when its own prompt draws it. The page contract fails a feature stylesheet that draws its own.

**Loading holds the space of what is coming** (AU.2.3, AU.7). `cp-skeleton` lays out the shape about to arrive —
`line` (a block of them varies in width and ends short, as text does), `block`, `circle`, or `card`, a
`cp-media-card` silhouette that lays a `count` of itself out as a card grid, its picture 4:3 unless `pictureAspect`
names the shape of the pictures coming (a run of generated ones, AU.5.2) — and draws it, in `--cp-skeleton-base`
with a band of `--cp-skeleton-shine` sweeping across it over `--cp-duration-sweep`, so what replaces it lands where
it was and nothing around it jumps. **The shapes are the sign that something is coming; a skeleton draws no
spinner.** A region built of several skeletons — a draft's title, panel and lines, the dashboard's placeholder
cards — reads as one thing arriving, not as several spinners turning at once. `cp-spinner` is kept for something
happening now: a busy button, and a `cp-status-pill` marked `busy` for a process that is running — an AI request
queued or being worked on, whose pill turns in place of its glyph while the page's checks reach the server and stops
when they do not, since a stale state is not known to be running. A `progress` pill is not busy by itself: "Drafting"
on a card is a state, not something turning over. Under reduced motion the shine stands still and the shapes are the
plain base colour; in forced colours they are outlined in `GrayText`. Its host is `aria-hidden`; the region that is
loading carries `aria-busy` and one visually hidden status sentence, so a screen reader hears that it is
loading exactly once. `cp-list-shell` does all of this itself: while loading it draws `loadingLayout` (`rows`, the
default, or `cards` — which a library of media cards passes, or its skeleton will not match the grid that replaces
it). A list that is neither — a board's named columns — projects its own `[cpListShellLoading]`, which the shell draws
in place of its skeleton, hidden from a screen reader, under the same status and `aria-busy` (AU.6.1). Its status region is always in the page, outside the busy body, and only its words change, because a live
region that is inserted with its text, or held inside a busy subtree, may not be read. While the list is empty
its pagination footer is offscreen, so a result summary there is still announced but no longer repeats the empty
state above it; it is not hidden while loading, so a pager fetching the next page keeps the creator's focus.
`cp-toolbar`'s `loading` marks the toolbar busy and says nothing, because the list under it is what announces. The target is that no
page shows a visible "Loading…" sentence, except a pager button saying "Loading more…" while it fetches; about
thirty feature sentences and two "Loading…" button labels still do, and AU.7 removes them. The page head's
title is never a loading sentence: it is the route's title, or a skeleton line where the record's title will be.

**A button that is waiting** is not loading: nothing is on its way to a region, the creator pressed something and
is waiting for it. `cpButton`'s `busy` says so — it sets `aria-busy` while true and nothing while false, and draws
`cp-spinner` before the label: one arc of a ring, `1em`, in the label's own colour, turning once every
`--cp-duration-spinner` and still under reduced motion. It is `aria-hidden`, since `aria-busy` and the words already
say it, and the button stays at full strength while busy rather than fading like one that will not act. The
button's words say what it is doing ("Saving…", "Asking…"), which are the feature's. Whether it is `disabled` or
stays focusable with `aria-disabled` while it waits is the feature's too, and `busy` touches neither: a button that
was focused when it was pressed stays `aria-disabled` so focus is not dropped. A feature draws no spinner of its
own. What says the button is busy is
the feature's own state — a `signal(false)` set around the request, or a status in its state union — bound to both
`[busy]` and the words, so a button whose label changes to "Saving…" always draws the spinner too. Clear that flag
as soon as the request answers, before any early return for an answer that is no longer wanted, so a button is
never left busy over nothing. There is no minimum: on a real network the spinner shows for as long as the request
takes. A generation that outlives its request is not this: it is `AiOperationTracker`'s.

**A wait with no shape yet** is the one place for a bar. Between a click on a link and the page that answers it,
there is no region to hold a skeleton in — every route loads its code lazily, and on a real network the first visit
to one takes a moment. `cp-loading-bar` runs along the shell's top bar's bottom edge for that: a short
`--cp-primary` segment sweeping at `--cp-duration-sweep`'s "still coming" pace, untoned because the top bar is chrome. It
shows only once a navigation has lasted 200ms, fades as soon as it ends, and says "Opening the page" once through
an always-present hidden status. The shell drives it from the router's `currentNavigation`, never from HTTP: a
page's own reads draw their skeletons, and polling or a background refresh never lights it. A page does not use
it; under reduced motion it is a still bar.

### What the build checks

Before anything else about a new page, say which of the three shapes it is — a library, a detail page or a flow. A page that is none of them is a question to raise, not a fourth shape to draw.

`scripts/check-page-contract.mjs` runs first in `npm test` and fails the run when a page drifts from this section. Karma runs in a browser and cannot read a stylesheet from disk, which is why it is a script and not a spec; `scripts/check-page-contract.test.mjs` runs before it and proves each rule still fires. Two rules judge routed pages only, and the rest judge every template and stylesheet under `src/app` inside the shell, because a part redrawn in a child component is still redrawn. The public pages under `features/landing/` are judged by every part rule and by the three `public-*` rules in place of `frame`, `one-h1` and `page-head`.

| Rule | Fails when | Use instead |
| --- | --- | --- |
| `frame` | a routed page's `:host` sets `padding`, `margin`, `width`, `max-width` or their logical forms | the shell's frame, and `data: { pageWidth }` on the route |
| `one-h1` | any template renders an `<h1>` | `cp-page-head`, which prints the one `h1` |
| `page-head` | a routed page has no `cp-page-head` or renders a `<header>`; a stylesheet styles `.page-head`, `.page-header`, `.page-title`, `.back`, `.breadcrumb`, or an icon tile or head picture of its own (`.page-icon`, `.head-icon`, `.title-icon`, `.head-media`, `.page-media`, `.title-media`) | `cp-page-head` and `a[cpBackLink]` |
| `page-body` | a routed page has a `cp-page-head` and no `cp-page-body` | `cp-page-body` around everything under the head |
| `card-grid` | a stylesheet styles `.grid`, `.card-grid` or `.cards`, or lays out a `repeat(auto-fill, …)` or `repeat(auto-fit, …)` grid | `ul[cpCardGrid]`; `cp-field-row` for short fields; `dl[cpFacts]` for terms and values |
| `facts` | a stylesheet styles `.facts` or `.fact` | `dl[cpFacts]` of `div[cpFact]` |
| `native-select` | any template in the application — sign-in and the showcase included — renders a `<select>` | `cp-combobox`, in `cp-field` or `cp-select-field` ("One dropdown") |
| `toolbar-field` | a stylesheet styles `.search-field`, `.select-field` or `input[type=search]`; a search input sits outside both `cp-search-field` and `cp-field` | `cp-search-field` and `cp-select-field` in a toolbar; `cp-field` where the search has a visible label |
| `board` | a stylesheet styles `.board`, `.board-column`, `.lane`, `.lanes` or `.kanban` | `cp-board-column` inside `[cpBoard]` |
| `stepper` | a stylesheet styles `.step-list`, `.steps` or `.stepper` | `cp-stepper` |
| `chip` | a stylesheet styles `.chip` or `.chips` | `button[cpChip]` in a `[cpChipGroup]` |
| `ruled-list` | a stylesheet styles `.ruled`, `.ruled-list`, `.ruled-rows`, `.notepad`, `.ingredient-lines` or `.method-steps` | `ul[cpRuledList]` / `ol[cpRuledList]`, on a `cp-sheet` |
| `option-card` | a stylesheet styles `.option-card`, `.option-cards`, `.variant-card` or the concept studio's old `.concept-card`, `.concept-title` or `.concept-dietary` | `cp-option-card` in a `ul[cpCardGrid]`; `cp-choice-group` for a form's answer |
| `stat-tile` | a stylesheet styles `.stat`, `.stats`, `.stat-tile`, `.stat-tiles`, `.kpi`, `.kpis`, `.figure-tile` or `.figure-tiles` | `cp-stat-tile` in a `ul[cpCardGrid]` |
| `drawer` | a feature stylesheet sets `position: fixed` or slides with `translateX` | `cp-drawer`, `cp-dialog`, or `cp-lightbox` for a picture |
| `illustration` | a stylesheet styles `.illustration`, `.illustrations`, `.empty-art`, `.empty-illustration`, `.spot-art`, `.no-picture`, `.picture-panel` or `.picture-placeholder`, or reads `--cp-tone-panel`; a template under `features/` draws an inline `<svg>` | `cp-illustration`, `cp-empty-state`'s `illustration`, `cp-media-card`'s panel, or `cp-icon` for a control's picture |
| `generated` | a template has an element whose whole text, in any case, is a label for generated output — "Drafted by AI", "Made by AI", "Read by AI", "Written by AI", "Written for you", "AI generated", "AI suggested", "AI draft", "Generated" or "Generated draft". A label held in TypeScript (a status or source vocabulary) is not seen | `cp-generated-label`, or `cp-generated` around the output |
| `skeleton` | a stylesheet styles a class beginning `skeleton` or `shimmer`, draws with a `--cp-skeleton-*` token or the old sweep, or a keyframe animates `background-position` | `cp-skeleton`, or `cp-list-shell`'s `loadingLayout` |
| `spinner` | a stylesheet styles a class containing `spinner`, beginning `loader`, or named `.spin`, or a keyframe turns something (`rotate`) | `cp-spinner`; a busy `cpButton` and a busy `cp-status-pill` already draw it, and a loading region draws `cp-skeleton`, not a spinner |
| `loading` | a template shows, outside a `.cp-sr-only` element, text or a string beginning "Loading", "Reading", "Checking", "Finding", "Looking", "Counting", "Opening", "Fetching", "Comparing", "Picking up" or "Taking you" and ending "…"; a button's own label may say anything but a bare "Loading…", and "Loading more…" belongs on the pager button. Text bound from code is not seen, and a sentence about the creator's own action ("Saving…", "Asking…") is not one | the shape that is coming in `cp-skeleton` inside `aria-busy`, and one always-present `p.cp-sr-only[role=status]` whose words are there only while it loads (AU.7) |
| `button-busy` | a template writes `aria-busy`, bound or static, on a `cpButton`, or a `cpButton`'s words turn to "…" while it waits (`{{ saving() ? 'Saving…' : 'Save' }}`) with no `[busy]` | `[busy]` on the button; its words and its `disabled` or `aria-disabled` stay the feature's |
| `tone` | a template sets `data-cp-tone`, or a stylesheet selects on `[data-cp-tone]` or declares a `--cp-tone*` (the shell's frame is the one exemption) | `data: { tone }` on the route; read `--cp-tone`, `-soft`, `-text`, `-on` |
| `utilities` | a stylesheet styles `.cp-muted`, `.cp-actions` or `.cp-disclosure`, or keeps a private `.muted` or `.actions` | the class from `global.scss`, with a second class of the feature's own for anything more it needs — a measure, a larger size |
| `public-h1` | a public page's headline template (the landing hero, the legal page) renders other than one `<h1>`, or any other public template renders one | the hero's `h1`, or the legal document's title; sections start at `h2` |
| `public-frame` | a public rule that caps a width and pads its sides uses anything but a public width (or `--cp-measure-prose`) and `--cp-public-gutter`; a public `:host` sets `padding`, `margin` or `width`; outside the hero, a `max-width` or `max-inline-size` is a literal length. The size of a part — a column, a toggle, a marker — is not a measure and is not judged | the `--cp-public-*` tokens ("The public page") |
| `public-control` | a public template renders a `<button>` without `cpButton` | `<button cpButton>` or `<a cpButton>` |

The class-name rules are by name on purpose: the names are the ones 94 stylesheets used for these parts, and a private rule under one of them is how each was redrawn. A thing that merely shares a name — a line of file details called `.facts` — is renamed for what it is.

A rule is never loosened to let a file through. The file is fixed, or it is listed in `EXEMPTIONS` at the top of the script with the rule it is excused from and the reason, so granting one costs a line a reviewer reads; an exemption that no longer excuses anything fails the run too. The standing ones are the shell's own fixed chrome, the kitchen view's print and across-the-kitchen rules, the recipe's method steps (which are not a flow's), two pairs of panels set side by side, and the first-draft review's yield and timing values, each with an editor that opens in place — which AU.5.1 kept off `dl[cpFacts]`'s `across` layout, because a strip sized to its content would reflow round an editor opening in it.

## Confirmations

A confirmation — a question with two answers, one of which loses work the creator cannot recover — is a SweetAlert2 modal raised by `ConfirmService` (`src/app/core/confirm.service.ts`), never hand-built markup and never `CpDialogComponent`. `CpDialogComponent` stays the right surface for a modal that _hosts_ something, such as the workspace-creation form.

The popup is appended to `<body>`, outside Angular's style encapsulation, so it is themed in `src/styles.scss` through the `cp-swal*` class names with `buttonsStyling: false`. Every value there is a `--cp-*` token, which is what makes a confirmation follow `data-cp-theme` into dark mode rather than arriving in SweetAlert2's own palette. Confirm wording names the action ("Discard changes"), never "OK"; the cancelling button holds focus; and dismissing by Escape, backdrop or close always means "stay".

A browser close, refresh or full navigation cannot be confirmed this way — the browser shows its own message — so that path remains a `beforeunload` listener.

## Accessibility baseline

Target WCAG 2.2 AA. Preserve visible focus. Do not communicate status by color alone. Touch targets should be at least 40px. Dialogs, drawers and lightboxes require a title and close action, hold Tab inside themselves, and return focus to what opened them. Form errors remain adjacent to their field and use `role="alert"`. `global.scss` honors `prefers-reduced-motion: reduce` for every animation/transition; do not add motion that bypasses it.

### The focus ring

**The ring is opaque, and it is the one thing on screen that says where the keyboard is.** `--cp-focus` is
`var(--cp-primary)` at full strength, drawn by one rule — `:focus-visible { outline: 3px solid var(--cp-focus);
outline-offset: 2px }` in `global.scss`. It was a 38% (light) and 42% (dark) mix of the action colour with
`transparent` until it was measured: a translucent ring takes the lightness of whatever is under it, so it came
to 1.66–1.74:1 on every light surface and 2.40–2.71:1 on every dark one, where WCAG 2.2 1.4.11 asks for 3:1.
Solid, the same green is 5.05:1 on the light page, 5.35:1 on a white sheet, 8.70:1 on the dark charcoal page,
and 4.24:1 at its worst, on the light danger tint. `design-system.spec.ts` holds every surface in both themes at
3:1. (The 2.40–2.71:1 above was measured on the green-black dark theme that charcoal replaced in AU.2.2.)

**The colour is always the token.** A component may set its own width or offset — several do, at 2px or with a
negative offset, where the global 3px at +2px would be clipped or would collide with a neighbour — but none
names a colour of its own, which is why changing one token reached every indicator in the library and in the
features at once. A focus rule with a literal colour in it, or with a colour mixed into `transparent`, is a
defect.

Three things follow, and they are decisions rather than oversights:

- **The 2px gap is what separates the ring from the control it rings, not the ring's colour.** A focused primary
  button is green fill, 2px of page, green ring — the ring is 1:1 against the fill it haloes. The page showing
  between them is 5.05:1 (light) and 8.70:1 (dark) against both, which is what makes the indicator findable. A
  single colour that cleared 3:1 against the surfaces _and_ against the primary fill would have to be near-black
  in the light theme, and in the dark theme does not exist: clearing 3:1 against `#48d593` needs a luminance at
  or under 0.137 and clearing it against the charcoal page `#202020` needs 0.143 or over.
- **Nothing re-declares the ring, a card included.** Until AU.2.2 a dark `cp-card` was parchment, where the mint
  ring was 1.26–1.63:1 (1.45:1 on its fill), so the card re-declared `--cp-focus`, `--cp-primary-text` and later
  `--cp-primary-soft` to stay usable; inside it the ring itself did the separating from a primary button, at
  4.01:1. A dark card is now a charcoal sheet that re-declares nothing. The page's ring is 7.67:1 on it, 7.05:1 on
  its subtle surface and 9.20:1 on a field, and the 2px gap separates ring from button there as it does
  everywhere else.
- **Primary as text on a soft fill is `--cp-primary-text`**, never the raw `--cp-primary`: a badge, a status pill,
  a pressed chip, a notice's glyph and a picked choice tile's edge all say so. The two are one colour in both
  themes today. The rule stands because a soft fill is where a surface that re-declared its palette would break
  first — the parchment card put a picked answer at 1.35:1 (AU.0) — and `--cp-primary-text` is the token such a
  surface re-declares.
- **A refused field keeps the ordinary ring**, rather than turning it red. `cp-field` draws its ring as a
  `box-shadow` inside a transparent outline, so it is the one indicator the token alone does not reach, and for
  an invalid control it drew a 28% danger tint: 1.62:1 on a white field and 1.60:1 on a dark one — the worst
  ring in the system, on the one field the form had just refused. Solid `--cp-danger` was ruled out while a dark
  card was parchment (2.22:1 on it), and the ring says where the keyboard is regardless: the error goes on
  being said three other ways that do not depend on it, the `--cp-danger` border, the `!` glyph, and the
  message in `role="alert"`.

Nothing in the library draws a focus ring over a photograph: `cp-lightbox` puts its close control on a
`--cp-surface` panel rather than on the scrim, and `cp-media-card` rings the card outside the picture. A new
component that wants a ring on an image is a question to raise, because no single colour answers it. A ring on
a soft tint reads, in a card or out of one: 4.24:1 at worst in the light theme (the danger tint; 4.41:1 on the
pink, the worst fruit tint) and 6.33:1 in the dark (the danger tint). Every control drawn on a tint (`cp-chip` when pressed, `cp-quick-action`) still rings itself at a
positive offset, so the ring lands on the surface the control sits on rather than on its own fill.

## Meters and figures

A meter reads as an amount when the question is "how much have I got" and as a percentage when it is "how far through is this". `CpProgressComponent` does both: `valueText` replaces the percentage figure and is announced as `aria-valuetext`, so a screen reader hears the same words a sighted reader sees rather than a fraction nobody asked for.

Its `tone` colours the fill and does nothing else — it adds no glyph, changes no text and changes no ARIA. That is deliberate: a bar that only changed colour would be status by colour alone. Pair a toned meter with a `CpStatusPillComponent` naming the state in a word, and the meter's colour becomes the quieter half of something already said.

A figure is bold `--cp-font-sans`, not the display face: metrics are read, not declaimed. Put the reading measure on a wrapper free to shrink rather than on the track, where a `max-width` becomes the meter's floor instead of its ceiling.

**A figure on its own is `CpStatTileComponent`** (AU.3.3, APP-008): the number at `--cp-font-size-2xl` with what it
counts in words beside it, as one sentence ("12 recipes waiting for review"), never a bare number. Under it an
optional sentence of `context`, and an optional link (`[cpStatTileLink]`, the feature's own `<a>`, named by what it
opens) at the foot, so a row of tiles lines its links up. The figure is the server's count as the feature formats
it: the tile adds no precision, no unit and no arithmetic, and a page derives none (the dashboard rule). There is
no trend arrow and no delta; a comparison appears only when the server sends one, and then as words in `context`.
A figure that could not be read keeps its tile and label, leaves `value` empty and says so in a `cp-notice` in the
default slot. A page whose figures all come from one answer that could not be read draws no tiles at all, and says
so once where the figures would be — the AI allowance page's error card — and a figure the product describes rather
than counts (an allowance in a unit other than credits) has no tile, because there is no number to show (AU.6.4). Tiles sit in `ul[cpCardGrid]`; the number is ink on a toned page too, never the tone. It is sized by
the tile, not the window: `--cp-font-size-2xl` is its ceiling, and a narrow tile sets it smaller, so a four-digit
count never runs out of its column. A feature draws no tile of its own: the page contract's `stat-tile` rule fails
a `.stat`, `.kpi` or `.figure-tile` in a feature stylesheet.

Toolbar arrow-key navigation (`CpToolbarComponent`) yields the arrow, `Home` and `End` keys to a focused text input, `<select>`, `<textarea>` or contenteditable, so a control in its search slot keeps its own caret and value behavior.

Its "More actions" disclosure appears only when the consumer projects something into `[cpToolbarOverflow]`. A control that opens onto an empty popover is a dead end for every user and a mislabeled target for a screen reader, so an empty slot hides the disclosure entirely — which also drops it out of the roving-tabindex sweep.

`CpTabsComponent`'s tablist wraps onto more rows rather than scrolling sideways. SC 1.4.10 (Reflow) asks for no horizontal scrolling at 320 CSS px, and a row of tabs is not two-dimensional content that earns the exception, so a long list that cannot fit gets a second row where a scroller would have hidden tabs off the edge. Each tab also carries `min-height: 2.5rem`, because the label's own line box left the target around 32px — short of the 40px above.

A consumer that selects a tab from elsewhere on the page — an in-page link that names a panel, say — calls
`selectTab(id)` and then `focusTab(id)`, because the selection is silent: without focus following it, a reader is
left where they clicked with nothing said about the panel that changed.

A `cp-tabs` may be nested inside another's `cp-tab-panel` (the recipe editor used to, and now keeps every tab in one row). Give each tablist its own `ariaLabel`, and keep tab ids unique across the two levels for the sake of the `panel-<id>`/`tab-<id>` element ids the panels are wired up with. Keyboard focus is safe either way: the outer tablist is a sibling of the projected panels rather than an ancestor, so an inner keypress never reaches the outer handler, and each instance's focus lookup is scoped to its own tablist rather than to its whole host subtree.

`CpFieldComponent` sets `box-sizing: border-box` on the control projected into it. The control is `width: 100%` and carries its own padding and a 1px border, so under the default `content-box` every field rendered about 28px wider than the column holding it. That stayed invisible for as long as forms sat in a roomy fixed-width column and surfaced as a horizontal scrollbar the moment one did not.

### The shape of a form

Every form in the app is built the same way, and `RecipeEditorComponent` is the reference because it is where
the shape was worked out. (Its Save is in the page head rather than under the form, because the form runs
across tabs and the head is the one place every tab can reach.) A form is a **card** and **named sections** stacked `--cp-space-8`
apart. Nothing about that lives in a feature's stylesheet any more: a section is a
**`CpFormSectionComponent`**, and a line of short fields inside one is a **`CpFieldRowComponent`**.

A section carries four things and a consumer supplies them as inputs, never as markup: a `heading`, an
optional `intro` of one sentence, an optional `problem` — the server's word on the whole part when it refused
— and the fields projected into it. The section names itself from its own heading, and while a problem is
showing it is described by it, so a form that moves focus to a refused section reads the heading and then the
reason. `sectionId` gives the `<section>` an id for a form that scrolls or focuses it; it is already
`tabindex="-1"`, and never in the tab order.

**A field is a white sheet with an edge you can find.** `CpFieldComponent` draws every projected control on `--cp-field-bg` with a `--cp-border-control` edge, a ring of the action colour on focus (`--cp-ring-width`, solid rather than tinted — see "The focus ring" — inside a transparent outline so forced-colours mode keeps the system focus line), a drawn caret on a single `select`, a drawn pair of up and down arrows on a `type="number"` (the browser's own spin buttons are kept, invisible, over the same corner, so a click, a held press and the wheel still step the value; Firefox, which has none to restyle, keeps its own), and an error that carries a `!` glyph as well as its colour. Consecutive form sections are ruled off from one another by a hairline, the way a magazine rules between two parts of one piece; the form is still one thing under one Save.

**Fields stack, one per line, each capped at `--cp-measure-field`.** That is the default and it is most of
what a form is: a single column of controls at a readable width, with the rest of the card left empty beside
them. Empty space to the right of a field is the layout working, not a gap to fill — a control stretched to a
card's full width is harder to scan and no easier to fill in.

**A flow is the exception: its fields fill the step's card.** Every flow's host (a workflow run, Brand setup, the Content Pipeline, Long-form, the Recipe Studio, Quick Recipe, the Image Studio and the Social Studio) sets `--cp-measure-field: 100%` and `--cp-field-row-measure: 60ch`, as the recipe editor does, so a step has one right edge and its fields read the same from one workflow to the next. A `cp-field-row` of short values keeps the 60ch measure. A new flow sets the same two tokens on its host.

**A long form carries a section nav, and a wide one swaps it for two columns.** The rule above is about fields,
and it stands: they stack one per line at the measure. What makes a form a dozen fields long hard to use is its
length, so in a single column it carries a `cp-anchor-nav` over its sections, a wrapping row of links above them.
`RecipeEditorComponent`'s General tab is the reference. The nav scrolls to a section and focuses it, follows the
reader down the page. Every section stays rendered, so jumping mounts nothing and
loses no edit.

On a card wide enough that one column would leave a column's width empty down the whole page, the _sections_ sit
side by side instead, fields still stacked inside each: the long section takes one column for its full height and
the rest stack in the other. There the nav is hidden, because the whole form is on screen and a nav that only
repeats what is visible is clutter. The DOM order is unchanged, so the tab and reading order are the order they
are written in, and below the editor's own width threshold (a container query, so it answers a narrowed window and
200% zoom alike) it is one column with its nav again. Do this for a form that needs it, not by default: a short
form is better as a single column.

Type in a form is deliberate: a field's label is `--cp-font-size-sm` bold, its hint and error `--cp-font-size-sm`
regular, and a section's intro `--cp-font-size-md`. A hint at the extra-small size read as fine print next to the
label it explains; that is not a size to go back to.

A `cp-field-row` is the exception, not the tool for tidying a long form. It is for values that are short _and_
read as one set: three durations, a quantity and its unit. Prose, lists and anything with a `textarea` stay
stacked, however many of them there are — `Description` and `Headnote` sit one above the other in the recipe
editor for that reason, and four comma-separated list fields belong in a column too. Widen `minColumn` when a
row's fields need more room than the 14rem floor. A row of _quantities_ — minutes, a serving count, an amount —
sets `columns` too, because a row that shares the card out reaches past the right edge every field above it keeps
to, and puts a two-digit number in a box a third of the card wide. `[columns]="4"` holds the row to the measure and
divides it into four equal columns, so a quantity is a quarter of the line wherever it appears and lines up
with the one above it: the recipe editor's Timing, Serves and measured-batch rows are the reference. A lone
quantity goes in a row of its own for the same reason, and a field that needs two columns (a unit picker with its
Clear button) takes the `cp-span-2` class, and a short line of text that reads with a quantity beside it — the
yield's own wording and the serving count — shares a row as `cp-span-3` plus one column; `cp-stack-narrow` gives
a child the whole row below 30rem, where three columns no longer exist. Put the unit in the section's intro rather than every label, so the
labels fit a column.

A field projected straight into a section is capped at the measure; a field inside a _component_ projected
there is that component's business and is left alone, which is why the measure rule stops at a direct child.

Optionality is not stated. Only a required field is marked, with the `*`: no legend, no "Optional" in a hint,
label or placeholder, and no "everything else is optional".

### Words on a screen

A screen says something once. The heading, the labels and the buttons are the instructions; a sentence beside
them has to add something the reader would otherwise get wrong.

**Not written:** a sentence that restates a heading, label, button, placeholder or the `*`; reassurance ("kept
exactly as you wrote it", "you can change your mind", "you can leave and pick up later", "nothing changes until
you accept"); a preview of steps the stepper or the next screen shows; that a field is optional; an intro under a
page title; help for a flow step.

**Written, in one short sentence:** errors, blockers, permission and offline notices; a consequence (cost or AI
allowance, overwrite, delete, publish, cannot be undone, unsaved work at risk, what is not kept); food-safety,
allergen, nutrition, "not checked" and AI-made caveats; live facts, format and size limits, and the creator's own
words.

A choice keeps a hint only where its label alone cannot tell it from its neighbour, at about six words. An empty
state keeps its title and action, and a description only when it says where to go or what to do that no button
shows. An intro or hint on a form section is for a fact about the whole part, never its heading again. How to move
something by keyboard is read out rather than drawn: `cp-sr-only`, attached with `aria-describedby`.

### What the product says about the thing on screen

Saved, refused, shelved, still working: one sentence, in a `CpNoticeComponent`. The recipe editor worked the
shape out as a `.banner` family and every screen written after it either copied those rules or drifted from
them — by the time this became a component there were four private versions of it.

Tone never carries the meaning on its own. Each of `neutral | success | warning | error` brings a glyph as well
as a fill, because someone who cannot tell two hues apart still has to be able to tell "saved" from "could not
save"; a consumer may replace the glyph but not switch it off. Liveness is the consumer's: it sets
`role="status"` or `role="alert"`, since only the consumer knows whether the sentence interrupts. A live region
also has to be in the DOM _before_ it has text to be announced reliably, which is what `quiet` is for — it
holds the place without a fill, padding or glyph. Content is projected, so an inline `Reload latest` sits in the
flow of the sentence it belongs to rather than under it.

Three utilities in `global.scss` carry the rest of what features kept re-declaring: `.cp-muted` for supporting
copy, `.cp-actions` for a wrapping row of buttons under the thing they act on (it takes no room while it has
no buttons in it), and `.cp-disclosure` for a `<details>` whose summary would otherwise sit under the 40px
target. A feature stylesheet neither restyles one nor keeps a private `.muted` or `.actions` beside it; the
build fails on either.

### Generated content

What a model made says so in words, wherever it is on screen and until the creator accepts it or replaces it
with their own (AU.3.1). `CpGeneratedLabelComponent` is the mark: a ✦, hidden from a screen reader, and the
words, which come from `kind` and are never passed in — "Drafted by AI" for words, "Made by AI" for a picture,
"Read by AI" for a reading of something the creator supplied. Before it the product said this four ways
("Written for you", "Written by AI", "AI generated", "Generated", "AI suggested"); one fact gets one sentence.
The two vocabularies held in TypeScript that said "Written for you" moved with their pages (AU.6.3). Brand setup
marks a drafted part with the label, not a pill. A saved prompt carries the label on its card and in its head,
and its source's own words, "Written for you" among them, are left only in "Where it came from", which is a fact
about the record, not the mark.

- **The label alone** goes where generated output already has an edge of its own: a post's card head, a
  long-form section's marks, under the alt-text field. A box around a card would be a box in a box.
- **`CpGeneratedComponent`** is the surface, for output that has none: the label first, the output, then the
  creator's decisions in `[cpGeneratedActions]` — accept, edit, discard — always last and taking no room when
  there are none. It is a group named by its label, so a screen reader hears "Drafted by AI" before the content.
- **A set of edged items takes the surface once, round the set** (AU.5.2): a grid of concepts or of pictures, each
  a card or a tile. The set has no edge of its own, and what the creator does with the set as a whole — try
  another brief, tidy away the rest — belongs in its `[cpGeneratedActions]`. One mark for the set, never one per
  item; a single edged item keeps the label alone.
- **Neutral, never a tone.** The label's edge and the surface's are a dashed `--cp-border-control`: the edge a
  creator already reads as "you can change this", dashed because a draft is not finished. Purple would put a
  second tone on four toned tools and make a tone mean "made by AI", which "Warmth inside the app" rules out.
  A record whose _kind_ is AI-made — a DAM asset, a prompt's source — keeps its `cp-badge`: that is what the
  thing is, not a draft awaiting a decision.
- **Provenance is the feature's text.** What made it and when, composed from what the server returned
  ("Venice, flux-dev", "gpt-4o · 25 Oct, 08:30"), and left out rather than guessed when it returned none. Never a
  prompt body, which is the creator's material, and never a token count or cost, which live on the allowance
  screen.
- **The words claim origin, not quality.** "Drafted by AI" says who wrote it, not that it is right, safe or
  checked. Any caution is a sentence of the feature's beside the label — "look that it shows the dish as
  written", "check it and change anything that is wrong" — and a reading always comes with one telling the
  creator to check it against the original, because "read" can sound like "verified". The words live in
  `CP_GENERATED_LABELS` and nowhere else, so a change to them is made there once.
- **Presentation only.** Neither part saves, accepts or discards anything, or decides when it shows. The feature
  takes the label away the moment the creator's own words replace the model's.

### Fitting a form into the width it has

Two CSS traps cost real time here, both worth recognising rather than rediscovering.

A grid track declared `auto` — which is what every `display: grid` gets when no `grid-template-columns` is given — has a floor of its content's **max-content** width. So one wide descendant, or one child with a `max-width`, can hold an entire single-column grid wider than the container and push the page sideways. Single-column layout grids that must be able to shrink take `grid-template-columns: minmax(0, 1fr)`. For the same reason a reading measure belongs on a wrapper that is free to shrink, not on the control itself, where the `max-width` simply becomes the track's floor.

`minmax()`'s first argument is also a hard floor, so `repeat(auto-fit, minmax(26rem, 1fr))` keeps a single 26rem track in a container narrower than 26rem instead of shrinking. Where the pattern is genuinely "as many as fit", clamp the floor: `minmax(min(26rem, 100%), 1fr)`. Where the content is a fixed pair, say so with `repeat(2, minmax(0, 1fr))` under a container query — `auto-fit` on a fixed pair lays down a third track on a wide monitor that nothing will ever fill.

### Composing a control into `CpFieldComponent`

`CpFieldComponent` owns the label, hint and error of a field, and styles any `input`, `select` or `textarea`
below it. A control that is more than one element — a combobox with a popup, say — composes _inside_ it rather
than replacing it: the consumer passes the field's `forId` to the control, which puts that id on the real input,
so the label labels the thing a screen reader lands on. `CpComboboxComponent` is the reference.

Three consequences worth stating. Such a control must not restyle the text input itself, or it will drift from
every other field in the product — the one sanctioned exception is making room for its own furniture, which is
why `CpComboboxComponent` reaches in for a single `padding-inline-end` and nothing else. It is therefore only
supported inside a field — used bare, its input is unstyled, which is a defect in the consumer rather than in
the control.

And because it inherits the field's ordinary input styling, it has to say that it is more than an input. A
combobox that looks exactly like a text box _is_ a text box as far as anyone can tell: a creator clicks it,
nothing happens, and the picker is reported missing. So a composed control carries its own affordance — a
caret, and a pointer gesture that opens it — while leaving keyboard focus alone, since tabbing past a field is
not a request to open anything.

And because the control is projected, no template binding can reach it — so `CpFieldComponent` writes
`aria-describedby` (the hint, then the error) and `aria-required` onto it after each render. Without that the
`*` and the hint are decoration: three consumers had already worked around it by wiring `aria-describedby`
themselves. A consumer's own value is merged rather than replaced, since a control may be described by
something the field knows nothing about.

Marking optionality is the inverse: only required fields carry the `*`, and nothing else is said about it.
Marking one optional field among a dozen unmarked ones makes the rest read as required.

### Native form controls and `color-scheme`

`themes.scss` sets `color-scheme` per theme, which is what makes native scrollbars and form controls follow the
theme instead of fighting it. The cost is that any control left unstyled is painted by the browser under that
scheme: an unstyled checkbox in dark mode renders its **unchecked** box as a dark filled square, which reads as
checked at a glance, and it arrives at 13×13 with no author focus ring — under both the 40px target and the
"never by colour alone" rule. A text input escapes this because `CpFieldComponent` already restyles it.

So a control this system offers is drawn, not left to the scheme. Drawing one means `appearance: none`, after
which every state — unchecked, checked, hover, focus, disabled — has to be authored anyway, which is why it
belongs in one library component rather than in each feature's stylesheet. `CpCheckboxComponent` is the
reference: the real input stays in the DOM, focusable and in the accessibility tree, and is only visually
replaced by a box beside it, so keyboard behaviour and what a screen reader announces stay the browser's. Its label is control-sized; a surface read from further away sets `--cp-checkbox-font-size` on the host to a type token.

`CpChoiceGroupComponent` is the same rule applied to a _set_ of answers, and the shape to reach for whenever a
form asks the creator to choose rather than to type. Two or three short answers that switch a form between modes — the scaling tool's Factor or Yield — take `layout="segmented"`: one joined bar, the picked segment a solid primary pill with no edge of its own, so the bar keeps the only outline. Not a switch: a switch is on or off, and names only one of two answers. Its options are **tiles**: the whole option is the target,
which is what keeps an option carrying a label, a line about what it means and a sample sentence scannable, and
what gets it past 40px without each feature inventing padding. A picked tile fills `--cp-primary-soft` behind an
evergreen border and answers the pointer with the interactive card's own lift, so choosing reads as the same
gesture as the rest of the product. It takes one answer or several, and a `max` disables the unpicked rest at
the cap rather than letting a pick disappear.

A single-answer group has no deselect — a radio cannot be unticked by clicking it — so a question that must be
answerable with _no answer_ gives that its own option. The brand questionnaire's "Not sure yet" is one, and it
stands for the empty answer rather than being stored as a choice.

A choice group is a form's answer. Comparing rich alternatives where choosing _does_ something — a studio's
concepts — is `CpOptionCardComponent` instead ("Choosing between options").

### Tabs, anchor navs, and one Save

Tabs switch between alternative views of a thing. The danger in using them for parts of _one_ form that a single Save writes is that a panel nobody clicked can hide unsaved edits and validation errors, leaving a "there are unsaved changes" indicator able to say only that _something_ changed, never where. That danger is answerable, and `RecipeEditorComponent` is the reference for how: its `Edit` area is split into General, Ingredients and Instructions tabs, and

- dirty state and the baseline snapshot are per **form**, never per panel, so the indicator lights for an edit in any tab and one Save writes all of them;
- a field error reveals itself — `revealFirstFieldError()` selects the tab holding the field before scrolling to and focusing it, which it must, because a panel renders its content only once its tab has been selected and keeps it merely `hidden` afterwards;
- panels stay mounted once opened, so no edit is discarded by looking somewhere else.

Without those three, prefer one scrolling surface. Tabs stay the right control for the genuinely separate journeys beside the form (Media, History, Test kitchen, Readiness, Publish), which read a _saved_ recipe.

The recipe's tools are not one of those tabs. Scaling, converting, yield and display, and the four AI requests used to be a tab holding a second tab set of seven; they are now one **Tools** control in the page head that opens the wide drawer beside the recipe, so a scaled recipe or a proposed change is read next to the recipe it was made from and the editor has one level of tabs fewer. What holds for it:

- **It is locked by what locked the tab, and says so in the same words.** Before the first save there is no saved recipe for a tool to read. The control is `aria-disabled`, not `disabled`, so it can still be reached and is described by the line that explains the greyed-out areas, which still names Tools. Unsaved edits do not lock it: each tool says for itself what a dirty form means for it.
- **The drawer opens on the list of tools, then on the tool that was last open.** Choosing a tool puts its name in the drawer's heading and an "All tools" control above it, which takes focus, because the button that was pressed went with the list.
- **A tool is mounted the first time it is chosen and then stays alive, drawer shut or not,** exactly as a visited tab panel does. A request that is running goes on being watched and a proposal nobody has answered is still unanswered on reopening. So closing the drawer accepts nothing, discards nothing and abandons nothing, and asks nothing. While a revision or adaptation request has been sent and not yet answered, the page head says in words that Tools has a request to come back to; it does not claim to know whether that request is still being written, is ready or has failed, which only the tool knows. The two advisory tools return something to read and nothing to decide, so they are never counted.
- **The drawer adds no shortcut.** Applying a calculation still goes through the editor's one handshake — confirmation, the recipe's token, a new version — and an AI change is still a diff reviewed in the tool before anything is written. What an apply did is said inside the drawer as well as on the page, because the page behind an open drawer is inert.

Inside a long surface, a **`CpAnchorNavComponent`** moves a reader between named sections. It is navigation, not a second tablist: every item is tabbable in order with no roving tabindex, and everything it names is present and submitted whether or not it is in view. Render it only when there is something to navigate — two or more sections — and never as an empty shell. The gutter it sits in belongs to the consumer: gate the two-column layout on the nav actually being rendered, or the content itself lands in the nav's track and every field inside it stacks into a narrow strip.
