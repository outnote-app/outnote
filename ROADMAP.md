# OutNote Roadmap

> **North Star:** *Bear's calm beauty and native Rust/Tauri speed, without Apple or vendor lock-in — connecting cleanly to Outline, Git, local Markdown, and any Markdown-powered site.*

Community feedback and ideas are welcome anytime in [GitHub Discussions](https://github.com/outnote-app/outnote/discussions) and [Issues](https://github.com/outnote-app/outnote/issues). Want to help build an item below? See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Shipped (v1.0.x)

- [x] Native Rust + Tauri v2 desktop builds for **Windows** (`.exe` & `.msi`), **macOS** (Apple Silicon `.dmg`), and **Linux** (`.AppImage`, `.deb`, `.rpm`)
- [x] Signed in-app auto-updates (`latest.json` + Ed25519 signature verification)
- [x] Unified multi-workspace sidebar: **Outline** (Browser SSO + automatic CSRF handling + API token) and **local Markdown folders**
- [x] Bear-inspired editorial themes (*Paper Light*, *Warm Sepia*, *Dark Graphite*), line-height-locked typography, global zoom (`Ctrl+-`/`+`/`0` & `Ctrl+Scroll`), `Ctrl+F` in-note find, and `Ctrl+/` shortcuts cheat sheet
- [x] Rich Markdown: instant `[] ` / `- [ ] ` checkboxes, `==highlight==`, callouts (`:::tip|info|warning|success`), collapsible toggles (`>>> `), tables, code blocks, `[[wiki links]]`, and smart Markdown paste
- [x] SQLite + FTS5 local-first cache and revision-checked conflict-safe sync
- [x] Optional Bear-style live calculator gutter (`Ctrl+Shift+M`) — math, currency, percentages, variables, section `sum`/`avg`, and unit conversions
- [x] Automated 2× Retina README screenshots on every release

- [x] **Outline Native Wave 1 (v1.1.0):** `@` mentions (People, Groups, Docs, Collections, Dates with offline SQLite directory cache & live Outline notifications), lossless `+++` toggle blocks, inline & block LaTeX math (KaTeX), live Mermaid diagrams, `:emoji:` shortcodes, synced Pin ↔ Outline Stars, draft Publish/Unpublish, and quiet collapsible backlinks

---

## Phase 1 — Outline Waves 2–3 & Desktop Distribution

Focus: complete Outline parity quietly without adding clutter, and make OutNote effortless to install on Windows, macOS, and Linux.

- [x] **Outline Native Wave 2 (v1.2.0):** On-demand Comments drawer (threaded replies, `@mentions`, reactions, resolve), Notifications inbox bell, Templates (*New from Template* / *Save as Template*), Revision History viewer & restore, Public Share links & Collaborators, and Archive/Trash restore
- [x] **Todoist Tasks & Cross-note Tasks (v1.3.0):** 3rd top-left `[☑ Tasks]` icon (`Ctrl+3`), Bear × Things 3 Living Task Sheets (`Today`, `Upcoming`, `Inbox`, `Assigned to me`, `From Notes`, Favorites, collapsible Team folders), two-way Note ↔ Todoist completion sync, Today Peek Drawer (`Ctrl+Shift+J`), and natural-language Quick Add (`Ctrl+Shift+A`)
- [x] **Seamless Note ↔ Todoist Bridge (v1.4.0):** Quiet hover `↗` send popover with sticky per-note/collection project defaults & `@mention` auto-assignee, batch send from headings & multi-line selections, two-way drag-and-drop with Today drawer, `>>` + `Enter` typing trigger, inline task peek/edit popover on live pills, and `+ New / Link note` from expanded Todoist tasks
- [x] **Bear Craft, Daily Notes & Keyboard-First Flow (v1.5.0):** Collapsible headings (`H1`–`H3`) & floating Table of Contents (`Ctrl+Shift+O`), Daily Note (`Ctrl+Shift+T`) with *Pull today's tasks ↓*, Note List checklist progress rings, drag notes to move/tag, Undo toast (`Ctrl+Z`), live Todoist pill refresh, Paragraph Spotlight, Global Quick Capture (`Ctrl+Alt+Space`), System Tray, and keyboard-first Things 3 task navigation
- [x] **Connections Redesign, Personal Today & Tasks Density (v1.6.0):** Calm 3-step Connections modal (`Overview → Add Connection → Provider Setup` with Outline SSO/Token clearly scoped inside Outline & muted roadmap footer), personal `Today`/`Upcoming` filtering matching Todoist with quiet *Show team (N)* toggle and safe overdue reschedule, contextual Tasks Appearance (*Text Size*, *Task Density* with single-line Compact rows, *Task Width*), and paginated Todoist workspace/folder sync with orphan-project safety net
- [x] **Outline Wave 3 (v1.7.0):** Document emoji icons, PDF/file attachment cards, and cross-workspace tag unification
- [x] **Bear Context Menu, Independent Tasks Sidebar & Todoist Folder Polish (v1.7.1 – v1.7.4):** Bear-designed theme-aware context menu across Editor, Note List, Tasks, and canvas; decoupled Notes vs. Tasks sidebar visibility (`Ctrl+1`); Todoist Sync API v1 team workspace/folder loading & project subtitles; and persistent Todoist folder/workspace collapse state across mode switches and restarts
- [ ] Drag-and-drop note moving across collections and sub-note reparenting
- [ ] Image drag-and-drop, paste preview polish, and inline image width controls
- [ ] PDF and clean styled HTML export (alongside Markdown export)
- [ ] macOS Universal binary (Apple Silicon + Intel)
- [ ] Package manager distribution: **WinGet**, **Homebrew Cask**, and **Flatpak / AUR**
- [ ] Windows Authenticode code signing

---

## Phase 2 — Any Markdown-Powered Site & Real-Time

Focus: evolve `crates/outnote-core`'s `WorkspaceProvider` trait so OutNote becomes a universal, calm desktop editor for Markdown everywhere.

- [ ] **Git repository sync provider** (connect GitHub, GitLab, or self-hosted Git Markdown repos)
- [ ] **WebDAV & Nextcloud Notes provider**
- [ ] **Static-site frontmatter awareness** (preserve and edit YAML frontmatter cleanly for Hugo, Astro, Jekyll, and Eleventy folders)
- [ ] **Real-time Outline collaboration** via Yjs / Hocuspocus (`/collaboration`)
- [ ] Additional community connectors (BookStack, Docmost, Wiki.js)

---

## Phase 3 — Expanded Task Connectors & Mobile (v2.0)

Focus: selective, zero-clutter power features and taking the same Rust core to phones and tablets.

- [x] **Opt-in Task Sync Bridge — Todoist (v1.3 – v1.7):** two-way Note ↔ Todoist checkbox completion sync, personal Today/Upcoming, contextual Tasks density, and team folder support without turning OutNote into a noisy project manager
- [ ] **Additional opt-in Task connectors:** **Linear** and **GitHub Issues** via `TaskProvider` trait
- [ ] **Android & iOS mobile apps** via **Tauri v2 Mobile**, reusing `crates/outnote-core` (SQLite + FTS5 + providers + sync) with a touch-friendly responsive UI
