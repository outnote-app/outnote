# OutNote

A serene, Bear-inspired, local-first desktop client for **Outline** wikis and **local Markdown** folders — built with **Rust**, **Tauri v2**, and **TipTap v3**.

> **OutNote v1.0.1** is live on [GitHub Releases](https://github.com/outnote-app/outnote/releases/latest) with native installers for Windows (`.msi` & NSIS `.exe`), macOS, and Linux.

---

## Design Philosophy

- **Calmer than UpNote, inspired by Bear:** Generous margins, warm editorial typography (*Paper Light*, *Warm Sepia*, *Dark Graphite*), inline `#tag` highlighting, and whisper-quiet hairlines.
- **Modern icon-driven header bar:** Pane toggles, quick search, new note, sync, pin, appearance popover, note actions/stats, and workspace manager all sit cleanly as crisp icons in a single 42px header — leaving zero permanent toolbars or footers on the writing canvas.
- **Unified navigation for Outline & local folders:** Forget workspace dropdowns and deeply nested wiki clutter. Every connected local folder and Outline collection appears cleanly in one collapsible sidebar, with Outline sub-documents tucked neatly into a calm 1-level tree.
- **Native Outline Browser SSO:** Connect Outline deployments behind Google Cloud IAP, Cloudflare Access, Authentik, Okta, or any OIDC reverse proxy using a native WebView sign-in window — zero server changes required.
- **Local-first speed:** Cached in **SQLite + FTS5** for instant startup, offline editing, and sub-10ms cross-workspace search via `Ctrl+K`.
- **Conflict-safe sync:** Revision checks protect teammates' edits before pushing, offering clean *Keep both*, *Use remote*, or *Keep mine* choices with inline remote comparison.
- **Outline-compatible callouts & rich Markdown:** Renders and round-trips `:::info`, `:::tip`, `:::warning`, and `:::success` callout blocks alongside checklists, tables, syntax-highlighted code blocks, clipboard image paste, `[[wiki links]]`, and a cursor-anchored `/` block menu.

---

## Quick Start (Windows)

1. Download the latest `OutNote` installer (`OutNote_1.0.1_x64-setup.exe` or `.msi`) from [GitHub Releases](https://github.com/outnote-app/outnote/releases/latest).
2. Launch **OutNote**. *(Community builds are currently unsigned, so Windows SmartScreen may show "More info → Run anyway". Open-source code signing is planned.)*
3. Click the **Workspaces** icon in the top-right header (or follow the first-run prompt):
   - **Outline SSO (recommended for SSO/IAP-protected instances):** Enter your Outline URL (e.g. `https://wiki.example.com`), click **Sign in with Browser**, and complete your normal sign-in/MFA flow. Session cookies are stored securely in Windows Credential Manager.
   - **Outline API Token:** Paste an `ol_api_...` token generated in Outline under **Settings → API**.
   - **Local Folder:** Point OutNote at any folder of `.md` files (subfolders become collections; pasted images live in `_assets/`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Global Search & Command Palette (across all workspaces) |
| `Ctrl+N` | New Note |
| `Ctrl+1` | Toggle Sidebar |
| `Ctrl+2` | Toggle Note List |
| `Ctrl+\` | Toggle Focus Mode (hide/show both panes) |
| `Ctrl+Shift+S` | Sync Workspace Now |
| `/` | Cursor-anchored block menu (Headings, Callouts, Checklist, Table, Code, Quote, Divider) |

---

## Architecture

```text
outnote/
├── crates/outnote-core/   # Pure Rust engine (no GUI deps): SQLite + FTS5, Markdown/tag indexing,
│                          # LocalFolderProvider, OutlineProvider, conflict-safe SyncEngine
├── src-tauri/             # Thin Tauri v2 shell: WebView2 window, native SSO cookie capture,
│                          # OS Credential Manager / Keychain secret store, IPC commands
└── src/                   # React 19 + Tailwind v4 + TipTap v3 Bear-inspired minimalist UI
```

Credentials are stored in the native OS keyring (**Windows Credential Manager** / **macOS Keychain**) with a `0600` local fallback where an OS keyring isn't available.

When uploading or downloading Outline attachments, OutNote forwards authentication credentials **only** on same-origin requests — never to cross-origin presigned S3/GCS URLs.

---

## Local Development

Prerequisites: Node.js 22+, `pnpm`, Rust stable, and platform Tauri prerequisites (WebView2 on Windows, Xcode CLT on macOS, `webkit2gtk-4.1` on Linux).

```bash
pnpm install

# Pure Rust core checks (runs on headless Linux with zero GUI deps)
cargo fmt --all -- --check
cargo clippy -p outnote-core --all-targets -- -D warnings
cargo test -p outnote-core

# Frontend checks
pnpm typecheck
pnpm test
pnpm build

# Browser preview mode (in-memory demo workspace)
pnpm dev

# Full native desktop app
pnpm tauri dev
```

---

## Roadmap

- **v1.1:** Real-time collaborative editing via Outline's Yjs / Hocuspocus WebSocket (`/collaboration`)
- **v1.2:** Global quick-capture hotkey (`Ctrl+Alt+N`), system tray, and PDF/HTML export
- **v1.3:** Windows code signing, WinGet package manifest, and signed auto-updates
- **Future:** Additional backends (BookStack, Docmost, Git sync)

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

OutNote is released under the [MIT License](LICENSE).
