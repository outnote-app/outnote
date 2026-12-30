import type {
  AppSettings,
  ArchivedAndDeletedDocs,
  Collection,
  ConflictInfo,
  ConflictResolution,
  Note,
  NoteFilter,
  NoteSummary,
  OutlineCollaborator,
  OutlineComment,
  OutlineNotificationsPage,
  OutlineRevision,
  OutlineShare,
  OutlineTemplate,
  SearchHit,
  SsoReadyPayload,
  SyncResult,
  TagCount,
  Workspace,
  WorkspaceGroup,
  WorkspaceUser,
} from "./types";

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

export async function listenSsoReady(
  cb: (payload: SsoReadyPayload) => void,
): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<SsoReadyPayload>("outline-sso-ready", (event) => {
    cb(event.payload);
  });
}

// ───────────────────────────────────────────────────────────────────────────
// Pure helpers (shared by UI, demo mode, and unit tests)
// ───────────────────────────────────────────────────────────────────────────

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
    const matches = withoutCode.matchAll(/(?:^|[\s(\[{"',;:])#([a-zA-Z][\w\-/]*)/g);
    for (const m of matches) {
      const cleaned = m[1].replace(/^\/+|\/+$/g, "").toLowerCase();
      if (cleaned && !cleaned.includes("//")) tags.add(cleaned);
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
    const node: TagTreeNode = { name, fullTag: fullPath, count: 0, children: [] };
    byPath.set(fullPath, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parent = ensureNode(parts.slice(0, -1).join("/"));
      parent.children.push(node);
    }
    return node;
  };

  for (const item of tags) {
    const node = ensureNode(item.tag);
    node.count += item.count;
    const parts = item.tag.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = ensureNode(parts.slice(0, i).join("/"));
      parent.count += item.count;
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

/**
 * Simplifies nested Outline document hierarchies into a clean, 1-level parent → child list
 * for calm scanning in the NoteList pane.
 */
export function buildNoteTree(notes: NoteSummary[]): NoteTreeItem[] {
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

  return roots.map((root) => ({
    note: root,
    children: childrenMap.get(root.id) ?? [],
  }));
}

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "untitled"}.md`;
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
      contentMd: `Standard rollout steps for production services.

:::info
All releases are built cleanly via CI before publishing. Verify checksums prior to promotion.
:::

- [x] Verify CI is green on \`main\`
- [ ] Run migration dry-run check
- [ ] Monitor p95 latency for 15 minutes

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
      contentMd: `Welcome to the team handbook. Start with our working norms and keep runbooks concise.

- See [[Deployment Runbook]] for release procedures.
- Prefer short, scannable pages with clear headings.

#handbook/onboarding`,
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
    showNoteList: true,
    lastWorkspaceId: null,
    lastNoteId: null,
    lastScope: null,
    sortBy: "updated",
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
  };
}

let demo = createDemoState();

export function resetDemoStateForTests() {
  demo = createDemoState();
}

function toSummary(n: Note): NoteSummary {
  return {
    id: n.id,
    workspaceId: n.workspaceId,
    collectionId: n.collectionId,
    parentNoteId: n.parentNoteId,
    remoteId: n.remoteId,
    remoteUrlId: n.remoteUrlId,
    title: n.title,
    excerpt: n.excerpt,
    pinned: n.pinned,
    isDraft: n.isDraft,
    remoteRevision: n.remoteRevision,
    localDirty: n.localDirty,
    hasConflict: n.conflictRemoteMd !== null,
    tags: n.tags,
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
    n.collectionId = collectionId;
    n.parentNoteId = parentNoteId;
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
    a.download = slugifyFilename(n.title);
    a.click();
    URL.revokeObjectURL(url);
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
          snippet,
          updatedAt: n.updatedAt,
          rank: idx,
        };
      });
  },

  async listTags(workspaceId: string | null): Promise<TagCount[]> {
    if (isTauri) return tauriInvoke("list_tags", { workspaceId });
    const counts = new Map<string, number>();
    for (const n of demo.notes) {
      if (workspaceId && n.workspaceId !== workspaceId) continue;
      for (const t of n.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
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

  async getAttachmentDataUrl(
    workspaceId: string,
    attachmentUrl: string,
  ): Promise<string> {
    if (isTauri) {
      return tauriInvoke("get_attachment_data_url", { workspaceId, attachmentUrl });
    }
    return attachmentUrl;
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
};
