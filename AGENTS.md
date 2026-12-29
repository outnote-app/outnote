# AGENTS.md

Repository guidance for AI coding assistants and automated maintainers working on **OutNote** (`outnote-app/outnote`).

## Architecture

- **`crates/outnote-core/`** — Pure Rust engine (SQLite + FTS5, Markdown `#tag` / excerpt parser, `LocalFolderProvider`, `OutlineProvider`, revision-checked `SyncEngine`). Zero Tauri/WebKit dependencies; set as Cargo `default-members` so `cargo test` runs on headless Linux.
- **`src-tauri/`** — Thin Tauri v2 desktop shell (`outnote_lib`), native WebView SSO login window (`outline-sso`), OS keyring credential storage, IPC command bindings.
- **`src/`** — React 19 + Tailwind v4 + TipTap v3 Bear-inspired 3-pane UI, with an in-memory demo fallback in `src/lib/api.ts` for standalone browser/Vitest execution.

## Verification Commands

```bash
cargo fmt --all -- --check
cargo clippy -p outnote-core --all-targets -- -D warnings
cargo test -p outnote-core
pnpm typecheck
pnpm test
pnpm build
```

Full Windows desktop compilation and `.msi` / `.exe` installer bundling run in GitHub Actions (`.github/workflows/ci.yml` → `build-windows` on `windows-latest`).

## Invariants & Conventions

- **Generic & clean-room:** OutNote is a general-purpose community project. Never hardcode private/company domains, emails, credentials, or internal deployment details.
- **Safe HTTP auth handling:** Disable automatic redirects on Outline RPC calls so proxy login redirects surface as `OutNoteError::AuthExpired`. Never send `Authorization` or `Cookie` headers to cross-origin URLs during attachment downloads or presigned uploads.
- **Conflict safety:** Never silently overwrite an Outline document whose remote `revision` is greater than the local base `remote_revision`.
- **Autonomous / AI maintainer safety guardrails:**
  - Automated agents may triage issues, check upstream `outline/outline` releases, review PRs, and open draft PRs on branches.
  - Automated agents must **never** auto-merge untrusted external PRs or auto-publish releases without explicit human review and approval (to protect end users against prompt-injection and supply-chain attacks).
