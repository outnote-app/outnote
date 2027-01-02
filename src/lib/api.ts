import { isPersonalScheduleTask } from "./taskFilters";
import type {
  AppSettings,
  ArchivedAndDeletedDocs,
  Collection,
  ConflictInfo,
  ConflictResolution,
  Note,
  NoteFilter,
  NoteSummary,
  NoteTaskItem,
  OutlineCollaborator,
  OutlineComment,
  OutlineNotificationsPage,
  OutlineRevision,
  OutlineShare,
  OutlineTemplate,
  PromoteTaskOptions,
  SearchHit,
  SsoReadyPayload,
  SyncResult,
  TagCount,
  TaskAccount,
  TaskCollaborator,
  TaskComment,
  TaskFilter,
  TaskFolder,
  TaskItem,
  TaskProject,
  TaskSection,
  TaskSyncResult,
  TaskWorkspaceData,
  UpdateTaskPatch,
  Workspace,
  WorkspaceGroup,
  WorkspaceUser,
} from "./types";
import { normalizeTagNameClient, renameTagInMarkdownClient } from "./tagAutocomplete";

export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function tauriInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Applies global UI zoom across the whole OutNote window via WebView2/WKWebView
 * `setZoom` when running in Tauri, or via CSS zoom in browser preview mode.
 */
export async function applyWebviewZoom(zoomLevel: number): Promise<void> {
  const clamped = Math.max(0.7, Math.min(1.6, Number(zoomLevel.toFixed(2))));
  if (isTauri) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(clamped).catch(() => {});
    return;
  }
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--preview-zoom", String(clamped));
  }
}

export async function pickLocalFolder(): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ directory: true, multiple: false });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveMarkdownPath(
  suggestedName: string,
): Promise<string | null> {
  if (!isTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    defaultPath: suggestedName,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveHtmlPath(
  suggestedName: string,
): Promise<string | null> {
  if (!isTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    defaultPath: suggestedName,
    filters: [{ name: "HTML Document", extensions: ["html", "htm"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSavePdfPath(
  suggestedName: string,
): Promise<string | null> {
  if (!isTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    defaultPath: suggestedName,
    filters: [{ name: "PDF Document", extensions: ["pdf"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function listenSsoReady(
  cb: (payload: SsoReadyPayload) => void,
): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<SsoReadyPayload>("outline-sso-ready", (event) => {
    cb(event.payload);
  });
}

export async function listenQuickCapture(cb: () => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("outnote-quick-capture", () => {
    cb();
  });
}

export async function listenOpenDailyNote(cb: () => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("outnote-open-daily-note", () => {
    cb();
  });
}

export function countNoteTasksClient(md: string): { completed: number; total: number } {
  let completed = 0;
  let total = 0;
  let inFence = false;
  for (const line of md.split(/\r?\n/)) {
    const t = line.trimStart();
    if (t.startsWith("```") || t.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^[ \t]*[-*+]\s+\[([ xX])\](?:\s|$)/.exec(line);
    if (!m) continue;
    total += 1;
    if (m[1].toLowerCase() === "x") completed += 1;
  }
  return { completed, total };
}

export function updateLinkedTodoistPillInMd(
  md: string,
  remoteId: string,
  newLabel: string,
): string {
  const escapedId = remoteId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const safeLabel = newLabel.replace(/\[/g, "(").replace(/\]/g, ")");
  const re = new RegExp(`\\[[^\\]\\n]+\\]\\(todoist://task/${escapedId}\\)`, "g");
  return md.replace(re, `[${safeLabel}](todoist://task/${remoteId})`);
}

// ───────────────────────────────────────────────────────────────────────────
// Pure helpers (shared by UI, demo mode, and unit tests)
// ───────────────────────────────────────────────────────────────────────────

export function isHexColorToken(token: string): boolean {
  if (token.includes("/")) return false;
  const lower = token.toLowerCase();
  if (lower.length === 3) {
    return /^[0-9a-f]{3}$/.test(lower) && lower[0] === lower[1] && lower[1] === lower[2];
  }
  if (lower.length === 6 || lower.length === 8) {
    if (!/^[0-9a-f]+$/.test(lower)) return false;
    const hasDigit = /[0-9]/.test(lower);
    const allSame = /^([0-9a-f])\1+$/.test(lower);
    return hasDigit || allSame;
  }
  return false;
}

function stripMarkdownLinkDestinations(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "]" && line[i + 1] === "(") {
      out += "] ";
      i += 2;
      let depth = 1;
      while (i < line.length && depth > 0) {
        if (line[i] === "(") depth += 1;
        else if (line[i] === ")") depth -= 1;
        i += 1;
      }
      continue;
    }
    out += line[i];
    i += 1;
  }
  return out;
}

export function extractTagsClient(md: string): string[] {
  const tags = new Set<string>();
  let fence: string | null = null;
  for (const rawLine of md.split(/\r?\n/)) {
    const trimmed = rawLine.trimStart();
    if (fence) {
      if (trimmed.startsWith(fence) && trimmed.slice(fence.length).trim() === "") {
        fence = null;
      }
      continue;
    }
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      fence = trimmed.slice(0, 3);
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) continue;
    const withoutCode = rawLine.replace(/`[^`]*`/g, " ");
    const withoutLinks = stripMarkdownLinkDestinations(withoutCode);
    const withoutUrls = withoutLinks.replace(/(?:^|[\s(\[{"',;:])(?:https?:\/\/|mailto:)[^\s)\]>"]+/gi, " ");
    const withoutEscaped = withoutUrls.replace(/\\#/g, "  ");
    const matches = withoutEscaped.matchAll(/(?:^|[\s(\[{"',;:])#([a-zA-Z][\w\-/]*)/g);
    for (const m of matches) {
      const cleaned = m[1].replace(/^\/+|\/+$/g, "").toLowerCase();
      if (cleaned && !cleaned.includes("//") && !isHexColorToken(cleaned)) {
        tags.add(cleaned);
      }
    }
  }
  return Array.from(tags).sort();
}

export function buildExcerpt(md: string, title: string, maxLen = 135): string {
  const stripped = md
    .replace(/^#\s+.+$/m, (line) =>
      line.replace(/^#\s+/, "").trim().toLowerCase() === title.trim().toLowerCase()
        ? ""
        : line,
    )
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\+{3,}[ \t]*$/gm, " ")
    .replace(/^:::(?:info|tip|warning|success)\s*$/gm, " ")
    .replace(/^:::\s*$/gm, " ")
    .replace(/@\[([^\]]+)\]\(mention:\/\/[^)]+\)/g, "@$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+?)\s+\d{1,12}\]\(((?:\/api\/attachments\.redirect|_assets\/)[^)]*)\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/^[ \t]*[-*+]\s+/gm, " ")
    .replace(/[#*_>`~]{1,3}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length <= maxLen) return stripped;
  return `${stripped.slice(0, maxLen).trimEnd()}…`;
}

export interface TagTreeNode {
  name: string;
  fullTag: string;
  count: number;
  workspaceIds: string[];
  children: TagTreeNode[];
}

export function buildTagTree(tags: TagCount[]): TagTreeNode[] {
  const roots: TagTreeNode[] = [];
  const byPath = new Map<string, TagTreeNode>();

  const ensureNode = (fullPath: string): TagTreeNode => {
    const existing = byPath.get(fullPath);
    if (existing) return existing;
    const parts = fullPath.split("/");
    const name = parts[parts.length - 1];
    const node: TagTreeNode = {
      name,
      fullTag: fullPath,
      count: 0,
      workspaceIds: [],
      children: [],
    };
    byPath.set(fullPath, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parent = ensureNode(parts.slice(0, -1).join("/"));
      parent.children.push(node);
    }
    return node;
  };

  const mergeWsIds = (target: TagTreeNode, wsIds?: string[]) => {
    if (!wsIds) return;
    for (const wsId of wsIds) {
      if (!target.workspaceIds.includes(wsId)) {
        target.workspaceIds.push(wsId);
      }
    }
  };

  for (const item of tags) {
    const node = ensureNode(item.tag);
    node.count += item.count;
    mergeWsIds(node, item.workspaceIds);
    const parts = item.tag.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = ensureNode(parts.slice(0, i).join("/"));
      parent.count += item.count;
      mergeWsIds(parent, item.workspaceIds);
    }
  }

  const sortNodes = (nodes: TagTreeNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    nodes.forEach((n) => sortNodes(n.children));
  };
  sortNodes(roots);
  return roots;
}

export interface NoteTreeItem {
  note: NoteSummary;
  children: NoteSummary[];
}

export interface NestedNoteTreeNode {
  note: NoteSummary;
  depth: number;
  children: NestedNoteTreeNode[];
}

/**
 * Returns the set of all strict descendant note IDs beneath `rootId` (cycle-safe).
 */
export function collectDescendantNoteIds(
  notes: Array<{ id: string; parentNoteId: string | null }>,
  rootId: string,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const n of notes) {
    if (!n.parentNoteId || n.parentNoteId === n.id) continue;
    const list = childrenByParent.get(n.parentNoteId) ?? [];
    list.push(n.id);
    childrenByParent.set(n.parentNoteId, list);
  }
  const descendants = new Set<string>();
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const cid of childrenByParent.get(curr) ?? []) {
      if (cid !== rootId && !descendants.has(cid)) {
        descendants.add(cid);
        queue.push(cid);
      }
    }
  }
  return descendants;
}

/**
 * Builds a recursive, cycle-safe hierarchy tree preserving input sort order at every level.
 * Guarantees every note in `notes` appears exactly once (even for 3+ nesting levels or corrupt cycles).
 */
export function buildNestedNoteTree(notes: NoteSummary[]): NestedNoteTreeNode[] {
  const byId = new Set(notes.map((n) => n.id));
  const childrenMap = new Map<string, NoteSummary[]>();
  const roots: NoteSummary[] = [];

  for (const n of notes) {
    if (n.parentNoteId && byId.has(n.parentNoteId) && n.parentNoteId !== n.id) {
      const list = childrenMap.get(n.parentNoteId) ?? [];
      list.push(n);
      childrenMap.set(n.parentNoteId, list);
    } else {
      roots.push(n);
    }
  }

  const visited = new Set<string>();
  const buildNode = (note: NoteSummary, depth: number): NestedNoteTreeNode => {
    visited.add(note.id);
    const directChildren = childrenMap.get(note.id) ?? [];
    const childNodes: NestedNoteTreeNode[] = [];
    for (const child of directChildren) {
      if (!visited.has(child.id)) {
        childNodes.push(buildNode(child, depth + 1));
      }
    }
    return { note, depth, children: childNodes };
  };

  const tree: NestedNoteTreeNode[] = [];
  for (const root of roots) {
    if (!visited.has(root.id)) {
      tree.push(buildNode(root, 0));
    }
  }
  // Safety net: if corrupt data created a disconnected cycle with no root, surface it cleanly.
  for (const n of notes) {
    if (!visited.has(n.id)) {
      tree.push(buildNode(n, 0));
    }
  }
  return tree;
}

/**
 * Simplifies nested Outline document hierarchies into a clean, 1-level parent → child list
 * for calm scanning in the NoteList pane (flattening deeper descendants under their root
 * so grandchildren are never dropped).
 */
export function buildNoteTree(notes: NoteSummary[]): NoteTreeItem[] {
  const flattenDescendants = (nodes: NestedNoteTreeNode[]): NoteSummary[] => {
    const out: NoteSummary[] = [];
    for (const node of nodes) {
      out.push(node.note);
      if (node.children.length > 0) {
        out.push(...flattenDescendants(node.children));
      }
    }
    return out;
  };
  return buildNestedNoteTree(notes).map((root) => ({
    note: root.note,
    children: flattenDescendants(root.children),
  }));
}

export function slugifyFilename(title: string, ext = "md"): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cleanExt = ext.replace(/^\.+/, "") || "md";
  return `${slug || "untitled"}.${cleanExt}`;
}

export function formatTodoistPillLabel(
  projectName: string,
  dueString?: string | null,
  dueDate?: string | null,
): string {
  const base = projectName.trim() || "Todoist";
  const dueRaw = (dueString || dueDate?.slice(0, 10) || "").trim();
  if (!dueRaw) return `✓ ${base}`;
  const duePretty =
    dueRaw.toLowerCase() === "today"
      ? "Today"
      : dueRaw.toLowerCase() === "tomorrow"
        ? "Tomorrow"
        : dueRaw;
  return `✓ ${base} · ${duePretty}`;
}

export function buildStickyProjectDefault(
  settings: AppSettings,
  note: Note | null,
  projects: TaskProject[],
): string | null {
  if (projects.length === 0) return null;
  const valid = new Set(projects.map((p) => p.id));
  if (note?.id) {
    const byNote = settings.noteTaskProjects?.[note.id];
    if (byNote && valid.has(byNote)) return byNote;
  }
  if (note?.collectionId) {
    const byCol = settings.collectionTaskProjects?.[note.collectionId];
    if (byCol && valid.has(byCol)) return byCol;
  }
  return projects.find((p) => p.isInbox)?.id ?? projects[0].id;
}

// ───────────────────────────────────────────────────────────────────────────
// In-memory demo store for browser previews & Vitest when Tauri IPC is absent
// ───────────────────────────────────────────────────────────────────────────

function createDemoState() {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 1000 * 60 * 42).toISOString();
  const twoHours = new Date(Date.now() - 1000 * 60 * 140).toISOString();
  const yesterday = new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString();

  const workspaces: Workspace[] = [
    {
      id: "ws-personal",
      name: "Personal",
      kind: "local_folder",
      baseUrl: null,
      localPath: "~/Documents/OutNote",
      authMode: "none",
      lastSyncedAt: now,
      createdAt: yesterday,
    },
    {
      id: "ws-wiki",
      name: "Team Wiki",
      kind: "outline",
      baseUrl: "https://wiki.example.org",
      localPath: null,
      authMode: "session_cookies",
      lastSyncedAt: earlier,
      remoteUserId: "u-alex",
      remoteUserName: "Alex Rivera",
      createdAt: yesterday,
    },
  ];

  const workspaceUsers: WorkspaceUser[] = [
    {
      id: "wu-alex",
      workspaceId: "ws-wiki",
      remoteId: "u-alex",
      name: "Alex Rivera",
      email: "alex@example.org",
      avatarUrl: null,
      color: "#d44d49",
    },
    {
      id: "wu-priya",
      workspaceId: "ws-wiki",
      remoteId: "u-priya",
      name: "Priya Nair",
      email: "priya@example.org",
      avatarUrl: null,
      color: "#4e7ab5",
    },
    {
      id: "wu-sam",
      workspaceId: "ws-wiki",
      remoteId: "u-sam",
      name: "Sam Chen",
      email: "sam@example.org",
      avatarUrl: null,
      color: "#4d9170",
    },
  ];

  const workspaceGroups: WorkspaceGroup[] = [
    {
      id: "wg-eng",
      workspaceId: "ws-wiki",
      remoteId: "g-eng",
      name: "Engineering",
      memberCount: 8,
    },
    {
      id: "wg-design",
      workspaceId: "ws-wiki",
      remoteId: "g-design",
      name: "Design",
      memberCount: 4,
    },
  ];

  const collections: Collection[] = [
    { id: "col-inbox", workspaceId: "ws-personal", remoteId: "__root__", name: "Notes", description: "Everyday writing", icon: null, color: "#d9534f", sortOrder: 0 },
    { id: "col-journal", workspaceId: "ws-personal", remoteId: "Journal", name: "Journal", description: "Daily reflections", icon: null, color: "#c28c45", sortOrder: 1 },
    { id: "col-eng", workspaceId: "ws-wiki", remoteId: "c-eng", name: "Engineering", description: "Architecture & runbooks", icon: null, color: "#4e7ab5", sortOrder: 0 },
    { id: "col-handbook", workspaceId: "ws-wiki", remoteId: "c-hb", name: "Handbook", description: "Team guides", icon: null, color: "#4d9170", sortOrder: 1 },
  ];

  const welcomeMd = `A quiet, local-first home for your personal Markdown notes and team [Outline](https://www.getoutline.com) wikis.

:::tip
Press \`Ctrl+-\` / \`Ctrl+=\` / \`Ctrl+0\` to zoom anywhere, \`Ctrl+1\` or \`Ctrl+2\` to fold panes, or \`Ctrl+\\\` for pure Focus Mode.
:::

## Designed to stay out of your way

- **Unified sidebar:** Jump between local folders and Outline collections in one click — no workspace dropdowns.
- **Inline tags & highlights:** Use #design/writing, #outnote/welcome, and ==key highlights== directly in prose.
- **Conflict-safe sync:** Revision checks protect teammates' edits before pushing.

### Today

- [x] Try **Paper Light**, **Warm Sepia**, and **Dark Graphite** in the header sliders menu
- [x] Press \`Ctrl+K\` to search across every workspace instantaneously
- [ ] Type \`[]\` or \`/\` on a new line to insert checklists, callouts, toggles, or tables

\`\`\`rust
pub fn philosophy() -> &'static str {
    "quiet chrome, crisp typography, instant speed"
}
\`\`\`

| Shortcut | Action |
| --- | --- |
| \`Ctrl+K\` / \`Ctrl+F\` | Search Everywhere / Find in Note |
| \`Ctrl+-\` / \`Ctrl+=\` / \`Ctrl+0\` | Global Zoom Out / In / Reset |
| \`Ctrl+T\` / \`Ctrl+Enter\` | Toggle Checklist / Check Task |
| \`Ctrl+/\` | Keyboard Shortcuts & Markdown |
`;

  const rawNotes: Array<Omit<Note, "excerpt" | "tags">> = [
    {
      id: "note-welcome",
      workspaceId: "ws-personal",
      collectionId: "col-inbox",
      parentNoteId: null,
      remoteId: "welcome.md",
      remoteUrlId: null,
      title: "Welcome to OutNote",
      contentMd: welcomeMd,
      pinned: true,
      isDraft: false,
      remoteRevision: 1,
      remoteUpdatedAt: now,
      localDirty: false,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: now,
    },
    {
      id: "note-design",
      workspaceId: "ws-personal",
      collectionId: "col-inbox",
      parentNoteId: null,
      remoteId: "design-principles.md",
      remoteUrlId: null,
      title: "Quiet Writing Principles",
      contentMd: `Good writing software disappears when you start thinking.

> Keep the margins wide, the borders whispered, and every secondary tool one icon away.

- Generous line height and calm typography
- Inline #design/writing tags instead of noisy card badges
- Checklists that click effortlessly

#product/craft`,
      pinned: false,
      isDraft: false,
      remoteRevision: 1,
      remoteUpdatedAt: earlier,
      localDirty: false,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "note-daily",
      workspaceId: "ws-personal",
      collectionId: "col-journal",
      parentNoteId: null,
      remoteId: "Journal/today.md",
      remoteUrlId: null,
      title: "Morning Notes",
      contentMd: `Slow coffee, quiet desk. Focusing on simplifying navigation before adding anything new.

1. Keep the header bar crisp and icon-only
2. Hide draft & conflict badges until they actually exist
3. Afternoon walk

#journal/daily`,
      pinned: false,
      isDraft: true,
      remoteRevision: 1,
      remoteUpdatedAt: twoHours,
      localDirty: true,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: twoHours,
    },
    {
      id: "note-runbook",
      workspaceId: "ws-wiki",
      collectionId: "col-eng",
      parentNoteId: null,
      remoteId: "remote-runbook-1",
      remoteUrlId: "rb-1",
      title: "Deployment Runbook",
      icon: "🚀",
      contentMd: `Standard rollout steps for production services.

:::info
All releases are built cleanly via CI before publishing. Verify checksums prior to promotion.
:::

- [x] Verify CI is green on \`main\`
- [ ] Run migration dry-run check [✓ Ops](todoist://task/td-runbook-1)
- [ ] Monitor p95 latency for 15 minutes

[Release-Checklist.pdf 148200](/api/attachments.redirect?id=demo-release-pdf)

Tagged #ops/releases #eng/docs.`,
      pinned: true,
      isDraft: false,
      remoteRevision: 4,
      remoteUpdatedAt: earlier,
      localDirty: true,
      conflictRemoteTitle: "Deployment Runbook",
      conflictRemoteMd: `Standard rollout steps for production services (updated by teammate).

:::info
All releases are built cleanly via CI before publishing.
:::

- [x] Verify CI is green on \`main\`
- [x] Confirm rollback snapshot exists
- [ ] Run migration check and monitor error budget for 30 minutes

Tagged #ops/releases #eng/docs.`,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "note-rollback",
      workspaceId: "ws-wiki",
      collectionId: "col-eng",
      parentNoteId: "note-runbook",
      remoteId: "remote-runbook-2",
      remoteUrlId: "rb-2",
      title: "Rollback Procedure",
      contentMd: `Quick steps if a release needs to be reverted. Coordinate with @[Priya Nair](mention://11111111-1111-4111-8111-111111111111/user/u-priya) before reverting.

1. Pause traffic promotion
2. Restore the previous verified artifact from [Deployment Runbook](/doc/remote-runbook-1)
3. Confirm error rates return to baseline

#ops/releases`,
      pinned: false,
      isDraft: false,
      remoteRevision: 2,
      remoteUpdatedAt: yesterday,
      localDirty: false,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: yesterday,
    },
    {
      id: "note-handbook",
      workspaceId: "ws-wiki",
      collectionId: "col-handbook",
      parentNoteId: null,
      remoteId: "remote-hb-1",
      remoteUrlId: "hb-1",
      title: "Start Here",
      icon: "🧭",
      contentMd: `Welcome to the team handbook. Start with our working norms and keep runbooks concise.

- See [[Deployment Runbook]] for release procedures.
- Prefer short, scannable pages with clear headings.

#handbook/onboarding #design/writing`,
      pinned: false,
      isDraft: false,
      remoteRevision: 2,
      remoteUpdatedAt: yesterday,
      localDirty: false,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: yesterday,
    },
  ];

  const notes: Note[] = rawNotes.map((n) => ({
    ...n,
    tags: extractTagsClient(n.contentMd),
    excerpt: buildExcerpt(n.contentMd, n.title),
  }));

  const settings: AppSettings = {
    theme: "paper-light",
    fontFamily: "sans",
    fontSize: 15,
    lineHeight: 1.65,
    zoomLevel: 1.0,
    editorWidth: "comfortable",
    typewriterMode: false,
    showWordCount: false,
    showCalculator: false,
    autoSync: true,
    syncIntervalSecs: 60,
    spellcheck: true,
    showSidebar: true,
    showTasksSidebar: true,
    showNoteList: true,
    lastWorkspaceId: null,
    lastNoteId: null,
    lastScope: null,
    sortBy: "updated",
    lastAppMode: "notes",
    lastTaskScope: { kind: "today" },
    showTodayDrawer: false,
    noteTaskProjects: {},
    collectionTaskProjects: {},
    paragraphSpotlight: false,
    taskFontSize: null,
    taskDensity: "cozy",
    taskWidth: "comfortable",
    collapsedTaskFolders: [],
    collapsedWorkspaces: [],
    tagsCollapsed: false,
    tagSortBy: "name",
    tagMinCount: 1,
    pinnedTags: [],
    hiddenTags: [],
    collapsedTaskSections: [],
  };

  const comments: OutlineComment[] = [
    {
      id: "cmt-1",
      documentId: "note-runbook",
      parentCommentId: null,
      text: "Let's double-check rollback latency targets with @Priya Nair before Friday.",
      anchorText: "Monitor p95 latency",
      createdById: "u-alex",
      createdByName: "Alex Rivera",
      createdByColor: "#d44d49",
      resolvedAt: null,
      resolvedByName: null,
      reactions: [{ emoji: "👍", userIds: ["u-priya"] }],
      createdAt: earlier,
      updatedAt: earlier,
    },
    {
      id: "cmt-2",
      documentId: "note-runbook",
      parentCommentId: "cmt-1",
      text: "Looks good — updated the dry-run checklist step.",
      anchorText: null,
      createdById: "u-priya",
      createdByName: "Priya Nair",
      createdByColor: "#4e7ab5",
      resolvedAt: null,
      resolvedByName: null,
      reactions: [],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const notifications: OutlineNotificationsPage = {
    unseen: 2,
    notifications: [
      {
        id: "notif-1",
        event: "documents.mention",
        viewedAt: null,
        createdAt: earlier,
        actorName: "Priya Nair",
        actorColor: "#4e7ab5",
        documentId: "remote-runbook-2",
        documentTitle: "Rollback Procedure",
        commentText: null,
        groupName: null,
      },
      {
        id: "notif-2",
        event: "comments.create",
        viewedAt: null,
        createdAt: now,
        actorName: "Sam Chen",
        actorColor: "#4d9170",
        documentId: "remote-runbook-1",
        documentTitle: "Deployment Runbook",
        commentText: "Let's confirm the canary threshold.",
        groupName: null,
      },
    ],
  };

  const templates: OutlineTemplate[] = [
    {
      id: "tpl-weekly",
      title: "Weekly Team Sync",
      collectionId: "col-eng",
      text: "## Wins\n- \n\n## Priorities\n- [ ] \n\n## Blockers\n- ",
      updatedAt: yesterday,
    },
    {
      id: "tpl-rfc",
      title: "Design Proposal (RFC)",
      collectionId: "col-eng",
      text: "## Context\n\n## Proposal\n\n## Trade-offs\n\n## Rollout Plan\n- [ ] ",
      updatedAt: yesterday,
    },
  ];

  const revisions: OutlineRevision[] = [
    {
      id: "rev-1",
      documentId: "note-runbook",
      title: "Deployment Runbook",
      text: "Initial draft of release checklist.\n\n- [x] Verify CI\n- [ ] Tag release",
      createdByName: "Alex Rivera",
      createdByColor: "#d44d49",
      createdAt: yesterday,
    },
    {
      id: "rev-2",
      documentId: "note-runbook",
      title: "Deployment Runbook",
      text: "Standard rollout steps for production services.\n\n- [x] Verify CI is green\n- [ ] Run migration dry-run",
      createdByName: "Priya Nair",
      createdByColor: "#4e7ab5",
      createdAt: earlier,
    },
  ];

  const shares: Record<string, OutlineShare | null> = {};
  const collaborators: Record<string, OutlineCollaborator[]> = {
    "note-runbook": [
      {
        membershipId: "mem-1",
        targetId: "u-priya",
        kind: "user",
        name: "Priya Nair",
        email: "priya@example.org",
        color: "#4e7ab5",
        permission: "read_write",
      },
      {
        membershipId: "mem-2",
        targetId: "g-eng",
        kind: "group",
        name: "Engineering",
        email: null,
        color: null,
        permission: "read",
      },
    ],
  };

  const archivedDocs: ArchivedAndDeletedDocs = {
    archived: [
      {
        remoteId: "remote-old-spec",
        title: "Legacy Architecture Notes",
        collectionRemoteId: "c-eng",
        archivedAt: yesterday,
        deletedAt: null,
        updatedAt: yesterday,
      },
    ],
    deleted: [],
  };

  const isoOffset = (days: number) => {
    const d = new Date(Date.now() + days * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };

  const taskAccounts: TaskAccount[] = [
    {
      id: "ta-demo",
      provider: "todoist",
      name: "Todoist",
      remoteUserId: "td-u-alex",
      remoteUserName: "Alex Rivera",
      remoteUserEmail: "alex@example.org",
      lastSyncedAt: earlier,
      createdAt: yesterday,
    },
  ];

  const taskFolders: TaskFolder[] = [
    {
      id: "tf-ops",
      accountId: "ta-demo",
      remoteId: "f-ops",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Operations",
      sortOrder: 0,
    },
    {
      id: "tf-tech",
      accountId: "ta-demo",
      remoteId: "f-tech",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Technology",
      sortOrder: 1,
    },
    {
      id: "tf-fin",
      accountId: "ta-demo",
      remoteId: "f-fin",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Finance",
      sortOrder: 2,
    },
  ];

  const taskProjects: TaskProject[] = [
    {
      id: "tp-inbox",
      accountId: "ta-demo",
      remoteId: "p-inbox",
      folderId: null,
      workspaceId: null,
      workspaceName: null,
      name: "Inbox",
      color: null,
      isInbox: true,
      isFavorite: false,
      isShared: false,
      sortOrder: 0,
    },
    {
      id: "tp-personal",
      accountId: "ta-demo",
      remoteId: "p-personal",
      folderId: null,
      workspaceId: null,
      workspaceName: null,
      name: "Personal",
      color: "#d44d49",
      isInbox: false,
      isFavorite: false,
      isShared: false,
      sortOrder: 1,
    },
    {
      id: "tp-auction",
      accountId: "ta-demo",
      remoteId: "p-auction",
      folderId: "f-ops",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Auction Ops",
      color: "#4e7ab5",
      isInbox: false,
      isFavorite: false,
      isShared: true,
      sortOrder: 2,
    },
    {
      id: "tp-support",
      accountId: "ta-demo",
      remoteId: "p-support",
      folderId: "f-ops",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Customer Support",
      color: "#4d9170",
      isInbox: false,
      isFavorite: false,
      isShared: true,
      sortOrder: 3,
    },
    {
      id: "tp-trust",
      accountId: "ta-demo",
      remoteId: "p-trust",
      folderId: "f-ops",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Trust & Safety",
      color: "#c28c45",
      isInbox: false,
      isFavorite: false,
      isShared: true,
      sortOrder: 4,
    },
    {
      id: "tp-market",
      accountId: "ta-demo",
      remoteId: "p-market",
      folderId: "f-tech",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Marketplace",
      color: "#7a63a8",
      isInbox: false,
      isFavorite: false,
      isShared: true,
      sortOrder: 5,
    },
    {
      id: "tp-monthend",
      accountId: "ta-demo",
      remoteId: "p-monthend",
      folderId: "f-fin",
      workspaceId: "tw-team",
      workspaceName: "Company",
      name: "Month End",
      color: "#3b8491",
      isInbox: false,
      isFavorite: false,
      isShared: true,
      sortOrder: 6,
    },
  ];

  const taskSections: TaskSection[] = [
    { id: "ts-acquisitions", accountId: "ta-demo", remoteId: "s-acq", projectId: "tp-personal", name: "Reading & Strategy", sortOrder: 0 },
    { id: "ts-ops-today", accountId: "ta-demo", remoteId: "s-ops-1", projectId: "tp-auction", name: "Cataloging & Fulfillment", sortOrder: 0 },
    { id: "ts-ops-fac", accountId: "ta-demo", remoteId: "s-ops-2", projectId: "tp-auction", name: "Facilities", sortOrder: 1 },
  ];

  const taskCollaborators: TaskCollaborator[] = [
    { id: "tc-alex", accountId: "ta-demo", remoteId: "td-u-alex", name: "Alex Rivera", email: "alex@example.org", avatarUrl: null },
    { id: "tc-priya", accountId: "ta-demo", remoteId: "td-u-priya", name: "Priya Nair", email: "priya@example.org", avatarUrl: null },
    { id: "tc-sam", accountId: "ta-demo", remoteId: "td-u-sam", name: "Sam Chen", email: "sam@example.org", avatarUrl: null },
  ];

  const taskFilters: TaskFilter[] = [
    {
      id: "tflt-team",
      accountId: "ta-demo",
      remoteId: "flt-team",
      name: "Team Assignments",
      query: "assigned to: others",
      color: "#4e7ab5",
      isFavorite: true,
      sortOrder: 0,
    },
  ];

  const taskItems: TaskItem[] = [
    {
      id: "ti-overdue-1",
      accountId: "ta-demo",
      remoteId: "td-101",
      projectId: "tp-auction",
      sectionId: "ts-ops-today",
      parentTaskId: null,
      title: "Review shipping status vs label created",
      descriptionMd: "Check carriers with 48h+ scan delays before the weekly ops standup.",
      dueDate: isoOffset(-2),
      dueString: "2 days ago",
      isRecurring: false,
      deadline: null,
      priority: 1,
      assigneeId: "td-u-alex",
      labels: ["shipping"],
      commentCount: 1,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-101",
      linkedNoteId: null,
      sortOrder: 0,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-today-1",
      accountId: "ta-demo",
      remoteId: "td-runbook-1",
      projectId: "tp-market",
      sectionId: null,
      parentTaskId: null,
      title: "Run migration dry-run check",
      descriptionMd: "Linked directly from Deployment Runbook.",
      dueDate: isoOffset(0),
      dueString: "today",
      isRecurring: false,
      deadline: null,
      priority: 2,
      assigneeId: "td-u-alex",
      labels: ["release"],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-runbook-1",
      linkedNoteId: "note-runbook",
      sortOrder: 1,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-today-2",
      accountId: "ta-demo",
      remoteId: "td-102",
      projectId: "tp-personal",
      sectionId: null,
      parentTaskId: null,
      title: "Draft Q1 roadmap outline",
      descriptionMd: "Align milestones across desktop and mobile apps.",
      dueDate: isoOffset(0),
      dueString: "today",
      isRecurring: false,
      deadline: null,
      priority: 3,
      assigneeId: "td-u-alex",
      labels: [],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-102",
      linkedNoteId: null,
      sortOrder: 2,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-upcoming-1",
      accountId: "ta-demo",
      remoteId: "td-103",
      projectId: "tp-personal",
      sectionId: "ts-acquisitions",
      parentTaskId: null,
      title: "Weekly architecture review",
      descriptionMd: "",
      dueDate: isoOffset(1),
      dueString: "every Wednesday",
      isRecurring: true,
      deadline: null,
      priority: 4,
      assigneeId: null,
      labels: ["planning"],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-103",
      linkedNoteId: null,
      sortOrder: 3,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-team-1",
      accountId: "ta-demo",
      remoteId: "td-104",
      projectId: "tp-auction",
      sectionId: "ts-ops-fac",
      parentTaskId: null,
      title: "Refresh warehouse shelf labels",
      descriptionMd: "High-contrast labels for aisles A–F.",
      dueDate: isoOffset(3),
      dueString: isoOffset(3),
      isRecurring: false,
      deadline: null,
      priority: 3,
      assigneeId: "td-u-priya",
      labels: ["warehouse"],
      commentCount: 1,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-104",
      linkedNoteId: null,
      sortOrder: 4,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-team-today",
      accountId: "ta-demo",
      remoteId: "td-106",
      projectId: "tp-auction",
      sectionId: "ts-ops-today",
      parentTaskId: null,
      title: "Verify carrier intake manifest",
      descriptionMd: "Double-check afternoon freight batch counts with dispatch.",
      dueDate: isoOffset(-1),
      dueString: "yesterday",
      isRecurring: false,
      deadline: null,
      priority: 2,
      assigneeId: "td-u-priya",
      labels: ["ops"],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-106",
      linkedNoteId: null,
      sortOrder: 5,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-inbox-1",
      accountId: "ta-demo",
      remoteId: "td-105",
      projectId: "tp-inbox",
      sectionId: null,
      parentTaskId: null,
      title: "Evaluate local-first backup schedule",
      descriptionMd: "",
      dueDate: null,
      dueString: null,
      isRecurring: false,
      deadline: null,
      priority: 4,
      assigneeId: null,
      labels: [],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-105",
      linkedNoteId: null,
      sortOrder: 5,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-fin-1",
      accountId: "ta-demo",
      remoteId: "td-106",
      projectId: "tp-monthend",
      sectionId: null,
      parentTaskId: null,
      title: "Close monthly vendor reconciliation",
      descriptionMd: "",
      dueDate: isoOffset(5),
      dueString: isoOffset(5),
      isRecurring: false,
      deadline: isoOffset(7),
      priority: 2,
      assigneeId: "td-u-sam",
      labels: ["finance"],
      commentCount: 0,
      completed: false,
      remoteUrl: "https://app.todoist.com/app/task/td-106",
      linkedNoteId: null,
      sortOrder: 6,
      createdAt: yesterday,
      updatedAt: earlier,
    },
    {
      id: "ti-sub-1",
      accountId: "ta-demo",
      remoteId: "td-107",
      projectId: "tp-auction",
      sectionId: "ts-ops-today",
      parentTaskId: "ti-overdue-1",
      title: "Export stalled shipment CSV",
      descriptionMd: "",
      dueDate: null,
      dueString: null,
      isRecurring: false,
      deadline: null,
      priority: 4,
      assigneeId: "td-u-alex",
      labels: [],
      commentCount: 0,
      completed: false,
      remoteUrl: null,
      linkedNoteId: null,
      sortOrder: 7,
      createdAt: yesterday,
      updatedAt: earlier,
    },
  ];

  const taskComments: TaskComment[] = [
    {
      id: "tcm-1",
      accountId: "ta-demo",
      remoteId: "rcm-1",
      taskId: "ti-overdue-1",
      authorRemoteId: "td-u-priya",
      authorName: "Priya Nair",
      contentMd: "Carrier API shows 3 packages still waiting on first scan.",
      postedAt: earlier,
    },
    {
      id: "tcm-2",
      accountId: "ta-demo",
      remoteId: "rcm-2",
      taskId: "ti-team-1",
      authorRemoteId: "td-u-sam",
      authorName: "Sam Chen",
      contentMd: "Printed samples look sharp — ready for aisle A.",
      postedAt: earlier,
    },
  ];

  return {
    workspaces,
    workspaceUsers,
    workspaceGroups,
    collections,
    notes,
    settings,
    comments,
    notifications,
    templates,
    revisions,
    shares,
    collaborators,
    archivedDocs,
    taskAccounts,
    taskFolders,
    taskProjects,
    taskSections,
    taskCollaborators,
    taskFilters,
    taskItems,
    taskComments,
  };
}

let demo = createDemoState();

export function resetDemoStateForTests() {
  demo = createDemoState();
}

function toSummary(n: Note): NoteSummary {
  const { completed, total } = countNoteTasksClient(n.contentMd);
  return {
    id: n.id,
    workspaceId: n.workspaceId,
    collectionId: n.collectionId,
    parentNoteId: n.parentNoteId,
    remoteId: n.remoteId,
    remoteUrlId: n.remoteUrlId,
    title: n.title,
    icon: n.icon ?? null,
    excerpt: n.excerpt,
    pinned: n.pinned,
    isDraft: n.isDraft,
    remoteRevision: n.remoteRevision,
    localDirty: n.localDirty,
    hasConflict: n.conflictRemoteMd !== null,
    tags: n.tags,
    tasksTotal: total,
    tasksCompleted: completed,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function filterDemoNotes(filter: NoteFilter): Note[] {
  let list = [...demo.notes];
  if (filter.workspaceId) {
    list = list.filter((n) => n.workspaceId === filter.workspaceId);
  }
  if (filter.collectionId) {
    list = list.filter((n) => n.collectionId === filter.collectionId);
  }
  if (filter.tag) {
    const t = filter.tag.replace(/^#/, "").toLowerCase();
    list = list.filter((n) => n.tags.some((nt) => nt === t || nt.startsWith(`${t}/`)));
  }
  if (filter.pinnedOnly) list = list.filter((n) => n.pinned);
  if (filter.draftsOnly) list = list.filter((n) => n.isDraft);
  if (filter.conflictsOnly) list = list.filter((n) => n.conflictRemoteMd !== null);
  if (filter.query?.trim()) {
    const q = filter.query.trim().toLowerCase();
    list = list.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.contentMd.toLowerCase().includes(q) ||
        n.tags.some((t) => t.includes(q)),
    );
  }

  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (filter.sortBy === "title") return a.title.localeCompare(b.title);
    if (filter.sortBy === "created") return b.createdAt.localeCompare(a.createdAt);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return list;
}

// ───────────────────────────────────────────────────────────────────────────
// Unified API surface
// ───────────────────────────────────────────────────────────────────────────

function extractDemoNoteTasks(): NoteTaskItem[] {
  const out: NoteTaskItem[] = [];
  for (const n of demo.notes) {
    const lines = n.contentMd.split(/\r?\n/);
    let inFence = false;
    lines.forEach((line, idx) => {
      const t = line.trimStart();
      if (t.startsWith("```") || t.startsWith("~~~")) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;
      const m = /^[ \t]*[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(line);
      if (!m) return;
      const checked = m[1].toLowerCase() === "x";
      const body = m[2];
      const mentionedUserIds: string[] = [];
      const mentionedNames: string[] = [];
      for (const mm of body.matchAll(/@\[([^\]]+)\]\(mention:\/\/[^/]+\/user\/([^)/]+)\)/g)) {
        if (!mentionedUserIds.includes(mm[2])) mentionedUserIds.push(mm[2]);
        if (!mentionedNames.includes(mm[1])) mentionedNames.push(mm[1]);
      }
      const tdMatch = /\]\(todoist:\/\/task\/([^)\s]+)\)/.exec(body);
      const cleanText = body
        .replace(/\[[^\]]+\]\(todoist:\/\/task\/[^)\s]+\)/g, "")
        .replace(/@\[([^\]]+)\]\(mention:\/\/[^)]+\)/g, "@$1")
        .replace(/\s+/g, " ")
        .trim();
      if (cleanText) {
        out.push({
          noteId: n.id,
          noteTitle: n.title,
          workspaceId: n.workspaceId,
          lineIndex: idx,
          text: cleanText,
          checked,
          mentionedUserIds,
          mentionedNames,
          linkedTodoistRemoteId: tdMatch?.[1] ?? null,
        });
      }
    });
  }
  return out;
}

function demoTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function flipDemoNoteTodoistCheckbox(remoteId: string, checked: boolean) {
  const needle = `](todoist://task/${remoteId})`;
  for (const n of demo.notes) {
    if (!n.contentMd.includes(needle)) continue;
    const lines = n.contentMd.split(/\r?\n/);
    let changed = false;
    const nextLines = lines.map((line) => {
      if (!line.includes(needle)) return line;
      const updated = line.replace(
        /^([ \t]*[-*+]\s+\[)[ xX](\])/,
        `$1${checked ? "x" : " "}$2`,
      );
      if (updated !== line) changed = true;
      return updated;
    });
    if (changed) {
      n.contentMd = nextLines.join("\n");
      n.excerpt = buildExcerpt(n.contentMd, n.title);
      n.updatedAt = new Date().toISOString();
    }
  }
}

export const api = {
  async listWorkspaces(): Promise<Workspace[]> {
    if (isTauri) return tauriInvoke("list_workspaces");
    return [...demo.workspaces];
  },

  async addLocalWorkspace(name: string, localPath: string): Promise<Workspace> {
    if (isTauri) return tauriInvoke("add_local_workspace", { name, localPath });
    const ws: Workspace = {
      id: `ws-${Date.now()}`,
      name,
      kind: "local_folder",
      baseUrl: null,
      localPath,
      authMode: "none",
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    demo.workspaces.push(ws);
    demo.collections.push({
      id: `col-${Date.now()}`,
      workspaceId: ws.id,
      remoteId: "__root__",
      name: "Notes",
      description: null,
      icon: null,
      color: "#d9534f",
      sortOrder: 0,
    });
    return ws;
  },

  async addOutlineApiWorkspace(
    name: string,
    baseUrl: string,
    apiToken: string,
  ): Promise<Workspace> {
    if (isTauri)
      return tauriInvoke("add_outline_api_workspace", { name, baseUrl, apiToken });
    const ws: Workspace = {
      id: `ws-${Date.now()}`,
      name: name || "Outline Workspace",
      kind: "outline",
      baseUrl,
      localPath: null,
      authMode: "api_token",
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    demo.workspaces.push(ws);
    return ws;
  },

  async addOutlineSsoWorkspace(name: string, baseUrl: string): Promise<Workspace> {
    if (isTauri) return tauriInvoke("add_outline_sso_workspace", { name, baseUrl });
    const ws: Workspace = {
      id: `ws-${Date.now()}`,
      name: name || "Outline SSO",
      kind: "outline",
      baseUrl,
      localPath: null,
      authMode: "session_cookies",
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    demo.workspaces.push(ws);
    return ws;
  },

  async updateWorkspaceToken(workspaceId: string, apiToken: string): Promise<void> {
    if (isTauri)
      return tauriInvoke("update_workspace_token", { workspaceId, apiToken });
  },

  async deleteWorkspace(workspaceId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_workspace", { workspaceId });
    demo.workspaces = demo.workspaces.filter((w) => w.id !== workspaceId);
    demo.collections = demo.collections.filter((c) => c.workspaceId !== workspaceId);
    demo.notes = demo.notes.filter((n) => n.workspaceId !== workspaceId);
  },

  async syncWorkspace(workspaceId: string): Promise<SyncResult> {
    if (isTauri) return tauriInvoke("sync_workspace", { workspaceId });
    const syncedAt = new Date().toISOString();
    const ws = demo.workspaces.find((w) => w.id === workspaceId);
    if (ws) ws.lastSyncedAt = syncedAt;
    const conflicts = demo.notes.filter(
      (n) => n.workspaceId === workspaceId && n.conflictRemoteMd !== null,
    ).length;
    return {
      workspaceId,
      collectionsSynced: demo.collections.filter((c) => c.workspaceId === workspaceId).length,
      notesPulled: 0,
      notesPushed: 0,
      conflicts,
      authExpired: false,
      message: "All caught up",
      syncedAt,
    };
  },

  async listCollections(workspaceId: string): Promise<Collection[]> {
    if (isTauri) return tauriInvoke("list_collections", { workspaceId });
    return demo.collections
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async listAllCollections(): Promise<Collection[]> {
    if (isTauri) return tauriInvoke("list_all_collections");
    return [...demo.collections].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async createCollection(workspaceId: string, name: string): Promise<Collection> {
    if (isTauri) return tauriInvoke("create_collection", { workspaceId, name });
    const col: Collection = {
      id: `col-${Date.now()}`,
      workspaceId,
      remoteId: name.trim(),
      name: name.trim(),
      description: null,
      icon: null,
      color: "#8b8177",
      sortOrder: demo.collections.length,
    };
    demo.collections.push(col);
    return col;
  },

  async listNotes(filter: NoteFilter): Promise<NoteSummary[]> {
    const normalizedFilter: NoteFilter = {
      workspaceId: filter.workspaceId ?? null,
      collectionId: filter.collectionId ?? null,
      tag: filter.tag ?? null,
      pinnedOnly: Boolean(filter.pinnedOnly),
      draftsOnly: Boolean(filter.draftsOnly),
      conflictsOnly: Boolean(filter.conflictsOnly),
      query: filter.query ?? null,
      sortBy: filter.sortBy ?? "updated",
    };
    if (isTauri) return tauriInvoke("list_notes", { filter: normalizedFilter });
    return filterDemoNotes(normalizedFilter).map(toSummary);
  },

  async getNote(noteId: string): Promise<Note> {
    if (isTauri) return tauriInvoke("get_note", { noteId });
    const found = demo.notes.find((n) => n.id === noteId);
    if (!found) throw new Error(`Note not found: ${noteId}`);
    return { ...found };
  },

  async createNote(
    workspaceId: string,
    collectionId: string | null,
    title: string,
    contentMd: string,
    isDraft = false,
    parentNoteId: string | null = null,
  ): Promise<Note> {
    if (isTauri) {
      return tauriInvoke("create_note", {
        workspaceId,
        collectionId,
        parentNoteId,
        title,
        contentMd,
        isDraft,
      });
    }
    const now = new Date().toISOString();
    const note: Note = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      workspaceId,
      collectionId,
      parentNoteId,
      remoteId: null,
      remoteUrlId: null,
      title,
      icon: null,
      contentMd,
      excerpt: buildExcerpt(contentMd, title),
      pinned: false,
      isDraft,
      remoteRevision: 0,
      remoteUpdatedAt: null,
      localDirty: true,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      tags: extractTagsClient(contentMd),
      createdAt: now,
      updatedAt: now,
    };
    demo.notes.unshift(note);
    return { ...note };
  },

  async updateNote(noteId: string, title: string, contentMd: string): Promise<Note> {
    if (isTauri) return tauriInvoke("update_note", { noteId, title, contentMd });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    n.title = title;
    n.contentMd = contentMd;
    n.excerpt = buildExcerpt(contentMd, title);
    n.tags = extractTagsClient(contentMd);
    n.localDirty = true;
    n.updatedAt = new Date().toISOString();
    return { ...n };
  },

  async moveNote(
    noteId: string,
    collectionId: string,
    parentNoteId: string | null = null,
  ): Promise<Note> {
    if (isTauri) {
      return tauriInvoke("move_note", { noteId, collectionId, parentNoteId });
    }
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    const targetCol = demo.collections.find((c) => c.id === collectionId);
    if (!targetCol || targetCol.workspaceId !== n.workspaceId) {
      throw new Error("Notes can only be moved between collections in the same workspace");
    }
    const descendants = collectDescendantNoteIds(demo.notes, noteId);
    if (parentNoteId !== null) {
      if (parentNoteId === noteId) {
        throw new Error("A note cannot be nested under itself");
      }
      if (descendants.has(parentNoteId)) {
        throw new Error("Cannot move a note under one of its own sub-notes");
      }
      const parent = demo.notes.find((x) => x.id === parentNoteId);
      if (!parent) throw new Error(`Parent note not found: ${parentNoteId}`);
      if (parent.workspaceId !== n.workspaceId) {
        throw new Error("Parent note must belong to the same workspace");
      }
      if (parent.collectionId !== collectionId) {
        throw new Error("Parent note must belong to the target collection");
      }
    }
    const collectionChanged = n.collectionId !== collectionId;
    n.collectionId = collectionId;
    n.parentNoteId = parentNoteId;
    if (collectionChanged && descendants.size > 0) {
      for (const candidate of demo.notes) {
        if (descendants.has(candidate.id)) {
          candidate.collectionId = collectionId;
        }
      }
    }
    return { ...n };
  },

  async setNoteIcon(noteId: string, icon: string | null): Promise<Note> {
    const cleaned = icon?.trim() || null;
    if (isTauri) return tauriInvoke("set_note_icon", { noteId, icon: cleaned });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    n.icon = cleaned;
    return { ...n };
  },

  async setNotePinned(noteId: string, pinned: boolean): Promise<Note> {
    if (isTauri) return tauriInvoke("set_note_pinned", { noteId, pinned });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    n.pinned = pinned;
    return { ...n };
  },

  async setNotePublished(
    noteId: string,
    published: boolean,
    collectionId?: string | null,
  ): Promise<Note> {
    if (isTauri) {
      return tauriInvoke("set_note_published", {
        noteId,
        published,
        collectionId: collectionId ?? null,
      });
    }
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    n.isDraft = !published;
    if (collectionId) n.collectionId = collectionId;
    n.localDirty = false;
    n.updatedAt = new Date().toISOString();
    return { ...n };
  },

  async listWorkspaceUsers(workspaceId: string): Promise<WorkspaceUser[]> {
    if (isTauri) return tauriInvoke("list_workspace_users", { workspaceId });
    return demo.workspaceUsers.filter((u) => u.workspaceId === workspaceId);
  },

  async listWorkspaceGroups(workspaceId: string): Promise<WorkspaceGroup[]> {
    if (isTauri) return tauriInvoke("list_workspace_groups", { workspaceId });
    return demo.workspaceGroups.filter((g) => g.workspaceId === workspaceId);
  },

  async listBacklinks(noteId: string): Promise<NoteSummary[]> {
    if (isTauri) return tauriInvoke("list_backlinks", { noteId });
    const target = demo.notes.find((x) => x.id === noteId);
    if (!target) return [];
    const needles = [`/doc/${target.id}`.toLowerCase()];
    if (target.remoteId) needles.push(`/doc/${target.remoteId}`.toLowerCase());
    if (target.remoteUrlId) needles.push(`/doc/${target.remoteUrlId}`.toLowerCase());
    const wikiNeedle = target.title.trim() ? `[[${target.title.trim().toLowerCase()}]]` : null;
    return demo.notes
      .filter((n) => n.workspaceId === target.workspaceId && n.id !== target.id)
      .filter((n) => {
        const lower = n.contentMd.toLowerCase();
        return (
          needles.some((nd) => lower.includes(nd)) ||
          (wikiNeedle !== null && lower.includes(wikiNeedle))
        );
      })
      .map(toSummary);
  },

  async deleteNote(noteId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_note", { noteId });
    demo.notes = demo.notes.filter((x) => x.id !== noteId);
  },

  async exportNoteMarkdown(noteId: string, destPath: string): Promise<void> {
    if (isTauri) return tauriInvoke("export_note_markdown", { noteId, destPath });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) return;
    const text = n.contentMd.trimStart().startsWith("# ")
      ? n.contentMd
      : `# ${n.title}\n\n${n.contentMd}`;
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = slugifyFilename(n.title, "md");
    a.click();
    URL.revokeObjectURL(url);
  },

  async exportNoteHtml(
    destPath: string | null,
    suggestedName: string,
    html: string,
  ): Promise<void> {
    if (isTauri) {
      if (!destPath) return;
      return tauriInvoke("export_note_html", { destPath, html });
    }
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = suggestedName;
    a.click();
    URL.revokeObjectURL(url);
  },

  async supportsDirectPdfExport(): Promise<boolean> {
    if (!isTauri) return false;
    try {
      return await tauriInvoke<boolean>("supports_direct_pdf_export");
    } catch {
      return false;
    }
  },

  async exportCurrentViewPdf(
    destPath: string,
    pageSize: "letter" | "a4" = "letter",
    landscape = false,
  ): Promise<void> {
    if (!isTauri) throw new Error("DIRECT_PDF_UNSUPPORTED");
    return tauriInvoke("export_current_view_pdf", {
      destPath,
      pageSize,
      landscape,
    });
  },

  async searchNotes(
    workspaceId: string | null,
    query: string,
    limit = 30,
  ): Promise<SearchHit[]> {
    if (isTauri) return tauriInvoke("search_notes", { workspaceId, query, limit });
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return filterDemoNotes({ workspaceId, query })
      .slice(0, limit)
      .map((n, idx) => {
        const lower = n.excerpt.toLowerCase();
        const pos = lower.indexOf(q);
        const snippet =
          pos >= 0
            ? `${n.excerpt.slice(0, pos)}<mark>${n.excerpt.slice(pos, pos + q.length)}</mark>${n.excerpt.slice(pos + q.length)}`
            : n.excerpt;
        return {
          noteId: n.id,
          workspaceId: n.workspaceId,
          collectionId: n.collectionId,
          title: n.title,
          icon: n.icon ?? null,
          snippet,
          updatedAt: n.updatedAt,
          rank: idx,
        };
      });
  },

  async listTags(workspaceId: string | null): Promise<TagCount[]> {
    if (isTauri) return tauriInvoke("list_tags", { workspaceId });
    const grouped = new Map<string, { count: number; workspaceIds: string[] }>();
    for (const n of demo.notes) {
      if (workspaceId && n.workspaceId !== workspaceId) continue;
      for (const t of n.tags) {
        let entry = grouped.get(t);
        if (!entry) {
          entry = { count: 0, workspaceIds: [] };
          grouped.set(t, entry);
        }
        entry.count += 1;
        if (!entry.workspaceIds.includes(n.workspaceId)) {
          entry.workspaceIds.push(n.workspaceId);
        }
      }
    }
    return Array.from(grouped.entries())
      .map(([tag, info]) => ({
        tag,
        count: info.count,
        workspaceIds: info.workspaceIds.sort(),
      }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  },

  async renameTag(oldTag: string, newTag: string): Promise<number> {
    const oldNorm = normalizeTagNameClient(oldTag);
    const newNorm = normalizeTagNameClient(newTag);
    if (!oldNorm || !newNorm) throw new Error("Please enter a valid tag name");
    if (oldNorm === newNorm) return 0;
    if (isTauri) return tauriInvoke("rename_tag", { oldTag: oldNorm, newTag: newNorm });
    let updatedCount = 0;
    const now = new Date().toISOString();
    for (const n of demo.notes) {
      const nextMd = renameTagInMarkdownClient(n.contentMd, oldNorm, newNorm);
      if (nextMd !== n.contentMd) {
        n.contentMd = nextMd;
        n.tags = extractTagsClient(nextMd);
        n.excerpt = buildExcerpt(nextMd, n.title);
        n.localDirty = true;
        n.updatedAt = now;
        updatedCount += 1;
      }
    }
    return updatedCount;
  },

  async getConflict(noteId: string): Promise<ConflictInfo> {
    if (isTauri) return tauriInvoke("get_conflict", { noteId });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n || n.conflictRemoteMd === null) throw new Error("No conflict on note");
    return {
      noteId: n.id,
      localTitle: n.title,
      localMd: n.contentMd,
      remoteTitle: n.conflictRemoteTitle || n.title,
      remoteMd: n.conflictRemoteMd,
      baseRevision: n.remoteRevision,
    };
  },

  async resolveConflict(
    noteId: string,
    resolution: ConflictResolution,
  ): Promise<Note> {
    if (isTauri) return tauriInvoke("resolve_conflict", { noteId, resolution });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error("Note not found");
    if (resolution === "keep_mine") {
      n.remoteRevision += 1;
      n.localDirty = false;
      n.conflictRemoteMd = null;
      n.conflictRemoteTitle = null;
    } else if (resolution === "use_remote") {
      n.title = n.conflictRemoteTitle || n.title;
      n.contentMd = n.conflictRemoteMd || n.contentMd;
      n.excerpt = buildExcerpt(n.contentMd, n.title);
      n.tags = extractTagsClient(n.contentMd);
      n.remoteRevision += 1;
      n.localDirty = false;
      n.conflictRemoteMd = null;
      n.conflictRemoteTitle = null;
    } else {
      demo.notes.unshift({
        ...n,
        id: `note-copy-${Date.now()}`,
        remoteId: null,
        title: `${n.title} (Local Copy)`,
        isDraft: true,
        localDirty: true,
        conflictRemoteMd: null,
        conflictRemoteTitle: null,
        updatedAt: new Date().toISOString(),
      });
      n.title = n.conflictRemoteTitle || n.title;
      n.contentMd = n.conflictRemoteMd || n.contentMd;
      n.excerpt = buildExcerpt(n.contentMd, n.title);
      n.tags = extractTagsClient(n.contentMd);
      n.remoteRevision += 1;
      n.localDirty = false;
      n.conflictRemoteMd = null;
      n.conflictRemoteTitle = null;
    }
    return { ...n };
  },

  async uploadImage(
    workspaceId: string,
    noteId: string | null,
    filename: string,
    contentType: string,
    base64Data: string,
  ): Promise<string> {
    if (isTauri) {
      return tauriInvoke("upload_image", {
        workspaceId,
        noteId,
        filename,
        contentType,
        base64Data,
      });
    }
    return `data:${contentType};base64,${base64Data}`;
  },

  async uploadAttachment(
    workspaceId: string,
    noteId: string | null,
    filename: string,
    contentType: string,
    base64Data: string,
  ): Promise<string> {
    return api.uploadImage(
      workspaceId,
      noteId,
      filename,
      contentType || "application/octet-stream",
      base64Data,
    );
  },

  async getAttachmentDataUrl(
    workspaceId: string,
    attachmentUrl: string,
  ): Promise<string> {
    if (isTauri) {
      return tauriInvoke("get_attachment_data_url", { workspaceId, attachmentUrl });
    }
    if (attachmentUrl.includes("demo-release-pdf")) {
      const samplePdf =
        "%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 160] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n4 0 obj<< /Length 55 >>stream\nBT /F1 14 Tf 28 84 Td (OutNote Release Checklist) Tj ET\nendstream endobj\n5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF";
      if (typeof btoa === "function") {
        return `data:application/pdf;base64,${btoa(samplePdf)}`;
      }
      return `data:application/pdf;charset=utf-8,${encodeURIComponent(samplePdf)}`;
    }
    return attachmentUrl;
  },

  async openAttachment(
    workspaceId: string,
    attachmentUrl: string,
    filename: string,
  ): Promise<string> {
    if (isTauri) {
      return tauriInvoke("open_attachment", {
        workspaceId,
        attachmentUrl,
        filename,
      });
    }
    const resolved = await api.getAttachmentDataUrl(workspaceId, attachmentUrl);
    if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
      await openExternalUrl(resolved);
      return resolved;
    }
    if (typeof document !== "undefined") {
      const a = document.createElement("a");
      a.href = resolved;
      a.download = filename || "attachment";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.click();
    }
    return resolved;
  },

  async getSettings(): Promise<AppSettings> {
    if (isTauri) return tauriInvoke("get_settings");
    return { ...demo.settings };
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    if (isTauri) return tauriInvoke("save_settings", { settings });
    demo.settings = { ...settings };
  },

  async startOutlineSsoLogin(
    baseUrl: string,
    workspaceId?: string | null,
  ): Promise<void> {
    if (isTauri) {
      return tauriInvoke("start_outline_sso_login", {
        baseUrl,
        workspaceId: workspaceId ?? null,
      });
    }
  },

  async completeOutlineSsoLogin(
    baseUrl: string,
    workspaceId?: string | null,
  ): Promise<SsoReadyPayload> {
    if (isTauri) {
      return tauriInvoke("complete_outline_sso_login", {
        baseUrl,
        workspaceId: workspaceId ?? null,
      });
    }
    return {
      baseUrl,
      teamName: "Demo Team",
      userName: "Demo User",
      workspaceId: workspaceId ?? null,
      cookiesCaptured: true,
    };
  },

  // ── Outline Wave 2: Comments, Notifications, Templates, Revisions, Shares, Archive

  async listComments(noteId: string): Promise<OutlineComment[]> {
    if (isTauri) return tauriInvoke("list_comments", { noteId });
    return demo.comments.filter((c) => c.documentId === noteId);
  },

  async createComment(
    noteId: string,
    text: string,
    parentCommentId?: string | null,
  ): Promise<OutlineComment> {
    if (isTauri) {
      return tauriInvoke("create_comment", {
        noteId,
        text,
        parentCommentId: parentCommentId ?? null,
      });
    }
    const now = new Date().toISOString();
    const comment: OutlineComment = {
      id: `cmt-${Date.now()}`,
      documentId: noteId,
      parentCommentId: parentCommentId ?? null,
      text: text.trim(),
      anchorText: null,
      createdById: "u-alex",
      createdByName: "Alex Rivera",
      createdByColor: "#d44d49",
      resolvedAt: null,
      resolvedByName: null,
      reactions: [],
      createdAt: now,
      updatedAt: now,
    };
    demo.comments.push(comment);
    return { ...comment };
  },

  async resolveComment(
    noteId: string,
    commentId: string,
    resolved: boolean,
  ): Promise<OutlineComment> {
    if (isTauri) {
      return tauriInvoke("resolve_comment", { noteId, commentId, resolved });
    }
    const c = demo.comments.find((x) => x.id === commentId);
    if (!c) throw new Error("Comment not found");
    c.resolvedAt = resolved ? new Date().toISOString() : null;
    c.resolvedByName = resolved ? "Alex Rivera" : null;
    return { ...c };
  },

  async deleteComment(noteId: string, commentId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_comment", { noteId, commentId });
    demo.comments = demo.comments.filter(
      (c) => c.id !== commentId && c.parentCommentId !== commentId,
    );
  },

  async toggleCommentReaction(
    noteId: string,
    commentId: string,
    emoji: string,
    add: boolean,
  ): Promise<void> {
    if (isTauri) {
      return tauriInvoke("toggle_comment_reaction", { noteId, commentId, emoji, add });
    }
    const c = demo.comments.find((x) => x.id === commentId);
    if (!c) return;
    let entry = c.reactions.find((r) => r.emoji === emoji);
    if (add) {
      if (!entry) {
        entry = { emoji, userIds: [] };
        c.reactions.push(entry);
      }
      if (!entry.userIds.includes("u-alex")) entry.userIds.push("u-alex");
    } else if (entry) {
      entry.userIds = entry.userIds.filter((id) => id !== "u-alex");
      c.reactions = c.reactions.filter((r) => r.userIds.length > 0);
    }
  },

  async listNotifications(workspaceId: string): Promise<OutlineNotificationsPage> {
    if (isTauri) return tauriInvoke("list_notifications", { workspaceId });
    return {
      unseen: demo.notifications.notifications.filter((n) => !n.viewedAt).length,
      notifications: demo.notifications.notifications.map((n) => ({ ...n })),
    };
  },

  async markNotificationViewed(
    workspaceId: string,
    notificationId: string,
  ): Promise<void> {
    if (isTauri) {
      return tauriInvoke("mark_notification_viewed", { workspaceId, notificationId });
    }
    const n = demo.notifications.notifications.find((x) => x.id === notificationId);
    if (n && !n.viewedAt) {
      n.viewedAt = new Date().toISOString();
      demo.notifications.unseen = demo.notifications.notifications.filter(
        (x) => !x.viewedAt,
      ).length;
    }
  },

  async markAllNotificationsViewed(workspaceId: string): Promise<void> {
    if (isTauri) {
      return tauriInvoke("mark_all_notifications_viewed", { workspaceId });
    }
    const now = new Date().toISOString();
    for (const n of demo.notifications.notifications) n.viewedAt = now;
    demo.notifications.unseen = 0;
  },

  async listTemplates(workspaceId: string): Promise<OutlineTemplate[]> {
    if (isTauri) return tauriInvoke("list_templates", { workspaceId });
    return demo.templates.map((t) => ({ ...t }));
  },

  async createNoteFromTemplate(
    workspaceId: string,
    templateId: string,
    collectionId?: string | null,
  ): Promise<Note> {
    if (isTauri) {
      return tauriInvoke("create_note_from_template", {
        workspaceId,
        templateId,
        collectionId: collectionId ?? null,
      });
    }
    const tpl = demo.templates.find((t) => t.id === templateId);
    if (!tpl) throw new Error("Template not found");
    return api.createNote(
      workspaceId,
      collectionId ?? tpl.collectionId,
      tpl.title,
      tpl.text,
      false,
      null,
    );
  },

  async templatizeNote(noteId: string): Promise<OutlineTemplate> {
    if (isTauri) return tauriInvoke("templatize_note", { noteId });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error("Note not found");
    const tpl: OutlineTemplate = {
      id: `tpl-${Date.now()}`,
      title: `${n.title} Template`,
      collectionId: n.collectionId,
      text: n.contentMd,
      updatedAt: new Date().toISOString(),
    };
    demo.templates.unshift(tpl);
    return { ...tpl };
  },

  async listRevisions(noteId: string): Promise<OutlineRevision[]> {
    if (isTauri) return tauriInvoke("list_revisions", { noteId });
    return demo.revisions.filter((r) => r.documentId === noteId);
  },

  async getRevision(noteId: string, revisionId: string): Promise<OutlineRevision> {
    if (isTauri) return tauriInvoke("get_revision", { noteId, revisionId });
    const rev = demo.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new Error("Revision not found");
    return { ...rev };
  },

  async restoreRevision(noteId: string, revisionId: string): Promise<Note> {
    if (isTauri) return tauriInvoke("restore_revision", { noteId, revisionId });
    const rev = demo.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new Error("Revision not found");
    return api.updateNote(noteId, rev.title, rev.text ?? "");
  },

  async getDocumentShare(noteId: string): Promise<OutlineShare | null> {
    if (isTauri) return tauriInvoke("get_document_share", { noteId });
    return demo.shares[noteId] ?? null;
  },

  async upsertDocumentShare(
    noteId: string,
    published: boolean,
    includeChildDocuments: boolean,
  ): Promise<OutlineShare> {
    if (isTauri) {
      return tauriInvoke("upsert_document_share", {
        noteId,
        published,
        includeChildDocuments,
      });
    }
    const existing = demo.shares[noteId];
    const share: OutlineShare = {
      id: existing?.id ?? `share-${Date.now()}`,
      documentId: noteId,
      published,
      url: existing?.url ?? `https://wiki.example.org/s/${noteId.slice(-6)}`,
      includeChildDocuments,
      views: existing?.views ?? 0,
    };
    demo.shares[noteId] = share;
    return { ...share };
  },

  async revokeDocumentShare(noteId: string, shareId: string): Promise<void> {
    if (isTauri) return tauriInvoke("revoke_document_share", { noteId, shareId });
    delete demo.shares[noteId];
  },

  async listDocumentCollaborators(noteId: string): Promise<OutlineCollaborator[]> {
    if (isTauri) return tauriInvoke("list_document_collaborators", { noteId });
    return (demo.collaborators[noteId] ?? []).map((c) => ({ ...c }));
  },

  async addDocumentCollaborator(
    noteId: string,
    kind: "user" | "group",
    targetId: string,
    permission: "read" | "read_write",
  ): Promise<void> {
    if (isTauri) {
      return tauriInvoke("add_document_collaborator", {
        noteId,
        kind,
        targetId,
        permission,
      });
    }
    const list = demo.collaborators[noteId] ?? [];
    if (list.some((c) => c.targetId === targetId && c.kind === kind)) return;
    if (kind === "group") {
      const g = demo.workspaceGroups.find((x) => x.remoteId === targetId);
      list.push({
        membershipId: `mem-${Date.now()}`,
        targetId,
        kind: "group",
        name: g?.name ?? "Group",
        email: null,
        color: null,
        permission,
      });
    } else {
      const u = demo.workspaceUsers.find((x) => x.remoteId === targetId);
      list.push({
        membershipId: `mem-${Date.now()}`,
        targetId,
        kind: "user",
        name: u?.name ?? "Teammate",
        email: u?.email ?? null,
        color: u?.color ?? null,
        permission,
      });
    }
    demo.collaborators[noteId] = list;
  },

  async removeDocumentCollaborator(
    noteId: string,
    kind: "user" | "group",
    targetId: string,
  ): Promise<void> {
    if (isTauri) {
      return tauriInvoke("remove_document_collaborator", { noteId, kind, targetId });
    }
    demo.collaborators[noteId] = (demo.collaborators[noteId] ?? []).filter(
      (c) => !(c.kind === kind && c.targetId === targetId),
    );
  },

  async archiveNote(noteId: string): Promise<void> {
    if (isTauri) return tauriInvoke("archive_note", { noteId });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) return;
    demo.archivedDocs.archived.unshift({
      remoteId: n.remoteId ?? n.id,
      title: n.title,
      collectionRemoteId: n.collectionId,
      archivedAt: new Date().toISOString(),
      deletedAt: null,
      updatedAt: n.updatedAt,
    });
    demo.notes = demo.notes.filter((x) => x.id !== noteId);
  },

  async listArchivedAndDeleted(workspaceId: string): Promise<ArchivedAndDeletedDocs> {
    if (isTauri) return tauriInvoke("list_archived_and_deleted", { workspaceId });
    return {
      archived: demo.archivedDocs.archived.map((d) => ({ ...d })),
      deleted: demo.archivedDocs.deleted.map((d) => ({ ...d })),
    };
  },

  async restoreRemoteNote(workspaceId: string, remoteId: string): Promise<Note> {
    if (isTauri) return tauriInvoke("restore_remote_note", { workspaceId, remoteId });
    const arch = demo.archivedDocs.archived.find((d) => d.remoteId === remoteId);
    const del = demo.archivedDocs.deleted.find((d) => d.remoteId === remoteId);
    const target = arch ?? del;
    demo.archivedDocs.archived = demo.archivedDocs.archived.filter(
      (d) => d.remoteId !== remoteId,
    );
    demo.archivedDocs.deleted = demo.archivedDocs.deleted.filter(
      (d) => d.remoteId !== remoteId,
    );
    return api.createNote(
      workspaceId,
      target?.collectionRemoteId ?? demo.collections.find((c) => c.workspaceId === workspaceId)?.id ?? null,
      target?.title ?? "Restored Note",
      "Restored from archive.",
      false,
      null,
    );
  },

  // ── Todoist & Tasks (v1.3.0) ───────────────────────────────────────────

  async listTaskAccounts(): Promise<TaskAccount[]> {
    if (isTauri) return tauriInvoke("list_task_accounts");
    return demo.taskAccounts.map((a) => ({ ...a }));
  },

  async connectTodoistAccount(apiToken: string, name?: string): Promise<TaskAccount> {
    if (isTauri) {
      return tauriInvoke("connect_todoist_account", {
        apiToken,
        name: name ?? null,
      });
    }
    if (!apiToken.trim()) throw new Error("Todoist API token is required.");
    const acc: TaskAccount = {
      id: `ta-${Date.now()}`,
      provider: "todoist",
      name: name?.trim() || "Todoist",
      remoteUserId: "td-u-alex",
      remoteUserName: "Alex Rivera",
      remoteUserEmail: "alex@example.org",
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    demo.taskAccounts = [acc];
    return { ...acc };
  },

  async deleteTaskAccount(accountId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_task_account", { accountId });
    demo.taskAccounts = demo.taskAccounts.filter((a) => a.id !== accountId);
    demo.taskItems = demo.taskItems.filter((t) => t.accountId !== accountId);
    demo.taskProjects = demo.taskProjects.filter((p) => p.accountId !== accountId);
  },

  async syncTaskAccount(accountId: string): Promise<TaskSyncResult> {
    if (isTauri) return tauriInvoke("sync_task_account", { accountId });
    const acc = demo.taskAccounts.find((a) => a.id === accountId);
    const now = new Date().toISOString();
    if (acc) acc.lastSyncedAt = now;
    return {
      accountId,
      projectsSynced: demo.taskProjects.length,
      tasksSynced: demo.taskItems.filter((t) => !t.completed).length,
      notesUpdated: 0,
      authExpired: false,
      message: "Todoist up to date",
      syncedAt: now,
    };
  },

  async getTasksWorkspaceData(accountId?: string | null): Promise<TaskWorkspaceData> {
    if (isTauri) {
      return tauriInvoke("get_tasks_workspace_data", {
        accountId: accountId ?? null,
      });
    }
    return {
      accounts: demo.taskAccounts.map((a) => ({ ...a })),
      folders: demo.taskFolders.map((f) => ({ ...f })),
      projects: demo.taskProjects.map((p) => ({ ...p })),
      sections: demo.taskSections.map((s) => ({ ...s })),
      collaborators: demo.taskCollaborators.map((c) => ({ ...c })),
      filters: demo.taskFilters.map((f) => ({ ...f })),
      tasks: demo.taskItems.map((t) => ({ ...t })),
      noteTasks: extractDemoNoteTasks(),
    };
  },

  async quickAddTask(
    text: string,
    projectId: string | null,
    sectionId: string | null = null,
    parentTaskId: string | null = null,
    parsedHint?: {
      title?: string;
      dueDate?: string | null;
      dueString?: string | null;
      isRecurring?: boolean;
      priority?: 1 | 2 | 3 | 4;
      assigneeId?: string | null;
      labels?: string[];
    },
  ): Promise<TaskItem> {
    if (isTauri) {
      return tauriInvoke("quick_add_task", {
        accountId: null,
        text,
        projectId,
        sectionId,
        parentTaskId,
      });
    }
    const acc = demo.taskAccounts[0];
    if (!acc) throw new Error("Connect a Todoist account first.");
    const now = new Date().toISOString();
    const inbox = demo.taskProjects.find((p) => p.isInbox) ?? demo.taskProjects[0] ?? null;
    const item: TaskItem = {
      id: `ti-${Date.now()}`,
      accountId: acc.id,
      remoteId: `td-${Date.now()}`,
      projectId: projectId ?? inbox?.id ?? null,
      sectionId,
      parentTaskId,
      title: parsedHint?.title?.trim() || text.trim(),
      descriptionMd: "",
      dueDate: parsedHint?.dueDate ?? null,
      dueString: parsedHint?.dueString ?? null,
      isRecurring: Boolean(parsedHint?.isRecurring),
      deadline: null,
      priority: parsedHint?.priority ?? 4,
      assigneeId: parsedHint?.assigneeId ?? null,
      labels: parsedHint?.labels ?? [],
      commentCount: 0,
      completed: false,
      remoteUrl: null,
      linkedNoteId: null,
      sortOrder: demo.taskItems.length,
      createdAt: now,
      updatedAt: now,
    };
    demo.taskItems.push(item);
    return { ...item };
  },

  async updateTask(taskId: string, patch: UpdateTaskPatch): Promise<TaskItem> {
    if (isTauri) return tauriInvoke("update_task", { taskId, patch });
    const t = demo.taskItems.find((x) => x.id === taskId);
    if (!t) throw new Error("Task not found");
    if (patch.title !== undefined) t.title = patch.title;
    if (patch.descriptionMd !== undefined) t.descriptionMd = patch.descriptionMd;
    if (patch.clearDue) {
      t.dueDate = null;
      t.dueString = null;
    } else if (patch.dueString !== undefined) {
      t.dueString = patch.dueString;
      if (patch.dueString.toLowerCase() === "today") t.dueDate = demoTodayIso();
      else if (patch.dueString.toLowerCase() === "tomorrow") {
        const d = new Date(Date.now() + 86_400_000);
        t.dueDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      } else if (/^\d{4}-\d{2}-\d{2}/.test(patch.dueString)) {
        t.dueDate = patch.dueString.slice(0, 10);
      }
    }
    if (patch.priority !== undefined) t.priority = patch.priority;
    if (patch.clearAssignee) t.assigneeId = null;
    else if (patch.assigneeRemoteId !== undefined) t.assigneeId = patch.assigneeRemoteId;
    if (patch.labels !== undefined) t.labels = patch.labels;
    t.updatedAt = new Date().toISOString();
    if (t.linkedNoteId && (patch.clearDue || patch.dueString !== undefined || patch.dueDate !== undefined)) {
      const n = demo.notes.find((x) => x.id === t.linkedNoteId);
      if (n) {
        const projName =
          demo.taskProjects.find((p) => p.id === t.projectId)?.name ?? "Todoist";
        const newLabel = formatTodoistPillLabel(projName, t.dueString, t.dueDate);
        n.contentMd = updateLinkedTodoistPillInMd(n.contentMd, t.remoteId, newLabel);
        n.excerpt = buildExcerpt(n.contentMd, n.title);
      }
    }
    return { ...t };
  },

  async setTaskCompleted(taskId: string, completed: boolean): Promise<TaskItem> {
    if (isTauri) return tauriInvoke("set_task_completed", { taskId, completed });
    const t = demo.taskItems.find((x) => x.id === taskId);
    if (!t) throw new Error("Task not found");
    t.completed = completed;
    t.updatedAt = new Date().toISOString();
    flipDemoNoteTodoistCheckbox(t.remoteId, completed);
    return { ...t };
  },

  async deleteTask(taskId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_task", { taskId });
    demo.taskItems = demo.taskItems.filter((x) => x.id !== taskId && x.parentTaskId !== taskId);
  },

  async rescheduleOverdueToToday(): Promise<number> {
    if (isTauri) return tauriInvoke("reschedule_overdue_to_today", { accountId: null });
    const today = demoTodayIso();
    const myUid = demo.taskAccounts[0]?.remoteUserId ?? null;
    let count = 0;
    for (const t of demo.taskItems) {
      if (
        !t.completed &&
        isPersonalScheduleTask(t, myUid) &&
        t.dueDate &&
        t.dueDate.slice(0, 10) < today
      ) {
        t.dueDate = today;
        t.dueString = "today";
        count += 1;
      }
    }
    return count;
  },

  async listTaskComments(taskId: string): Promise<TaskComment[]> {
    if (isTauri) return tauriInvoke("list_task_comments", { taskId });
    return demo.taskComments.filter((c) => c.taskId === taskId);
  },

  async createTaskComment(taskId: string, content: string): Promise<TaskComment> {
    if (isTauri) return tauriInvoke("create_task_comment", { taskId, content });
    const acc = demo.taskAccounts[0];
    const comment: TaskComment = {
      id: `tcm-${Date.now()}`,
      accountId: acc?.id ?? "ta-demo",
      remoteId: `rcm-${Date.now()}`,
      taskId,
      authorRemoteId: acc?.remoteUserId ?? null,
      authorName: acc?.remoteUserName ?? "Me",
      contentMd: content,
      postedAt: new Date().toISOString(),
    };
    demo.taskComments.push(comment);
    const task = demo.taskItems.find((x) => x.id === taskId);
    if (task) task.commentCount += 1;
    return { ...comment };
  },

  async toggleNoteTask(
    noteId: string,
    lineIndex: number,
    checked: boolean,
  ): Promise<Note> {
    if (isTauri) return tauriInvoke("toggle_note_task", { noteId, lineIndex, checked });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error("Note not found");
    const lines = n.contentMd.split(/\r?\n/);
    if (lines[lineIndex] !== undefined) {
      const tdMatch = /\]\(todoist:\/\/task\/([^)\s]+)\)/.exec(lines[lineIndex]);
      lines[lineIndex] = lines[lineIndex].replace(
        /^([ \t]*[-*+]\s+\[)[ xX](\])/,
        `$1${checked ? "x" : " "}$2`,
      );
      if (tdMatch?.[1]) {
        const linked = demo.taskItems.find((t) => t.remoteId === tdMatch[1]);
        if (linked) linked.completed = checked;
      }
    }
    n.contentMd = lines.join("\n");
    n.excerpt = buildExcerpt(n.contentMd, n.title);
    n.updatedAt = new Date().toISOString();
    return { ...n };
  },

  async promoteNoteTaskToTodoist(
    noteId: string,
    lineIndex: number,
    projectId: string | null = null,
    options?: PromoteTaskOptions,
  ): Promise<[Note, TaskItem]> {
    if (isTauri) {
      return tauriInvoke("promote_note_task_to_todoist", {
        noteId,
        lineIndex,
        projectId,
        options: options ?? null,
      });
    }
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error("Note not found");
    const lines = n.contentMd.split(/\r?\n/);
    let rawLine = lines[lineIndex] ?? "";
    if (!/^[ \t]*[-*+]\s+\[[ xX]\]/.test(rawLine)) {
      rawLine = rawLine.replace(/^([ \t]*)[-*+]\s+/, "$1- [ ] ");
    }
    const extractedText = rawLine
      .replace(/^[ \t]*[-*+]\s+\[[ xX]\]\s*/, "")
      .replace(/@\[([^\]]+)\]\(mention:\/\/[^)]+\)/g, "@$1")
      .trim();
    const title = options?.titleOverride?.trim() || extractedText || "Task";
    const proj =
      (projectId ? demo.taskProjects.find((p) => p.id === projectId) : null) ??
      demo.taskProjects.find((p) => p.isInbox) ??
      demo.taskProjects[0] ??
      null;
    let dueDate = options?.dueDate ?? null;
    if (!dueDate && options?.dueString) {
      const ds = options.dueString.trim().toLowerCase();
      if (ds === "today") dueDate = demoTodayIso();
      else if (ds === "tomorrow") {
        const d = new Date(Date.now() + 86_400_000);
        dueDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      } else if (/^\d{4}-\d{2}-\d{2}/.test(ds)) {
        dueDate = ds.slice(0, 10);
      }
    }
    const task = await api.quickAddTask(title, proj?.id ?? null, null, null, {
      title,
      dueDate,
      dueString: options?.dueString ?? null,
      priority: options?.priority ?? 4,
      assigneeId: options?.assigneeRemoteId ?? null,
      labels: options?.labels ?? [],
    });
    const stored = demo.taskItems.find((x) => x.id === task.id);
    if (stored) stored.linkedNoteId = noteId;
    task.linkedNoteId = noteId;
    const badge =
      options?.badgeLabel?.trim() ||
      formatTodoistPillLabel(proj?.name ?? "Todoist", options?.dueString, dueDate);
    const prefixMatch = /^([ \t]*[-*+]\s+\[[ xX]\]\s*)/.exec(rawLine);
    const prefix = prefixMatch ? prefixMatch[1] : "- [ ] ";
    const body = options?.titleOverride?.trim()
      ? options.titleOverride.trim()
      : rawLine.slice(prefix.length).trimEnd();
    lines[lineIndex] = `${prefix}${body} [${badge}](todoist://task/${task.remoteId})`;
    n.contentMd = lines.join("\n");
    n.excerpt = buildExcerpt(n.contentMd, n.title);
    n.updatedAt = new Date().toISOString();
    return [{ ...n }, { ...task }];
  },

  async linkTaskToNote(taskId: string, noteId: string | null): Promise<TaskItem> {
    if (isTauri) return tauriInvoke("link_task_to_note", { taskId, noteId });
    const t = demo.taskItems.find((x) => x.id === taskId);
    if (!t) throw new Error("Task not found");
    t.linkedNoteId = noteId;
    t.updatedAt = new Date().toISOString();
    return { ...t };
  },

  async createNoteForTask(
    taskId: string,
    workspaceId: string,
    collectionId: string | null = null,
  ): Promise<[Note, TaskItem]> {
    if (isTauri) {
      return tauriInvoke("create_note_for_task", {
        taskId,
        workspaceId,
        collectionId,
      });
    }
    const t = demo.taskItems.find((x) => x.id === taskId);
    if (!t) throw new Error("Task not found");
    const projName =
      demo.taskProjects.find((p) => p.id === t.projectId)?.name ?? "Todoist";
    const checkbox = t.completed ? "x" : " ";
    const intro = t.descriptionMd.trim() ? `${t.descriptionMd.trim()}\n\n` : "";
    const md = `${intro}- [${checkbox}] ${t.title} [✓ ${projName}](todoist://task/${t.remoteId})\n`;
    const note = await api.createNote(
      workspaceId,
      collectionId,
      t.title,
      md,
      false,
      null,
    );
    t.linkedNoteId = note.id;
    t.updatedAt = new Date().toISOString();
    return [{ ...note }, { ...t }];
  },
};
