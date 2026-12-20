# Contributing to Dora

Thanks for helping. Bug reports and feature ideas go through the [issue templates](https://github.com/remcostoeten/dora/issues/new/choose), questions through [Discussions](https://github.com/remcostoeten/dora/discussions), and security issues through [SECURITY.md](SECURITY.md).

## Setup

You need [Bun](https://bun.sh), [Rust](https://rustup.rs), and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.

The repository is a Turborepo monorepo:

- `apps/desktop` is the Tauri app, with the Rust backend in `apps/desktop/src-tauri`.
- `apps/marketing` is the Next.js site, including the browser studio at doradb.app/app.
- `packages/studio` is the React interface both apps share.

```bash
bun install
bun run desktop:dev      # Tauri app against Vite on :1420
bun run lint             # oxlint across the workspace
bun run test             # Vitest via Turborepo
```

Rust tests are `cargo test` inside `apps/desktop/src-tauri`. Use `bun run test` rather than a bare `bun test`, which picks up Vitest and Playwright specs its own runner cannot execute.

Format with oxfmt and lint with oxlint; the project does not use ESLint or Prettier.

## Live database tests

`apps/desktop/src-tauri/tests/live_db_tests.rs` and `apps/desktop/src-tauri/tests/write_matrix_tests.rs` run the adapters against real servers. The live server tests are marked `#[ignore]`, so plain `cargo test` reports them as ignored instead of silently passing.

Start the servers you need from `docker-compose.databases.yml` at the repository root:

```bash
docker compose -f docker-compose.databases.yml up -d --wait postgres mysql mariadb cockroach libsql redis valkey redis-tls redis-cluster
```

Then run the tests:

```bash
cd apps/desktop/src-tauri
cargo test --test live_db_tests -- --ignored --nocapture
cargo test --test write_matrix_tests -- --ignored --nocapture
```

Stop the servers with `docker compose -f docker-compose.databases.yml down -v`.

| Service | Host port | URL |
| --- | --- | --- |
| PostgreSQL 17 | 5432 | `postgres://postgres:rootpass@127.0.0.1:5432/dora` |
| MySQL 8.4 | 3307 | `mysql://root:rootpass@127.0.0.1:3307/dora` |
| MariaDB 11.4 | 3306 | `mysql://root:rootpass@127.0.0.1:3306/dora` |
| CockroachDB v25.1 | 26257 | `postgres://root@127.0.0.1:26257/defaultdb?sslmode=disable` |
| libSQL (sqld) | 8081 | `http://127.0.0.1:8081` |
| SQL Server 2022 | 1433 | `sqlserver://sa:Str0ng!Pass@127.0.0.1:1433/master?trustServerCertificate=true` |
| Redis 7 | 6379 | `redis://127.0.0.1:6379` |
| Valkey 8 | 6380 | `redis://127.0.0.1:6380` |
| Redis with TLS | 6390 | `rediss://:rootpass@127.0.0.1:6390` (skip TLS verification) |
| Redis cluster | 7000-7002 | `redis://127.0.0.1:7000` |

MySQL is on 3307, not its default port, and Valkey is on 6380 so it can run beside Redis. The key-value tests read `DORA_REDIS_URL`, `DORA_VALKEY_URL`, `DORA_REDIS_TLS_URL` and `DORA_REDIS_CLUSTER_URL` to override those URLs. If a container keeps a broken port binding from an older run, `docker compose -f docker-compose.databases.yml up -d --force-recreate --wait <service>` fixes it.

CI runs the same suite in `.github/workflows/live-db-tests.yml`.

## Pull requests

- Keep a pull request to one change, and describe what it changes and why in a few plain sentences.
- Make sure `bun run lint`, `bun run test` and, for backend changes, `cargo test` pass.
- **Label every pull request before it merges.** The label drives the release notes generated from `.github/release.yml`; an unlabelled pull request lands under "Other Changes". Use exactly one of `feat`, `fix`, `perf`, `refactor`, `deps`, `ci` or `docs`, whichever best describes the user-visible impact.

By contributing you agree that your contribution is licensed under [GPL-3.0-or-later](LICENSE), the license of this project.
