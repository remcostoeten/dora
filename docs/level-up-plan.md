# Level-up plan

Goal: more people use Dora, and the project makes a strong application for [Neon's open source program](https://neon.com/programs/open-source). A new user should connect to a database, browse it, edit a row and run a query without help. Everything should feel instant and look like one product.

This page is the source of truth for that work. Update the status column when a pull request opens or merges. What to check in an installed build is in [release-checklist.md](release-checklist.md).

Audited on 2026-12-20 at `5d9a8e45`, by reading code, GitHub build logs, release assets and public pages. Nothing was run locally. "Confirmed" means the main thread also read the decisive code.

## Rules for this work

- Never build, test, type check or start a dev server locally. GitHub does the checking.
- One branch and one labelled pull request per topic, from the latest `origin/master`. Merge after review and green CI. Do not release.
- Ask Remco before removing features, changing the visual identity, adding large dependencies, or anything that could lose user data or saved connections.
- Say "not run yet" for anything that was only reasoned through, and add it to the release checklist.

## Baseline

| Measure | Value | Source |
| --- | ---: | --- |
| Linux x86_64 AppImage | 115.96 MB | v0.48.0 assets |
| Linux x86_64 deb, rpm | 39.72 MB | v0.48.0 assets |
| macOS universal dmg | 63.53 MB | v0.48.0 assets |
| Windows x64 installer | 23.20 MB | v0.48.0 assets |
| Installed Linux app | 89.52 MB | 44.73 MB `dora`, 44.63 MB `duckdb_helper` |
| Frontend output, v0.48.0 | 35.05 MB | GitHub build log |
| Frontend output, master | 52.29 MB | GitHub build log, run 50623912852 |
| Linux deb, branch build on master | 44.11 MB | [Run 50627459830](https://github.com/remcostoeten/dora/actions/runs/50627459830), 2026-12-20 |
| Linux AppImage, branch build on master | 120.34 MB | Same run |
| Installed `dora` binary, branch build on master | 48.75 MB | Same run |
| Entry JavaScript, master | 1,275 KB (386 KB gzip) | Same run |
| First contentful paint, WebKitGTK | 90 ms | [benchmark of 2026-11-24](benchmarks/2026-11-24-webkitgtk.md) |
| Grid visible, WebKitGTK | 1,276 ms | Same benchmark |
| TypeScript tests | 180 files, 20,937 lines | Counted |
| Rust tests | 540 cases | Counted |
| GitHub stars | 20 | 2026-12-20 |
| Repository views, 14 days | 90 views, 24 visitors | GitHub traffic |

The AppImage is larger than the deb because it carries its own WebKitGTK. That is what makes it portable, so it stays.

## Ranked work

Ranked by user impact against effort. Size: S is under half a day, M is a day or two, L is longer.

| # | Topic | Size | Status |
| ---: | --- | --- | --- |
| 1 | Linux installer from any branch, without publishing | S | [#346](https://github.com/remcostoeten/dora/pull/346) merged |
| 2 | Editing a SQL result can run the editor again or hit the wrong row | M | [#350](https://github.com/remcostoeten/dora/pull/350) and [#372](https://github.com/remcostoeten/dora/pull/372) merged |
| 3 | Failed writes shown as saved, and rollback by row position | M | [#354](https://github.com/remcostoeten/dora/pull/354) and [#376](https://github.com/remcostoeten/dora/pull/376) merged |
| 4 | Postgres batch writes share a transaction with unrelated edits | M | [#347](https://github.com/remcostoeten/dora/pull/347) merged |
| 5 | Neon account flow misses the organization, and branch choice is incomplete | M | [#356](https://github.com/remcostoeten/dora/pull/356) merged, not tried with a real Neon account |
| 6 | Keep the browser demo out of the desktop app | S | [#351](https://github.com/remcostoeten/dora/pull/351) merged |
| 7 | Desktop ships without its own fonts | S | [#352](https://github.com/remcostoeten/dora/pull/352) merged, website fonts in [#371](https://github.com/remcostoeten/dora/pull/371) |
| 8 | Query states: keep the old result, cancel only this query, say what happened | M | [#357](https://github.com/remcostoeten/dora/pull/357) and [#370](https://github.com/remcostoeten/dora/pull/370) merged |
| 9 | Connection and table states that mislead | M | [#358](https://github.com/remcostoeten/dora/pull/358) merged |
| 10 | CI checks that cannot fail | S | [#355](https://github.com/remcostoeten/dora/pull/355) merged |
| 11 | Contrast, focus tints and dark variants in every theme | M | [#359](https://github.com/remcostoeten/dora/pull/359) and [#360](https://github.com/remcostoeten/dora/pull/360) merged, check visually |
| 12 | CSV import and seeding in batches, with cancel and correct results | M | [#362](https://github.com/remcostoeten/dora/pull/362) merged |
| 13 | License text and identifiers ([#335](https://github.com/remcostoeten/dora/issues/335)) | S | [#349](https://github.com/remcostoeten/dora/pull/349) merged |
| 14 | README, website, docs and package texts | M | [#361](https://github.com/remcostoeten/dora/pull/361) merged |
| 15 | Artificial delays in the browser demo | S | [#353](https://github.com/remcostoeten/dora/pull/353) merged |
| 16 | Show that cells are editable and that a save worked | M | [#363](https://github.com/remcostoeten/dora/pull/363) merged |
| 17 | Keyboard access, control names, dialog focus, reduced motion | M | [#364](https://github.com/remcostoeten/dora/pull/364) merged, check dialogs in a build |
| 18 | Shared components instead of raw controls | L | [#367](https://github.com/remcostoeten/dora/pull/367) ready, merge after [#368](https://github.com/remcostoeten/dora/pull/368) |
| 19 | One type scale and one set of status colors | L | [#368](https://github.com/remcostoeten/dora/pull/368) ready, waits for a look at the app |
| 20 | Smaller startup JavaScript | M | [#365](https://github.com/remcostoeten/dora/pull/365) merged |
| 21 | Less work per write and a shorter wait on connect | M | [#366](https://github.com/remcostoeten/dora/pull/366) merged for writes. The connection part needs its own design |
| 22 | Remove redundant tests, test the untested risks | S | [#369](https://github.com/remcostoeten/dora/pull/369) merged |
| 23 | Cancel for import, export, dump, connect and provider calls | L | Unfinished, uncommitted in `.cache/worktrees/cancellable-ops` |
| 24 | DuckDB as an optional download ([#343](https://github.com/remcostoeten/dora/issues/343), [#161](https://github.com/remcostoeten/dora/issues/161)) | L | Needs a decision |
| 25 | Neon application and launch plan | S | Drafted outside the repository |

Pull requests that write data, touch credentials or change Rust also get a second review before they merge.

### What is left

1. [#368](https://github.com/remcostoeten/dora/pull/368) and then [#367](https://github.com/remcostoeten/dora/pull/367): one type scale, one set of status colors and shared components. Both are reviewed. They change how the app looks, so Remco decides.
2. One owner per connection: safe connects at the same time, and cancelling that cannot hit another query. See 21 and 23.
3. Smaller gaps:
   - A CSV import cannot fill a primary key, and a line with too many or too few fields only gives a warning.
   - Seeding fails on a Postgres table with a generated column, because Dora does not recognize that column.
   - Tables filled by a trigger keep their old row count after a SQL write until the next refresh.
   - An array cell on Postgres is shown as JSON but only saves as `{a,b}`.
   - One unreadable Redis or Valkey connection hides all of them.

## Findings

Paths starting with `features/`, `core/`, `shared/` or `pages/` are under `packages/studio/src`. Paths starting with `rust/` are under `apps/desktop/src-tauri/src`.

### 1. Linux installer from any branch

Installers are only built by `release.yml` on a version tag, so a branch cannot be checked before release. Add a manual workflow that builds the AppImage and deb with `createUpdaterArtifacts` off, names the files after the commit, writes the sizes to the job summary and uploads them as an artifact. It gets read-only permissions and no secrets.

A branch build uses the normal application identity, so it opens the same saved connections as the installed app. The checklist starts with a backup for that reason.

### 2. SQL result edits (confirmed)

- After a cell edit or row delete, `features/sql-console/components/sql-results.tsx` calls `onRefresh`, which is `handleExecute()` in `sql-console.tsx`. That runs whatever is in the editor at that moment. With an `INSERT` in the editor, every edit inserts again.
- `query-target.ts` finds the table with regular expressions, and `mutation-primary-key.ts` matches the key by output name. In `SELECT manager_id AS id, name FROM employees`, `manager_id` is taken for the key and an edit changes another employee. A CTE, a nested query or several statements can also give the wrong table.
- The edit only shows after the round trip.

Fix: patch the result in place, never run the editor except on Run, and allow edits only when the query is proven to be a plain selection from one table with the key column under its own name.

Done in [#350](https://github.com/remcostoeten/dora/pull/350). [#372](https://github.com/remcostoeten/dora/pull/372) added a guard in the database: a write goes through only when the key matches exactly one row and the cell still holds the value on screen. It also stopped the table view from cutting off values that are too long for their Postgres column.

Left over: an array cell on Postgres is shown as JSON but only saves as `{a,b}`.

### 3. Failed writes and rollback (confirmed)

- Rust returns `success: false` with 0 affected rows when nothing matched (`rust/database/adapter/write_postgres.rs`, `write_sqlite.rs`). `core/data-provider/adapters/tauri.ts` passes it on as a success, and `core/data-provider/hooks.ts` only checks the transport. The edit stays on screen and gets an undo entry.
- `use-database-studio-edits.ts` restores the old value at the original row index. After a sort, filter, page or table switch, that is another row. Bulk edit, delete, duplicate and insert restore the whole page.
- The stored snapshot is rolled back as a whole array too, so a failed edit can undo a newer successful one.
- Undo after an edit of the primary key itself still looks for the old key.
- Undo and redo paint the last action of any table onto the table on screen. Redo of a delete adds the rows again until the reload (`core/undo/use-undo.ts`, `applyUndoOptimistically` in `database-studio.tsx`).

Done in [#354](https://github.com/remcostoeten/dora/pull/354), by primary key instead of position. [#376](https://github.com/remcostoeten/dora/pull/376) does the same for an open editor and the selection, because a reload could move them to another row.

Fix: check the mutation outcome in one place. Roll back by connection, table, primary key, column and revision. This is a step towards Track 5 of the [architecture roadmap](architecture-roadmap.md).

### 4. Postgres batch writes (confirmed)

`insert_rows` and `duplicate_rows` in `write_postgres.rs` send `BEGIN` on a client that other commands share. An unrelated edit that arrives in between joins the transaction. If the batch fails, that edit is rolled back after Dora reported it as saved. SQLite takes its lock per statement and needs the same check. Every insert also looks up each column type with its own query, so ten columns cost ten extra round trips per row.

Fixed in [#347](https://github.com/remcostoeten/dora/pull/347): every grid batch is one statement on Postgres and CockroachDB, one lock on SQLite and one separate stream on libSQL. The write tests now run against real Postgres, CockroachDB, MySQL and MariaDB servers in CI, and they pass.

Left over: the batch of free SQL statements on Postgres still opens a transaction on the shared connection.

### 5. Neon flow (confirmed)

- `rust/integrations/neon.rs` lists projects without `org_id`. Neon's API reference says a personal key must pass it, and a personal key is what our "Generate one" link creates. Not tried against a live account.
- Branches are offered, but databases and roles always come from the default branch. A preview branch can have other ones.
- A failed branch request is stored and never shown, and the create button stays enabled.
- One project that fails stops the whole list. Branches are not paged.
- The role is always the database owner and the connection is always pooled.
- The docs page says "sign in", while the flow asks for an API key.

Fix: organization, then project, then branch, then database and role, each with its own error and Retry. Add a choice between pooled and direct. Explain a compute that is waking up and a rate limit in plain words. Neon's public docs show no self-service OAuth for desktop clients, so the API key stays.

Done in [#356](https://github.com/remcostoeten/dora/pull/356). It has not been tried with a real Neon account yet.

### 6. Browser demo in the desktop app (confirmed)

`core/data-provider/resolve-adapter.ts` chooses the adapter at runtime, so the desktop build also emits PGlite and the demo data: 16.79 MB of raw assets that v0.48.0 did not have. The deb grew from 39.72 to 44.11 MB since that release, and these files are the likely main cause. Fix with a build-time flag that only the packaged build sets. The smoke and performance tests run the same Vite app in a browser and still need the demo.

### 7. Fonts (confirmed)

The GitHub desktop build contains no Inter or JetBrains Mono file. Only the marketing app imports `packages/studio/src/fonts.ts`. The desktop app therefore shows whatever the machine has installed. The five other font pairs load from Google Fonts, which the app's content security policy blocks. `boot.ts` also holds the first paint for fonts, for up to 3 seconds.

Fix: ship the latin files for every font pair with the app, and paint without waiting.

### 8. Query states (confirmed)

- A new run clears the old result at once (`setResult(null)`), and the empty panel says "No results yet" while the query runs.
- Cancel before the statement IDs arrive calls `cancelQuery()`, which stops every running query of every connection.
- A SELECT with 0 rows says "Query executed successfully.", and a cancelled query is shown as an error with "Fix with AI".
- After 30 seconds the app stops waiting while the statement keeps running, and Cancel is gone.

### 9. Connection and table states

- "Created and connected" appears after saving, before any connection attempt (confirmed, `pages/workspace/use-connection-actions.ts`).
- The provider dialog closes before the save result is known.
- An empty table, a filter without matches and a failed load share the same text. A failed load can say "No data available".
- An empty database gives no next step. Turso has no empty state at all.
- Docker does not distinguish not installed, not running and no permission.

### 10. CI checks that cannot fail (confirmed)

- `perf-invariants` has `continue-on-error: true` with a comment about tracks that are finished. It passed in all eight of the last ten master runs that were not cancelled, so it can block.
- 61 live database tests report success when `DORA_LIVE_DB_TESTS` is not set. Mark them as ignored and run them explicitly in the live workflow.
- The four server tests in `write_matrix_tests.rs` never run in CI.
- Marketing type checks and unit tests do not run on pull requests, and `next build` ignores type errors.

### 11. Contrast, focus and themes (values recalculated for a sample)

| Theme | Destructive text | Warning text | Primary button | Input border | Focus tint |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dark | 2.71 | 11.44 | 17.17 | 1.44 | 1.27 |
| Light | 13.27 | 2.05 | 17.17 | 1.26 | 1.24 |
| Midnight | 1.76 | 10.93 | 3.94 | 1.31 | 1.31 |
| Forest | 1.76 | 10.90 | 10.27 | 1.31 | 1.30 |
| Bloom | 3.08 | 11.27 | 8.94 | 1.49 | 1.28 |
| Claude | 3.48 | 1.52 | 3.19 | 1.29 | 1.21 |
| Night | 2.05 | 12.73 | 20.10 | 1.66 | 1.18 |
| Claude Dark | 1.60 | 9.95 | 3.06 | 1.23 | 1.33 |

Text needs 4.5:1. Borders and focus tints aim for 3:1. Muted text at 50, 60 or 70 percent opacity fails in every theme, including on the start screen.

The `dark:` variant only matches the `.dark` class. Midnight, Forest, Bloom, Night and Claude Dark do not set it, so about 65 `dark:` styles fall back to their light version there (confirmed, `styles.css`, `shared/lib/appearance-store.ts`).

Fix: separate text and fill tokens for destructive, warning and success, an opaque token for secondary text, stronger borders, and the variant for every dark theme. Reaching 3:1 takes a focus tint of about 35 to 51 percent instead of 10. That is a visible change, so it gets its own pull request for Remco to judge.

### 12. Import and seeding (confirmed)

- The import dialog sends one row at a time, and every row reloads the table and schedules a schema refresh.
- The seeder catches its own error, so the dialog reports full success after a partial failure.
- The existing `insertRows` only runs as one transaction on Postgres, SQLite and the PGlite demo. Elsewhere a failed batch can leave rows behind, and it does not say which row failed.

Fix: one job with chunks of at most 100 rows, one reload at the end, progress and Cancel. Retry row by row only after a confirmed rollback. Keep row numbers, stop-on-error and the error list. Report saved, failed and not attempted rows separately.

### 13. License

`LICENSE` is a short notice that says "either version 3 of the License, or (at your option) any later version". GitHub therefore reports "Other". Packaging files say `GPL-3.0-only`, `GPLv3`, `GPL3` or `gpl3Only`. Proposal: the full GPL 3.0 text in `LICENSE` and `GPL-3.0-or-later` everywhere, because that is what the notice already grants.

### 14. Public text

- README: "tens of megabytes, not hundreds" is false for the AppImage.
- README: "every engine gets the same browse, edit, query, export, and dump flows" contradicts its own table.
- README: SSH keys are not encrypted. Dora stores the path to the key.
- README: AI requests can contain row values, through SQL, errors and messages. "Never row data" is too strong.
- The README and `docs/guides/security.mdx` describe the fallback key file wrongly. It also applies when the keyring fails, and it is plain hex with owner-only permissions.
- The website's APT, DNF and Scoop commands miss the repository or bucket setup.
- Chocolatey is live with 0.48.0 and is not mentioned in the README. All ten channels serve 0.48.0.
- `.github/ISSUE_TEMPLATE/config.yml` links to Discussions, which is turned off.
- The home page title is only "Dora", and other titles repeat the name.
- "Sign in" is true for Supabase only. The GitHub description misses SQL Server, Redis and Valkey.

Put what Dora does, why to pick it and how to install it at the top of the README, and the engine tables below that. "The database explorah" stays.

### 15. Demo delays

`core/data-provider/adapters/mock.ts` waits 50 to 150 ms per call. The PGlite demo inherits that for connections, startup and snippets. Docker demo actions wait 100 to 1,500 ms and the PlanetScale demo 650 ms. All of them can be reached on doradb.app/app.

### 16. Discovering edit and save

Nothing on screen says that a cell can be edited. The instructions exist for screen readers only. A missing primary key is only reported after typing. Show a hint on the first focused cell, state read-only reasons before editing, and show saving, saved, failed and staged in the status bar.

### 17. Keyboard, names, dialogs, motion

- Not reachable by keyboard: foreign key links, JSON expand, editing a SQL result cell, the model picker and the index popover.
- Missing names: filter column and operator, CSV mapping, draft row inputs and Redis fields.
- The AI SQL box and the Docker drawer are hand-made dialogs.
- Reduced motion ignores the system setting and does not reach Motion or React Flow.

### 18 and 19. Shared components, type and color

There are 199 raw buttons in 85 files. 28 are justified. The other 171 map to: `IconButton` (52), `Button` (36), an option or disclosure row (27), a segmented control or tabs (21), a link button (17), a chip (9), a choice card (8) and `Switch` (1). `SegmentedControl` and `RadioGrid` already exist in settings. A shared `Textarea` and `SearchField` are missing. Integrations come first, because seven flows repeat the same layout.

There are 286 arbitrary pixel text sizes in 11 values, 417 fixed palette colors, and separate scales in the Docker, ORM and schema styles.

### 20. Startup JavaScript

Settings, the onboarding tour, the changelog history, the AI mocks and the Docker services load at startup. Moving them should save tens of KB, to be measured in the build log.

### 21. Work per write and time to first row

- Row changes refresh the schema and counts even when the structure did not change, and any SQL write clears the cached schema.
- The first table only opens after the complete schema is read.
- `rust/database/services/connection.rs` holds a map guard during network calls.
- Provider and storage commands do file and encryption work synchronously.

Done for writes in [#366](https://github.com/remcostoeten/dora/pull/366). The first version also changed how connections open. Two connects at once could then overwrite each other, or bring back a connection that was closed. That part needs its own design: one owner per connection, and a number per attempt so a late one is ignored.

### 22. Tests

The audit checked the whole tree for duplicates and read the candidates, not every test. Remove only what is clearly redundant:

| Remove | Still covered by |
| --- | --- |
| `tests/security_tests.rs`, 5 cases | The same cases in `src/security.rs`, after they call the real code instead of a copy |
| 6 cases in `tests/credentials_tests.rs` | The same cases in `src/credentials.rs` |
| 2 cases in `database/services/tests.rs` that assert `true` | The compiler |
| `tests/mutation_command_registration_tests.rs` | `tauri-invoke-contract.test.ts` and the CI comparison of `bindings.ts` |
| 2 cases in `tests/live_monitor_commands_tests.rs` | The same two checks |
| 1 case in `tauri-invoke-contract.test.ts` | The type check |

Untested and risky: upgrading an older storage file, a failed migration, the keyring failing and coming back, the fallback key, and a partly finished D1 batch.

Two bugs found on the way:

- `Storage::swap_database` locks itself (confirmed). No screen calls it today.
- The old Gemini key is deleted without comparing when another Gemini key exists (confirmed).

Fixed in [#369](https://github.com/remcostoeten/dora/pull/369), together with a worse one: when the keyring was locked, changing a connection's color could make it unreadable for good.

Left over:

- One unreadable Redis or Valkey connection hides all of them (`rust/storage/kv_connections.rs`).
- When the keyring fails and the key goes to the local file, the settings still say "OS keychain".

### 23. Cancel

Beside the unfinished work for import, export, dump, connect and provider calls, two gaps in cancelling queries on Postgres:

- A cancel can arrive just before the server starts the statement. The statement then still runs.
- Cancelling a queued statement cancels whatever runs on that connection at that moment.

The same owner per connection as in 21 solves both.

### 24. DuckDB

The helper is half of the installed app: 44.6 MB installed and about 16.6 MB in the deb. Making it a download touches offline CSV and Parquet files, signing on macOS, Flatpak and Snap. The helper already runs as a separate process, so `docs/duckdb-helper-process.md` is out of date. See the decisions below.

### 25. Neon application

Requirements, read on 2026-12-20: a public repository with an OSI-approved license, recent commits, releases or issue triage, and a GitHub Sponsors profile. Selection looks at popularity, uniqueness and repository activity. Sponsored projects show a Neon logo with a link, labelled "Sponsored by Neon", for a term of six months. A rejected project can apply again.

We meet the activity requirement, and the license is now the full GPL 3.0 text. Missing are the Sponsors profile and `.github/FUNDING.yml`. Reach is the weakest point, so the application should follow the launch.

## Decisions for Remco

1. GitHub Sponsors: only you can create the profile. `.github/FUNDING.yml` follows after that.
2. Focus tints and contrast: judge them in the installed build. (11)
3. DuckDB: keep it in the installer, or make it a download and keep a complete offline installer next to it? (24)
4. GitHub Discussions: turn it on, or remove the link?
5. App icon ([#340](https://github.com/remcostoeten/dora/issues/340)): the current one shows a character from an existing franchise. Settle this before a public launch.
6. Usage reporting: the README says release builds report usage. From the code they do not, because `core/env.ts` copies `import.meta` before it reads `env`, and Vite only fills in the direct form. Check whether your analytics shows events for `dora-desktop`. Then either correct the text or turn reporting on deliberately. Do not fix `env.ts` in passing, because that switches reporting on.

## Checked and fine

- The release profile already uses fat LTO, one codegen unit, stripping and abort on panic. There is one bundled SQLite.
- No minimum splash time. Monaco, charts, the schema view and motion stay out of the startup path.
- Cached tables paint before they refresh. Switching connections does not wait.
- Connection failures offer Try again and Edit connection.
- Staged edits report and keep failed cells.
