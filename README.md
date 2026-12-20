<p align="center">
  <img src="docs/assets/dora-backgroundless.png" width="88" alt="Dora logo" />
</p>

<h1 align="center">Dora</h1>

<p align="center">
  <em>the database explorah</em>
</p>

<p align="center">
  A native database workbench for PostgreSQL, MySQL, MariaDB, CockroachDB, SQL Server,<br />
  SQLite, libSQL/Turso, Cloudflare D1, DuckDB, Redis, Valkey, and CSV/JSON/Parquet files.<br />
  Rust and Tauri, so the installer is tens of megabytes, not hundreds.<br />
  Free and open source: no paid edition, no subscription, no feature gate.<br />
  <a href="https://doradb.app/downloads"><strong>doradb.app/downloads</strong></a> · <a href="https://doradb.app/app"><strong>try it in your browser</strong></a> · <a href="https://doradb.app/docs">docs</a>
</p>

<p align="center">
  <img src="https://shieldcn.dev/github/remcostoeten/dora/release.svg?font=jetbrains-mono" alt="release" />
  <img src="https://shieldcn.dev/github/remcostoeten/dora/ci.svg?font=jetbrains-mono" alt="CI" />
  <img src="https://shieldcn.dev/badge/license-GPL--3.0--or--later-black.svg?font=jetbrains-mono" alt="license GPL-3.0-or-later" />
  <img src="https://shieldcn.dev/badge/core-Rust-black.svg?font=jetbrains-mono&logo=rust" alt="core Rust" />
  <img src="https://shieldcn.dev/badge/shell-Tauri-black.svg?font=jetbrains-mono&logo=tauri" alt="shell Tauri" />
  <img src="https://shieldcn.dev/badge/engines-11-black.svg?font=jetbrains-mono" alt="11 engines" />
</p>

<p align="center">
  <img src="docs/assets/demo-tour.webp" width="100%" alt="Browsing a table in Dora, editing a cell inline, opening the command palette, then running a query in the SQL console" />
</p>
<p align="center">
  <sub>The studio, driven from the keyboard, captured in real time and uncut. The desktop app is the same interface on the Rust backend.</sub>
</p>

Dora talks to your database directly from your machine. Point it at a local
SQLite file, a Postgres server behind an SSH tunnel, or a hosted database you
never have to find a connection string for: sign in to Supabase, Neon, Turso,
PlanetScale, Vercel, Xata, or Cloudflare and pick a database from the list, and
the engine, dialect, and SSL settings are filled in for you. Everything is
keyboard-first.

- Browse, sort, filter, and **inline-edit** rows, with a dry-run mode that stages changes before they hit the database
- A multi-tab SQL console on Monaco, with autocomplete, Vim keybindings, and tabs that survive a relaunch
- **Schema-grounded AI SQL** on `⌘I` / `Ctrl+I`, through OpenAI, Anthropic, Gemini, Groq, DeepSeek, Kimi, GLM, Qwen, OpenRouter, or a fully offline Ollama
- Write **Drizzle and Prisma queries** natively, with schema-aware autocomplete and a SQL preview
- Compare a Drizzle or Prisma schema with the live database and get the SQL that reconciles them, destructive statements gated behind an explicit toggle
- Query CSV, JSON, Parquet, TSV, and NDJSON as tables, join across files, and materialize a session into a real DuckDB file
- Point it at a PostHog project and it becomes a desktop **HogQL client** with an analytics dashboard on top

Every feature is documented in full at
[doradb.app/docs](https://doradb.app/docs). The connection model is in
[data-sources.md](docs/architecture/data-sources.md), the analytics client in
[analytics.mdx](docs/features/analytics.mdx), and the AI setup in
[ai-providers.md](docs/ai-providers.md).

## Connect anything

<p align="center">
  <img src="https://shieldcn.dev/badge/db-PostgreSQL-black.svg?font=jetbrains-mono&logo=postgresql" alt="PostgreSQL" />
  <img src="https://shieldcn.dev/badge/db-MySQL-black.svg?font=jetbrains-mono&logo=mysql" alt="MySQL" />
  <img src="https://shieldcn.dev/badge/db-MariaDB-black.svg?font=jetbrains-mono&logo=mariadb" alt="MariaDB" />
  <img src="https://shieldcn.dev/badge/db-CockroachDB-black.svg?font=jetbrains-mono&logo=cockroachlabs" alt="CockroachDB" />
  <img src="https://shieldcn.dev/badge/db-SQL%20Server-black.svg?font=jetbrains-mono&logo=microsoftsqlserver" alt="SQL Server" />
  <img src="https://shieldcn.dev/badge/db-SQLite-black.svg?font=jetbrains-mono&logo=sqlite" alt="SQLite" />
  <img src="https://shieldcn.dev/badge/db-libSQL-black.svg?font=jetbrains-mono&logo=turso" alt="libSQL and Turso" />
  <img src="https://shieldcn.dev/badge/db-D1-black.svg?font=jetbrains-mono&logo=cloudflare" alt="Cloudflare D1" />
  <img src="https://shieldcn.dev/badge/db-DuckDB-black.svg?font=jetbrains-mono&logo=duckdb" alt="DuckDB" />
</p>

Every engine gets the same browse, edit, query, export, and dump flows, with
the parts that differ handled per dialect rather than lowest-common-denominator.

| Engine | What you get |
|---|---|
| PostgreSQL | SSH tunneling, live updates over `LISTEN`/`NOTIFY` |
| MySQL | SSH tunneling, live updates by polling |
| MariaDB | MariaDB-aware dialect, native `UUID` / `INET4` / `INET6` types |
| CockroachDB | CockroachDB-aware introspection, live monitor auto-tuned |
| SQL Server (beta) | SQL logins over TLS with a trust-server-certificate toggle, every schema in the database, `GO` batches, SSH tunneling. No live monitor or dump yet |
| SQLite | Native file picker, no server needed |
| libSQL / Turso | Turso and self-hosted `sqld` over HTTP. Local files open as SQLite |
| Cloudflare D1 | Over Cloudflare's HTTP query API, no local file |
| DuckDB | Local `.duckdb` files, import CSV/JSON/Parquet as real tables |
| Redis · Valkey | Key-value studio with TLS, cluster mode, and SSH tunneling |
| CSV · TSV · JSON · NDJSON · Parquet | DuckDB-backed sessions: query, cross-file joins, export, save as DuckDB to edit |

### Support levels

Every engine has a support level. The app shows a **Beta** badge on beta engines
in the connection dialog and the sidebar, with their known gaps in a tooltip.

| Level | What it promises |
|---|---|
| Core | Live-tested against a real server on every pull request that touches database code |
| Supported | Live-tested against a real server every week |
| Beta | Works for everyday use, with known gaps listed below |

| Engine | Level | Known gaps |
|---|---|---|
| PostgreSQL | Core | |
| SQLite | Core | |
| libSQL / Turso | Core | |
| MySQL | Core | |
| MariaDB | Supported | |
| CockroachDB | Supported | |
| DuckDB | Supported | |
| Data files | Supported | |
| Redis / Valkey | Supported | |
| SQL Server | Beta | No CSV, JSON or Parquet import; No live monitoring; No dump to file or backup |
| Cloudflare D1 | Beta | No CSV, JSON or Parquet import; No live monitoring; No binary (blob) cell downloads; No dump to file or backup |
| PostHog | Beta | Read-only, no row editing; No CSV, JSON or Parquet import; No live monitoring; No binary (blob) cell downloads; No dump to file or backup |

### Sign in instead of hunting for a connection string

<p align="center">
  <img src="https://shieldcn.dev/badge/account-Supabase-black.svg?font=jetbrains-mono&logo=supabase" alt="Supabase" />
  <img src="https://shieldcn.dev/badge/account-Neon-black.svg?font=jetbrains-mono&logo=neon" alt="Neon" />
  <img src="https://shieldcn.dev/badge/account-Turso-black.svg?font=jetbrains-mono&logo=turso" alt="Turso" />
  <img src="https://shieldcn.dev/badge/account-PlanetScale-black.svg?font=jetbrains-mono&logo=planetscale" alt="PlanetScale" />
  <img src="https://shieldcn.dev/badge/account-Vercel-black.svg?font=jetbrains-mono&logo=vercel" alt="Vercel Postgres" />
  <img src="https://shieldcn.dev/badge/account-Xata-black.svg?font=jetbrains-mono" alt="Xata" />
  <img src="https://shieldcn.dev/badge/account-Cloudflare-black.svg?font=jetbrains-mono&logo=cloudflare" alt="Cloudflare D1" />
</p>

Connect the account once and Dora lists your databases, mints the credential,
and applies the right engine, dialect, and SSL mode for you.

| Provider | How you connect |
|---|---|
| Supabase | OAuth, then pick a project |
| Neon | API key, then pick a project and a branch |
| Turso | Token, or mint one with the Turso CLI, then pick a database |
| PlanetScale | Service token, then pick a branch |
| Vercel Postgres | Token, then pick a store |
| Xata | API key, then pick a database |
| Cloudflare D1 | API token, then pick a database |

Anything else hosted is recognized from the connection string alone, engine,
dialect, and SSL applied for you, no integration required:

Fly.io · Railway · Render · Aiven · DigitalOcean · Crunchy Bridge · Timescale ·
AWS RDS/Aurora · Azure Database · Google Cloud SQL · CockroachDB Cloud ·
TiDB Cloud · Yugabyte

Or skip the server entirely: spin up a local PostgreSQL, MySQL, MariaDB,
CockroachDB, Redis, or Valkey container from inside the app, seed it, and open it in the data
viewer without touching a terminal.

## Use your connections from Claude Code and Cursor

Dora ships a local MCP server in the same binary. Coding agents start it over
stdio and only reach the connections you grant, with a per-connection
permission of read, propose, or read and write. Destructive statements always
become a proposal that you approve in Dora. There is no network listener.

Turn on **Settings > Agent access**, grant a connection, then:

```bash
claude mcp add dora -- dora --mcp-stdio
```

For Cursor, add `{"mcpServers": {"dora": {"command": "dora", "args": ["--mcp-stdio"]}}}`.
AppImage, Flatpak, Snap, macOS, and Windows use a different command, which the
Agent access screen shows for your install. Details are in
[agent-access.mdx](docs/guides/agent-access.mdx).

## Install

Every build is at [doradb.app/downloads](https://doradb.app/downloads), or
through the channel you already use:

### macOS (Homebrew)

```bash
brew install --cask remcostoeten/dora/dora
```

### Windows

```powershell
winget install RemcoStoeten.Dora
```

Or with Scoop:

```powershell
scoop bucket add dora https://github.com/remcostoeten/dora-packages
scoop install dora/dora
```

### Arch Linux (AUR)

```bash
yay -S dora
```

### Debian / Ubuntu (APT)

```bash
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://remcostoeten.github.io/dora/KEY.gpg \
  | sudo gpg --dearmor -o /etc/apt/keyrings/dora.gpg
echo "deb [signed-by=/etc/apt/keyrings/dora.gpg] https://remcostoeten.github.io/dora stable main" \
  | sudo tee /etc/apt/sources.list.d/dora.list
sudo apt update && sudo apt install dora
```

### Fedora / RHEL / openSUSE (DNF)

```bash
sudo curl -fsSL -o /etc/yum.repos.d/dora.repo https://remcostoeten.github.io/dora/rpm/dora.repo
sudo dnf install dora
```

### Flatpak

```bash
flatpak install --user https://remcostoeten.github.io/dora/flatpak/io.github.remcostoeten.dora.flatpakref
```

### Snap

```bash
sudo snap install dora
```

### Nix

```bash
nix profile install github:remcostoeten/dora-packages
```

The [releases page](https://github.com/remcostoeten/dora/releases/latest) has
the universal macOS `.dmg` (Apple Silicon and Intel), the Windows installer, and
the AppImage, `.deb`, `.rpm` and `.tar.gz` for Linux. Windows
and Linux builds are x64, with ARM64 builds alongside them when that release
built them. Dora is not code-signed. On macOS, open it once, then click **Open
Anyway** under System Settings → Privacy & Security (the Homebrew cask handles
this for you). On Windows, choose **More info** and then **Run anyway** if
SmartScreen warns.

## Privacy

**Your queries and results never pass through a server of ours.** Queries run from your
machine to your database, and results stay in the app. Connection passwords, SSH
passwords, provider tokens, and AI API keys are encrypted with AES-256-GCM under
a master key held in the OS keychain, falling back to a local key file only when
the platform has no keyring available. For SSH keys, Dora stores the path to the
key file, not the key.

The AI features are inert until you add a key. Ollama runs entirely offline;
the remote providers receive your prompt, the schema of the tables in scope, and
text from the open editor. Dora does not attach query results, but row values
that are in your prompt, the editor, or an error message are sent. PostHog
connections are read-only: Dora queries the HogQL API and never writes to it.

Release builds report anonymous page views and app events to a first-party
endpoint. No query text, schema, credential, or row data is sent. Turn it off
under **Settings > Privacy > Reporting > Share anonymous usage data**; `Do Not
Track` turns it off too, with no action needed.

## Development

[Bun](https://bun.sh), [Rust](https://rustup.rs), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.
The repository is a Turborepo monorepo: `apps/desktop` is the Tauri app,
`apps/marketing` the Next.js site, and `packages/studio` the React interface
both share.

```bash
bun install
bun run desktop:dev      # Tauri app against Vite on :1420
bun run lint             # oxlint across the workspace
bun run test             # Vitest via Turborepo
```

Rust tests are `cargo test` inside `apps/desktop/src-tauri`. Use `bun run test`
rather than a bare `bun test`, which picks up Vitest and Playwright specs its
own runner cannot execute. CI runs lint, type checks, frontend and Rust tests, a
production build, and a browser boot smoke test, with a separate workflow
exercising the adapters against real MySQL, MariaDB, Redis, and Valkey servers.

<br/>

xxx,<br/>
[Remco Stoeten](https://remcostoeten.com)<br/>
GPL-3.0-or-later
