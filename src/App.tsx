import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddWorkspaceModal } from "./components/AddWorkspaceModal";
import { CommandPalette } from "./components/CommandPalette";
import { EditorPane } from "./components/EditorPane";
import { NoteList } from "./components/NoteList";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { api, listenSsoReady } from "./lib/api";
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
};

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [allNotesMeta, setAllNotesMeta] = useState<NoteSummary[]>([]);
  const [visibleNotes, setVisibleNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [scope, setScope] = useState<ActiveScope>({ kind: "all" });
  const [filterQuery, setFilterQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "title" | "created">("updated");

  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [externalReloadVersion, setExternalReloadVersion] = useState(0);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "dirty" | "synced">("saved");
  const [syncing, setSyncing] = useState(false);
  const [authExpiredWsIds, setAuthExpiredWsIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);

  const [focusMode, setFocusMode] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [addWsOpen, setAddWsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const localSaveTimerRef = useRef<number | null>(null);
  const bgSyncTimerRef = useRef<number | null>(null);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Apply theme to root document
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

  const refreshWorkspaceData = useCallback(
    async (wsId: string, nextScope: ActiveScope, query: string, sort: "updated" | "title" | "created") => {
      const [cols, allMeta, tagList, scopedNotes] = await Promise.all([
        api.listCollections(wsId),
        api.listNotes({ workspaceId: wsId, sortBy: sort }),
        api.listTags(wsId),
        api.listNotes({
          workspaceId: wsId,
          collectionId: nextScope.kind === "collection" ? nextScope.collectionId : null,
          tag: nextScope.kind === "tag" ? nextScope.tag : null,
          pinnedOnly: nextScope.kind === "pinned",
          draftsOnly: nextScope.kind === "drafts",
          conflictsOnly: nextScope.kind === "conflicts",
          query: query.trim() || null,
          sortBy: sort,
        }),
      ]);
      setCollections(cols);
      setAllNotesMeta(allMeta);
      setTags(tagList);
      setVisibleNotes(scopedNotes);
      return scopedNotes;
    },
    [],
  );

  // Initial load
  useEffect(() => {
    void (async () => {
      const [s, wsList] = await Promise.all([api.getSettings(), api.listWorkspaces()]);
      setSettings(s);
      setWorkspaces(wsList);
      if (wsList.length > 0) {
        const first = wsList[0].id;
        setActiveWorkspaceId(first);
        const notes = await refreshWorkspaceData(first, { kind: "all" }, "", "updated");
        if (notes.length > 0) {
          const full = await api.getNote(notes[0].id);
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
        }
      } else {
        setAddWsOpen(true);
      }
    })();
  }, [refreshWorkspaceData]);

  // Reload list when workspace/scope/filter/sort changes
  useEffect(() => {
    if (!activeWorkspaceId) return;
    void refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
  }, [activeWorkspaceId, scope, filterQuery, sortBy, refreshWorkspaceData]);

  const handleSync = useCallback(
    async (silent = false) => {
      if (!activeWorkspaceId || syncing) return;
      setSyncing(true);
      try {
        const res = await api.syncWorkspace(activeWorkspaceId);
        if (res.authExpired) {
          setAuthExpiredWsIds((prev) => new Set(prev).add(activeWorkspaceId));
          if (!silent) showToast("Session expired — please sign in again.");
          return;
        }
        setAuthExpiredWsIds((prev) => {
          const next = new Set(prev);
          next.delete(activeWorkspaceId);
          return next;
        });
        await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
        if (activeNote) {
          const refreshed = await api.getNote(activeNote.id).catch(() => null);
          if (refreshed) {
            setActiveNote(refreshed);
            if (!refreshed.localDirty) {
              setSaveStatus("synced");
            }
            if (res.notesPulled > 0 || res.conflicts > 0) {
              setExternalReloadVersion((v) => v + 1);
            }
          }
        }
        if (!silent) {
          if (res.conflicts > 0) {
            showToast(`Synced with ${res.conflicts} conflict${res.conflicts > 1 ? "s" : ""} to review.`);
          } else {
            showToast(res.message || `Synced (${res.notesPulled} pulled, ${res.notesPushed} pushed).`);
          }
        }
      } catch (err) {
        if (!silent) showToast(err instanceof Error ? err.message : "Sync failed");
      } finally {
        setSyncing(false);
      }
    },
    [activeWorkspaceId, syncing, refreshWorkspaceData, scope, filterQuery, sortBy, activeNote, showToast],
  );

  // Listen for SSO re-authentication completing for an existing workspace
  useEffect(() => {
    let unlisten = () => {};
    listenSsoReady((payload) => {
      if (payload.workspaceId) {
        setAuthExpiredWsIds((prev) => {
          const next = new Set(prev);
          next.delete(payload.workspaceId!);
          return next;
        });
        showToast(`Signed back in to ${payload.teamName}.`);
        if (payload.workspaceId === activeWorkspaceId) {
          void handleSync(true);
        }
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten();
  }, [activeWorkspaceId, handleSync, showToast]);

  const handleSelectNote = useCallback(async (noteId: string) => {
    const full = await api.getNote(noteId);
    setActiveNote(full);
    setExternalReloadVersion((v) => v + 1);
    setSaveStatus(full.localDirty ? "dirty" : "saved");
  }, []);

  const handleSelectWorkspace = useCallback(
    async (wsId: string) => {
      setActiveWorkspaceId(wsId);
      setScope({ kind: "all" });
      setFilterQuery("");
      const notes = await refreshWorkspaceData(wsId, { kind: "all" }, "", sortBy);
      if (notes.length > 0) {
        const full = await api.getNote(notes[0].id);
        setActiveNote(full);
        setExternalReloadVersion((v) => v + 1);
      } else {
        setActiveNote(null);
      }
    },
    [refreshWorkspaceData, sortBy],
  );

  const handleCreateNote = useCallback(async () => {
    if (!activeWorkspaceId) {
      setAddWsOpen(true);
      return;
    }
    const collectionId =
      scope.kind === "collection"
        ? scope.collectionId
        : collections[0]?.id ?? null;
    const seedMd = scope.kind === "tag" ? `#${scope.tag}\n\n` : "";
    const created = await api.createNote(
      activeWorkspaceId,
      collectionId,
      "Untitled",
      seedMd,
      scope.kind === "drafts",
    );
    await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
    setActiveNote(created);
    setExternalReloadVersion((v) => v + 1);
    setSaveStatus("dirty");
  }, [activeWorkspaceId, scope, collections, refreshWorkspaceData, filterQuery, sortBy]);

  const handleSaveContent = useCallback(
    (noteId: string, title: string, contentMd: string) => {
      setSaveStatus("saving");
      if (localSaveTimerRef.current) window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = window.setTimeout(() => {
        void (async () => {
          const updated = await api.updateNote(noteId, title, contentMd);
          setActiveNote((curr) => (curr?.id === noteId ? updated : curr));
          setSaveStatus("dirty");
          if (activeWorkspaceId) {
            await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
          }
          if (settings.autoSync && activeWorkspace?.kind === "outline") {
            if (bgSyncTimerRef.current) window.clearTimeout(bgSyncTimerRef.current);
            bgSyncTimerRef.current = window.setTimeout(() => {
              void handleSync(true);
            }, 3000);
          }
        })();
      }, 350);
    },
    [activeWorkspaceId, scope, filterQuery, sortBy, refreshWorkspaceData, settings.autoSync, activeWorkspace?.kind, handleSync],
  );

  const handleTogglePin = useCallback(
    async (noteId: string, pinned: boolean) => {
      const updated = await api.setNotePinned(noteId, pinned);
      setActiveNote((curr) => (curr?.id === noteId ? updated : curr));
      if (activeWorkspaceId) {
        await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
      }
    },
    [activeWorkspaceId, scope, filterQuery, sortBy, refreshWorkspaceData],
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      await api.deleteNote(noteId);
      if (activeWorkspaceId) {
        const remaining = await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
        if (activeNote?.id === noteId) {
          if (remaining.length > 0) {
            const full = await api.getNote(remaining[0].id);
            setActiveNote(full);
            setExternalReloadVersion((v) => v + 1);
          } else {
            setActiveNote(null);
          }
        }
      }
      showToast("Note deleted");
    },
    [activeWorkspaceId, scope, filterQuery, sortBy, refreshWorkspaceData, activeNote?.id, showToast],
  );

  const handleResolveConflict = useCallback(
    async (noteId: string, resolution: ConflictResolution) => {
      try {
        const resolved = await api.resolveConflict(noteId, resolution);
        setActiveNote(resolved);
        setExternalReloadVersion((v) => v + 1);
        setSaveStatus("synced");
        if (activeWorkspaceId) {
          await refreshWorkspaceData(activeWorkspaceId, scope, filterQuery, sortBy);
        }
        showToast(
          resolution === "save_copy"
            ? "Saved your local copy as a draft and accepted remote."
            : resolution === "use_remote"
              ? "Replaced local version with remote."
              : "Overwrote remote with your version.",
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to resolve conflict");
      }
    },
    [activeWorkspaceId, scope, filterQuery, sortBy, refreshWorkspaceData, showToast],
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
        showToast(`Linked note not found locally: ${target}`);
      }
    },
    [allNotesMeta, handleSelectNote, showToast],
  );

  const handleWorkspaceAdded = useCallback(
    async (ws: Workspace) => {
      const list = await api.listWorkspaces();
      setWorkspaces(list);
      await handleSelectWorkspace(ws.id);
      showToast(`Connected ${ws.name}`);
    },
    [handleSelectWorkspace, showToast],
  );

  const handleDeleteWorkspace = useCallback(
    async (wsId: string) => {
      if (!window.confirm("Remove this workspace from OutNote? Remote/disk files are not deleted.")) {
        return;
      }
      await api.deleteWorkspace(wsId);
      const list = await api.listWorkspaces();
      setWorkspaces(list);
      if (list.length > 0) {
        await handleSelectWorkspace(list[0].id);
      } else {
        setActiveWorkspaceId(null);
        setActiveNote(null);
      }
    },
    [handleSelectWorkspace],
  );

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void api.saveSettings(next);
  }, []);

  const handleReauthSso = useCallback(async () => {
    if (!activeWorkspace?.baseUrl) return;
    try {
      await api.startOutlineSsoLogin(activeWorkspace.baseUrl, activeWorkspace.id);
      showToast("Complete sign-in in the browser window.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not open SSO window");
    }
  }, [activeWorkspace, showToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void handleCreateNote();
      } else if (mod && e.key === "\\") {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSync(false);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCreateNote, handleSync]);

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
    return collections.find((c) => c.id === scope.collectionId)?.name ?? "Collection";
  }, [scope, collections]);

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === activeNote?.collectionId) ?? null,
    [collections, activeNote?.collectionId],
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden">
      {!focusMode && (
        <>
          <Sidebar
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
            onSelectWorkspace={(id) => void handleSelectWorkspace(id)}
            onOpenAddWorkspace={() => setAddWsOpen(true)}
            onDeleteWorkspace={(id) => void handleDeleteWorkspace(id)}
            collections={collections}
            tags={tags}
            scope={scope}
            onSelectScope={setScope}
            conflictCount={conflictCount}
            draftCount={draftCount}
            pinnedCount={pinnedCount}
            totalCount={allNotesMeta.length}
            syncing={syncing}
            onSync={() => void handleSync(false)}
            onOpenSearch={() => setPaletteOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          <NoteList
            scopeTitle={scopeTitle}
            notes={visibleNotes}
            activeNoteId={activeNote?.id ?? null}
            onSelectNote={(id) => void handleSelectNote(id)}
            onCreateNote={() => void handleCreateNote()}
            filterQuery={filterQuery}
            onFilterQueryChange={setFilterQuery}
            sortBy={sortBy}
            onSortByChange={setSortBy}
          />
        </>
      )}

      <EditorPane
        workspace={activeWorkspace}
        collection={activeCollection}
        note={activeNote}
        externalReloadVersion={externalReloadVersion}
        settings={settings}
        focusMode={focusMode}
        onToggleFocus={() => setFocusMode((v) => !v)}
        onSaveContent={handleSaveContent}
        onTogglePin={(id, pinned) => void handleTogglePin(id, pinned)}
        onDeleteNote={(id) => void handleDeleteNote(id)}
        onResolveConflict={(id, res) => void handleResolveConflict(id, res)}
        onReauthSso={() => void handleReauthSso()}
        authExpired={activeWorkspaceId ? authExpiredWsIds.has(activeWorkspaceId) : false}
        onNavigateInternalLink={handleNavigateInternalLink}
        onSelectTag={(tag) => setScope({ kind: "tag", tag })}
        saveStatus={saveStatus}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        activeWorkspace={activeWorkspace}
        onSelectNote={(id) => void handleSelectNote(id)}
        onCreateNote={() => void handleCreateNote()}
        onToggleFocus={() => setFocusMode((v) => !v)}
        onSync={() => void handleSync(false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <AddWorkspaceModal
        open={addWsOpen}
        onClose={() => setAddWsOpen(false)}
        onWorkspaceAdded={(ws) => void handleWorkspaceAdded(ws)}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdate={handleUpdateSettings}
      />

      {toast && (
        <div
          className="fixed bottom-11 right-5 z-50 rounded-xl px-3.5 py-2 text-[12.5px] font-medium"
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
