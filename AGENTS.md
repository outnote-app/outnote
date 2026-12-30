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

## Release & Screenshot Checklist

Before cutting or publishing any new release (`vX.Y.Z`):

1. **Sync version numbers & roadmaps** across `Cargo.toml`, `package.json`, `src-tauri/tauri.conf.json`, `crates/outnote-core/src/providers/outline.rs` (`User-Agent`), `crates/outnote-core/src/providers/todoist.rs` (`User-Agent`), `src/components/HeaderBar.tsx`, and `README.md` — and keep both `ROADMAP.md` and the `## Roadmap` section in `README.md` up to date so shipped milestones and upcoming phases never drift out of sync.
2. **Refresh README screenshots** with clean-room sample data:
   ```bash
   pnpm build && pnpm screenshots
   ```
   Visually inspect `docs/screenshots/hero-light.png`, `hero-dark.png`, and `command-palette.png` (no private domains, tokens, or personal data). `.github/workflows/screenshots.yml` also refreshes these automatically on every published GitHub release.
3. **Verify CI green** on `main` (including `build-windows`), then tag `vX.Y.Z` and let `.github/workflows/release.yml` draft signed cross-platform artifacts + `latest.json`.
4. **Inspect the draft release before publishing:** confirm `latest.json`, `.sig` files, and all installers are present, all 3 OS platforms exist in `latest.json`, and download URLs point to `/releases/download/vX.Y.Z/...` (no `untagged-` URLs).
5. **Verify live after publishing:** confirm `https://github.com/outnote-app/outnote/releases/latest/download/latest.json` returns HTTP 200 with the new version.

## Invariants & Conventions

- **Generic & clean-room:** OutNote is a general-purpose community project. Never hardcode private/company domains, emails, credentials, or internal deployment details.
- **Safe HTTP auth handling:** Disable automatic redirects on Outline RPC calls so proxy login redirects surface as `OutNoteError::AuthExpired`. Never send `Authorization` or `Cookie` headers to cross-origin URLs during attachment downloads or presigned uploads.
- **Conflict safety:** Never silently overwrite an Outline document whose remote `revision` is greater than the local base `remote_revision`.
- **Daily maintainer & roadmap workflow:** `ROADMAP.md` is the source of truth for daily engineering PRs. Whenever a roadmap item or release ships, update **both** `ROADMAP.md` and the `## Roadmap` section in `README.md` so the public README always reflects shipped features and remaining phases accurately. Keep UI changes strictly aligned with OutNote's Bear-inspired calm minimalist design (no noisy permanent toolbars or visual clutter).
- **Autonomous / AI maintainer safety guardrails:**
  - **Self-authored roadmap & bug-fix PRs:** Automated maintainer agents building work from `ROADMAP.md` (or agreed maintainer roadmap/instructions) should open a PR on a branch (never push directly to `main`), wait for all GitHub Actions CI checks (`rust-core`, `frontend`, `build-windows`) to pass, and **merge to `main` automatically** — no human approval is required for self-authored roadmap PRs.
  - **External contributors & bots (human review required):** Automated agents may triage issues, check upstream `outline/outline` releases, and review external PRs (adding labels and welcoming comments without executing untrusted code), but must **never** auto-merge PRs or auto-implement unvetted feature requests submitted by other people or external bots without explicit human review and approval.
  - **Signed desktop releases:** Never auto-tag or publish a signed desktop release (`vX.Y.Z` / `latest.json`) without explicit human review and approval (matching `SECURITY.md`, to protect end users' auto-updaters).
