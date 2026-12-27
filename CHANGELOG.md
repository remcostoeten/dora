# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Features

- The connection dialog shows the sources next to the details and keeps what you typed for each source
- Press Ctrl or Cmd+V anywhere in the connection dialog to fill it from a URL, an env file, a config snippet or separate host and user variables
- Enter tests the connection and then connects, and Ctrl or Cmd+Shift+Enter connects without a test. Both shortcuts can be changed
- SSL is a list of the modes each engine supports instead of a switch
- Connection URL fields color the scheme, user, password, host, port, database and options (#379)
- Numbers in the data grid align by column type, so an edited decimal stays on its side of the column
- Web version: connect your own Neon databases, which are saved encrypted in your browser
- Web version: edits to the demo survive a refresh, and Reset demo brings the sample data back

### Bug Fixes

- Web version: menus and popovers stay in place at any UI zoom (#388)
- Web version: deleting a demo row that other rows reference works, and Undo restores what went with it (#388)
- Web version: databases it cannot open are no longer saved, and passwords that older versions stored in plain text are removed

## [v0.49.0] - 2026-12-21

### Features

- Edits, deletes and undo find a row by its primary key, so they land in the right row after a reload (#350, #354, #372, #376)
- Neon: pick the organization, project, branch, database and role, pooled or direct (#356)
- Import CSV files and seed test data in batches, with progress, Cancel and a count of what was saved (#362)
- Connection setup shows how well each engine is supported and lists the known gaps of beta engines (#322)
- SQL results stay editable behind Postgres connection poolers, on Turso and on Cloudflare D1 (#350, #372)
- The old result stays on screen while a query runs, and Cancel stops only the query in that tab (#357)
- The table view shows how to edit a cell, why a table is read-only and whether a change was saved (#363)
- Foreign keys, JSON cells, SQL results and menus can be used with the keyboard, and Dora follows the reduced motion setting of the system (#364)
- Themes have more contrast, focus is easier to see, and text sizes and status colors are the same everywhere (#359, #360, #368)
- The screens for Supabase, Turso, PlanetScale, Vercel, Xata and Cloudflare share one layout, with a Retry for every list (#367)
- The updater shows formatted release notes and leaves installs from a package manager to that package manager (#324)
- The browser demo runs a real Postgres through PGlite (#320), and `?tour=0` keeps its welcome tour closed (#317)
- The ORM cockpit focuses on Schema Diff. The Drizzle-only Migrations tab is gone, and Dora warns before you run generated SQL, because that skips your project's migration history

### Bug Fixes

- Local SQLite files open with upstream SQLite, which fixes `iif()` and shows the engine version (#316, #338)
- Saved connections and keys stay intact when the system keyring is locked or fails. Renaming a connection can no longer overwrite details Dora could not read (#328, #369)
- Batch changes on Postgres and SQLite are saved completely or not at all, and can no longer mix with another edit (#347)
- A value that is too long for its Postgres column gives an error instead of being cut off (#372)
- The row count is right for results of more than one row on MySQL, MariaDB, SQL Server and Turso, and results of more than 500 rows on D1 and PostHog show all their rows (#372)
- Undo and redo run one at a time and say why they failed (#354)
- A cancelled query no longer flips back to running (#370)
- Dora no longer crashes when another program drops an index or constraint while the schema loads (#334, #375)
- The SQL console no longer runs or overwrites the wrong thing, and several buttons no longer save, delete or report the wrong thing (#344, #348)
- Dump and backup are only offered on engines that support them, in the right format (#330)
- Connection errors, empty tables, Turso and Docker explain what to do next (#358)
- The app fits its window at every zoom level, and controls no longer overlap in small windows

### Performance

- A write no longer reloads the whole schema. Known row counts are updated in place (#366)
- Settings, the welcome tour, the changelog and the Docker tools load only when you open them (#365)
- Inter and JetBrains Mono come with the app, so it looks the same without internet (#352)

### Other

- Dora is licensed under GPL-3.0-or-later, now with the full license text (#349)
- File, Docker and shell access go through typed Rust commands (#326)
- Every change is tested on Linux, macOS and Windows and against real databases (#318, #329, #355)
- The README, security docs and website describe what the app does today (#361)

## [v0.48.0] - 2026-12-11

### Bug Fixes

- fix(studio): show rows for small streamed SQL console results

- fix(connections): read pasted env files and URLs from any dialog field

- fix(ui): drop scroll arrows from popper select menus

- fix(palette): keep arrow-key selection when the list scrolls in WebKit

- fix(palette): open with Ctrl+K from the SQL editor



### CI/CD

- ci(live-db): turn off Valkey snapshots during the live tests



### Chores

- chore(aur): update dora to 0.47.0

- chore(studio): remove unused local use-shortcut copy

- chore(format): skip generated files in oxfmt and format the rest

- chore: remove unused code and fix oxlint warnings

- chore(studio): remove modules and barrels nothing imports

- chore(marketing): remove unused feature cards and components

- chore(studio): remove code only tests used, with its tests



### Documentation

- docs(release): add v0.48.0 release notes



### Features

- feat(docker): add container context menu with ctrl multi-select



### Performance

- perf(typecheck): run the typecheck on TypeScript 7 (#315) (#315)

- perf(settings): apply editor font size when the slider is released



### Testing

- test(contract): check commands calls in the studio source

- test: drop duplicate and self-testing tests, merge overlapping files

## [v0.47.0] - 2026-12-07

### Bug Fixes

- fix(ai): prefer live model lists and report unknown pricing (#308) (#308)

- fix(studio): render grid pages over 100 rows after virtualizer move



### Chores

- chore(aur): update dora to 0.46.1

- chore(scripts): add desktop:run and desktop:build:run for Wayland GPU launch

- chore(scripts): use --no-bundle in desktop:build:run via desktop:build:bin



### Documentation

- docs(readme): add browser app link and agent access MCP section (#313) (#313)



### Features

- feat(ai): add custom OpenAI-compatible provider (#305) (#305)

- feat(provider): add Microsoft SQL Server support (#306) (#306)

- feat(studio): theme switcher in the bottom bar (#307) (#307)

- feat(studio): configurable window control position (#309) (#309)

- feat(settings): one section at a time with new groups and section reset (#311) (#311)

- feat(settings): Settings v2 redesign, workspace/grid/editor controls & maintenance tools (#312) (#312)



### Other

- Streamline CI and release workflows (#303) (#303)



### Performance

- perf: optimize DataGrid scroll, SQL console typing, result windowing, cell caches, and SQLite query dispatch



### Refactoring

- refactor(ai): send a real messages array to providers (#310) (#310)

## [v0.46.1] - 2026-12-03

### Bug Fixes

- fix(web): make the browser studio look like the desktop app (#302) (#302)



### Performance

- perf: faster startup, grid scroll and view switches in WebKitGTK (#301) (#301)

## [v0.46.0] - 2026-11-23

### Bug Fixes

- fix(release): publish Flatpak bundles as run artifacts, not release assets (#298) (#298)

- fix(workspace): never land on a connection that no longer exists

- fix(data-grid): make the selection action bar and row actions reachable from the keyboard

- fix(docs): restore the Fumadocs layout classes in the Cloudflare build



### CI/CD

- ci(release): cut releases from Release Render instead of the dispatch workflow (#299) (#299)



### Chores

- chore(aur): update dora to 0.45.0



### Documentation

- docs: update connection guides for the new connection dialog and list Redis and Valkey support



### Features

- feat(updater): surface available updates app-wide

- feat(performance): add a performance view and icon rail shortcuts

- feat(mcp): add agent access through a local MCP server (#300) (#300)



### Performance

- perf(schema-map): cut canvas repaints and drop the duplicate table sidebar

## [v0.45.0] - 2026-11-18

### Chores

- chore(aur): update dora to 0.44.0



### Documentation

- docs(release): draft notes for v0.45.0

- docs(release): add settings, schema diff, docker and distribution changes to v0.45.0 notes



### Features

- feat(studio): new side rail icons, splash snapshot and batched row writes (#284) (#284)

- feat(kv): use the shared illustrated empty states in the Redis / Valkey workspace

- feat(connections): animated provider glyphs in the source picker

- feat(schema-map): redesign the schema visualizer

- feat: settings view redesign, safe 64-bit integers and batched row duplication

- feat(settings): redesign the settings view (#286) (#286)

- feat(orm-cockpit): redesign the schema diff view (#287) (#287)

- feat(docker): redesign the containers view (#288) (#288)

- feat(release): ship every channel and the arm64 builds (#285) (#285)

## [v0.44.0] - 2026-11-15

### Bug Fixes

- fix(ui): finish outgoing tooltip exit when the next one opens

- fix(ci): match the Docker heading in docker-view test and pin Playwright jobs to ubuntu-24.04 (#283) (#283)



### Chores

- chore(aur): update dora to 0.43.0



### Documentation

- docs(release): curated notes for v0.44.0

- docs(release): add Redis TLS, cluster and SSH tunnels to v0.44.0 notes



### Features

- feat(onboarding): polished tour spotlight and anchored card (#276) (#276)

- feat(studio): illustrated empty states across the app (#278) (#278)

- feat(connections): two-step connection dialog with URL detection

- feat(desktop): paint the last session's shell on the launch splash (#281) (#281)

- feat(docs): rebuild /docs on the docs-boilerplate UI (#279) (#279)

- feat(kv): TLS without verification, cluster mode and SSH tunnels for Redis (#282) (#282)



### Performance

- perf: GPU rendering on Linux and single-commit interactions (#280) (#280)

## [v0.43.0] - 2026-11-05

### Bug Fixes

- fix(marketing): respect the analytics opt-out flag for Spoar (#260) (#260)

- fix(marketing): stop the homepage scrolling sideways and fix its phone layout (#262) (#262)

- fix(ai): retry without temperature when newer models reject it (#268) (#268)

- fix(shortcuts): stop hidden views from swallowing keys (#267) (#267)

- fix(sql-console): run and save the text that is in the editor (#270) (#270)

- fix(security): create the encryption key once under concurrent first use (#274) (#274)

- fix(connections): accessible, faster new-connection dialog (#269) (#269)

- fix(studio): stop per-keystroke queries and stale grid state (#266) (#266)

- fix(sql-console): run the selection and keep AI inputs usable while streaming (#271) (#271)

- fix(studio): keyboard query tabs and history, lighter palette and resize (#272) (#272)

- fix(studio): smoother column resize, row details dialog, quieter Docker cards (#273) (#273)



### CI/CD

- ci(marketing): deploy the vinext build to Cloudflare Workers (#264) (#264)



### Chores

- chore(aur): update dora to 0.42.2



### Features

- feat(kv): Redis and Valkey key-value studio (#263) (#263)

## [v0.42.2] - 2026-10-18

### Bug Fixes

- fix(desktop): harden connections and land the marketing refresh (#258) (#258)



### CI/CD

- ci(release): sign and notarize the macOS bundle when Apple credentials are set



### Chores

- chore(aur): update dora to 0.42.1

- chore(marketing): add a vinext Cloudflare build alongside the Next build



### Documentation

- docs(metadata): refresh the product description across stores and the site



### Features

- feat(marketing): send analytics to Spoar v2 alongside v1 (#259) (#259)



### Performance

- perf(studio): cut overlay, animation and storage cost behind laggy modals



### Refactoring

- refactor(marketing): send analytics to Spoar v2 only (#261) (#261)

## [v0.42.1] - 2026-09-22

### Bug Fixes

- fix(desktop): accept ecto:// URLs, decode Ecto-typical Postgres types, speed up PK introspection (#256) (#256)

- fix(desktop): restore Monaco rendering in packaged Linux builds (#257) (#257)



### Chores

- chore(aur): update dora to 0.42.0

## [v0.42.0] - 2026-09-16

### Chores

- chore(aur): update dora to 0.41.1



### Documentation

- docs(release): curated notes for v0.42.0



### Features

- feat(studio): dump a database to the filesystem from the connection context menu (#255) (#255)

## [v0.41.1] - 2026-09-15

### Bug Fixes

- fix(studio): survive a full localStorage and stop logging closed connections as monitor failures (#249) (#249)

- fix(release): keep CHANGELOG newest-first and match bracketed version headings (#253) (#253)



### Chores

- chore(aur): update dora to 0.41.0



### Documentation

- docs(readme): restructure around engines, providers and features (#252) (#252)



### Features

- feat: always enable animations in the desktop app and marketing site (#244) (#244)

- feat: data-file session UX rework, follower CSV diff, and duckdb_helper packaging fix (#245) (#245)

- feat(studio): render code and migration diffs with @pierre/diffs (#247) (#247)

- feat(studio): dock the AI assistant toggle in the navigation sidebar (#248) (#248)

- feat(desktop): mirror introspected schemas to disk for a cold-start sidebar (#246) (#246)



### Performance

- perf(desktop): warm the editor host during boot and drop the unused App.css (#251) (#251)



### Refactoring

- refactor(studio): inline create-container panel and grid/console/onboarding polish (#250) (#250)

## [v0.41.0] - 2026-08-27

### Bug Fixes

- fix(grid): commit the snapshot paint before issuing the refresh fetch (#238) (#238)

- fix(studio): self-host Inter and JetBrains Mono and rework the view loading shell (#239) (#239)



### Chores

- chore(aur): update dora to 0.40.0



### Documentation

- docs(release): curated notes for v0.41.0



### Performance

- perf: overhaul the connection-open path on every engine (#237) (#237)



### Refactoring

- refactor(ai): unify providers behind an AiClient trait with per-provider model memory (#236) (#236)

## [v0.40.0] - 2026-08-26

### Bug Fixes

- fix: restore clean TypeScript validation (#228) (#228)

- fix: duplicate rows with natural primary keys, new-row highlight, dead-connection toast silencing (#233) (#233)



### Chores

- chore(aur): update dora to 0.39.0

- chore: polish repository docs and promo captures (#226) (#226)

- chore(agents): consolidate skills under .agents/skills as the single root



### Documentation

- docs(release): curated notes for v0.40.0



### Features

- feat(marketing): rebuild the hero demo and re-capture every feature asset

- feat(desktop): redesign boot splash screen (#227) (#227)

- feat: CSV delimiter auto-detection and BOM handling (#232) (#232)

- feat: motion polish across the Studio (eight animation improvements) (#231) (#231)

- feat: focus and press states as a background tint across the Studio (#234) (#234)

- feat(grid): keyboard sort, context-menu key, rectangle-only shift selection (#235) (#235)



### Other

- polish repository and add instant marketing navigation (#229) (#229)



### Performance

- perf: performance contract, keep-alive views, normalized workspace store and windowed results (Tracks 0-3) (#230) (#230)


## [v0.39.0] - 2026-07-31

### Chores

- chore(aur): update dora to 0.38.1

- chore(skills): add project-local agent skill system



### Features

- feat: harden database safety and query lifecycle



### Other

- Revert "chore(skills): add project-local agent skill system"

- Reapply "chore(skills): add project-local agent skill system"


## [v0.38.1] - 2026-07-30

### Bug Fixes

- fix(release): ship macOS updater artifacts (.app.tar.gz + .sig) and fail loudly on a missing platform (#224) (#224)



### Chores

- chore(aur): update dora to 0.38.0


## [v0.38.0] - 2026-07-26

### Chores

- chore(aur): update dora to 0.37.0



### Documentation

- docs(changelog): curate v0.37.0 notes and sync in-app changelog data



### Features

- feat(studio): deterministic Drizzle ↔ SQL converters (#162) (#225) (#225)


## [v0.37.0] - 2026-07-26

### Highlights

- **Hide AI completely:** a new *Settings → Safety → Hide AI* toggle removes every AI surface from the app: the assistant panel and its corner button, Cmd+K query generation, the AI explain/fix actions, and all AI settings sections. For people who want a database client with no AI in it. (#222)
- **Onboarding tour:** a skippable, non-intrusive 5-step tour introduces the Data Viewer, SQL Console, Schema view, and Settings on first launch. It offers itself for the first three launches and never again once completed or skipped. (#222)
- **macOS-style window controls:** *Settings → Interface → Window Controls* switches the desktop window buttons between the custom style and macOS traffic lights. (#222)
- **Drizzle operator intellisense:** the Drizzle runner now shows signature help with live parameter tracking inside `eq()`, `between()`, `inArray()` and friends, plus hover documentation for all condition operators. (#222)
- **UI zoom:** Ctrl/Cmd + mouse wheel zooms the whole interface, with smooth delta accumulation.

### Editing safety

- SQL-console cell edits and row deletes no longer guess the primary key from any column merely named `id`, a heuristic that could silently update or delete *every* matching row on tables without a real primary key. The key is now resolved strictly from declared metadata (result or schema), which also means mutations finally work on tables whose primary key isn't named `id`. (#218)
- Buffered dry-mode edits now survive table switches, page/sort/filter changes, and live-monitor reloads: the grid repaints your unsaved values instead of silently reverting to database state. Closing the window with unsaved edits warns first. (#219, completes #213's partial apply and undo-by-primary-key work)
- Pasting into the grid is sanitized, cancelling a query in one SQL tab no longer aborts other tabs, and crashed views recover via a resettable error boundary. (#215)

### Reliability

- Connection hygiene: secrets are redacted from logs and errors, all provider API calls share one HTTP client with hard connect/request timeouts, MySQL pools are sized sanely and disconnect deterministically, and the connection monitor no longer grows without bound. (#214)
- Identifier quoting is canonical across every dialect's TRUNCATE/INSERT/UPDATE paths, so tables and columns with spaces, quotes, or reserved-word names are safe everywhere. (#216)
- A boot smoke test now runs in CI on every PR, failing if the studio doesn't render. (#217)
- Real dialect coverage: the grid mutation lifecycle (insert → update → delete → truncate) runs through the actual adapters against in-memory SQLite/DuckDB on every test run, and against live MySQL 8.4 + MariaDB 11.4 containers in a weekly CI job. (#221)

### Release pipeline

- The AUR, Homebrew, APT, Winget, Snap, and Flatpak publishing workflows now run *inside* the release run and fail it if any channel fails, so a green release means every channel actually published. (#220)


## [v0.36.0] - 2026-07-20

### Chores

- chore(aur): update dora to 0.35.1

- chore(deps): upgrade @remcostoeten/analytics to 1.7.0 (#189) (#189)



### Documentation

- docs(readme): new hero clip (browse → edit cell → run SQL), drop stale hero.webp

- docs(readme): refresh header + hero clip with command palette


## [v0.35.1] - 2026-07-17

### Chores

- chore(aur): update dora to 0.35.0



### Documentation

- docs(readme): lead with compressed demo tour, tighten intro


## [v0.35.0] - 2026-07-17

### Chores

- chore(aur): update dora to 0.34.0



### Performance

- perf(studio): cut re-renders, virtualize result tables, defer startup bundle (#188) (#188)


## [v0.34.0] - 2026-07-15

### Bug Fixes

- fix(docs): remove duplicate H1 from doc bodies



### Chores

- chore(aur): update dora to 0.33.0



### Documentation

- docs(installation): document Winget and APT install channels



### Features

- feat: refresh Dora promo and analytics


## [v0.33.0] - 2026-07-11

### Bug Fixes

- fix(release): ship arm64-only Homebrew cask, add tap docs

- fix(studio): keep the connection dropdown open across repeated deletes

- fix(backend): give every query a unique id so concurrent submissions don't clobber each other



### Chores

- chore(aur): update dora to 0.32.0

- chore(marketing): drop the postbuild SEO audit



### Features

- feat(marketing): instrument PostHog and show live HogQL stats

- feat(studio): build out the PostHog analytics dashboard

- feat(studio): infer column types for metadata-less query results

- feat: PostHog analytics dashboard, typed ad-hoc results, single-hue brand palette (#187) (#187)



### Refactoring

- refactor(studio): extract command palette internals, move palette to Ctrl+K

- refactor(marketing): derive the whole palette from one brand hue


## [v0.32.0] - 2026-07-08

### Bug Fixes

- fix(studio): fetch all result pages instead of only the first 50 rows

- fix(backend): issue a real cancel request for Postgres/CockroachDB queries



### Chores

- chore(aur): update dora to 0.31.0

- chore: docs polish, PostHog showcase, ORM cockpit link fixes, studio toolbar/ai-keys fixes (#186) (#186)


## [v0.31.0] - 2026-07-04

### Build

- build(winget): use standalone wingetcreate.exe (Appx unsupported on PS7)

- build(winget): submit generated manifests instead of wingetcreate update



### Chores

- chore(aur): update dora to 0.30.3



### Features

- feat(cli): add dora cli with various args for tests, deployment and debug (#184) (#184)

- feat: add Ctrl+Q shortcut to quit application

- feat(posthog): HogQL connector, built-in analytics dashboard, and browsing fixes

- feat(marketing): promote PostHog and rework the multi-connection showcase


## [v0.30.3] - 2026-06-29

### Features

- DuckDB-backed local file queries (CSV, Parquet, JSON) now run in a separate helper process instead of being linked into the main app binary, keeping the heavy engine out of the core download

### Bug Fixes

- the SQL and ORM editors now load reliably in packaged builds: Monaco and its fonts are fully self-hosted instead of being fetched from a CDN that the app's content-security policy blocked, which previously left the editor stuck on a blank loading state with mis-spaced text in release builds
- connection-refused errors now name the host that could not be reached instead of showing a generic message

### Performance

- data-viewer edits now apply instantly; optimistic updates no longer flash back to the stale value before the save lands

### Styling

- a single 12-blade radial spinner is now used everywhere a loading indicator appears

## [v0.30.2] - 2026-06-28

### Features

- Privacy mode can now mask cell values in database results, including grids, SQL results, and runner output (#182)

### Bug Fixes

- Debian/Ubuntu install instructions and apt repository generation now use the current GitHub Pages path

### Chores

- Updated the Tauri updater plugin to 2.10.1
- Changelog data generation now skips the empty Unreleased placeholder

## [v0.30.1] - 2026-06-27

### Bug Fixes

- fix(studio): UI quick wins: remove AI index button, lower AI panel, unified spinner (#181) (#181)

- fix(studio): pin Monaco loader to bundled core so editor loads in release builds



### Chores

- chore(aur): update dora to 0.30.0



### Features

- feat(drizzle-runner): align translator with LSP, add $count, fix Prisma toolbar (#179) (#179)

- feat(prisma-runner): style schema viewer + add syntax-highlighted schema.prisma preview (#180) (#180)

## [v0.30.0] - 2026-06-20

### Features

- spin up a local MySQL container straight from the Docker manager. MySQL joins PostgreSQL, MariaDB, and CockroachDB as a one-click provisionable engine, with version presets, auto-detected free port, connect-in-data-viewer, SQL seeding, and Compose export
- the bundled `docker-compose.databases.yml` now covers every server engine Dora can talk to locally (PostgreSQL, MySQL, MariaDB, CockroachDB, and libSQL/sqld) for testing against a real database in one `docker compose up`
- ORM cockpit: link a project folder, detect its Drizzle or Prisma schema, compare it against the live database, and preview a dialect-correct migration; drift is grouped per table and flagged safe/review/destructive, with destructive and review statements gated behind explicit opt-in before the SQL is handed to the console
- connect a Cloudflare D1 database with an API token and pick it from your account, a native HTTP query engine with no local file required (#139, #150)
- connect a PlanetScale database with a service token and pick a branch (#141, #149)
- connect a Vercel Postgres store with a token and pick it from your account (#147)
- connect a Xata database with a key and pick it from your account (#140, #148)
- Neon connections are now branch-aware: pick a branch when a project has more than one (#142, #156)
- keep multiple database connections open at once, each with its own isolated tab group; a connection tab bar above the table tabs switches between them (with status dots and per-connection close), and switching preserves each connection's open tabs, active tab, filters and scroll state. Cycle connections with `Ctrl+Shift+[` / `Ctrl+Shift+]` (#96)
- hardened Turso, Supabase, and Neon connect flows with account visibility: Turso gains robust CLI detection and in-app sign-in, and each provider shows "Connected as", a refresh button, paginated project/organization lists, and clearer empty and error states

### Bug Fixes

- AI provider errors now use clear, consistent copy across all providers (Groq, OpenAI, Anthropic, Gemini, Ollama): rate limits, invalid keys, missing models, and an offline Ollama daemon each surface an actionable message instead of a raw HTTP status and response body (#82)
- the AI rate-limit message includes a retry hint so the user knows to wait and try again (#82)
- data-grid optimistic cell edits no longer flash back to the stale value before the save lands
- the sidebar no longer blanks out when you rename, duplicate, or drop a table

### Performance

- the marketing home page ships ~24.7 kB less gzipped JS on first load (-8.6%) by deferring the animation engine until after hydration; first paint is pure CSS so there is no perceived change

### Documentation

- AI Keys settings now spell out that Groq/OpenAI/Anthropic/Gemini need an API key while Ollama runs locally with no key, pointing to `docs/ai-providers.md` for setup (#82)
- new end-user installation guide with a full platform matrix (macOS Apple Silicon/Intel, Windows, Linux packages, and the AUR)
- new connection guides for Cloudflare D1 and Xata, plus ORM Cockpit and ORM Runners guides on doradb.app/docs

### Closed issues

Issues completed since v0.29.0:

- ORM & migration cockpit (Pillar 2): tracking #143, Wave A schema IR + introspection #144, Wave B parsers + folder linking + diff engine #145, Wave C/D migration generation + cockpit UI #146
- Cloudflare D1 connector #139
- Xata connector #140
- PlanetScale connector #141
- Branch-aware connects for PlanetScale and Neon #142
- Documentation: docs site at doradb.app/docs #130, installation & distribution matrix #131, provider & dialect reference #132, serverless & hosted provider showcase #133, full feature showcase #134

## [v0.29.0] - 2026-06-15

### Bug Fixes

- fix(backend): replace high-risk unwrap/panic with error propagation

- fix(studio): resolve strictNullChecks violations



### CI/CD

- ci: lower asset count floor to 9 after dropping Intel-macOS build

- ci: bump bun pin to 1.3.14 and add tsc --noEmit typecheck gate



### Chores

- chore(ts): enable strictNullChecks for studio and desktop



### Features

- feat(marketing): add 15 hosted-provider connection guides for SEO

- feat(connections): Fly.io proxy hint in connection dialog

- feat(connections): first-class presets for 10 hosted providers

- feat(prisma-runner): Prisma ORM Runner: write & execute Prisma client queries natively (#137)

- feat(connections): hosted/serverless provider support + Supabase integration (#128)

- feat(connections): one-click Supabase OAuth + reliable pooler host

- feat(marketing): feature-showcase polish + Prisma runner showcase

- feat(studio): connection dialog, docker view & Supabase flow refinements

- feat(database-studio): drop column support

## [v0.28.0] - 2026-06-14

### Features

- add source metadata layer (`describeConnectionSource`, `getSourceCaps`, `isUiActionVisible`) so UI visibility follows connection capabilities instead of engine string checks
- open CSV, JSON, Parquet, TSV, and NDJSON as readonly **data files** (DuckDB-backed sessions) with health indicators, recovery actions, and connection summaries
- **Save as DuckDB:** materialize active data-file sessions into editable `.duckdb` files
- **Import files:** import CSV/JSON/Parquet as physical tables in native DuckDB file connections
- open SQLite and DuckDB files as editable embedded databases
- drag tabs to reorder them (pinned tabs stay grouped first) (#105)
- open tabs are persisted and restored across relaunch (#98)
- binary/blob cells now show inline hex for small values and a `<type — size>` summary (with magic-byte detection) for large ones, instead of a bare byte count (#90)
- data-grid filters can be joined with OR via an AND/OR toggle, not only AND (#102)
- JSON/CSV/SQL export now respects the active filters and sort order instead of dumping the whole table or just the loaded page (#99)
- back up a database to a `.sql` dump and restore from one via the data-grid actions menu (#103)
- "Fix with AI" on a failed query sends the query and error to the AI assistant (#104)

### Reliability

- recover gracefully from missing or moved data-file sources when reopening a connection
- clearer failure copy for save/import paths (no active files, destination conflicts, partial imports, schema refresh warnings)

### Fixes

- schema-visualizer SVG and PNG export now follows the active theme instead of always exporting dark-theme colours (#112)
- cancelling a Postgres query no longer logs benign "channel closed" error noise (#83)
- SQL console loading shell and editor surfaces now use a themed `--editor` token, so they no longer render a black rectangle in light and non-dark themes (#114)
- data-grid column headers show a tooltip with the full column name and type, but only when the label is actually truncated (#115)
- database-studio empty states no longer re-fire their entrance animation on every tab switch, removing the zoom/flicker (#113)
- AI provider status dot is no longer colour-only; it uses a filled vs hollow shape plus `aria-pressed`/`aria-label` for screen readers (#116)
- SQLite `VACUUM`, `DETACH DATABASE`, and some `PRAGMA` forms no longer fail to run; they are classified via a keyword fallback when the AST parser rejects them (#94)

### Documentation

- README support matrix and **Local files** section explaining database files vs data files
- add `docs/ai-providers.md`: per-provider setup, recommended models, key storage, and troubleshooting (#91)

### Tooling

- new `dora-runner` CLI replacing the legacy `dora-cli`/`dora-manager-executor` (#86)
- migrate CI workflows to Blacksmith runners (#87)

### Internal

- remove unused `DisabledFeature`/`NotImplemented` components and the deprecated `database-studio/api.ts` (#95)
- drop the inaccurate PgBouncer scaffold comment in `types.rs` now that `use_simple_query` is fully wired (#92)
- model statement execution result as an enum instead of a `returns_values` bool, making page/column state unrepresentable for non-row-returning queries (#93)


## [v0.27.0] - 2026-06-07


### Features

- add multi-provider AI support for OpenAI, Anthropic, Gemini, Groq, and Ollama

- add encrypted API key storage, provider/model selection, and usage history

- add in-app Ollama setup flow with installer, runtime helpers, and model management

- feed live table indexes into assistant schema context

- extract Dora Studio into `@dora/studio` for desktop and marketing web demo

- render shared Studio at `/app` and refresh marketing landing with live demos and release-aware downloads

- add `Ctrl+Shift+B` to toggle the AI assistant from the Studio keyboard flow


### Bug Fixes

- preserve high-precision numeric values and BIGINTs during cell editing

- fix typed Postgres/SQLite cell edit and add-record binding behavior

- improve credential-store recovery with OS-aware keyring install actions


### Refactoring

- move reusable Studio experience into `packages/studio`

- rebuild marketing app-demo framing, theme polish, and deployment metadata


### CI/CD

- harden release automation with generated notes, post-release changelog sync, and package-manager fan-out

- bump release line to 0.27.0 across root, desktop, Tauri, and Cargo manifests

## [v0.26.5] - 2026-05-28


### Bug Fixes

- improve connection UX and Groq chat mode handling


### CI/CD

- extend asset poll budget for packaging workflows to 30 minutes


### Chores

- v0.26.5


### Other

- Dora follow-up stability and UI fixes


### Refactoring

- redesign connection switcher with inline delete, settings panel, and sidebar polish

## [v0.26.4] - 2026-05-21


### Bug Fixes

- bump version files in package/tauri/cargo before tagging


### Chores

- automate package publishing

- add generate:releasetext script

- use git-cliff for release text generation

- add release script that auto-bumps, tags, and generates release text

- v0.26.3

- release script now auto-pushes and creates GitHub release

- v0.26.3

- fix release script to push tag separately

- v0.26.4


### Features

- show all by default, move logs/terminal to bottom panel, pass tail param through

- show all by default, move logs/terminal to bottom panel… (#71)

- structured SQL responses, dry run, syntax highlighting (#72)

## [v0.26.2] - 2026-05-20


### Bug Fixes

- extract linux tarball binary from tauri-built .deb


### Chores

- v0.26.2

## [v0.26.1] - 2026-05-18


### Chores

- v0.26.1

## [v0.26.0] - 2026-05-17


### Bug Fixes

- cast UPDATE value to column type during cell edits

- preserve JSON shape when editing object cells


### CI/CD

- add one-shot tag-create workflow


### Chores

- update dora to 0.25.0

- fix source URL to use v0.25.1 release tag

- update dora to 0.25.1

- regenerate Tauri bindings

- prune stale apps/db-tester entries from bun.lock

- v0.26.0


### Features

- pooler-compatible simple-query mode and pooler detection

- pooler-compatible mode toggle in connection form

- structured SQL responses, dry run, syntax highlighting, mock backend

- dedicated settings workspace replacing popover


### Performance

- backfill exact row counts when planner estimate is zero

## [v0.25.2] - 2026-05-17


### Bug Fixes

- install pinned bun archive path

- pin compatible bun archive

- use compatible bun for install

- tolerate immutable release uploads


### CI/CD

- publish package manager artifacts safely

## [v0.25.1] - 2026-05-16


### Bug Fixes

- rewrite store with useReducer to fix concurrent-mode state update bug

- remove nested button, use div+sibling-buttons for tab pills

- add skip-first-row and stop-on-error toggles to import dialog

- guard empty import, clear file input on close, memoize nonPKColumns

- FK schema-qualified navigation, CSV file size guard

- use --user flag for flatpak remote-add and install on GitHub Actions


### CI/CD

- add Flatpak publish workflow


### Chores

- update dora to 0.2.0

- bump version to 0.25.0, add changelog entry


### Documentation

- add v0.25 PRD: tabs, FK drill-down, CSV import

- add v0.25 implementation plan (9 tasks, tabs + FK + CSV)

- add v0.25.0 changelog entry to CHANGELOG.md and fix commit ref in sidebar data


### Features

- chat-style AI assistant sidebar (#63)

- add tab context store with 12-tab cap

- add TabBar component with close and middle-click support

- wire TabsProvider, TabBar, and openTab into Index.tsx

- plumb FK metadata into ColumnDefinition and enrich columns in DatabaseStudio

- add FK drill-down icon, opens referenced table in new tab

- add RFC 4180 CSV parser and column mapping utilities

- add CSV import dialog with preview, column mapping, and progress

- Dora v0.25.0: Multi-Table Tabs, FK Drill-Down & CSV Import

## [v0.2.2] - 2026-05-15


### Bug Fixes

- use analytics ingestion endpoint

- use custom analytics ingestion domain

- align database studio headers


### CI/CD

- allow manual dispatch for a specific release tag


### Features

- centralize analytics providers

- add native dora AUR packaging and v0.2.0 updates (#62)


### Other

- detect pgbouncer=true flag and plumb use_simple_query

## [v0.1.0] - 2026-04-04


### Bug Fixes

- change build target to esnext to resolve CI esbuild transform error

## [v0.0.925] - 2026-01-24


### Bug Fixes

- improve sidebar dragging physics and animations

- sidebar resize now follows mouse in real-time instead of snapping

- propagate connection errors in test_connection

- Strip unsupported channel_binding parameter from PostgreSQL connection strings

- resolve table data loading and sort crash

- address CodeRabbit PR review comments

- lsp build issues


### CI/CD

- upgrade runners to Blacksmith for 2x faster performance

- revert to standard ubuntu-latest runners


### Chores

- cleanup dead/duplicate code files

- restructure frontend core

- save pending changes

- finalize resize and cleanup docs

- cleanup project structure (remove unused FE, rename docs, move test queries)

- misc fixes and improvements across desktop and api-docs

- prepare for release v0.0.9 - code style cleanup and fixes

- remove redundant api-docs project and move docs to root

- prepare release 0.0.92

- 0.0.92

- bump version to 0.0.925


### Documentation

- update readme with beta feature status

- refine readme features and roadmap


### Features

- add auto-fill, typo detection & validation for connection strings

- add autocomplete input with keyboard navigation

- refresh splash screen design

- add database-backed settings with theme persistence

- add sql-builder, resize-handle, UI improvements and border fixes

- add sql-builder, autocomplete and settings persistance (#1)

- implement accessible Label component and replace native labels

- implement AES-GCM encryption for connection storage

- implement get_connection method

- add context menu to saved connections

- add connection history tracking with filters

- enhance connections UI and data table UX with favorites, timestamps, sorting, pagination

- Implement command palette with global command system and persistent keyboard shortcuts.

- enhance connection string parsing, improve shortcut management, and refine UI interactions

- add command palette UI and refactor URL query string construction.

- Implement command usage tracking and persistence, add new application commands, and enhance command palette sorting based on usage history.

- Implement command palette with global command system  (#4)

- add spreadsheet-like Table Browser with filtering, sorting, inline editing, and dry-run mode

- Implement dedicated table exploration view with a new `table-view` tab type and `TableBrowser` component.

- Implement schema visualization with React Flow and add back navigation to table browser.

- Implement core application structure, introduce shared UI components, and integrate Tauri commands for database management.

- Introduce unified header and logo components, refactor theme colors to hex/rgba, and add keyboard shortcuts for main view navigation.

- Introduce unified header and logo components, refactor theme co… (#6)

- Add Monaco Editor and Switchable SQL Editor components

- add database adapter trait, mutation API, and enhanced schema introspection

- add LibSQL database support for local and remote Turso connections

- add LibSQL database parsing and execution support

- Reorganize project structure and migrate existing components to a new `_old` directory layout.

- major backend upgrade

- update docs dependencies, add new desktop icons, and remove old Tauri database files.

- integrate AI service types with Specta

- expose and finalize SSH tunnel module

- implement Specta integration and generate TypeScript client

- add duplicate_row command for context menu actions

- implement snippet library with pre-made and user-created snippets

- introduce snippet categories for improved organization and filtering

- Backend API V2 & Specta Integration (#8)

- run queries via rust

- implement data provider pattern and refactor sidebar

- implement better web mock view

- implement data provider pattern for web mock view (#10)

- improve accessibillity for data viewer

- implement rust binding in FE

- implement missing desktop features

- add user theme and setting persistance

- add user theme and setting persistence (#11)

- implement SSH tunnel configuration for database connections

- SSH Tunnel configuration for database connections (#12)

- Schema Management (DDL) feature (#13)

- centralization keyboard shortcuts (#14)

- Undo/redo functionality, editor themes,  DDL retrieval & dry mode (#15)

- implement changelog panel and cell improvements

- release version 0.0.9 by updating tauri config, adding release notes, and updating the README.

- Implement bulk edit and set null functionalities, and refactor … (#16)

- Redesign and reposition the DemoBanner as a fixed, floating component in the bottom-right corner.

- add Midnight, Forest, Claude Light, and Claude Dark themes with… (#19)

- Add new technical and vintage font options, remove density setting, and update Vercel deployment configurations.

- custom drizzle DSL LSP for monaco covering 100% of spec

- implement comprehensive test infrastructure\n\n- Add test scripts to package.json files\n- Configure Turbo build to depend on tests\n- Create GitHub Actions CI workflow with Postgres service\n- Migrate Rust tests to proper integration tests structure\n- Export Rust modules for testing access

- implement testing infrastructure

- implement testing suite and floating selecton bar  (#20)

- sync monaco theme with ui switcher (#21)

- typo detection algorithm and testing infrastructure (#22)

- implement branding & LSP promotion helpers (#23)

- Implement theme synchronization, URL state management, and enhance data grid context menu handling. (#24)

- implement promotional LSP demo mode

- Introduce recording mode with configurable UI elements, environment variable support, and a visual overlay.

- update app logo, favicon, and sidebar branding

- Implement theme synchronization, URL state management, and enhance data grid context menu handling.

- Enhance table info dialog with PostgreSQL validation and SQL escaping, synchronize data grid focused cell, and simplify cell context menu API.

- Distinguish context menu kind in URL state, truncate large selected cell sets, and validate URL-derived table states against current table dimensions.

- introduce new application sidebar and integrate it with the database studio, including an animated toggle icon.

- implement docker container manager mvp (#25)

- enhance Docker container management with advanced creation options, connection snippets, compose export, and database seeding (#26)

- add Tauri dialog plugin and Zustand, and ignore local environment files in gitignore

- release 0.0.925 - docker manager, data seeder, build fixes


### Other

- restore security and label features while keeping sidebar animations

- implement domain architecture (#5)


### Refactoring

- reorganize components and enhance tabs with context menu, dnd, and pin support

- rename component-specific type aliases to Props and remove associated refactoring scripts.

- update metadata structs, fix parser compatibility, and resolve types

- Simplify web demo auto-connection logic to generically auto-select the first table.


### Testing

- add comprehensive encryption tests

<!-- generated by git-cliff -->
## [v0.0.117] - 2026-05-01


### Bug Fixes

- git-cliff config and workflow to generate proper release notes

## [v0.0.116] - 2026-05-01


### Features

- auto-generate release notes with git-cliff

## [v0.0.113] - 2026-05-01


### Features

- update desktop app and add Homebrew Cask integration

## [v0.0.112] - 2026-04-30


### Testing

- update desktop tests for schema visualizer release

## [v0.0.111] - 2026-04-30


### Chores

- release v0.0.111


### Features

- addd schema visualizer

- addd schema visualizer (#61)


### Refactoring

- apply consistent rustfmt styling across codebase and add row virtualizer for data grid components

## [v0.0.110] - 2026-04-27


### Bug Fixes

- disable transparent windows to prevent WebKit/Wayland crash


### Documentation

- add schema visualizer + AI SQL to README, bump download links to 0.0.109


### Features

- animated edges, theme-aware colors, search autocomplete

- chained schema-aware autocomplete

- multi-tab console and async row count

## [v0.0.109] - 2026-04-25


### Bug Fixes

- resolve .deb URL from release assets instead of constructing from tag version

- resolve CI lint, snap, AUR and winget failures

- escape ${srcdir}/${pkgdir} in PKGBUILD template literal

- use type instead of interface in analytics-dispatcher


### Chores

- add GPG public key for apt repo signing

- cleanup lib.rs debug guard and bindings.ts docstring noise


### Documentation

- add backend refactor checklist for remaining phases (5b, 5c, 4, 8)

- add product roadmap with tiered features and frontend checklist

- add keyboard shortcut UI spec using @remcostoeten/use-shortcut


### Features

- keyboard shortcut coverage (#52)

- query history improvements (#57)

- interactive ER diagram view (#58)

- schema-grounded AI ⌘I with Groq rotating-key provider (#59)

- AI encrypted key store + data-grid refactor (0.0.109) (#60)


### Refactoring

- split commands.rs by domain (phase 1) (#47)

- split storage.rs + typed Error enum (phases 2-3) (#48)

- scaffold WriteAdapter trait (phase 5a) (#49)

- add tracing + spans (phase 6) (#50)

- kill production unwraps, add clippy enforcement (phase 7) (#51)

- port mutation logic into WriteAdapter impls (#53)

- wire new error shape and type safety (phase 8)

- ConnectionRepository trait on AppState (phase 4)

- ConnectionRepository trait on AppState (phase 4) (#55)

- wire new error shape and type safety (phase 8) (#56)

- WatchAdapter trait per driver (phase 5c)

- WatchAdapter trait per driver (phase 5c) (#54)

## [v0.0.107] - 2026-04-19


### Bug Fixes

- add missing analytics-dispatcher, remove stale live-monitor test


### Features

- self-hosted apt repository: sudo apt install dora

## [v0.0.106] - 2026-04-19


### Features

- v0.0.106: global live monitor, SSH tunnels, file exports, AUR binary

## [v0.0.104] - 2026-04-17


### Bug Fixes

- harden winget release workflow

- stabilize rust tests and snap release upload


### Documentation

- sync embedded homebrew tap


### Features

- allow record editing

## [v0.0.103] - 2026-04-12


### Bug Fixes

- react err

- run snap workflow in destructive mode

- adopt snap metadata from build part

- skip release upload on manual snap publish


### Chores

- update snap workflow, README, and snapcraft for MySQL support

- update snap workflow, README, and snapcraft for MySQL support (#46)

- opt snap workflow into node 24 actions


### Features

- Add MySQL connectivity support and testing companion prompt

- Add MySQL connectivity support (#43)

- add mysql connectivity  (#44)

- mysql connectivity and add homebrew install (#45)


### Other

- cut v0.0.103

## [v0.0.102] - 2026-04-05


### Bug Fixes

- run snapcraft with sudo in CI

- use bun run in snap build scriptlet

- build snap binary with cargo release


### Other

- prepare v0.0.102

## [v0.0.101] - 2026-04-05


### Documentation

- add homebrew installation section


### Features

- add homebrew tap for dora


### Other

- prepare v0.0.101

## [v0.0.100] - 2026-04-04


### Bug Fixes

- use valid GitHub Actions commit SHAs

- use stable branch for rust-toolchain to avoid parsing issues


### Chores

- pin GitHub Actions to specific commit SHAs

## [v0.0.98] - 2026-04-04


### Chores

- checkpoint current workspace before live monitor refactor

- remove bloat

- add all uncommitted changes

- release v0.0.98


### Documentation

- add animated WEBP showcase to README


### Features

- add live database updates


### Refactoring

- replace frontend live polling with backend live monitor manager

## [v0.0.97] - 2026-02-20


### Other

- UX polish, shortcuts & cleanup

- cut v0.0.97 with type-safety fixes and docker updates

## [v0.0.96] - 2026-02-17


### Features

- mouse-promo recorder and accessibillity

- finalize Windows Tauri dev and CLI automation

- merge Windows Tauri dev, libsql-rusqlite, and CLI automation

## [v0.0.95] - 2026-02-09


### Bug Fixes

- repair changelog popover render and restore scroll

- use supported intel macOS runner


### Chores

- prepare v0.0.95 and refresh changelog metadata


### Features

- add rpm msi and intel macOS build target

## [v0.0.94] - 2026-02-09


### Bug Fixes

- resolve failing tests and rust compile issues

- unblock rust tests in github actions

- add postgres initdb bin path for pgtemp tests

- resolve pipeline failures (#32)

- restore cross-platform release flow and prep v0.0.94 (#33)

- use vcpkg sqlite on windows and avoid sqlite symbol clashes

- export vcpkg sqlite library paths for windows linker


### Documentation

- update README with v0.0.93 download links and installation instructions

## [v0.0.93] - 2026-02-06


### Bug Fixes

- docker view sort error and save accumulated work

- resolve syntax error in database-studio.tsx

- replace native dialogs with shadcn components and clean up debug logs

- pass prebuild checks and fix production build

- correct rust-toolchain action reference and package.json syntax


### Chores

- cleanup unused files and dependencies (audit)

- optimize insert_row allocation (backend round 2)

- snapshot before full system audit

- prepare v0.0.93 with comprehensive changelog


### Features

- add cleanup audit tools

- performance optimizations (bundle split, zero-flash pagination, efficient IPC)

- Add Monaco Editor workers and LSP utilities to enhance code editing features.

- replace native alerts with shadcn and align bottom bars

- error handling, query history, and release-ready UI polish

- add custom shortcuts UI with persistence and dynamic bindings

- Add light/dark theme toggle, SQL snippet saving, and refactor connection snippet display.

- add typo detection with fuzzy matching

- add Drizzle-aware typo diagnostics with fuzzy suggestions

- integrate Drizzle-aware typo diagnostics across UI components


### Performance

- efficient IPC layer, bundle split, monaco workers offload (#28)

