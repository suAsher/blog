# Visual system

Growth rings are the site's one illustration, taken from its own line 让知识生长. An indigo cover with coloured arcs opens the login page, the home page and the public blog. Everything else is a pale blue-grey (or ink-blue) canvas with solid cards, one indigo for actions and links, and topic colours that carry meaning. There is no idle animation: the login rings draw once, and not at all under reduced motion. Light and dark share the same semantic token names. System fonts and inline SVG keep the interface independent of external font and image services.

## Growth rings and topic colour

- `src/lib/rings.ts` draws every ring from a text seed, so the same article always gets the same mark. More reading time means more rings (three to eight).
- `GrowthRings.astro` renders covers and page backdrops at build time; `articleRings()` in `src/scripts/shared.ts` draws article marks in the browser. Only a chosen cover image replaces the featured article's rings.
- `toneOf(category)` gives each category one of six tones through `data-tone`. `data-section` on the body gives each destination one colour for its navigation item and page backdrop.
- `src/styles/components/growth-rings.css` holds this layer and loads last. Panels placed over a backdrop need an opaque background.
- The public blog's CSP forbids inline styles, so `auth/public/templates/rings.html` uses attributes only. After changing the generator run `node scripts/generate-public-rings.mjs`.
- The login page is public: its ring labels name general subjects, never anything read from the articles.

## Article opening and paper

- An article opens on a full-width cover of dark ink, lit by its topic colour from behind its own rings. `Go 100｜重试之前…` is set as a small line and a headline, and a numbered chapter carries its number at the heart of the rings. The stored title and the heading's text never change.
- The text lies on a sheet of paper over the foot of the cover. The sheet's margins are added outside the reading width, so line length still follows the reading settings.
- Topic colour marks where something begins and nothing else: the light on the cover, the mark before a heading, the thin line of a quote or a chapter card, the dot of a badge. Header, links, buttons, active states, inline code, tables and progress use the neutral colours and the one accent. `.prose` sets `--tone` to the accent for that; `--chapter` still holds the topic colour.
- The public bar has the cover's ink over the cover and is the ordinary bar once the cover has passed (`src/public-reader/length.ts`).
- Titles use weight 640, 1.25 line height and −0.02em. Heavier weights turn PingFang into its boldest cut beside a different Latin one.
- Private styles are in `src/styles/article/cover.css`. `auth/public/cover.go` is a port of the generator in `src/lib/rings.ts`; `cover_test.go` and `article-cover.spec.ts` fail when the two sites would draw different covers.

## Reading components

`src/reader-kit/` holds code blocks, tables, pictures, formulas, diagrams and the larger view. The private reader imports it; `src/public-reader/` bundles it for public pages, and `npm run build` writes that bundle to `auth/public/reader/` for the Go service to embed.

- The text must be complete before any of this runs. Copying always takes the original text, never what is drawn.
- Tools appear only when they help: folding and 返回行首 when a block overflows, the larger view for wide or tall blocks. A one-line command shows only its copy button.
- Only the block scrolls sideways, never the page. Tables pin their first column when it names the rows.
- New elements inside the text are buttons, `aria-hidden`, or marked `data-reader-tools`, so saved annotations keep their place.
- `kit.css` may use only variables that both sites define.

## Directory and reading order

`auth/catalog` reads the structure out of the index and the chapter guides and renders the tree, the directory pages and the one pair of reading links. The public site and the signed-in reader use the same HTML; `src/reader-kit/nav.ts` only adds what a page of links cannot do. The tree stands beside the text from 1400 px and shows only the section being read until 展开全部章节 is pressed; below that width a 章节 button opens the same directory as a panel. The panel has one step in the history: Back and Esc close it, and choosing an article replaces that step.

Nothing in the directory may change the order or wording inside `#article-body`, because annotations are found by the text around them. A hand-written pager that repeats the page's own links is hidden there with `.is-told-below`, not removed.

## Lists and the header

One classification is shown to readers: the chapters of the directory, in the order of its index. The names of its divisions are never shown. The front of the list is the stage described below, with the newest articles under it; a category has a page of its own; 最新 is the only list by time and leaves indexes and guides out. A group with more than six chapters is a course: it is one entry and shows its chapters inside. Categories, series and tags stay in the data and in addresses, and appear as one removable chip when a link used them. Counts are shown as the answer to a search or a filter, and once on the front as the size of the site.

`src/reader-kit/menu.css`, `menu.ts` and `stage/` serve both sites; the HTML comes from `auth/catalog/templates/browse.html`. The bar holds 分类, 最新, 技术目录 and, signed in, 工作台. The entries are `<details>`, so they open without a script. Below 860 px they become one full page behind the menu button. On an article the bar has the cover's ink; above a stage it is as dark as the stage.

### The stage

A category is drawn as rings of metal, one for each of its sections (for a course, one for each chapter), as wide and as tall as that section is rich. The title seeds the outline, so a category always looks the same. `stage/shape.ts` holds the numbers, `shaders.ts` the material, `stage.ts` the drawing in plain WebGL 2 without a library, and `index.ts` the behaviour.

- **Front:** all names stand in one row along the foot, a column for each group; the one pointed at stands on the stage, with its name and first articles on the left. Nothing changes by itself. The names stand by chapter number, as in the directory, with air between groups; colours follow the order of the index. On a phone the name of the site, one line, two ways in and all categories come first, and the sculpture is the air behind them.
- **One category:** the plan of its rings on the left, its sections and articles on the right. The ring of the section being read stands up; a ring can be pressed to go to its section.
- **Long categories:** more than 20 articles bring a bar that stays in sight, with a field for words or a lesson number and a list of sections (`stage/tools.ts`).
- **One set of rules:** `terms.ts` repeats the word rules of `auth/catalog/search.go`; a unit test compares their short names.
- **Overlays:** `overlayEntry()` and `holdPlace()` in `dom.ts` keep the reader's place by element, not by distance, because a turned window has other lengths.
- **Coming back:** `recent.ts` marks the article this tab showed last with 刚刚读过 and returns the focus to the link that was followed. It is kept in session storage only.
- **Rules:** the stage is dark in both appearances. Names of divisions from the index are not shown. Everything is a link in the HTML; the drawing is `aria-hidden` and loads as its own file (about 7 KB compressed).
- **Fallbacks:** `prefers-reduced-motion` gives a still picture. A slow machine first gets fewer pixels, then no shadows; below nine frames a second, or without WebGL, the rings are drawn flat. Drawing stops when the canvas is out of sight.
- Use `data-hue` on ring elements. `data-tone` belongs to article covers and changes `--tone`.

The signed-in bar adds 工作台, which holds everything that is not reading by subject, a search field, a new note, and one menu for appearance, account and signing out. The classification it last showed is kept in the tab's session storage and removed when signing out.

An article's cover says where the text belongs, its title and its length; tags follow the text, and the toolbar keeps the rarer actions under 更多.

### The board

`/board/` is the administrator's page (`src/scripts/board/`, `src/styles/board.css`). It is dark in both appearances by redefining the tokens on `body:has(.board)`. Its sculpture is the same stage with a ring for each chapter (`rings.ts`): width from the number of articles, height from the reads. Amounts use one colour in steps; green, amber and red are kept for states and always come with a sign and words. Every mark names its value when pointed at, and the days also stand in a table. Before anything was counted, a chart says since when it counts instead of showing zeros.

## Tokens and ownership

`src/styles/tokens.css` is the single source for theme colors, type scale, spacing, corner radii, shadows, content widths, motion timing and layer levels. `data-theme` on the root is always the resolved `light` or `dark`; `data-theme-mode` also records `system`.

## Appearance switch

`auth/public/theme.js` is the only implementation. The private pages, login and offline page inline it through `ThemeInit.astro`, so the saved choice applies before first paint; the public blog serves the same file as `/blog/theme.js`. It follows the device by default and stores `light` or `dark` in `asher-theme`; choosing 跟随系统 removes the entry. Open tabs follow each other. `ThemeMenu.astro` and `auth/public/templates/layout.html` hold the same menu markup. The public stylesheet repeats the token values, because it cannot load the private bundle: change both files together.

| Role | Token | Use |
| --- | --- | --- |
| Canvas and panels | `--bg`, `--surface`, `--surface-raised`, `--surface-glass` | Quiet canvas, cards, active controls, translucent panels |
| Text hierarchy | `--text`, `--muted`, `--faint` | Titles/body, descriptions, supporting metadata |
| Edges | `--line`, `--line-strong` | Separators and panel outlines |
| Primary action | `--accent`, `--accent-strong`, `--accent-bg` | Main buttons, active states, reading progress |
| Text on accent | `--on-accent` | Labels on primary buttons |
| Categories | `--violet`, `--warm`, `--green`, `--coral`, `--blue` and their `-bg` pairs | Topic tones, section colours, drafts, cautions |
| Cover | `--cover`, `--cover-deep`, `--cover-ring`, `--on-cover`, `--mark-*` | The indigo cover and its arcs, in both appearances |
| Information | `--blue`, `--blue-bg` | Context notices and supporting surfaces |
| Feedback | `--danger` | Error text |
| Interaction | `--hover`, `--scrim`, `--scrollbar` | Hover fill, dialog backdrop, the thin bar of every scrolling area |
| Elevation | `--shadow`, `--shadow-raised` | Menus and dialogs only; cards use a border |
| Scale | `--space-1` through `--space-9`, `--text-xs` through `--text-display` | Shared dimensions for new components |
| Shape | `--radius-sm` through `--radius-xl`, `--radius-pill` | Controls, panels, pill navigation |
| Motion | `--duration-fast`, `--duration-normal`, `--duration-reveal`, `--ease-out` | Interaction feedback and cover transitions |

Use semantic variables in new features. Feature-specific dimensions can remain local; the formatted legacy rules intentionally retain their existing cascade while the shared finished surfaces provide the current product appearance.

## Stylesheet structure

`global.css` is an explicit import manifest. Its order is significant:

1. Original home and collection structural rules.
2. Canonical tokens and base elements.
3. Site shell, overlays, information pages and their existing responsive rules.
4. Command menu, page transitions, page headings and the appearance menu.
5. Shared finished surfaces, discovery page surfaces and final responsive polish.
6. Growth rings, topic tones and section colours.

`home.css` imports the hero, cards, breakpoints and enhancements in order. `components/page-heading.css` sets one title scale for every page. `manage.css` imports workspace, editor, import dialog, responsive rules, and focus/insertion controls in their prior order. These splits followed a formatting-only pass; they do not introduce cascade layers or reorder media queries.

`article.css`, `reading-tools.css`, `content-blocks.css` and `lab.css` remain feature styles. Reader and editor canvases use the flat background and native scrolling. Shared reading defaults remain 19px, a 760px text column and a line height of 2, with existing bounded user preferences taking precedence.

## Login resource boundary

The login document requests only the existing `/login-assets/login.css` URL. Astro's local integration composes `tokens.css` and `theme-menu.css` with the login stylesheet for development and production output. Do not add an import from login to an `/_astro/` file, copy theme definitions into the login source, or broaden authentication exceptions. The generated public login CSS must contain the tokens before its structural rules.

## Responsive and accessible behavior

At 700px and below it becomes the existing six-destination second row. The mobile primary button is at least 44px high. Content cards become one column below 500px. About-page values become individual cards on smaller displays.

Reader layouts switch to the disclosure table of contents at 900px, matching the reading-width breakpoint. The fullscreen image dialog explicitly resets generic dialog margins so its top edge starts at the viewport top.

Decorative brand lettering and shortcut badges are rendered through CSS pseudo-elements on empty, accessibility-hidden elements. This keeps decorative characters out of both accessible names and visible-label text matching. Search's visible label matches its accessible name. Native links and controls keep their original identifiers and interactions. Focus outlines use the active accent token.

Native cross-document view transitions remain enabled. Cover transitions use the `article-cover` name only for a real cover. Reduced-motion rules disable the browser's view-transition pseudo-element animations as well as ordinary element animations and transitions.

## Verification

`tests/e2e/visual-design.spec.ts` checks both themes' login/application token parity, fullscreen image viewer geometry, the 860px table of contents layout, and early visibility plus minimum size of the mobile exploration action. `tests/e2e/theme.spec.ts` covers the appearance switch across private, login and public pages, and checks text contrast in both themes. The image offset and intermediate-width TOC tests were observed failing before the fixes and passing afterward.

Visual review should include dark and light themes at desktop, tablet and mobile widths, with real sample content and the empty/error states. Use the existing authenticated test fixture when checking a deployed private environment; never include real document content or credentials in public screenshots.
