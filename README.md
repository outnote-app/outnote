# OutNote

A serene, Bear-inspired, local-first desktop client for **Outline** wikis and **local Markdown** folders — built with **Rust**, **Tauri v2**, and **TipTap v3**.

> **OutNote v1.7.5** is live on [GitHub Releases](https://github.com/outnote-app/outnote/releases/latest) with native installers for Windows (`.msi` & NSIS `.exe`), macOS, and Linux — delivering a Bear-upgraded **note right-click menu** (**Archive Note** right above **Delete Note**, `Move to…` submenu, Outline-aware `Share…` / `Version History` / `Export .md…` / `Open in Browser`), grouped **`...` Note Actions** menu with matching borders, and the **popover right-click dismissal fix**, building on v1.7.4's persisted Todoist sidebar collapse state, v1.7.3's **Bear-designed Context Menu**, independent **Tasks sidebar**, Todoist workspace/folder Sync API v1 loading & project subtitles (`Workspace / Folder` instead of `Personal project`), **Outline Wave 3** (**document emoji icons**, **PDF & file attachment cards**, and **cross-workspace tag unification**), and v1.6.0's redesigned 3-step Connections modal, personal `Today`/`Upcoming` filtering, and contextual Tasks Appearance!

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/hero-light.png" />
    <img alt="OutNote — Bear-inspired desktop client for Outline and local Markdown notes" src="docs/screenshots/hero-light.png" width="100%" />
  </picture>
</p>

<details>
  <summary>More screenshots (Tasks Mode, Dark Graphite &amp; Command Palette)</summary>
  <br />
  <p align="center">
    <img alt="OutNote Todoist Tasks Mode — Bear x Things 3 Living Task Sheet" src="docs/screenshots/tasks-light.png" width="100%" />
  </p>
  <p align="center">
    <img alt="OutNote Dark Graphite theme" src="docs/screenshots/hero-dark.png" width="100%" />
  </p>
  <p align="center">
    <img alt="OutNote cross-workspace Command Palette (Ctrl+K)" src="docs/screenshots/command-palette.png" width="100%" />
  </p>
</details>

---

## Design Philosophy

- **Calmer than UpNote, inspired by Bear:** Generous margins, warm editorial typography (*Paper Light*, *Warm Sepia*, *Dark Graphite*), inline `#tag` highlighting, global zoom (`Ctrl+-`/`+`/`0` & `Ctrl+Scroll`), adjustable text size & line spacing, typewriter mode, and optional word count pill.
- **Optional Live Calculator Gutter (`Ctrl+Shift+M`):** Click the top-right Calculator icon for a quiet, Parsify/Soulver-style right-hand answer column evaluating math, currency (`$100k * 12`), percentages (`15% of $4,200`), variables, section `sum`/`avg`, and unit conversions right beside your Markdown rows — without mutating your notes. Click to copy, or `Shift+Click` to insert `= result`.
- **Signed automatic updates:** Background update checks verify releases cryptographically with Ed25519 signatures via GitHub Releases (`latest.json`) and install in one click from the top bar or Appearance menu.
- **Modern icon-driven header bar:** Pane toggles, quick search, new note, sync, pin, appearance popover, note actions/stats, and workspace manager all sit cleanly as crisp icons in a single 40px integrated frameless titlebar.
- **Unified navigation for Outline & local folders:** Forget workspace dropdowns and deeply nested wiki clutter. Every connected local folder and Outline collection appears cleanly in one collapsible sidebar, with Outline sub-documents tucked neatly into a calm 1-level tree.
- **Native Outline Browser SSO (with automatic CSRF handling):** Connect Outline deployments behind Google Cloud IAP, Cloudflare Access, Authentik, Okta, or any OIDC reverse proxy using a native WebView sign-in window — zero server changes required.
- **Local-first speed:** Cached in **SQLite + FTS5** for instant startup, offline editing, sub-10ms cross-workspace search (`Ctrl+K`), and in-note find (`Ctrl+F`).
- **Conflict-safe sync:** Revision checks protect teammates' edits before pushing, offering clean *Keep both*, *Use remote*, or *Keep mine* choices with inline remote comparison.
- **Native Outline features (auto-enabled per workspace):** Type `@` to mention **People**, **Documents**, **Groups**, **Collections**, and **Dates** (cached offline in SQLite; triggers real Outline notifications on sync). Pin syncs seamlessly with **Outline Stars**, drafts get a clean **Publish** pill, and linked notes surface in a quiet collapsible **Backlinks** footer.
- **Optional Todoist Tasks Mode (`Ctrl+3`) & Seamless Note ↔ Todoist Bridge:** Connect Todoist in *Workspaces & Integrations* to unlock a calm 3rd top-left icon (`☑`) that swaps the sidebar into Bear-styled smart views (*Today*, *Upcoming*, *Inbox*, *Assigned to me*, *From Notes*, Favorites, and collapsible Team folders) paired with spacious Things 3-style Living Task Sheets — zero 4th column. Inside any note, hover a checkbox for quiet `↗` send (or press `Ctrl+Shift+L`), hover a heading to batch-send unlinked tasks, drag tasks two-way between your note and the Today Peek Drawer (`Ctrl+Shift+J`), type `>>` + `Enter` to graduate a task instantly, click any inline pill to edit/comment without leaving the note, and launch a linked note straight from any Todoist task (`+ New note`).
- **Full advanced Markdown:** Instant `[] ` / `- [ ] ` / `[x] ` checkboxes (including inside bullet lists), `==highlight==`, underline, strikethrough, `^super^` / `~sub~`, `:::info|tip|warning|success` callouts, Outline-native `+++ ` / `>>> ` collapsible toggles, inline & block LaTeX equations (`$...$` / `$$`), live ` ```mermaid ` diagrams, `:emoji:` shortcodes, tables with row/column controls, syntax-highlighted code blocks, clipboard image paste, smart Markdown paste, clickable `[[wiki links]]`, and a cursor-anchored `/` block menu.

---

## Quick Start (Windows)

1. Download the latest `OutNote` installer (`OutNote_1.7.5_x64-setup.exe` recommended for seamless UAC-free auto-updates, or `.msi`) from [GitHub Releases](https://github.com/outnote-app/outnote/releases/latest).
2. Launch **OutNote**. *(Community builds are currently unsigned by Authenticode, so Windows SmartScreen may show "More info → Run anyway". Open-source code signing is planned. OutNote's in-app updater independently verifies every update with an embedded Ed25519 signing key.)*
3. Click the **Connections** icon in the top-right header (or follow the first-run prompt) to choose **Outline**, **Local Folder**, or **Todoist**:
   - **Outline — Browser SSO (recommended for SSO/IAP-protected instances):** Enter your Outline URL (e.g. `https://wiki.example.com`), click **Sign in to Outline**, and complete your normal sign-in/MFA flow. Session cookies are stored securely in Windows Credential Manager.
   - **Outline — API Token:** Paste an `ol_api_...` token generated in Outline under **Settings → API**.
   - **Local Folder:** Point OutNote at any folder of `.md` files (subfolders become collections; pasted images live in `_assets/`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` / `Ctrl+O` | Global Search & Command Palette (across all workspaces) |
| `Ctrl+F` | Find inside current note |
| `Ctrl+N` / `Ctrl+Shift+N` | New Note / New Sub-note |
| `Ctrl+Shift+D` | Duplicate Note |
| `Ctrl+Shift+P` | Pin / Unpin Note |
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Toggle Sidebar / Note List / Tasks Mode |
| `Ctrl+Shift+A` | Quick Add Task anywhere (natural language) |
| `Ctrl+Shift+J` | Toggle Today Tasks Peek Drawer |
| `Ctrl+Shift+T` / `Ctrl+Shift+O` | Today's Daily Note / Floating Table of Contents |
| `Ctrl+Alt+Space` | Global Quick Capture (Task or Note, from anywhere) |
| `Ctrl+\` | Toggle Focus Mode (hide/show both panes) |
| `Ctrl+-` / `Ctrl+=` / `Ctrl+0` | Zoom out / Zoom in / Reset zoom (`Ctrl+Scroll` supported) |
| `Ctrl+T` / `Ctrl+Enter` | Toggle Checklist / Check off current task |
| `Ctrl+Shift+H` | Highlight (`==text==`) |
| `Ctrl+Shift+M` | Toggle Live Calculator Gutter |
| `Ctrl+Shift+S` | Sync Workspace Now |
| `Ctrl+Shift+L` / `>> + Enter` | Send active task line (or selected lines) to Todoist |
| `Ctrl+/` | Keyboard Shortcuts & Markdown Cheat Sheet |
| `/` | Cursor-anchored block menu (Headings, Toggles, Callouts, Checklist, Table, Code, Quote, Divider) |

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

OutNote aims to combine **Bear's calm beauty** with **native Rust/Tauri speed** across desktop and mobile — connecting cleanly to Outline, Git, local Markdown, and any Markdown-powered site:

- **Shipped (v1.0 – v1.7):** Full Outline parity (Browser SSO, `@` mentions, backlinks, comments, notifications, templates, revision history, public shares, archive/trash, document emoji icons, PDF/file attachment cards, and cross-workspace tag unification), Bear craft & desktop polish (live calculator gutter, collapsible headings, floating TOC, Daily Notes, Global Quick Capture & System Tray, Bear-designed context menu), redesigned 3-step Connections modal, and opt-in **Todoist Tasks Mode & two-way Note ↔ Todoist Bridge**
- **Phase 1 (Up Next — Desktop Polish & Distribution):** Cross-collection drag-and-drop & sub-note reparenting, image drag-and-drop & inline width controls, PDF & clean styled HTML export, macOS Universal binary, WinGet / Homebrew Cask / Flatpak / AUR packages, and Windows Authenticode signing
- **Phase 2 (Universal Markdown & Real-Time):** Git repo sync, WebDAV / Nextcloud Notes, static-site frontmatter (Hugo/Astro/Jekyll/Eleventy), real-time Outline collaboration (Yjs / Hocuspocus), and more wiki connectors (BookStack, Docmost, Wiki.js)
- **Phase 3 (More Task Connectors & Mobile — v2.0):** Additional opt-in task connectors (Linear, GitHub Issues via `TaskProvider`) and **Android & iOS** apps via Tauri v2 Mobile

See the full [ROADMAP.md](ROADMAP.md) and share ideas or vote in [GitHub Discussions](https://github.com/outnote-app/outnote/discussions).

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

OutNote is released under the [MIT License](LICENSE).
