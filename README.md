# OutNote

A sleek, Bear-inspired, local-first desktop client for **Outline** wikis and **local Markdown** folders — built with **Rust**, **Tauri v2**, and **TipTap v3**.

> **Status:** Early `v0.1` alpha. Windows installers (`.msi` / `.exe`) are built automatically on every push to `main` via GitHub Actions.

---

## Why OutNote?

- **Calm, Bear-inspired 3-pane writing experience:** Sidebar, note cards, and a generous distraction-free editor with *Paper Light*, *Warm Sepia*, and *Dark Graphite* themes plus Focus Mode (`Ctrl+\`).
- **Native Outline integration — including SSO-protected servers:** Connect via a standard **Outline API Token** *or* via **Browser SSO**, which opens a native WebView window so OutNote works out of the box behind Google Cloud IAP, Cloudflare Access, Authentik, Okta, or any OIDC reverse proxy — with zero server changes required.
- **Multiple workspaces in one sidebar:** Keep personal plain-text `.md` folders right alongside one or more team Outline wikis.
- **Local-first speed:** Notes are cached in **SQLite + FTS5**, enabling instant startup, offline reading/editing, and sub-10ms search via `Ctrl+K`.
- **Conflict-safe sync:** Before pushing edits to Outline, OutNote checks the document's remote revision. If a teammate updated the document in the browser, OutNote preserves both versions instead of silently overwriting their work.
- **Rich Markdown editing:** Headings, bold/italic/strikethrough, interactive checklists, syntax-highlighted code blocks, tables, `/` slash commands, clipboard image paste, internal `[[wiki links]]`, and nested `#tags`.
- **Lightweight native shell:** Built on Tauri v2 (uses Windows' built-in WebView2 instead of bundling Chromium).

---

## Quick Start (Windows)

1. Download the latest `OutNote` installer (`.exe` NSIS setup or `.msi`) from the **Actions** tab (artifact `outnote-windows-installers`) or **Releases**.
2. Launch **OutNote**. *(Early alpha builds are unsigned, so Windows SmartScreen may show "More info → Run anyway". Code signing for open-source releases is on the roadmap.)*
3. Add a workspace:
   - **Outline SSO (recommended for SSO/IAP-protected instances):** Select **Outline SSO**, enter your Outline URL (e.g. `https://wiki.example.com`), click **Sign in with Browser**, and complete your normal login/MFA flow. OutNote captures the session cookies securely in Windows Credential Manager and syncs automatically.
   - **Outline API Token:** Paste an `ol_api_...` token generated in Outline under **Settings → API**.
   - **Local Folder:** Point OutNote at any folder of `.md` files (subfolders map to collections; pasted images live in `_assets/`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Quick Switcher & Instant FTS5 Search |
| `Ctrl+N` | New Note |
| `Ctrl+\` | Toggle Focus Mode |
| `Ctrl+Shift+S` | Sync Workspace Now |
| `Ctrl+,` | Appearance & Sync Settings |
| `/` | Insert block (Heading, Checklist, Table, Code, Quote, Divider) |

---

## Architecture

```text
outnote/
├── crates/outnote-core/   # Pure Rust engine (no GUI deps): SQLite + FTS5, Markdown/tag indexing,
│                          # LocalFolderProvider, OutlineProvider, conflict-safe SyncEngine
├── src-tauri/             # Thin Tauri v2 shell: WebView2 window, native SSO cookie capture,
│                          # OS Credential Manager / Keychain secret store, IPC commands
└── src/                   # React 19 + Tailwind v4 + TipTap v3 Bear-inspired frontend
```

Credentials are stored in the native OS keyring (**Windows Credential Manager** / **macOS Keychain**) with a `0600` local file fallback where an OS keyring isn't available.

When downloading or uploading Outline attachments, OutNote forwards authentication credentials **only** on same-origin requests — never to cross-origin presigned S3/GCS URLs.

---

## Local Development

Prerequisites: Node.js 22+, `pnpm`, Rust stable, and (for running the desktop shell) platform Tauri prerequisites (WebView2 on Windows, Xcode CLT on macOS, `webkit2gtk-4.1` on Linux).

```bash
# Install frontend dependencies
pnpm install

# Run pure Rust core tests & lints (no GUI deps required)
cargo fmt --all -- --check
cargo clippy -p outnote-core --all-targets -- -D warnings
cargo test -p outnote-core

# Typecheck, test, and build the frontend
pnpm typecheck
pnpm test
pnpm build

# Launch browser preview mode (in-memory demo workspace)
pnpm dev

# Launch the full Tauri desktop app
pnpm tauri dev
```

---

## Roadmap

- **v0.2:** Real-time collaborative editing via Outline's Yjs / Hocuspocus WebSocket (`/collaboration`)
- **v0.3:** Global quick-capture hotkey (`Ctrl+Alt+N`), PDF/HTML export, and nested page tree drag-and-drop
- **v0.4:** Windows code signing (SignPath.io / Trusted Signing), WinGet package manifest, and signed auto-updates
- **Future:** Optional additional providers (BookStack, Docmost, Git sync)

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

OutNote is released under the [MIT License](LICENSE).
