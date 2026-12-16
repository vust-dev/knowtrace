# Repository Guidelines

## Project Structure & Module Organization

See [CHANGELOG.md](CHANGELOG.md) for release scope and [README.md](README.md) for deployment, configuration, and backup instructions.

- `backend/src/` groups Rust 1.100.1 Axum handlers by domain. Use `api.rs` for request lifecycles and `db.rs` for shared SQLx and authorization helpers.
- Use `backend/migrations/` for numbered SQLx migrations and `backend/tests/http/` for Rust integration tests.
- `frontend/src/` contains the React workbench, editor, settings panels, and API client. Regenerate `api.generated.ts` from `backend/openapi.json` when schemas change. Browser tests live under `frontend/e2e/`.

## Build, Test, and Development Commands

Run `docker compose up -d --build --wait` at the root. Stop Compose before reusing port 8000.

| Directory | Command | Purpose |
| --- | --- | --- |
| `backend/` | `cargo build --release --locked` | Embed assets after `pnpm build` |
| `backend/` | `cargo run --locked` | Start the API and migrate SQLite |
| `backend/` | `cargo test --locked --all-targets` | Run Rust tests |
| `backend/` | `cargo test --test integration skill_http -- --ignored` | Test the Python Skill |
| `frontend/` | `pnpm install --frozen-lockfile` | Install pinned dependencies |
| `frontend/` | `pnpm dev` | Start Vite on port 5173 |
| `frontend/` | `pnpm build` | Type-check and build production assets |

## Coding Style & Naming Conventions

Use short menu routes like `#/library`. Keep project and workspace selections tab-local. Include IDs only for specific resources.

Match actions to view scope. Export projects only from the library. Import Markdown into the root or selected folder.

Keep internal design documents in the project knowledge base. Keep public setup and usage instructions in the README.

Use two spaces for TypeScript. Run `cargo fmt` and `cargo clippy --all-targets -- -D warnings` for Rust, Ruff for the Skill, and ESLint and Prettier for TypeScript. Use PascalCase for React components such as `KnowledgeEditor`. Use plural `snake_case` table names and `<entity>_id` foreign keys.

## Testing Guidelines

Use Rust `#[test]` functions. Use temporary SQLite files for FTS5, WAL, transaction, and concurrency tests. Prioritize workspace isolation, revision restoration, and conflicting edits. Run Vitest with `pnpm test` and Playwright with `pnpm exec playwright test` after `pnpm build`. No coverage threshold is defined.

## Commits & Pull Requests

Use a short Chinese action phrase such as `补充版本恢复流程`. In pull requests, explain the change, link related issues, list checks performed, and include screenshots for visible UI changes.
