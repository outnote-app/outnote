import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddWorkspaceModal } from "./components/AddWorkspaceModal";
import { CommandPalette } from "./components/CommandPalette";
import { EditorPane } from "./components/EditorPane";
import { HeaderBar } from "./components/HeaderBar";
import { NoteList } from "./components/NoteList";
import { Sidebar } from "./components/Sidebar";
import { api, listenSsoReady, openExternalUrl, pickSaveMarkdownPath, slugifyFilename } from "./lib/api";
import type {
  ActiveScope,
  AppSettings,
  Collection,
  ConflictResolution,
  Note,
  NoteSummary,
  TagCount,
  Workspace,
} from "./lib/types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "paper-light",
  fontFamily: "sans",
  editorWidth: "comfortable",
  autoSync: true,
  syncIntervalSecs: 60,
  spellcheck: true,
  showSidebar: true,
  showNoteList: true,
  lastWorkspaceId: null,
  lastNoteId: null,
};

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [allCollections, setAllCollections] = useState<Collection[]>([]);
  const [allNotesMeta, setAllNotesMeta] = useState<NoteSummary[]>([]);
  const [visibleNotes, setVisibleNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);

  const [scope, setScope] = useState<ActiveScope>({ kind: "all" });
  const [filterQuery, setFilterQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "title" | "created">("updated");

  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [externalReloadVersion, setExternalReloadVersion] = useState(0);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "dirty" | "synced">("saved");
  const [syncing, setSyncing] = useState(false);
  const [authExpiredWsIds, setAuthExpiredWsIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [workspacesOpen, setWorkspacesOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const localSaveTimerRef = useRef<number | null>(null);
  const bgSyncTimerRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const activeWorkspace = useMemo(() => {
    const wsId =
      activeNote?.workspaceId ??
      (scope.kind === "collection" ? scope.workspaceId : null) ??
      workspaces[0]?.id ??
      null;
    return workspaces.find((w) => w.id === wsId) ?? null;
  }, [workspaces, activeNote?.workspaceId, scope]);

  const activeCollection = useMemo(() => {
    const cid =
      activeNote?.collectionId ??
      (scope.kind === "collection" ? scope.collectionId : null);
    return allCollections.find((c) => c.id === cid) ?? null;
  }, [allCollections, activeNote?.collectionId, scope]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  const persistSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void api.saveSettings(next);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

  const refreshData = useCallback(
    async (
      nextScope: ActiveScope,
      query: string,
      sort: "updated" | "title" | "created",
    ) => {
      const wsList = await api.listWorkspaces().catch((err) => {
        showToast(err instanceof Error ? err.message : "Failed to load workspaces");
        return [] as Workspace[];
      });
      setWorkspaces(wsList);

      const cols = await api.listAllCollections().catch((err) => {
        showToast(err instanceof Error ? err.message : "Failed to load collections");
        return [] as Collection[];
      });
      setAllCollections(cols);

      const [allMeta, tagList, scoped] = await Promise.all([
        api.listNotes({ sortBy: sort }).catch((err) => {
          showToast(err instanceof Error ? err.message : "Failed to load notes");
          return [] as NoteSummary[];
        }),
        api.listTags(null).catch(() => [] as TagCount[]),
        api
          .listNotes({
            workspaceId: nextScope.kind === "collection" ? nextScope.workspaceId : null,
            collectionId: nextScope.kind === "collection" ? nextScope.collectionId : null,
            tag: nextScope.kind === "tag" ? nextScope.tag : null,
            pinnedOnly: nextScope.kind === "pinned",
            draftsOnly: nextScope.kind === "drafts",
            conflictsOnly: nextScope.kind === "conflicts",
            query: query.trim() || null,
            sortBy: sort,
          })
          .catch((err) => {
            showToast(err instanceof Error ? err.message : "Failed to filter notes");
            return [] as NoteSummary[];
          }),
      ]);
      setAllNotesMeta(allMeta);
      setTags(tagList);
      setVisibleNotes(scoped);
      return { wsList, scoped };
    },
    [showToast],
  );

  // Initial load — restores last note and pane layout cleanly
  useEffect(() => {
    void (async () => {
      try {
        const loadedSettings = await api.getSettings();
        setSettings(loadedSettings);
        const { wsList, scoped } = await refreshData({ kind: "all" }, "", "updated");
        if (wsList.length === 0) {
          setWorkspacesOpen(true);
          return;
        }
        const initialId =
          loadedSettings.lastNoteId && scoped.some((n) => n.id === loadedSettings.lastNoteId)
            ? loadedSettings.lastNoteId
            : scoped[0]?.id;
        if (initialId) {
          const full = await api.getNote(initialId);
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
          setSaveStatus(full.localDirty ? "dirty" : "saved");
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to initialize OutNote");
      }
    })();
  }, [refreshData, showToast]);

  // Reload list when scope/filter/sort changes
  useEffect(() => {
    void refreshData(scope, filterQuery, sortBy);
  }, [scope, filterQuery, sortBy, refreshData]);

  const handleSelectNote = useCallback(
    async (noteId: string) => {
      const full = await api.getNote(noteId);
      setActiveNote(full);
      setExternalReloadVersion((v) => v + 1);
      setSaveStatus(full.localDirty ? "dirty" : "saved");
      const curr = settingsRef.current;
      if (curr.lastNoteId !== full.id || curr.lastWorkspaceId !== full.workspaceId) {
        persistSettings({
          ...curr,
          lastNoteId: full.id,
          lastWorkspaceId: full.workspaceId,
        });
      }
    },
    [persistSettings],
  );

  const handleSync = useCallback(
    async (targetWsId?: string, silent = false) => {
      const wsId = targetWsId ?? activeWorkspace?.id;
      if (!wsId || syncing) return;
      setSyncing(true);
      try {
        const res = await api.syncWorkspace(wsId);
        if (res.authExpired) {
          setAuthExpiredWsIds((prev) => new Set(prev).add(wsId));
          if (!silent) showToast("Session expired — please sign in again.");
          return;
        }
        setAuthExpiredWsIds((prev) => {
          const next = new Set(prev);
          next.delete(wsId);
          return next;
        });
        await refreshData(scope, filterQuery, sortBy);
        if (activeNote && activeNote.workspaceId === wsId) {
          const refreshed = await api.getNote(activeNote.id).catch(() => null);
          if (refreshed) {
            setActiveNote(refreshed);
            if (!refreshed.localDirty) setSaveStatus("synced");
            if (res.notesPulled > 0 || res.conflicts > 0) {
              setExternalReloadVersion((v) => v + 1);
            }
          }
        }
        if (!silent) {
          showToast(
            res.conflicts > 0
              ? `Synced — ${res.conflicts} conflict${res.conflicts > 1 ? "s" : ""} to review.`
              : res.message || `Synced (${res.notesPulled}↓ ${res.notesPushed}↑)`,
          );
        }
      } catch (err) {
        if (!silent) showToast(err instanceof Error ? err.message : "Sync failed");
      } finally {
        setSyncing(false);
      }
    },
    [activeWorkspace?.id, syncing, refreshData, scope, filterQuery, sortBy, activeNote, showToast],
  );

  // Listen for SSO re-auth completing for an existing workspace
  useEffect(() => {
    let cancelled = false;
    let unlisten = () => {};
    void listenSsoReady((payload) => {
      if (payload.workspaceId) {
        setAuthExpiredWsIds((prev) => {
          const next = new Set(prev);
          next.delete(payload.workspaceId!);
          return next;
        });
        showToast(`Signed back in to ${payload.teamName}`);
        void handleSync(payload.workspaceId, true);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten();
    };
  }, [handleSync, showToast]);

  const handleCreateNote = useCallback(
    async (parentNoteId: string | null = null) => {
      if (workspaces.length === 0) {
        setWorkspacesOpen(true);
        return;
      }
      const wsId =
        parentNoteId && activeNote
          ? activeNote.workspaceId
          : scope.kind === "collection"
            ? scope.workspaceId
            : activeWorkspace?.id ?? workspaces[0].id;
      const collectionId =
        parentNoteId && activeNote
          ? activeNote.collectionId
          : scope.kind === "collection"
            ? scope.collectionId
            : allCollections.find((c) => c.workspaceId === wsId)?.id ?? null;
      const seedMd = scope.kind === "tag" && !parentNoteId ? `#${scope.tag}\n\n` : "";

      const created = await api.createNote(
        wsId,
        collectionId,
        "Untitled",
        seedMd,
        scope.kind === "drafts",
        parentNoteId,
      );
      await refreshData(scope, filterQuery, sortBy);
      setActiveNote(created);
      setExternalReloadVersion((v) => v + 1);
      setSaveStatus("dirty");
    },
    [workspaces, activeNote, scope, activeWorkspace?.id, allCollections, refreshData, filterQuery, sortBy],
  );

  const handleSaveContent = useCallback(
    (noteId: string, title: string, contentMd: string) => {
      setSaveStatus("saving");
      if (localSaveTimerRef.current) window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = window.setTimeout(() => {
        void (async () => {
          const updated = await api.updateNote(noteId, title, contentMd);
          setActiveNote((curr) => (curr?.id === noteId ? updated : curr));
          setSaveStatus("dirty");
          await refreshData(scope, filterQuery, sortBy);
          const ws = workspaces.find((w) => w.id === updated.workspaceId);
          if (settingsRef.current.autoSync && ws?.kind === "outline") {
            if (bgSyncTimerRef.current) window.clearTimeout(bgSyncTimerRef.current);
            bgSyncTimerRef.current = window.setTimeout(() => {
              void handleSync(ws.id, true);
            }, 3000);
          }
        })();
      }, 320);
    },
    [refreshData, scope, filterQuery, sortBy, workspaces, handleSync],
  );

  const handleTogglePin = useCallback(async () => {
    if (!activeNote) return;
    const updated = await api.setNotePinned(activeNote.id, !activeNote.pinned);
    setActiveNote(updated);
    await refreshData(scope, filterQuery, sortBy);
  }, [activeNote, refreshData, scope, filterQuery, sortBy]);

  const handleMoveNote = useCallback(
    async (collectionId: string) => {
      if (!activeNote) return;
      try {
        const moved = await api.moveNote(activeNote.id, collectionId, null);
        setActiveNote(moved);
        await refreshData(scope, filterQuery, sortBy);
        const colName = allCollections.find((c) => c.id === collectionId)?.name;
        showToast(colName ? `Moved to ${colName}` : "Note moved");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not move note");
      }
    },
    [activeNote, refreshData, scope, filterQuery, sortBy, allCollections, showToast],
  );

  const handleCopyMarkdown = useCallback(() => {
    if (!activeNote) return;
    const md = activeNote.contentMd.trimStart().startsWith("# ")
      ? activeNote.contentMd
      : `# ${activeNote.title}\n\n${activeNote.contentMd}`;
    void navigator.clipboard?.writeText(md);
    showToast("Markdown copied");
  }, [activeNote, showToast]);

  const handleExportMarkdown = useCallback(async () => {
    if (!activeNote) return;
    const suggested = slugifyFilename(activeNote.title);
    const dest = await pickSaveMarkdownPath(suggested);
    await api.exportNoteMarkdown(activeNote.id, dest ?? suggested);
    showToast(`Exported ${suggested}`);
  }, [activeNote, showToast]);

  const handleDeleteNote = useCallback(async () => {
    if (!activeNote) return;
    if (!window.confirm(`Delete “${activeNote.title || "Untitled"}”?`)) return;
    const deletedId = activeNote.id;
    await api.deleteNote(deletedId);
    const { scoped } = await refreshData(scope, filterQuery, sortBy);
    if (scoped.length > 0) {
      const next = await api.getNote(scoped[0].id);
      setActiveNote(next);
      setExternalReloadVersion((v) => v + 1);
    } else {
      setActiveNote(null);
    }
    showToast("Note deleted");
  }, [activeNote, refreshData, scope, filterQuery, sortBy, showToast]);

  const handleResolveConflict = useCallback(
    async (noteId: string, resolution: ConflictResolution) => {
      try {
        const resolved = await api.resolveConflict(noteId, resolution);
        setActiveNote(resolved);
        setExternalReloadVersion((v) => v + 1);
        setSaveStatus("synced");
        await refreshData(scope, filterQuery, sortBy);
        showToast(
          resolution === "save_copy"
            ? "Saved your copy & accepted remote"
            : resolution === "use_remote"
              ? "Replaced with remote version"
              : "Overwrote remote with your version",
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not resolve conflict");
      }
    },
    [refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleCreateCollection = useCallback(
    async (workspaceId: string, name: string) => {
      try {
        const col = await api.createCollection(workspaceId, name);
        await refreshData(scope, filterQuery, sortBy);
        setScope({ kind: "collection", workspaceId, collectionId: col.id });
        showToast(`Created ${col.name}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create collection");
      }
    },
    [refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleNavigateInternalLink = useCallback(
    (target: string) => {
      const clean = target.replace(/^\[\[|\]\]$/g, "").replace(/^\/doc\//, "").toLowerCase();
      const match = allNotesMeta.find(
        (n) =>
          n.title.toLowerCase() === clean ||
          (n.remoteUrlId && clean.endsWith(n.remoteUrlId.toLowerCase())),
      );
      if (match) {
        void handleSelectNote(match.id);
      } else {
        showToast(`Note not found: ${target}`);
      }
    },
    [allNotesMeta, handleSelectNote, showToast],
  );

  const handleWorkspaceAdded = useCallback(
    async (ws: Workspace) => {
      const { scoped } = await refreshData({ kind: "all" }, "", sortBy);
      setScope({ kind: "all" });
      if (!activeNote && scoped.length > 0) {
        const full = await api.getNote(scoped[0].id);
        setActiveNote(full);
        setExternalReloadVersion((v) => v + 1);
      }
      showToast(`Connected ${ws.name}`);
    },
    [refreshData, sortBy, activeNote, showToast],
  );

  const handleDeleteWorkspace = useCallback(
    async (wsId: string) => {
      if (!window.confirm("Remove this workspace from OutNote? Files on disk/server are kept.")) {
        return;
      }
      await api.deleteWorkspace(wsId);
      const { scoped } = await refreshData({ kind: "all" }, "", sortBy);
      setScope({ kind: "all" });
      if (activeNote?.workspaceId === wsId) {
        if (scoped.length > 0) {
          const full = await api.getNote(scoped[0].id);
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
        } else {
          setActiveNote(null);
        }
      }
    },
    [refreshData, sortBy, activeNote?.workspaceId],
  );

  const handleReauthSso = useCallback(
    async (ws?: Workspace) => {
      const target = ws ?? activeWorkspace;
      if (!target?.baseUrl) return;
      try {
        await api.startOutlineSsoLogin(target.baseUrl, target.id);
        showToast("Complete sign-in in the browser window");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not open SSO window");
      }
    },
    [activeWorkspace, showToast],
  );

  const toggleSidebar = useCallback(() => {
    persistSettings({ ...settingsRef.current, showSidebar: !settingsRef.current.showSidebar });
  }, [persistSettings]);

  const toggleNoteList = useCallback(() => {
    persistSettings({ ...settingsRef.current, showNoteList: !settingsRef.current.showNoteList });
  }, [persistSettings]);

  const toggleFocusMode = useCallback(() => {
    const curr = settingsRef.current;
    const anyVisible = curr.showSidebar || curr.showNoteList;
    persistSettings({
      ...curr,
      showSidebar: !anyVisible,
      showNoteList: !anyVisible,
    });
  }, [persistSettings]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void handleCreateNote(null);
      } else if (mod && e.key === "1") {
        e.preventDefault();
        toggleSidebar();
      } else if (mod && e.key === "2") {
        e.preventDefault();
        toggleNoteList();
      } else if (mod && e.key === "\\") {
        e.preventDefault();
        toggleFocusMode();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSync(undefined, false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCreateNote, toggleSidebar, toggleNoteList, toggleFocusMode, handleSync]);

  const conflictCount = useMemo(
    () => allNotesMeta.filter((n) => n.hasConflict).length,
    [allNotesMeta],
  );
  const draftCount = useMemo(
    () => allNotesMeta.filter((n) => n.isDraft).length,
    [allNotesMeta],
  );
  const pinnedCount = useMemo(
    () => allNotesMeta.filter((n) => n.pinned).length,
    [allNotesMeta],
  );

  const scopeTitle = useMemo(() => {
    if (scope.kind === "all") return "All Notes";
    if (scope.kind === "pinned") return "Pinned";
    if (scope.kind === "drafts") return "Drafts";
    if (scope.kind === "conflicts") return "Conflicts";
    if (scope.kind === "tag") return `#${scope.tag}`;
    return allCollections.find((c) => c.id === scope.collectionId)?.name ?? "Collection";
  }, [scope, allCollections]);

  const authExpired = activeWorkspace ? authExpiredWsIds.has(activeWorkspace.id) : false;

  const syncDotColor = authExpired
    ? "#d9922b"
    : activeNote?.conflictRemoteMd
      ? "var(--accent)"
      : saveStatus === "dirty"
        ? "var(--text-faint)"
        : null;

  const openInBrowser =
    activeWorkspace?.kind === "outline" && activeWorkspace.baseUrl && activeNote
      ? () => {
          const base = activeWorkspace.baseUrl!.replace(/\/$/, "");
          const url = activeNote.remoteUrlId
            ? `${base}/doc/${activeNote.remoteUrlId}`
            : base;
          void openExternalUrl(url);
        }
      : null;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ border: "1px solid var(--border-subtle)" }}
    >
      <HeaderBar
        showSidebar={settings.showSidebar}
        showNoteList={settings.showNoteList}
        onToggleSidebar={toggleSidebar}
        onToggleNoteList={toggleNoteList}
        activeWorkspace={activeWorkspace}
        activeCollection={activeCollection}
        collections={allCollections}
        activeNote={activeNote}
        wordCount={wordCount}
        charCount={charCount}
        syncing={syncing}
        syncDotColor={syncDotColor}
        saveStatus={saveStatus}
        settings={settings}
        onUpdateSettings={persistSettings}
        onOpenSearch={() => setPaletteOpen(true)}
        onCreateNote={() => void handleCreateNote(null)}
        onCreateSubNote={() => void handleCreateNote(activeNote?.id ?? null)}
        onSync={() => void handleSync(undefined, false)}
        onTogglePin={() => void handleTogglePin()}
        onMoveNote={(cid) => void handleMoveNote(cid)}
        onCopyMarkdown={handleCopyMarkdown}
        onExportMarkdown={() => void handleExportMarkdown()}
        onOpenInBrowser={openInBrowser}
        onDeleteNote={() => void handleDeleteNote()}
        onOpenWorkspaces={() => setWorkspacesOpen(true)}
        onBreadcrumbClick={() => {
          if (activeWorkspace && activeCollection) {
            setScope({
              kind: "collection",
              workspaceId: activeWorkspace.id,
              collectionId: activeCollection.id,
            });
            if (!settings.showNoteList) {
              persistSettings({ ...settings, showNoteList: true });
            }
          }
        }}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          visible={settings.showSidebar}
          workspaces={workspaces}
          collections={allCollections}
          tags={tags}
          scope={scope}
          onSelectScope={setScope}
          onCreateCollection={handleCreateCollection}
          conflictCount={conflictCount}
          draftCount={draftCount}
          pinnedCount={pinnedCount}
          totalCount={allNotesMeta.length}
        />
        <NoteList
          visible={settings.showNoteList}
          scopeTitle={scopeTitle}
          groupHierarchy={scope.kind === "collection"}
          notes={visibleNotes}
          activeNoteId={activeNote?.id ?? null}
          onSelectNote={(id) => void handleSelectNote(id)}
          onCreateNote={() => void handleCreateNote(null)}
          filterQuery={filterQuery}
          onFilterQueryChange={setFilterQuery}
          sortBy={sortBy}
          onSortByChange={setSortBy}
        />
        <EditorPane
          workspace={activeWorkspace}
          note={activeNote}
          externalReloadVersion={externalReloadVersion}
          settings={settings}
          onSaveContent={handleSaveContent}
          onStatsChange={(w, c) => {
            setWordCount(w);
            setCharCount(c);
          }}
          onResolveConflict={(id, res) => void handleResolveConflict(id, res)}
          onReauthSso={() => void handleReauthSso()}
          authExpired={authExpired}
          onNavigateInternalLink={handleNavigateInternalLink}
          onSelectTag={(tag) => setScope({ kind: "tag", tag })}
        />
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        workspaces={workspaces}
        collections={allCollections}
        onSelectNote={(id) => void handleSelectNote(id)}
        onCreateNote={() => void handleCreateNote(null)}
        onToggleFocus={toggleFocusMode}
        onSync={() => void handleSync(undefined, false)}
        onOpenWorkspaces={() => setWorkspacesOpen(true)}
      />

      <AddWorkspaceModal
        open={workspacesOpen}
        onClose={() => setWorkspacesOpen(false)}
        workspaces={workspaces}
        onWorkspaceAdded={(ws) => void handleWorkspaceAdded(ws)}
        onDeleteWorkspace={(id) => void handleDeleteWorkspace(id)}
        onSyncWorkspace={(id) => void handleSync(id, false)}
        onReauthWorkspace={(ws) => void handleReauthSso(ws)}
      />

      {toast && (
        <div
          className="fixed bottom-5 right-5 z-50 rounded-xl px-3.5 py-2 text-[12.5px] font-medium"
          style={{
            background: "var(--text-primary)",
            color: "var(--bg-editor)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
