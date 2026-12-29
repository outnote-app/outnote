import type {
  AppSettings,
  Collection,
  ConflictInfo,
  ConflictResolution,
  Note,
  NoteFilter,
  NoteSummary,
  SearchHit,
  SsoReadyPayload,
  SyncResult,
  TagCount,
  Workspace,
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

export async function pickLocalFolder(): Promise<string | null> {
  if (!isTauri) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ directory: true, multiple: false });
  return typeof selected === "string" ? selected : null;
}

export async function listenSsoReady(
  cb: (payload: SsoReadyPayload) => void,
): Promise<() => void> {
  if (!isTauri) {
    return () => {};
  }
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

export function buildExcerpt(md: string, title: string, maxLen = 150): string {
  const stripped = md
    .replace(/^#\s+.+$/m, (line) =>
      line.replace(/^#\s+/, "").trim().toLowerCase() === title.trim().toLowerCase()
        ? ""
        : line,
    )
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_>`~-]{1,3}/g, " ")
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
    // Propagate count up to ancestors so `#product` shows total nested count.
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

// ───────────────────────────────────────────────────────────────────────────
// In-memory demo store for browser previews & Vitest when Tauri IPC is absent
// ───────────────────────────────────────────────────────────────────────────

function createDemoState() {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 1000 * 60 * 48).toISOString();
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
      createdAt: yesterday,
    },
  ];

  const collections: Collection[] = [
    { id: "col-inbox", workspaceId: "ws-personal", remoteId: "__root__", name: "Notes", description: "Everyday writing", icon: null, color: null, sortOrder: 0 },
    { id: "col-journal", workspaceId: "ws-personal", remoteId: "Journal", name: "Journal", description: "Daily reflections", icon: null, color: null, sortOrder: 1 },
    { id: "col-eng", workspaceId: "ws-wiki", remoteId: "c-eng", name: "Engineering", description: "Architecture & runbooks", icon: null, color: null, sortOrder: 0 },
    { id: "col-handbook", workspaceId: "ws-wiki", remoteId: "c-hb", name: "Handbook", description: "Team guides", icon: null, color: null, sortOrder: 1 },
  ];

  const welcomeMd = `Welcome to **OutNote** — a calm, Bear-inspired writing space built for both local Markdown folders and self-hosted [Outline](https://www.getoutline.com) wikis.

## Why this feels fast

- **Local-first SQLite + FTS5 cache:** Instant startup and sub-10ms full-text search via \`Ctrl+K\`.
- **Browser SSO built in:** Connect Outline instances behind Google IAP, Cloudflare Access, Authentik, or Okta with zero server changes.
- **Conflict-safe sync:** Revision checks prevent silently overwriting teammates' edits.

### Quick checklist

- [x] Try toggling **Focus Mode** with \`Ctrl+\\\`
- [x] Switch themes between *Paper Light*, *Warm Sepia*, and *Dark Graphite*
- [ ] Type \`/\` anywhere on a blank line to open the block menu
- [ ] Click a tag like #outnote/welcome or #design/writing

\`\`\`rust
// Powered by Rust + Tauri v2 + TipTap v3
pub fn sync_status() -> &'static str {
    "calm and fast"
}
\`\`\`

| Shortcut | Action |
| --- | --- |
| \`Ctrl+K\` | Quick Switcher & Search |
| \`Ctrl+N\` | New Note |
| \`Ctrl+\\\` | Focus Mode |
| \`Ctrl+Shift+S\` | Sync Workspace |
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
      id: "note-roadmap",
      workspaceId: "ws-personal",
      collectionId: "col-inbox",
      parentNoteId: null,
      remoteId: "roadmap.md",
      remoteUrlId: null,
      title: "Writing App Checklist",
      contentMd: `Notes on what makes daily note-taking effortless:

> Keep the chrome quiet and let the typography breathe.

- Generous line height (1.7+)
- Single-click checkboxes
- Nested tags like #design/writing and #product/ideas
- Fast paste for screenshots`,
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
      title: "Morning Reflection",
      contentMd: `Clear morning. Focused on deep work before checking messages.

1. Ship v0.1 desktop builds
2. Test SSO window cookie handoff
3. Take a long walk after dinner

#journal/daily`,
      pinned: false,
      isDraft: true,
      remoteRevision: 1,
      remoteUpdatedAt: yesterday,
      localDirty: true,
      conflictRemoteMd: null,
      conflictRemoteTitle: null,
      createdAt: yesterday,
      updatedAt: yesterday,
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

- [x] Verify CI is green on \`main\`
- [ ] Run dry-run migration check
- [ ] Monitor p95 latency for 15 minutes

Local edits detected before sync. Tagged #ops/releases #eng/docs.`,
      pinned: true,
      isDraft: false,
      remoteRevision: 4,
      remoteUpdatedAt: earlier,
      localDirty: true,
      conflictRemoteTitle: "Deployment Runbook",
      conflictRemoteMd: `Standard rollout steps for production services (updated by teammate).

- [x] Verify CI is green on \`main\`
- [x] Confirm rollback snapshot exists
- [ ] Run migration check and monitor error budget for 30 minutes

Tagged #ops/releases #eng/docs.`,
      createdAt: yesterday,
      updatedAt: now,
    },
    {
      id: "note-handbook",
      workspaceId: "ws-wiki",
      collectionId: "col-handbook",
      parentNoteId: null,
      remoteId: "remote-hb-1",
      remoteUrlId: "hb-1",
      title: "New Hire Start Here",
      contentMd: `Welcome to the team! Start by reading our working norms and connecting your local tools.

- Link directly to [[Deployment Runbook]] for release procedures.
- Keep documentation concise and searchable.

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
    editorWidth: "comfortable",
    autoSync: true,
    syncIntervalSecs: 60,
    spellcheck: true,
  };

  return { workspaces, collections, notes, settings };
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
      color: null,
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
      message: "Synced (demo mode)",
      syncedAt,
    };
  },

  async listCollections(workspaceId: string): Promise<Collection[]> {
    if (isTauri) return tauriInvoke("list_collections", { workspaceId });
    return demo.collections
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async listNotes(filter: NoteFilter): Promise<NoteSummary[]> {
    if (isTauri) return tauriInvoke("list_notes", { filter });
    return filterDemoNotes(filter).map(toSummary);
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

  async setNotePinned(noteId: string, pinned: boolean): Promise<Note> {
    if (isTauri) return tauriInvoke("set_note_pinned", { noteId, pinned });
    const n = demo.notes.find((x) => x.id === noteId);
    if (!n) throw new Error(`Note not found: ${noteId}`);
    n.pinned = pinned;
    return { ...n };
  },

  async deleteNote(noteId: string): Promise<void> {
    if (isTauri) return tauriInvoke("delete_note", { noteId });
    demo.notes = demo.notes.filter((x) => x.id !== noteId);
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
};
