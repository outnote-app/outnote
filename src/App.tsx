import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowUpCircle,
  Calendar,
  CalendarDays,
  Check,
  Clipboard,
  ClipboardCopy,
  Copy,
  CornerLeftUp,
  Download,
  ExternalLink,
  EyeOff,
  FilePlus2,
  FolderInput,
  History,
  Maximize2,
  Pencil,
  Pin,
  RefreshCw,
  Scissors,
  Search,
  Share2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AddWorkspaceModal } from "./components/AddWorkspaceModal";
import { ArchiveTrashModal } from "./components/ArchiveTrashModal";
import { CommandPalette } from "./components/CommandPalette";
import { CommentsDrawer } from "./components/CommentsDrawer";
import { ContextMenu, type ContextMenuState } from "./components/ContextMenu";
import { EditorPane } from "./components/EditorPane";
import { ExportModal } from "./components/ExportModal";
import { HeaderBar } from "./components/HeaderBar";
import { HistoryDrawer } from "./components/HistoryDrawer";
import { NoteList } from "./components/NoteList";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { QuickTaskModal } from "./components/QuickTaskModal";
import { ShareModal } from "./components/ShareModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { Sidebar } from "./components/Sidebar";
import { TaskSheet } from "./components/TaskSheet";
import { TasksSidebar } from "./components/TasksSidebar";
import { TemplatesModal } from "./components/TemplatesModal";
import { TodayDrawer } from "./components/TodayDrawer";
import {
  api,
  applyWebviewZoom,
  buildStickyProjectDefault,
  collectDescendantNoteIds,
  formatTodoistPillLabel,
  isTauri,
  listenOpenDailyNote,
  listenQuickCapture,
  listenSsoReady,
  openExternalUrl,
  pickSaveMarkdownPath,
  slugifyFilename,
} from "./lib/api";
import {
  useAutoSync,
  type AutoSyncNotifier,
  type SyncOutcomeResult,
} from "./lib/autoSync";
import {
  defaultExportPageSize,
  exportNoteAsHtml,
  exportNoteAsPdf,
  type ExportFormat,
  type ExportPageSize,
} from "./lib/noteExport";
import { isPersonalScheduleTask } from "./lib/taskFilters";
import {
  UPDATE_LAUNCH_DELAY_MS,
  UPDATE_TICK_MS,
  checkForAppUpdate,
  shouldCheckForUpdates,
  type AppUpdateHandle,
  type UpdateCheckTrigger,
  type UpdateState,
} from "./lib/updater";
import type {
  ActiveScope,
  AppMode,
  AppSettings,
  ArchivedAndDeletedDocs,
  Collection,
  ConflictResolution,
  Note,
  NoteSummary,
  OutlineCollaborator,
  OutlineComment,
  OutlineNotification,
  OutlineRevision,
  OutlineShare,
  OutlineTemplate,
  PromoteTaskOptions,
  TagCount,
  TaskAccount,
  TaskItem,
  TaskScope,
  TaskWorkspaceData,
  UpdateTaskPatch,
  Workspace,
  WorkspaceGroup,
  WorkspaceUser,
} from "./lib/types";
import { parseTaskQuickAdd } from "./lib/taskQuickAdd";
import type { DetectedNoteTask } from "./lib/noteTaskBridgeExtension";

const DEFAULT_SETTINGS: AppSettings = {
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
  collapsedTaskFolders: [],
  collapsedWorkspaces: [],
  tagsCollapsed: false,
  tagSortBy: "name",
  tagMinCount: 1,
  pinnedTags: [],
  hiddenTags: [],
  collapsedTaskSections: [],
};

const EMPTY_TASKS_DATA: TaskWorkspaceData = {
  accounts: [],
  folders: [],
  projects: [],
  sections: [],
  collaborators: [],
  filters: [],
  tasks: [],
  noteTasks: [],
};

function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function scopesEqual(
  a: ActiveScope | null | undefined,
  b: ActiveScope | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === "collection" && b.kind === "collection") {
    return a.workspaceId === b.workspaceId && a.collectionId === b.collectionId;
  }
  if (a.kind === "tag" && b.kind === "tag") {
    return a.tag === b.tag;
  }
  return true;
}

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [allCollections, setAllCollections] = useState<Collection[]>([]);
  const [allNotesMeta, setAllNotesMeta] = useState<NoteSummary[]>([]);
  const [visibleNotes, setVisibleNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [workspaceUsers, setWorkspaceUsers] = useState<WorkspaceUser[]>([]);
  const [workspaceGroups, setWorkspaceGroups] = useState<WorkspaceGroup[]>([]);
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([]);

  // Outline Wave 2 state
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<OutlineComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);

  const [notifications, setNotifications] = useState<OutlineNotification[]>([]);
  const [unseenNotifications, setUnseenNotifications] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<OutlineRevision[]>([]);
  const [selectedRevision, setSelectedRevision] = useState<OutlineRevision | null>(null);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [restoringRevision, setRestoringRevision] = useState(false);

  const [shareOpen, setShareOpen] = useState(false);
  const [docShare, setDocShare] = useState<OutlineShare | null>(null);
  const [docCollaborators, setDocCollaborators] = useState<OutlineCollaborator[]>([]);

  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templates, setTemplates] = useState<OutlineTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveData, setArchiveData] = useState<ArchivedAndDeletedDocs>({
    archived: [],
    deleted: [],
  });
  const [archiveLoading, setArchiveLoading] = useState(false);

  // Todoist & Tasks mode state (v1.3.0)
  const [appMode, setAppMode] = useState<AppMode>("notes");
  const [taskScope, setTaskScope] = useState<TaskScope>({ kind: "today" });
  const [tasksData, setTasksData] = useState<TaskWorkspaceData>(EMPTY_TASKS_DATA);
  const [tasksSyncing, setTasksSyncing] = useState(false);
  const [taskAuthExpired, setTaskAuthExpired] = useState(false);
  const [todayDrawerOpen, setTodayDrawerOpen] = useState(false);
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [promoteTaskTriggerVersion, setPromoteTaskTriggerVersion] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [scope, setScope] = useState<ActiveScope>({ kind: "all" });
  const [tagWorkspaceFilter, setTagWorkspaceFilter] = useState<string | null>(null);
  const [iconPickerTriggerVersion, setIconPickerTriggerVersion] = useState(0);
  const [filterQuery, setFilterQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "title" | "created">("updated");

  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [externalReloadVersion, setExternalReloadVersion] = useState(0);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "dirty" | "synced">("saved");
  const [syncing, setSyncing] = useState(false);
  const [authExpiredWsIds, setAuthExpiredWsIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<{
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastTaskUndoRef = useRef<(() => Promise<void>) | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [draggingNote, setDraggingNote] = useState<NoteSummary | null>(null);
  const [workspacesOpen, setWorkspacesOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [exportModalTarget, setExportModalTarget] = useState<{
    noteId: string;
    noteTitle: string;
    initialFormat: ExportFormat;
  } | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [supportsDirectPdf, setSupportsDirectPdf] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [updateState, setUpdateState] = useState<UpdateState>({ status: "idle" });

  const localSaveTimerRef = useRef<number | null>(null);
  const bgSyncTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ noteId: string; title: string; contentMd: string } | null>(null);
  const pendingUpdateRef = useRef<AppUpdateHandle | null>(null);
  const lastUpdateCheckAtRef = useRef(0);
  const updateStateRef = useRef<UpdateState>(updateState);
  updateStateRef.current = updateState;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const initializedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const syncingRef = useRef(false);
  const tasksSyncingRef = useRef(false);
  const taskAuthExpiredRef = useRef(false);
  taskAuthExpiredRef.current = taskAuthExpired;
  const lastUserEditAtRef = useRef(0);
  const autoSyncNotifierRef = useRef<AutoSyncNotifier | null>(null);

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

  const activeParentNote = useMemo(() => {
    if (!activeNote?.parentNoteId) return null;
    return allNotesMeta.find((n) => n.id === activeNote.parentNoteId) ?? null;
  }, [activeNote?.parentNoteId, allNotesMeta]);

  useEffect(() => {
    const clearDrag = () => setDraggingNote(null);
    window.addEventListener("dragend", clearDrag);
    return () => window.removeEventListener("dragend", clearDrag);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void api.supportsDirectPdfExport().then((ok) => {
      if (!cancelled) setSupportsDirectPdf(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const showToast = useCallback(
    (msg: string, action?: { label: string; onClick: () => void }) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({
        message: msg,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
      toastTimerRef.current = window.setTimeout(
        () => {
          setToast(null);
        },
        action ? 4200 : 2800,
      );
    },
    [],
  );

  const persistSettings = useCallback((next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
    void api.saveSettings(next);
  }, []);

  const handleSelectScope = useCallback(
    (nextScope: ActiveScope) => {
      setScope(nextScope);
      setTagWorkspaceFilter(null);
      const curr = settingsRef.current;
      const nextWorkspaceId =
        nextScope.kind === "collection"
          ? nextScope.workspaceId
          : curr.lastWorkspaceId;
      if (
        !scopesEqual(curr.lastScope, nextScope) ||
        curr.lastWorkspaceId !== nextWorkspaceId
      ) {
        persistSettings({
          ...curr,
          lastScope: nextScope,
          lastWorkspaceId: nextWorkspaceId,
        });
      }
    },
    [persistSettings],
  );

  const handleSortByChange = useCallback(
    (nextSort: "updated" | "title" | "created") => {
      setSortBy(nextSort);
      const curr = settingsRef.current;
      if (curr.sortBy !== nextSort) {
        persistSettings({ ...curr, sortBy: nextSort });
      }
    },
    [persistSettings],
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    void applyWebviewZoom(settings.zoomLevel || 1.0);
  }, [settings.zoomLevel]);

  const refreshData = useCallback(
    async (
      nextScope: ActiveScope,
      query: string,
      sort: "updated" | "title" | "created",
    ) => {
      const seq = ++refreshSeqRef.current;
      const wsList = await api.listWorkspaces().catch((err) => {
        showToast(err instanceof Error ? err.message : "Failed to load workspaces");
        return [] as Workspace[];
      });

      const cols = await api.listAllCollections().catch((err) => {
        showToast(err instanceof Error ? err.message : "Failed to load collections");
        return [] as Collection[];
      });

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
      if (seq === refreshSeqRef.current) {
        setWorkspaces(wsList);
        setAllCollections(cols);
        setAllNotesMeta(allMeta);
        setTags(tagList);
        setVisibleNotes(scoped);
      }
      return { wsList, cols, allMeta, tagList, scoped };
    },
    [showToast],
  );

  // Initial load — restores last scope, sort order, note, and pane layout cleanly
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rawSettings = await api.getSettings();
        const loadedSettings: AppSettings = { ...DEFAULT_SETTINGS, ...rawSettings };
        const restoredSort: "updated" | "title" | "created" =
          loadedSettings.sortBy === "title" || loadedSettings.sortBy === "created"
            ? loadedSettings.sortBy
            : "updated";

        const [wsList, cols, allMeta, tagList, loadedTasks] = await Promise.all([
          api.listWorkspaces().catch((err) => {
            showToast(err instanceof Error ? err.message : "Failed to load workspaces");
            return [] as Workspace[];
          }),
          api.listAllCollections().catch((err) => {
            showToast(err instanceof Error ? err.message : "Failed to load collections");
            return [] as Collection[];
          }),
          api.listNotes({ sortBy: restoredSort }).catch((err) => {
            showToast(err instanceof Error ? err.message : "Failed to load notes");
            return [] as NoteSummary[];
          }),
          api.listTags(null).catch(() => [] as TagCount[]),
          api.getTasksWorkspaceData().catch(() => EMPTY_TASKS_DATA),
        ]);
        if (cancelled) return;
        setTasksData(loadedTasks);
        const restoredMode: AppMode =
          loadedSettings.lastAppMode === "tasks" && loadedTasks.accounts.length > 0
            ? "tasks"
            : "notes";
        const restoredTaskScope: TaskScope = loadedSettings.lastTaskScope ?? { kind: "today" };
        setAppMode(restoredMode);
        setTaskScope(restoredTaskScope);
        setTodayDrawerOpen(
          Boolean(loadedSettings.showTodayDrawer && loadedTasks.accounts.length > 0),
        );

        const savedScope = loadedSettings.lastScope;
        let restoredScope: ActiveScope = { kind: "all" };
        if (savedScope) {
          if (savedScope.kind === "collection") {
            const exists = cols.some(
              (c) =>
                c.id === savedScope.collectionId &&
                c.workspaceId === savedScope.workspaceId,
            );
            if (exists) restoredScope = savedScope;
          } else if (savedScope.kind === "tag") {
            const exists = tagList.some(
              (t) =>
                t.tag === savedScope.tag || t.tag.startsWith(`${savedScope.tag}/`),
            );
            if (exists) restoredScope = savedScope;
          } else if (savedScope.kind === "conflicts") {
            if (allMeta.some((n) => n.hasConflict)) restoredScope = savedScope;
          } else if (savedScope.kind === "drafts") {
            if (allMeta.some((n) => n.isDraft)) restoredScope = savedScope;
          } else if (savedScope.kind === "all" || savedScope.kind === "pinned") {
            restoredScope = savedScope;
          }
        }

        const normalizedSettings: AppSettings = {
          ...loadedSettings,
          lastScope: restoredScope,
          sortBy: restoredSort,
        };
        settingsRef.current = normalizedSettings;
        setSettings(normalizedSettings);
        setScope(restoredScope);
        setSortBy(restoredSort);
        if (savedScope && !scopesEqual(savedScope, restoredScope)) {
          void api.saveSettings(normalizedSettings);
        }

        initializedRef.current = true;
        const { scoped } = await refreshData(restoredScope, "", restoredSort);
        if (cancelled) return;

        if (wsList.length === 0) {
          setWorkspacesOpen(true);
          return;
        }
        const initialId =
          loadedSettings.lastNoteId && scoped.some((n) => n.id === loadedSettings.lastNoteId)
            ? loadedSettings.lastNoteId
            : scoped[0]?.id ?? null;
        if (initialId) {
          const full = await api.getNote(initialId);
          if (cancelled) return;
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
          setSaveStatus(full.localDirty ? "dirty" : "saved");
        } else {
          setActiveNote(null);
        }
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : "Failed to initialize OutNote");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshData, showToast]);

  // Reload list when scope/filter/sort changes
  useEffect(() => {
    if (!initializedRef.current) return;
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
    async (targetWsId?: string, silent = false): Promise<SyncOutcomeResult> => {
      const wsId = targetWsId ?? activeWorkspace?.id;
      if (!wsId) return { ok: false };
      if (syncingRef.current) return { ok: true };
      syncingRef.current = true;
      setSyncing(true);
      try {
        const res = await api.syncWorkspace(wsId);
        if (res.authExpired) {
          setAuthExpiredWsIds((prev) => new Set(prev).add(wsId));
          if (!silent) showToast("Session expired — please sign in again.");
          autoSyncNotifierRef.current?.notifyOutlineSynced(wsId, false);
          return { ok: false, authExpired: true };
        }
        setAuthExpiredWsIds((prev) => {
          const next = new Set(prev);
          next.delete(wsId);
          return next;
        });
        await refreshData(scope, filterQuery, sortBy);
        if (
          activeNote &&
          activeNote.workspaceId === wsId &&
          pendingSaveRef.current?.noteId !== activeNote.id
        ) {
          const refreshed = await api.getNote(activeNote.id).catch(() => null);
          if (refreshed && pendingSaveRef.current?.noteId !== activeNote.id) {
            const contentChanged =
              refreshed.contentMd !== activeNote.contentMd ||
              refreshed.title !== activeNote.title ||
              refreshed.conflictRemoteMd !== activeNote.conflictRemoteMd;
            setActiveNote(refreshed);
            if (!refreshed.localDirty) setSaveStatus("synced");
            if (contentChanged) {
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
        autoSyncNotifierRef.current?.notifyOutlineSynced(wsId, true);
        return { ok: true };
      } catch (err) {
        if (!silent) showToast(err instanceof Error ? err.message : "Sync failed");
        autoSyncNotifierRef.current?.notifyOutlineSynced(wsId, false);
        return { ok: false };
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [activeWorkspace?.id, refreshData, scope, filterQuery, sortBy, activeNote, showToast],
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
      const parentNote = parentNoteId
        ? allNotesMeta.find((n) => n.id === parentNoteId) ??
          (activeNote?.id === parentNoteId ? activeNote : null)
        : null;
      const wsId = parentNote
        ? parentNote.workspaceId
        : scope.kind === "collection"
          ? scope.workspaceId
          : activeWorkspace?.id ?? workspaces[0].id;
      const collectionId = parentNote
        ? parentNote.collectionId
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
      persistSettings({
        ...settingsRef.current,
        lastNoteId: created.id,
        lastWorkspaceId: created.workspaceId,
      });
    },
    [workspaces, allNotesMeta, activeNote, scope, activeWorkspace?.id, allCollections, refreshData, filterQuery, sortBy, persistSettings],
  );

  const handleSaveContent = useCallback(
    (noteId: string, title: string, contentMd: string) => {
      lastUserEditAtRef.current = Date.now();
      pendingSaveRef.current = { noteId, title, contentMd };
      setSaveStatus("saving");
      if (localSaveTimerRef.current) window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = window.setTimeout(() => {
        localSaveTimerRef.current = null;
        void (async () => {
          const pending = pendingSaveRef.current;
          pendingSaveRef.current = null;
          if (!pending) return;
          try {
            const updated = await api.updateNote(pending.noteId, pending.title, pending.contentMd);
            setActiveNote((curr) => (curr?.id === pending.noteId ? updated : curr));
            setSaveStatus("dirty");
            await refreshData(scope, filterQuery, sortBy);
            const ws = workspaces.find((w) => w.id === updated.workspaceId);
            if (settingsRef.current.autoSync && ws?.kind === "outline") {
              if (bgSyncTimerRef.current) window.clearTimeout(bgSyncTimerRef.current);
              bgSyncTimerRef.current = window.setTimeout(() => {
                bgSyncTimerRef.current = null;
                void handleSync(ws.id, true);
              }, 3000);
            }
          } catch {
            // Note may have been deleted or test state reset before debounced save fired.
          }
        })();
      }, 320);
    },
    [refreshData, scope, filterQuery, sortBy, workspaces, handleSync],
  );

  useEffect(() => {
    return () => {
      if (localSaveTimerRef.current) {
        window.clearTimeout(localSaveTimerRef.current);
        localSaveTimerRef.current = null;
      }
      if (bgSyncTimerRef.current) {
        window.clearTimeout(bgSyncTimerRef.current);
        bgSyncTimerRef.current = null;
      }
    };
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (localSaveTimerRef.current) {
      window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    try {
      await api.updateNote(pending.noteId, pending.title, pending.contentMd);
    } catch {
      // Best-effort flush before restart/duplicate
    }
  }, []);

  const handleDuplicateNote = useCallback(
    async (targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      try {
        if (activeNote?.id === id) {
          await flushPendingSave();
        }
        const orig = activeNote?.id === id ? activeNote : await api.getNote(id);
        const copy = await api.createNote(
          orig.workspaceId,
          orig.collectionId,
          `${orig.title || "Untitled"} Copy`,
          orig.contentMd,
          orig.isDraft,
          orig.parentNoteId,
        );
        await refreshData(scope, filterQuery, sortBy);
        setActiveNote(copy);
        setExternalReloadVersion((v) => v + 1);
        setSaveStatus("dirty");
        persistSettings({
          ...settingsRef.current,
          lastNoteId: copy.id,
          lastWorkspaceId: copy.workspaceId,
        });
        showToast("Note duplicated");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not duplicate note");
      }
    },
    [activeNote, flushPendingSave, refreshData, scope, filterQuery, sortBy, persistSettings, showToast],
  );

  const handleCheckForUpdates = useCallback(
    async (silent: boolean) => {
      const currentStatus = updateStateRef.current.status;
      if (
        currentStatus === "checking" ||
        currentStatus === "downloading" ||
        currentStatus === "installing" ||
        (silent && currentStatus === "available")
      ) {
        return;
      }
      if (!isTauri) {
        if (!silent) showToast("Auto-updates are available in the desktop app");
        return;
      }
      lastUpdateCheckAtRef.current = Date.now();
      setUpdateState({ status: "checking" });
      try {
        const handle = await checkForAppUpdate();
        if (handle) {
          if (pendingUpdateRef.current) {
            await pendingUpdateRef.current.close().catch(() => {});
          }
          pendingUpdateRef.current = handle;
          setUpdateState({
            status: "available",
            version: handle.version,
            body: handle.body,
          });
          if (!silent) showToast(`OutNote v${handle.version} is ready to install`);
        } else {
          setUpdateState({ status: "up-to-date" });
          if (!silent) showToast("You're on the latest version");
        }
      } catch (err) {
        if (silent) {
          setUpdateState({ status: "idle" });
        } else {
          const message = err instanceof Error ? err.message : "Could not check for updates";
          setUpdateState({ status: "error", message });
          showToast(message);
        }
      }
    },
    [showToast],
  );

  const handleInstallUpdate = useCallback(async () => {
    const handle = pendingUpdateRef.current;
    if (!handle) return;
    await flushPendingSave();
    setUpdateState({ status: "downloading", version: handle.version, progress: null });
    try {
      await handle.install(
        (progress) => {
          setUpdateState({ status: "downloading", version: handle.version, progress });
        },
        () => {
          setUpdateState({ status: "installing", version: handle.version });
        },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Update failed — please try again";
      setUpdateState({ status: "available", version: handle.version, body: handle.body });
      showToast(message);
    }
  }, [flushPendingSave, showToast]);

  // Silent background update checks: launch (4s), focus/wake/online (30m cooldown), hourly poll
  useEffect(() => {
    if (!isTauri) return;
    const maybeCheck = (trigger: UpdateCheckTrigger) => {
      const ok = shouldCheckForUpdates(trigger, Date.now(), lastUpdateCheckAtRef.current, {
        status: updateStateRef.current.status,
        isHidden: document.hidden,
        isOffline: typeof navigator !== "undefined" && navigator.onLine === false,
      });
      if (ok) void handleCheckForUpdates(true);
    };

    const startupTimer = window.setTimeout(() => {
      maybeCheck("launch");
    }, UPDATE_LAUNCH_DELAY_MS);
    const interval = window.setInterval(() => {
      maybeCheck("poll");
    }, UPDATE_TICK_MS);
    const onFocus = () => maybeCheck("focus");
    const onVisibility = () => {
      if (!document.hidden) maybeCheck("focus");
    };
    const onOnline = () => maybeCheck("online");

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      void pendingUpdateRef.current?.close().catch(() => {});
    };
  }, [handleCheckForUpdates]);

  const setZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(0.7, Math.min(1.6, Number(nextZoom.toFixed(2))));
      persistSettings({ ...settingsRef.current, zoomLevel: clamped });
      showToast(`Zoom ${Math.round(clamped * 100)}%`);
    },
    [persistSettings, showToast],
  );

  const handleTogglePin = useCallback(async () => {
    if (!activeNote) return;
    const updated = await api.setNotePinned(activeNote.id, !activeNote.pinned);
    setActiveNote(updated);
    await refreshData(scope, filterQuery, sortBy);
  }, [activeNote, refreshData, scope, filterQuery, sortBy]);

  const handleSetNoteIcon = useCallback(
    async (noteId: string, icon: string | null) => {
      try {
        const updated = await api.setNoteIcon(noteId, icon);
        setActiveNote((curr) => (curr?.id === noteId ? updated : curr));
        await refreshData(scope, filterQuery, sortBy);
        showToast(icon ? `Icon set to ${icon}` : "Icon removed");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update note icon");
      }
    },
    [refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleRenameTag = useCallback(
    async (oldTag: string, newTag: string) => {
      try {
        const cleanOld = oldTag.replace(/^#+/, "").toLowerCase();
        const cleanNew = newTag.replace(/^#+/, "").replace(/^\/+|\/+$/g, "").toLowerCase();
        const count = await api.renameTag(cleanOld, cleanNew);
        const mapTag = (t: string): string => {
          const lower = t.toLowerCase();
          if (lower === cleanOld) return cleanNew;
          if (lower.startsWith(`${cleanOld}/`)) {
            return `${cleanNew}/${lower.slice(cleanOld.length + 1)}`;
          }
          return lower;
        };
        const currSettings = settingsRef.current;
        const nextPinned = Array.from(new Set((currSettings.pinnedTags ?? []).map(mapTag)));
        const nextHidden = Array.from(new Set((currSettings.hiddenTags ?? []).map(mapTag)));
        const pinnedChanged =
          nextPinned.join(",") !== (currSettings.pinnedTags ?? []).join(",");
        const hiddenChanged =
          nextHidden.join(",") !== (currSettings.hiddenTags ?? []).join(",");
        if (pinnedChanged || hiddenChanged) {
          persistSettings({
            ...currSettings,
            pinnedTags: nextPinned,
            hiddenTags: nextHidden,
          });
        }
        let nextScope = scope;
        if (scope.kind === "tag") {
          const mapped = mapTag(scope.tag);
          if (mapped !== scope.tag) {
            nextScope = { kind: "tag", tag: mapped };
          }
        }
        if (nextScope !== scope) {
          handleSelectScope(nextScope);
        }
        await refreshData(nextScope, filterQuery, sortBy);
        if (activeNote) {
          const refreshed = await api.getNote(activeNote.id).catch(() => null);
          if (refreshed) {
            setActiveNote(refreshed);
            setExternalReloadVersion((v) => v + 1);
          }
        }
        showToast(
          count > 0
            ? `Unified #${cleanOld} → #${cleanNew} (${count} note${count === 1 ? "" : "s"})`
            : `No notes updated for #${cleanOld}`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not rename tag");
      }
    },
    [scope, handleSelectScope, refreshData, filterQuery, sortBy, activeNote, persistSettings, showToast],
  );

  // Load cached Outline directory (users/groups) when switching workspaces or after sync
  useEffect(() => {
    const wsId = activeWorkspace?.id;
    if (!wsId || activeWorkspace.kind !== "outline") {
      setWorkspaceUsers([]);
      setWorkspaceGroups([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      api.listWorkspaceUsers(wsId).catch(() => [] as WorkspaceUser[]),
      api.listWorkspaceGroups(wsId).catch(() => [] as WorkspaceGroup[]),
    ]).then(([users, groups]) => {
      if (cancelled) return;
      setWorkspaceUsers(users);
      setWorkspaceGroups(groups);
    });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace?.id, activeWorkspace?.kind, activeWorkspace?.lastSyncedAt]);

  // Load backlinks for the active note
  useEffect(() => {
    const noteId = activeNote?.id;
    if (!noteId) {
      setBacklinks([]);
      return;
    }
    let cancelled = false;
    void api
      .listBacklinks(noteId)
      .then((list) => {
        if (!cancelled) setBacklinks(list);
      })
      .catch(() => {
        if (!cancelled) setBacklinks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeNote?.id, allNotesMeta]);

  // Outline Wave 2: load notifications when active workspace is Outline
  const isOutlineWorkspace = activeWorkspace?.kind === "outline";
  const loadNotifications = useCallback(async (wsId: string) => {
    setNotificationsLoading(true);
    try {
      const page = await api.listNotifications(wsId);
      setNotifications(page.notifications);
      setUnseenNotifications(page.unseen);
    } catch {
      // Best-effort polling
    } finally {
      setNotificationsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.kind !== "outline") {
      setNotifications([]);
      setUnseenNotifications(0);
      setCommentsOpen(false);
      setHistoryOpen(false);
      return;
    }
    void loadNotifications(activeWorkspace.id);
  }, [activeWorkspace?.id, activeWorkspace?.kind, activeWorkspace?.lastSyncedAt, loadNotifications]);

  // Load comments when switching notes in an Outline workspace
  const loadComments = useCallback(async (noteId: string) => {
    setCommentsLoading(true);
    try {
      const list = await api.listComments(noteId);
      setComments(list);
    } catch {
      setComments([]);
    } finally {
      setCommentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeNote || !isOutlineWorkspace) {
      setComments([]);
      return;
    }
    void loadComments(activeNote.id);
  }, [activeNote?.id, isOutlineWorkspace, loadComments]);

  const handleToggleComments = useCallback(() => {
    setCommentsOpen((prev) => {
      const next = !prev;
      if (next) {
        setHistoryOpen(false);
        setTodayDrawerOpen(false);
      }
      return next;
    });
  }, []);

  const handleCreateComment = useCallback(
    async (text: string, parentCommentId: string | null) => {
      if (!activeNote) return;
      try {
        await api.createComment(activeNote.id, text, parentCommentId);
        await loadComments(activeNote.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not post comment");
      }
    },
    [activeNote, loadComments, showToast],
  );

  const handleResolveComment = useCallback(
    async (commentId: string, resolved: boolean) => {
      if (!activeNote) return;
      try {
        await api.resolveComment(activeNote.id, commentId, resolved);
        await loadComments(activeNote.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update thread");
      }
    },
    [activeNote, loadComments, showToast],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      if (!activeNote) return;
      try {
        await api.deleteComment(activeNote.id, commentId);
        await loadComments(activeNote.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not delete comment");
      }
    },
    [activeNote, loadComments, showToast],
  );

  const handleToggleCommentReaction = useCallback(
    async (commentId: string, emoji: string, add: boolean) => {
      if (!activeNote) return;
      try {
        await api.toggleCommentReaction(activeNote.id, commentId, emoji, add);
        await loadComments(activeNote.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not react");
      }
    },
    [activeNote, loadComments, showToast],
  );

  const handleMarkAllNotificationsRead = useCallback(() => {
    if (!activeWorkspace) return;
    void api
      .markAllNotificationsViewed(activeWorkspace.id)
      .then(() => {
        setNotifications((prev) =>
          prev.map((n) => ({ ...n, viewedAt: n.viewedAt ?? new Date().toISOString() })),
        );
        setUnseenNotifications(0);
      })
      .catch(() => {});
  }, [activeWorkspace]);

  const handleSelectNotification = useCallback(
    (n: OutlineNotification) => {
      if (activeWorkspace && !n.viewedAt) {
        void api.markNotificationViewed(activeWorkspace.id, n.id).then(() => {
          setNotifications((prev) =>
            prev.map((x) =>
              x.id === n.id ? { ...x, viewedAt: new Date().toISOString() } : x,
            ),
          );
          setUnseenNotifications((u) => Math.max(0, u - 1));
        });
      }
      if (n.documentId) {
        const match = allNotesMeta.find(
          (note) =>
            note.remoteId === n.documentId ||
            note.id === n.documentId ||
            note.title === n.documentTitle,
        );
        if (match) {
          void handleSelectNote(match.id);
        } else {
          showToast("Sync workspace to open this note");
        }
      }
    },
    [activeWorkspace, allNotesMeta, handleSelectNote, showToast],
  );

  const handleOpenHistory = useCallback(
    async (targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      const targetMeta =
        activeNote?.id === id ? activeNote : allNotesMeta.find((n) => n.id === id);
      const targetWs = targetMeta
        ? workspaces.find((w) => w.id === targetMeta.workspaceId)
        : activeWorkspace;
      if (targetWs?.kind !== "outline") return;
      if (activeNote?.id !== id) {
        try {
          const full = await api.getNote(id);
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
          persistSettings({
            ...settingsRef.current,
            lastNoteId: full.id,
            lastWorkspaceId: full.workspaceId,
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Could not load note");
          return;
        }
      }
      setCommentsOpen(false);
      setTodayDrawerOpen(false);
      setHistoryOpen(true);
      setSelectedRevision(null);
      setRevisionsLoading(true);
      try {
        const list = await api.listRevisions(id);
        setRevisions(list);
        if (list[0]) {
          const full = await api.getRevision(id, list[0].id).catch(() => list[0]);
          setSelectedRevision(full);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not load history");
        setRevisions([]);
      } finally {
        setRevisionsLoading(false);
      }
    },
    [activeNote, activeWorkspace, allNotesMeta, workspaces, persistSettings, showToast],
  );

  const handleSelectRevision = useCallback(
    async (rev: OutlineRevision) => {
      if (!activeNote) return;
      setSelectedRevision(rev);
      if (rev.text === null) {
        const full = await api.getRevision(activeNote.id, rev.id).catch(() => rev);
        setSelectedRevision(full);
      }
    },
    [activeNote],
  );

  const handleRestoreRevision = useCallback(
    async (revisionId: string) => {
      if (!activeNote) return;
      setRestoringRevision(true);
      try {
        const restored = await api.restoreRevision(activeNote.id, revisionId);
        setActiveNote(restored);
        setExternalReloadVersion((v) => v + 1);
        setSaveStatus("synced");
        setHistoryOpen(false);
        await refreshData(scope, filterQuery, sortBy);
        showToast("Version restored");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not restore version");
      } finally {
        setRestoringRevision(false);
      }
    },
    [activeNote, refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleOpenShare = useCallback(
    async (targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      const targetMeta =
        activeNote?.id === id ? activeNote : allNotesMeta.find((n) => n.id === id);
      const targetWs = targetMeta
        ? workspaces.find((w) => w.id === targetMeta.workspaceId)
        : activeWorkspace;
      if (targetWs?.kind !== "outline") return;
      if (activeNote?.id !== id) {
        try {
          const full = await api.getNote(id);
          setActiveNote(full);
          setExternalReloadVersion((v) => v + 1);
          persistSettings({
            ...settingsRef.current,
            lastNoteId: full.id,
            lastWorkspaceId: full.workspaceId,
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Could not load note");
          return;
        }
      }
      setShareOpen(true);
      try {
        const [share, collabs] = await Promise.all([
          api.getDocumentShare(id).catch(() => null),
          api.listDocumentCollaborators(id).catch(() => [] as OutlineCollaborator[]),
        ]);
        setDocShare(share);
        setDocCollaborators(collabs);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not load sharing");
      }
    },
    [activeNote, activeWorkspace, allNotesMeta, workspaces, persistSettings, showToast],
  );

  const handleTogglePublicShare = useCallback(
    async (published: boolean, includeChildren: boolean) => {
      if (!activeNote) return;
      try {
        const updated = await api.upsertDocumentShare(
          activeNote.id,
          published,
          includeChildren,
        );
        setDocShare(updated);
        showToast(published ? "Public link enabled" : "Public link disabled");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update share link");
      }
    },
    [activeNote, showToast],
  );

  const handleRevokeShare = useCallback(
    async (shareId: string) => {
      if (!activeNote) return;
      try {
        await api.revokeDocumentShare(activeNote.id, shareId);
        setDocShare(null);
        showToast("Public link revoked");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not revoke link");
      }
    },
    [activeNote, showToast],
  );

  const handleAddCollaborator = useCallback(
    async (kind: "user" | "group", targetId: string, permission: "read" | "read_write") => {
      if (!activeNote) return;
      try {
        await api.addDocumentCollaborator(activeNote.id, kind, targetId, permission);
        const collabs = await api.listDocumentCollaborators(activeNote.id);
        setDocCollaborators(collabs);
        showToast("Collaborator added");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not add collaborator");
      }
    },
    [activeNote, showToast],
  );

  const handleRemoveCollaborator = useCallback(
    async (kind: "user" | "group", targetId: string) => {
      if (!activeNote) return;
      try {
        await api.removeDocumentCollaborator(activeNote.id, kind, targetId);
        const collabs = await api.listDocumentCollaborators(activeNote.id);
        setDocCollaborators(collabs);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not remove collaborator");
      }
    },
    [activeNote, showToast],
  );

  const handleOpenTemplates = useCallback(async () => {
    if (!activeWorkspace || activeWorkspace.kind !== "outline") return;
    setTemplatesOpen(true);
    setTemplatesLoading(true);
    try {
      const list = await api.listTemplates(activeWorkspace.id);
      setTemplates(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not load templates");
      setTemplates([]);
    } finally {
      setTemplatesLoading(false);
    }
  }, [activeWorkspace, showToast]);

  const handleUseTemplate = useCallback(
    async (templateId: string) => {
      if (!activeWorkspace) return;
      try {
        const colId =
          scope.kind === "collection" && scope.workspaceId === activeWorkspace.id
            ? scope.collectionId
            : activeCollection?.id ?? null;
        const created = await api.createNoteFromTemplate(
          activeWorkspace.id,
          templateId,
          colId,
        );
        await refreshData(scope, filterQuery, sortBy);
        setActiveNote(created);
        setExternalReloadVersion((v) => v + 1);
        showToast(`Created from template`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create from template");
      }
    },
    [activeWorkspace, scope, activeCollection?.id, refreshData, filterQuery, sortBy, showToast],
  );

  const handleSaveAsTemplate = useCallback(async () => {
    if (!activeNote) return;
    try {
      const tpl = await api.templatizeNote(activeNote.id);
      showToast(`Saved template “${tpl.title}”`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save template");
    }
  }, [activeNote, showToast]);

  const handleArchiveNote = useCallback(
    async (targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      try {
        await api.archiveNote(id);
        const { scoped } = await refreshData(scope, filterQuery, sortBy);
        if (activeNote?.id === id) {
          if (scoped.length > 0) {
            const next = await api.getNote(scoped[0].id);
            setActiveNote(next);
            setExternalReloadVersion((v) => v + 1);
            persistSettings({
              ...settingsRef.current,
              lastNoteId: next.id,
              lastWorkspaceId: next.workspaceId,
            });
          } else {
            setActiveNote(null);
            persistSettings({
              ...settingsRef.current,
              lastNoteId: null,
            });
          }
        }
        showToast("Note archived");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not archive note");
      }
    },
    [activeNote?.id, refreshData, scope, filterQuery, sortBy, persistSettings, showToast],
  );

  const handleOpenArchive = useCallback(async () => {
    if (!activeWorkspace || activeWorkspace.kind !== "outline") return;
    setArchiveOpen(true);
    setArchiveLoading(true);
    try {
      const data = await api.listArchivedAndDeleted(activeWorkspace.id);
      setArchiveData(data);
    } catch {
      setArchiveData({ archived: [], deleted: [] });
    } finally {
      setArchiveLoading(false);
    }
  }, [activeWorkspace]);

  const handleRestoreArchived = useCallback(
    async (remoteId: string) => {
      if (!activeWorkspace) return;
      try {
        const restored = await api.restoreRemoteNote(activeWorkspace.id, remoteId);
        await refreshData(scope, filterQuery, sortBy);
        const data = await api.listArchivedAndDeleted(activeWorkspace.id);
        setArchiveData(data);
        setActiveNote(restored);
        setExternalReloadVersion((v) => v + 1);
        setArchiveOpen(false);
        showToast(`Restored “${restored.title}”`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not restore note");
      }
    },
    [activeWorkspace, refreshData, scope, filterQuery, sortBy, showToast],
  );

  const openCommentCount = useMemo(
    () => comments.filter((c) => !c.parentCommentId && !c.resolvedAt).length,
    [comments],
  );

  const handleTogglePublished = useCallback(
    async (targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      try {
        const target =
          activeNote?.id === id ? activeNote : await api.getNote(id);
        const nextPublished = target.isDraft;
        const targetColId =
          target.collectionId ??
          allCollections.find((c) => c.workspaceId === target.workspaceId)?.id ??
          null;
        const updated = await api.setNotePublished(
          target.id,
          nextPublished,
          nextPublished ? targetColId : null,
        );
        if (activeNote?.id === id) {
          setActiveNote(updated);
          setSaveStatus(updated.localDirty ? "dirty" : "synced");
        }
        await refreshData(scope, filterQuery, sortBy);
        const colName = allCollections.find((c) => c.id === updated.collectionId)?.name;
        showToast(
          nextPublished
            ? colName
              ? `Published to ${colName}`
              : "Draft published"
            : "Moved to Drafts",
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update publish status");
      }
    },
    [activeNote, allCollections, refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleMoveOrReparentNote = useCallback(
    async (
      noteId: string,
      collectionId: string,
      parentNoteId: string | null = null,
    ) => {
      const source =
        allNotesMeta.find((n) => n.id === noteId) ??
        (activeNote?.id === noteId ? activeNote : null);
      const targetCol = allCollections.find((c) => c.id === collectionId);

      if (source && targetCol && source.workspaceId !== targetCol.workspaceId) {
        showToast("Notes can only be moved between collections in the same workspace");
        return;
      }
      if (
        source &&
        source.collectionId === collectionId &&
        (source.parentNoteId ?? null) === parentNoteId
      ) {
        return;
      }

      const descendants = collectDescendantNoteIds(allNotesMeta, noteId);
      if (parentNoteId !== null) {
        if (parentNoteId === noteId || descendants.has(parentNoteId)) {
          showToast("Cannot nest a note inside itself");
          return;
        }
        const parentTarget = allNotesMeta.find((n) => n.id === parentNoteId);
        if (source && parentTarget && source.workspaceId !== parentTarget.workspaceId) {
          showToast("Notes can only be nested within the same workspace");
          return;
        }
      }

      const prevCollectionId = source?.collectionId ?? null;
      const prevParentNoteId = source?.parentNoteId ?? null;
      const collectionChanged = prevCollectionId !== collectionId;
      const descendantCount = descendants.size;

      try {
        const moved = await api.moveNote(noteId, collectionId, parentNoteId);
        if (activeNote?.id === moved.id) {
          setActiveNote(moved);
        } else if (activeNote && descendants.has(activeNote.id)) {
          const refreshedActive = await api.getNote(activeNote.id).catch(() => null);
          if (refreshedActive) setActiveNote(refreshedActive);
        }
        await refreshData(scope, filterQuery, sortBy);

        const colName = targetCol?.name;
        const parentTitle = parentNoteId
          ? allNotesMeta.find((n) => n.id === parentNoteId)?.title || "Untitled"
          : null;

        let message: string;
        if (parentTitle) {
          message =
            collectionChanged && colName
              ? `Nested under “${parentTitle}” in ${colName}`
              : `Nested under “${parentTitle}”`;
        } else if (!collectionChanged && prevParentNoteId) {
          message = "Moved to top level";
        } else if (colName && descendantCount > 0) {
          message = `Moved to ${colName} (with ${descendantCount} sub-note${descendantCount === 1 ? "" : "s"})`;
        } else {
          message = colName ? `Moved to ${colName}` : "Note moved";
        }

        const undoAction = prevCollectionId
          ? {
              label: "Undo",
              onClick: () => {
                void (async () => {
                  try {
                    const restored = await api.moveNote(
                      noteId,
                      prevCollectionId,
                      prevParentNoteId,
                    );
                    if (activeNote?.id === restored.id) {
                      setActiveNote(restored);
                    } else if (activeNote && descendants.has(activeNote.id)) {
                      const refreshedActive = await api.getNote(activeNote.id).catch(() => null);
                      if (refreshedActive) setActiveNote(refreshedActive);
                    }
                    await refreshData(scope, filterQuery, sortBy);
                    showToast("Move undone");
                  } catch (undoErr) {
                    showToast(
                      undoErr instanceof Error ? undoErr.message : "Could not undo move",
                    );
                  }
                })();
              },
            }
          : undefined;

        showToast(message, undoAction);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not move note");
      }
    },
    [allNotesMeta, allCollections, activeNote, refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleMoveNote = useCallback(
    async (collectionId: string, targetNoteId?: string) => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      await handleMoveOrReparentNote(id, collectionId, null);
    },
    [activeNote?.id, handleMoveOrReparentNote],
  );

  const handleCopyMarkdown = useCallback(() => {
    if (!activeNote) return;
    const md = activeNote.contentMd.trimStart().startsWith("# ")
      ? activeNote.contentMd
      : `# ${activeNote.title}\n\n${activeNote.contentMd}`;
    void navigator.clipboard?.writeText(md);
    showToast("Markdown copied");
  }, [activeNote, showToast]);

  const resolveNoteForExport = useCallback(
    async (targetNoteId?: string): Promise<Note | null> => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return null;
      const pending = pendingSaveRef.current;
      if (pending && pending.noteId === id) {
        if (localSaveTimerRef.current) {
          window.clearTimeout(localSaveTimerRef.current);
          localSaveTimerRef.current = null;
        }
        pendingSaveRef.current = null;
        try {
          const flushed = await api.updateNote(pending.noteId, pending.title, pending.contentMd);
          setActiveNote((curr) => (curr?.id === flushed.id ? flushed : curr));
          return flushed;
        } catch {
          const base = activeNote?.id === id ? activeNote : await api.getNote(id);
          return { ...base, title: pending.title, contentMd: pending.contentMd };
        }
      }
      if (activeNote?.id === id) return activeNote;
      return api.getNote(id);
    },
    [activeNote],
  );

  const handleExportMarkdown = useCallback(
    async (targetNoteId?: string) => {
      const note = await resolveNoteForExport(targetNoteId);
      if (!note) return;
      const suggested = slugifyFilename(note.title, "md");
      let dest: string | null = null;
      if (isTauri) {
        dest = await pickSaveMarkdownPath(suggested);
        if (!dest) return;
      }
      await api.exportNoteMarkdown(note.id, dest ?? suggested);
      showToast(`Exported ${suggested}`);
    },
    [resolveNoteForExport, showToast],
  );

  const handleExportHtml = useCallback(
    async (
      targetNoteId?: string,
      opts?: {
        theme?: AppSettings["theme"];
        includeHeader?: boolean;
        embedImages?: boolean;
      },
    ) => {
      const note = await resolveNoteForExport(targetNoteId);
      if (!note) return;
      const ws = workspaces.find((w) => w.id === note.workspaceId) ?? null;
      const col = allCollections.find((c) => c.id === note.collectionId) ?? null;
      const cur = settingsRef.current;
      try {
        const res = await exportNoteAsHtml(
          {
            note,
            workspace: ws,
            collectionName: col?.name ?? null,
          },
          {
            theme: opts?.theme ?? cur.theme,
            fontFamily: cur.fontFamily,
            fontSize: cur.fontSize,
            lineHeight: cur.lineHeight,
            includeHeader: opts?.includeHeader ?? true,
            embedImages: opts?.embedImages ?? true,
            expandToggles: false,
          },
        );
        if (!res.cancelled) {
          showToast(`Exported ${res.filename}`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not export HTML");
      }
    },
    [resolveNoteForExport, workspaces, allCollections, showToast],
  );

  const handleExportPdf = useCallback(
    async (
      targetNoteId?: string,
      opts?: {
        theme?: AppSettings["theme"];
        pageSize?: ExportPageSize;
        includeHeader?: boolean;
        forcePrintDialog?: boolean;
      },
    ) => {
      const note = await resolveNoteForExport(targetNoteId);
      if (!note) return;
      const ws = workspaces.find((w) => w.id === note.workspaceId) ?? null;
      const col = allCollections.find((c) => c.id === note.collectionId) ?? null;
      const cur = settingsRef.current;
      try {
        const res = await exportNoteAsPdf(
          {
            note,
            workspace: ws,
            collectionName: col?.name ?? null,
          },
          {
            theme: opts?.theme ?? "paper-light",
            fontFamily: cur.fontFamily,
            fontSize: cur.fontSize,
            lineHeight: cur.lineHeight,
            includeHeader: opts?.includeHeader ?? true,
            embedImages: true,
            expandToggles: true,
            pageSize: opts?.pageSize ?? defaultExportPageSize(),
          },
          { forcePrintDialog: opts?.forcePrintDialog },
        );
        if (!res.cancelled && res.mode === "file") {
          showToast(`Exported ${res.filename}`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not export PDF");
      }
    },
    [resolveNoteForExport, workspaces, allCollections, showToast],
  );

  const handleOpenExportModal = useCallback(
    (targetNoteId?: string, initialFormat: ExportFormat = "pdf") => {
      const id = targetNoteId ?? activeNote?.id;
      if (!id) return;
      const title =
        activeNote?.id === id
          ? activeNote.title
          : allNotesMeta.find((n) => n.id === id)?.title ?? "Untitled";
      setExportModalTarget({ noteId: id, noteTitle: title, initialFormat });
    },
    [activeNote, allNotesMeta],
  );

  const handleRunModalExport = useCallback(
    async (params: {
      format: ExportFormat;
      theme: AppSettings["theme"];
      pageSize: ExportPageSize;
      includeHeader: boolean;
      embedImages: boolean;
      forcePrintDialog?: boolean;
    }) => {
      if (!exportModalTarget) return;
      setExportBusy(true);
      try {
        if (params.format === "markdown") {
          await handleExportMarkdown(exportModalTarget.noteId);
        } else if (params.format === "html") {
          await handleExportHtml(exportModalTarget.noteId, {
            theme: params.theme,
            includeHeader: params.includeHeader,
            embedImages: params.embedImages,
          });
        } else {
          await handleExportPdf(exportModalTarget.noteId, {
            theme: params.theme,
            pageSize: params.pageSize,
            includeHeader: params.includeHeader,
            forcePrintDialog: params.forcePrintDialog,
          });
        }
        setExportModalTarget(null);
      } finally {
        setExportBusy(false);
      }
    },
    [exportModalTarget, handleExportMarkdown, handleExportHtml, handleExportPdf],
  );

  const openNoteInBrowser = useCallback(
    (target: Note | NoteSummary) => {
      const ws = workspaces.find((w) => w.id === target.workspaceId);
      if (ws?.kind !== "outline" || !ws.baseUrl) return;
      const base = ws.baseUrl.replace(/\/$/, "");
      const url = target.remoteUrlId ? `${base}/doc/${target.remoteUrlId}` : base;
      void openExternalUrl(url);
    },
    [workspaces],
  );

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
      persistSettings({
        ...settingsRef.current,
        lastNoteId: next.id,
        lastWorkspaceId: next.workspaceId,
      });
    } else {
      setActiveNote(null);
      persistSettings({
        ...settingsRef.current,
        lastNoteId: null,
      });
    }
    showToast("Note deleted");
  }, [activeNote, refreshData, scope, filterQuery, sortBy, persistSettings, showToast]);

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
        handleSelectScope({ kind: "collection", workspaceId, collectionId: col.id });
        showToast(`Created ${col.name}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create collection");
      }
    },
    [refreshData, scope, filterQuery, sortBy, handleSelectScope, showToast],
  );

  const handleNavigateInternalLink = useCallback(
    (target: string) => {
      const clean = target
        .replace(/^\[\[|\]\]$/g, "")
        .replace(/^\/doc\//, "")
        .split("#")[0]
        .toLowerCase();
      const match = allNotesMeta.find(
        (n) =>
          n.id.toLowerCase() === clean ||
          (n.remoteId && n.remoteId.toLowerCase() === clean) ||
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

  const handleSelectCollection = useCallback(
    (workspaceId: string, collectionIdOrRemote: string) => {
      const match = allCollections.find(
        (c) =>
          c.workspaceId === workspaceId &&
          (c.id === collectionIdOrRemote || c.remoteId === collectionIdOrRemote),
      );
      if (match) {
        handleSelectScope({
          kind: "collection",
          workspaceId,
          collectionId: match.id,
        });
      } else {
        showToast(`Collection not found: ${collectionIdOrRemote}`);
      }
    },
    [allCollections, handleSelectScope, showToast],
  );

  const handleWorkspaceAdded = useCallback(
    async (ws: Workspace) => {
      const { scoped } = await refreshData({ kind: "all" }, "", sortBy);
      handleSelectScope({ kind: "all" });
      if (!activeNote && scoped.length > 0) {
        const full = await api.getNote(scoped[0].id);
        setActiveNote(full);
        setExternalReloadVersion((v) => v + 1);
      }
      showToast(`Connected ${ws.name}`);
    },
    [refreshData, sortBy, handleSelectScope, activeNote, showToast],
  );

  const handleDeleteWorkspace = useCallback(
    async (wsId: string) => {
      if (!window.confirm("Remove this workspace from OutNote? Files on disk/server are kept.")) {
        return;
      }
      await api.deleteWorkspace(wsId);
      const { scoped } = await refreshData({ kind: "all" }, "", sortBy);
      handleSelectScope({ kind: "all" });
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
    [refreshData, sortBy, handleSelectScope, activeNote?.workspaceId],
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
    if (appMode === "tasks") {
      persistSettings({
        ...settingsRef.current,
        showTasksSidebar: !(settingsRef.current.showTasksSidebar ?? true),
      });
      return;
    }
    persistSettings({ ...settingsRef.current, showSidebar: !settingsRef.current.showSidebar });
  }, [appMode, persistSettings]);

  const toggleNoteList = useCallback(() => {
    if (appMode === "tasks") {
      setAppMode("notes");
      persistSettings({ ...settingsRef.current, lastAppMode: "notes", showNoteList: true });
      return;
    }
    persistSettings({ ...settingsRef.current, showNoteList: !settingsRef.current.showNoteList });
  }, [appMode, persistSettings]);

  // ── Todoist & Tasks handlers (v1.3.0) ─────────────────────────────────
  const refreshTasksData = useCallback(async () => {
    try {
      const data = await api.getTasksWorkspaceData();
      setTasksData(data);
      return data;
    } catch {
      return EMPTY_TASKS_DATA;
    }
  }, []);

  const hasTaskAccount = tasksData.accounts.length > 0;
  const activeTaskAccount: TaskAccount | null = tasksData.accounts[0] ?? null;
  const todayIsoStr = isoToday();
  const todayTaskCount = useMemo(
    () =>
      tasksData.tasks.filter(
        (t) =>
          !t.completed &&
          isPersonalScheduleTask(t, activeTaskAccount?.remoteUserId) &&
          t.dueDate &&
          t.dueDate.slice(0, 10) <= todayIsoStr,
      ).length,
    [tasksData.tasks, todayIsoStr, activeTaskAccount?.remoteUserId],
  );
  const noteTasksOpenCount = useMemo(
    () => tasksData.noteTasks.filter((nt) => !nt.checked).length,
    [tasksData.noteTasks],
  );

  const handleToggleTasksMode = useCallback(() => {
    if (!hasTaskAccount) {
      setWorkspacesOpen(true);
      return;
    }
    setAppMode((prev) => {
      const next: AppMode = prev === "tasks" ? "notes" : "tasks";
      persistSettings({ ...settingsRef.current, lastAppMode: next });
      if (next === "tasks") {
        void refreshTasksData();
      }
      return next;
    });
  }, [hasTaskAccount, persistSettings, refreshTasksData]);

  const handleSelectTaskScope = useCallback(
    (nextScope: TaskScope) => {
      setTaskScope(nextScope);
      persistSettings({ ...settingsRef.current, lastTaskScope: nextScope });
    },
    [persistSettings],
  );

  const handleToggleTaskFolder = useCallback(
    (folderId: string) => {
      const curr = settingsRef.current.collapsedTaskFolders ?? [];
      const next = curr.includes(folderId)
        ? curr.filter((id) => id !== folderId)
        : [...curr, folderId];
      persistSettings({ ...settingsRef.current, collapsedTaskFolders: next });
    },
    [persistSettings],
  );

  const handleToggleWorkspaceCollapsed = useCallback(
    (wsId: string) => {
      const curr = settingsRef.current.collapsedWorkspaces ?? [];
      const next = curr.includes(wsId)
        ? curr.filter((id) => id !== wsId)
        : [...curr, wsId];
      persistSettings({ ...settingsRef.current, collapsedWorkspaces: next });
    },
    [persistSettings],
  );

  const handleToggleTaskSection = useCallback(
    (sectionId: string) => {
      const curr = settingsRef.current.collapsedTaskSections ?? [];
      const next = curr.includes(sectionId)
        ? curr.filter((id) => id !== sectionId)
        : [...curr, sectionId];
      persistSettings({ ...settingsRef.current, collapsedTaskSections: next });
    },
    [persistSettings],
  );

  const handleToggleTagsCollapsed = useCallback(() => {
    persistSettings({
      ...settingsRef.current,
      tagsCollapsed: !settingsRef.current.tagsCollapsed,
    });
  }, [persistSettings]);

  const handleChangeTagSortBy = useCallback(
    (tagSortBy: "name" | "count") => {
      persistSettings({ ...settingsRef.current, tagSortBy });
    },
    [persistSettings],
  );

  const handleChangeTagMinCount = useCallback(
    (tagMinCount: number) => {
      persistSettings({ ...settingsRef.current, tagMinCount });
    },
    [persistSettings],
  );

  const handleTogglePinTag = useCallback(
    (rawTag: string) => {
      const tag = rawTag.replace(/^#+/, "").toLowerCase();
      const curr = (settingsRef.current.pinnedTags ?? []).map((t) => t.toLowerCase());
      const pinned = curr.includes(tag);
      const next = pinned ? curr.filter((t) => t !== tag) : [...curr, tag];
      persistSettings({ ...settingsRef.current, pinnedTags: next });
      showToast(pinned ? `Unpinned #${tag}` : `Pinned #${tag}`);
    },
    [persistSettings, showToast],
  );

  const handleHideTag = useCallback(
    (rawTag: string) => {
      const tag = rawTag.replace(/^#+/, "").toLowerCase();
      const currHidden = (settingsRef.current.hiddenTags ?? []).map((t) => t.toLowerCase());
      const nextHidden = currHidden.includes(tag) ? currHidden : [...currHidden, tag];
      const nextPinned = (settingsRef.current.pinnedTags ?? [])
        .map((t) => t.toLowerCase())
        .filter((t) => t !== tag && !t.startsWith(`${tag}/`));
      persistSettings({
        ...settingsRef.current,
        hiddenTags: nextHidden,
        pinnedTags: nextPinned,
      });
      if (scope.kind === "tag") {
        const activeLower = scope.tag.toLowerCase();
        if (activeLower === tag || activeLower.startsWith(`${tag}/`)) {
          handleSelectScope({ kind: "all" });
        }
      }
      showToast(`Hidden #${tag} from sidebar`);
    },
    [persistSettings, scope, handleSelectScope, showToast],
  );

  const handleUnhideTag = useCallback(
    (rawTag: string) => {
      const tag = rawTag.replace(/^#+/, "").toLowerCase();
      const nextHidden = (settingsRef.current.hiddenTags ?? []).filter(
        (t) => t.toLowerCase() !== tag,
      );
      persistSettings({ ...settingsRef.current, hiddenTags: nextHidden });
    },
    [persistSettings],
  );

  const handleRestoreAllHiddenTags = useCallback(() => {
    persistSettings({ ...settingsRef.current, hiddenTags: [] });
    showToast("Restored hidden tags");
  }, [persistSettings, showToast]);

  const handleTagContextMenu = useCallback(
    (e: React.MouseEvent, fullTag: string, startInlineRename: () => void) => {
      const normalized = fullTag.toLowerCase();
      const isPinned = (settingsRef.current.pinnedTags ?? []).some(
        (t) => t.toLowerCase() === normalized,
      );
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          {
            kind: "item",
            id: "tag-pin",
            label: isPinned ? "Unpin Tag" : "Pin Tag",
            icon: <Pin size={13.5} />,
            onSelect: () => handleTogglePinTag(normalized),
          },
          {
            kind: "item",
            id: "tag-rename",
            label: "Rename Tag…",
            icon: <Pencil size={13.5} />,
            onSelect: startInlineRename,
          },
          { kind: "divider", id: "div-tag-hide" },
          {
            kind: "item",
            id: "tag-hide",
            label: "Hide from Sidebar",
            icon: <EyeOff size={13.5} />,
            onSelect: () => handleHideTag(normalized),
          },
        ],
      });
    },
    [handleTogglePinTag, handleHideTag],
  );

  const handleToggleTodayDrawer = useCallback(() => {
    if (!hasTaskAccount) return;
    setTodayDrawerOpen((prev) => {
      const next = !prev;
      if (next) {
        setCommentsOpen(false);
        setHistoryOpen(false);
      }
      persistSettings({ ...settingsRef.current, showTodayDrawer: next });
      return next;
    });
  }, [hasTaskAccount, persistSettings]);

  const handleSyncTasks = useCallback(
    async (accountId?: string, silent = false): Promise<SyncOutcomeResult> => {
      const aid = accountId ?? activeTaskAccount?.id;
      if (!aid) return { ok: false };
      if (tasksSyncingRef.current) return { ok: true };
      tasksSyncingRef.current = true;
      setTasksSyncing(true);
      try {
        const res = await api.syncTaskAccount(aid);
        if (res.authExpired) {
          const wasExpired = taskAuthExpiredRef.current;
          setTaskAuthExpired(true);
          if (!silent || !wasExpired) {
            showToast("Todoist token expired — reconnect in Integrations");
          }
          autoSyncNotifierRef.current?.notifyTodoistSynced(aid, false);
          return { ok: false, authExpired: true };
        }
        setTaskAuthExpired(false);
        await refreshTasksData();
        if (res.notesUpdated > 0) {
          await refreshData(scope, filterQuery, sortBy);
          if (activeNote && pendingSaveRef.current?.noteId !== activeNote.id) {
            const refreshed = await api.getNote(activeNote.id).catch(() => null);
            if (refreshed && pendingSaveRef.current?.noteId !== activeNote.id) {
              const contentChanged =
                refreshed.contentMd !== activeNote.contentMd ||
                refreshed.title !== activeNote.title;
              setActiveNote(refreshed);
              if (contentChanged) {
                setExternalReloadVersion((v) => v + 1);
              }
            }
          }
        }
        if (!silent) {
          showToast(res.message || `Synced ${res.tasksSynced} tasks`);
        }
        autoSyncNotifierRef.current?.notifyTodoistSynced(aid, true);
        return { ok: true };
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : "Todoist sync failed");
        }
        autoSyncNotifierRef.current?.notifyTodoistSynced(aid, false);
        return { ok: false };
      } finally {
        tasksSyncingRef.current = false;
        setTasksSyncing(false);
      }
    },
    [activeTaskAccount?.id, refreshTasksData, refreshData, scope, filterQuery, sortBy, activeNote, showToast],
  );

  const isUserEditing = useCallback(
    () =>
      Boolean(pendingSaveRef.current || localSaveTimerRef.current) ||
      Date.now() - lastUserEditAtRef.current < 4_000,
    [],
  );

  const outlineWorkspaceIds = useMemo(
    () => workspaces.filter((w) => w.kind === "outline").map((w) => w.id),
    [workspaces],
  );

  const autoSyncNotifier = useAutoSync({
    enabled: isTauri && settings.autoSync,
    outlineWorkspaceIds,
    authExpiredWsIds,
    taskAccountId: activeTaskAccount?.id ?? null,
    taskAuthExpired,
    isUserEditing,
    syncOutlineWorkspace: (wsId) => handleSync(wsId, true),
    syncTodoistAccount: (aid) => handleSyncTasks(aid, true),
  });
  autoSyncNotifierRef.current = autoSyncNotifier;

  const handleManualSync = useCallback(() => {
    if (appMode === "tasks" && activeTaskAccount) {
      void handleSyncTasks(undefined, false);
      return;
    }
    void handleSync(undefined, false);
    if (activeTaskAccount) {
      void handleSyncTasks(undefined, true);
    }
  }, [appMode, activeTaskAccount, handleSync, handleSyncTasks]);

  const handleTodoistConnected = useCallback(
    async (account: TaskAccount) => {
      setTaskAuthExpired(false);
      await refreshTasksData();
      setAppMode("tasks");
      setTaskScope({ kind: "today" });
      persistSettings({
        ...settingsRef.current,
        lastAppMode: "tasks",
        lastTaskScope: { kind: "today" },
      });
      showToast(`Connected ${account.name}`);
    },
    [refreshTasksData, persistSettings, showToast],
  );

  const handleDeleteTaskAccount = useCallback(
    async (accountId: string) => {
      if (!window.confirm("Disconnect Todoist from OutNote? Your tasks stay safe in Todoist.")) {
        return;
      }
      await api.deleteTaskAccount(accountId);
      setTaskAuthExpired(false);
      const data = await refreshTasksData();
      if (data.accounts.length === 0) {
        setAppMode("notes");
        setTodayDrawerOpen(false);
        persistSettings({
          ...settingsRef.current,
          lastAppMode: "notes",
          showTodayDrawer: false,
        });
      }
      showToast("Todoist disconnected");
    },
    [refreshTasksData, persistSettings, showToast],
  );

  const handleToggleTaskComplete = useCallback(
    async (taskId: string, completed: boolean) => {
      try {
        const target = tasksData.tasks.find((t) => t.id === taskId);
        const updated = await api.setTaskCompleted(taskId, completed);
        await refreshTasksData();
        if (updated.linkedNoteId) {
          await refreshData(scope, filterQuery, sortBy);
          if (activeNote?.id === updated.linkedNoteId) {
            const refreshed = await api.getNote(updated.linkedNoteId).catch(() => null);
            if (refreshed) {
              setActiveNote(refreshed);
              setExternalReloadVersion((v) => v + 1);
            }
          }
        }
        if (completed && target) {
          const undoFn = async () => {
            await api.setTaskCompleted(taskId, false);
            await refreshTasksData();
            if (updated.linkedNoteId) {
              await refreshData(scope, filterQuery, sortBy);
              if (activeNote?.id === updated.linkedNoteId) {
                const refreshed = await api.getNote(updated.linkedNoteId).catch(() => null);
                if (refreshed) {
                  setActiveNote(refreshed);
                  setExternalReloadVersion((v) => v + 1);
                }
              }
            }
          };
          lastTaskUndoRef.current = undoFn;
          showToast(`Completed “${target.title}”`, {
            label: "Undo",
            onClick: () => {
              void undoFn();
            },
          });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update task");
      }
    },
    [tasksData.tasks, refreshTasksData, refreshData, scope, filterQuery, sortBy, activeNote?.id, showToast],
  );

  const handleUpdateTask = useCallback(
    async (taskId: string, patch: UpdateTaskPatch) => {
      try {
        const updated = await api.updateTask(taskId, patch);
        await refreshTasksData();
        if (updated.linkedNoteId) {
          await refreshData(scope, filterQuery, sortBy);
          if (activeNote?.id === updated.linkedNoteId) {
            const refreshed = await api.getNote(updated.linkedNoteId).catch(() => null);
            if (refreshed) {
              setActiveNote(refreshed);
              setExternalReloadVersion((v) => v + 1);
            }
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not save task");
      }
    },
    [refreshTasksData, refreshData, scope, filterQuery, sortBy, activeNote?.id, showToast],
  );

  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      try {
        const doomed = tasksData.tasks.find((t) => t.id === taskId);
        await api.deleteTask(taskId);
        await refreshTasksData();
        if (doomed) {
          const restoreFn = async () => {
            await api.quickAddTask(
              doomed.title,
              doomed.projectId,
              doomed.sectionId,
              doomed.parentTaskId,
              {
                title: doomed.title,
                dueDate: doomed.dueDate,
                dueString: doomed.dueString,
                isRecurring: doomed.isRecurring,
                priority: doomed.priority,
                assigneeId: doomed.assigneeId,
                labels: doomed.labels,
              },
            );
            await refreshTasksData();
          };
          lastTaskUndoRef.current = restoreFn;
          showToast(`Deleted “${doomed.title}”`, {
            label: "Undo",
            onClick: () => {
              void restoreFn();
            },
          });
        } else {
          showToast("Task deleted");
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not delete task");
      }
    },
    [tasksData.tasks, refreshTasksData, showToast],
  );

  const handleQuickAddTask = useCallback(
    async (
      rawText: string,
      projectId: string | null,
      sectionId?: string | null,
      parentTaskId?: string | null,
    ) => {
      try {
        const parsed = parseTaskQuickAdd(
          rawText,
          tasksData.collaborators,
          tasksData.projects,
        );
        await api.quickAddTask(rawText, projectId, sectionId ?? null, parentTaskId ?? null, {
          title: parsed.title,
          dueDate: parsed.dueDate,
          dueString: parsed.dueString,
          isRecurring: parsed.isRecurring,
          priority: parsed.priority,
          assigneeId: parsed.assignee?.remoteId ?? null,
          labels: parsed.labels,
        });
        await refreshTasksData();
        showToast("Task added");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not add task");
      }
    },
    [tasksData.collaborators, tasksData.projects, refreshTasksData, showToast],
  );

  const handleRescheduleOverdue = useCallback(async () => {
    try {
      const count = await api.rescheduleOverdueToToday();
      await refreshTasksData();
      showToast(count > 0 ? `Rescheduled ${count} task${count === 1 ? "" : "s"} to Today` : "No overdue tasks");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not reschedule");
    }
  }, [refreshTasksData, showToast]);

  const handleToggleNoteTask = useCallback(
    async (noteId: string, lineIndex: number, checked: boolean) => {
      try {
        const updated = await api.toggleNoteTask(noteId, lineIndex, checked);
        await refreshTasksData();
        await refreshData(scope, filterQuery, sortBy);
        if (activeNote?.id === updated.id) {
          setActiveNote(updated);
          setExternalReloadVersion((v) => v + 1);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not toggle task");
      }
    },
    [refreshTasksData, refreshData, scope, filterQuery, sortBy, activeNote?.id, showToast],
  );

  const defaultTaskProjectId = useMemo(
    () => buildStickyProjectDefault(settings, activeNote, tasksData.projects),
    [settings, activeNote, tasksData.projects],
  );

  const recordStickyTaskProject = useCallback(
    (noteId: string, collectionId: string | null, projectId: string | null) => {
      if (!projectId) return;
      const curr = settingsRef.current;
      const nextNoteMap = { ...(curr.noteTaskProjects ?? {}), [noteId]: projectId };
      const nextColMap = collectionId
        ? { ...(curr.collectionTaskProjects ?? {}), [collectionId]: projectId }
        : { ...(curr.collectionTaskProjects ?? {}) };
      persistSettings({
        ...curr,
        noteTaskProjects: nextNoteMap,
        collectionTaskProjects: nextColMap,
      });
    },
    [persistSettings],
  );

  const handlePromoteNoteTask = useCallback(
    async (
      noteId: string,
      lineIndex: number,
      projectId?: string | null,
      options?: PromoteTaskOptions,
      freshMd?: string,
    ) => {
      if (!hasTaskAccount) {
        setWorkspacesOpen(true);
        return;
      }
      try {
        // Flush editor content first so lineIndex always matches persisted Markdown
        if (freshMd !== undefined && activeNote?.id === noteId) {
          if (localSaveTimerRef.current) {
            window.clearTimeout(localSaveTimerRef.current);
            localSaveTimerRef.current = null;
          }
          pendingSaveRef.current = null;
          await api.updateNote(noteId, activeNote.title, freshMd);
        } else {
          await flushPendingSave();
        }
        const targetProjectId = projectId ?? defaultTaskProjectId;
        const [updatedNote, createdTask] = await api.promoteNoteTaskToTodoist(
          noteId,
          lineIndex,
          targetProjectId,
          options,
        );
        recordStickyTaskProject(noteId, updatedNote.collectionId, createdTask.projectId ?? targetProjectId);
        await refreshTasksData();
        await refreshData(scope, filterQuery, sortBy);
        if (activeNote?.id === updatedNote.id) {
          setActiveNote(updatedNote);
          setExternalReloadVersion((v) => v + 1);
        }
        const projName = tasksData.projects.find((p) => p.id === (createdTask.projectId ?? targetProjectId))?.name;
        showToast(projName ? `Sent to ${projName}` : `Sent “${createdTask.title}” to Todoist`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not send to Todoist");
      }
    },
    [
      hasTaskAccount,
      activeNote?.id,
      activeNote?.title,
      flushPendingSave,
      defaultTaskProjectId,
      recordStickyTaskProject,
      refreshTasksData,
      refreshData,
      scope,
      filterQuery,
      sortBy,
      tasksData.projects,
      showToast,
    ],
  );

  const handleBatchPromoteNoteTasks = useCallback(
    async (
      noteId: string,
      items: DetectedNoteTask[],
      projectId: string | null,
      dueString: string | null,
      freshMd?: string,
    ) => {
      if (!hasTaskAccount || items.length === 0) return;
      try {
        if (freshMd !== undefined && activeNote?.id === noteId) {
          if (localSaveTimerRef.current) {
            window.clearTimeout(localSaveTimerRef.current);
            localSaveTimerRef.current = null;
          }
          pendingSaveRef.current = null;
          await api.updateNote(noteId, activeNote.title, freshMd);
        } else {
          await flushPendingSave();
        }
        const targetProjectId = projectId ?? defaultTaskProjectId;
        let lastNote: Note | null = null;
        for (const item of items) {
          const parsed = parseTaskQuickAdd(item.text, tasksData.collaborators, tasksData.projects);
          const mentioned = item.mentionedName
            ? tasksData.collaborators.find((c) =>
                c.name.toLowerCase().includes(item.mentionedName!.toLowerCase()),
              )
            : null;
          const [updatedNote] = await api.promoteNoteTaskToTodoist(
            noteId,
            item.lineIndex,
            parsed.project?.id ?? targetProjectId,
            {
              titleOverride: parsed.title || item.text,
              dueString: dueString ?? parsed.dueString ?? undefined,
              dueDate: dueString ? undefined : parsed.dueDate ?? undefined,
              priority: parsed.priority,
              assigneeRemoteId: parsed.assignee?.remoteId ?? mentioned?.remoteId ?? undefined,
              labels: parsed.labels,
            },
          );
          lastNote = updatedNote;
        }
        if (lastNote) {
          recordStickyTaskProject(noteId, lastNote.collectionId, targetProjectId);
          if (activeNote?.id === lastNote.id) {
            setActiveNote(lastNote);
            setExternalReloadVersion((v) => v + 1);
          }
        }
        await refreshTasksData();
        await refreshData(scope, filterQuery, sortBy);
        const projName = tasksData.projects.find((p) => p.id === targetProjectId)?.name ?? "Todoist";
        showToast(`Sent ${items.length} task${items.length === 1 ? "" : "s"} to ${projName}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not send tasks to Todoist");
      }
    },
    [
      hasTaskAccount,
      activeNote?.id,
      activeNote?.title,
      flushPendingSave,
      defaultTaskProjectId,
      tasksData.collaborators,
      tasksData.projects,
      recordStickyTaskProject,
      refreshTasksData,
      refreshData,
      scope,
      filterQuery,
      sortBy,
      showToast,
    ],
  );

  const handleDropNoteTaskToToday = useCallback(
    async (payload: { noteId: string; lineIndex: number; freshMd?: string }) => {
      await handlePromoteNoteTask(
        payload.noteId,
        payload.lineIndex,
        defaultTaskProjectId,
        { dueString: "today" },
        payload.freshMd,
      );
    },
    [handlePromoteNoteTask, defaultTaskProjectId],
  );

  const handleLinkTaskToNote = useCallback(
    async (taskId: string, noteId: string | null) => {
      try {
        await api.linkTaskToNote(taskId, noteId);
        await refreshTasksData();
        showToast(noteId ? "Linked to note" : "Note unlinked");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not update note link");
      }
    },
    [refreshTasksData, showToast],
  );

  const handleCreateNoteForTask = useCallback(
    async (taskId: string) => {
      if (workspaces.length === 0) {
        setWorkspacesOpen(true);
        return;
      }
      const wsId = activeWorkspace?.id ?? workspaces[0].id;
      const colId =
        activeCollection?.workspaceId === wsId
          ? activeCollection.id
          : allCollections.find((c) => c.workspaceId === wsId)?.id ?? null;
      try {
        const [note] = await api.createNoteForTask(taskId, wsId, colId);
        await refreshTasksData();
        await refreshData(scope, filterQuery, sortBy);
        setAppMode("notes");
        setActiveNote(note);
        setExternalReloadVersion((v) => v + 1);
        persistSettings({
          ...settingsRef.current,
          lastAppMode: "notes",
          lastNoteId: note.id,
          lastWorkspaceId: note.workspaceId,
        });
        showToast("Created linked note");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create note");
      }
    },
    [
      workspaces,
      activeWorkspace?.id,
      activeCollection,
      allCollections,
      refreshTasksData,
      refreshData,
      scope,
      filterQuery,
      sortBy,
      persistSettings,
      showToast,
    ],
  );

  const handleOpenTodoistTaskByRemoteId = useCallback(
    (remoteId: string) => {
      const match = tasksData.tasks.find((t) => t.remoteId === remoteId);
      setAppMode("tasks");
      persistSettings({ ...settingsRef.current, lastAppMode: "tasks" });
      if (match) {
        setTaskScope(match.projectId ? { kind: "project", projectId: match.projectId } : { kind: "today" });
        setFocusedTaskId(match.id);
      } else {
        setTaskScope({ kind: "today" });
      }
    },
    [tasksData.tasks, persistSettings],
  );

  const tasksBreadcrumb = useMemo(() => {
    if (taskScope.kind === "today") return "Today";
    if (taskScope.kind === "upcoming") return "Upcoming";
    if (taskScope.kind === "inbox") return "Inbox";
    if (taskScope.kind === "assigned") return "Assigned to me";
    if (taskScope.kind === "from_notes") return "From Notes";
    if (taskScope.kind === "filter") {
      return tasksData.filters.find((f) => f.id === taskScope.filterId)?.name ?? "Filter";
    }
    return tasksData.projects.find((p) => p.id === taskScope.projectId)?.name ?? "Project";
  }, [taskScope, tasksData.filters, tasksData.projects]);

  const handleOpenDailyNote = useCallback(async () => {
    const today = isoToday();
    if (workspaces.length === 0) {
      setWorkspacesOpen(true);
      return;
    }
    const existing = allNotesMeta.find((n) => n.title.trim() === today);
    let target: Note;
    if (existing) {
      target = await api.getNote(existing.id);
    } else {
      const preferredCol =
        allCollections.find((c) => /journal|daily/i.test(c.name)) ??
        allCollections.find((c) => c.workspaceId === activeWorkspace?.id) ??
        allCollections[0] ??
        null;
      const wsId = preferredCol?.workspaceId ?? activeWorkspace?.id ?? workspaces[0].id;
      target = await api.createNote(wsId, preferredCol?.id ?? null, today, "", false, null);
      await refreshData(scope, filterQuery, sortBy);
    }
    setAppMode("notes");
    setActiveNote(target);
    setExternalReloadVersion((v) => v + 1);
    persistSettings({
      ...settingsRef.current,
      lastAppMode: "notes",
      lastNoteId: target.id,
      lastWorkspaceId: target.workspaceId,
    });
  }, [workspaces, allNotesMeta, allCollections, activeWorkspace?.id, refreshData, scope, filterQuery, sortBy, persistSettings]);

  const handlePullTodayTasksIntoNote = useCallback(
    async (noteId: string) => {
      const today = isoToday();
      const due = tasksData.tasks.filter(
        (t) =>
          !t.completed &&
          isPersonalScheduleTask(t, activeTaskAccount?.remoteUserId) &&
          t.dueDate &&
          t.dueDate.slice(0, 10) <= today,
      );
      if (due.length === 0) return;
      const note = await api.getNote(noteId);
      const lines = due.map((t) => {
        const projName =
          tasksData.projects.find((p) => p.id === t.projectId)?.name ?? "Todoist";
        const badge = formatTodoistPillLabel(projName, "today", t.dueDate);
        return `- [ ] ${t.title} [${badge}](todoist://task/${t.remoteId})`;
      });
      const prefix = note.contentMd.trim() ? `${note.contentMd.trimEnd()}\n\n` : "";
      const nextMd = `${prefix}## Today's Tasks\n\n${lines.join("\n")}\n`;
      const updated = await api.updateNote(note.id, note.title, nextMd);
      for (const t of due) {
        if (!t.linkedNoteId) {
          await api.linkTaskToNote(t.id, note.id).catch(() => {});
        }
      }
      await refreshTasksData();
      await refreshData(scope, filterQuery, sortBy);
      setActiveNote(updated);
      setExternalReloadVersion((v) => v + 1);
      showToast(`Pulled ${due.length} task${due.length === 1 ? "" : "s"} into note`);
    },
    [tasksData.tasks, tasksData.projects, activeTaskAccount?.remoteUserId, refreshTasksData, refreshData, scope, filterQuery, sortBy, showToast],
  );

  const handleQuickCaptureNote = useCallback(
    async (text: string, target: "daily" | "new") => {
      if (workspaces.length === 0) {
        setWorkspacesOpen(true);
        return;
      }
      if (target === "daily") {
        const today = isoToday();
        const existing = allNotesMeta.find((n) => n.title.trim() === today);
        let daily: Note;
        if (existing) {
          daily = await api.getNote(existing.id);
        } else {
          const preferredCol =
            allCollections.find((c) => /journal|daily/i.test(c.name)) ??
            allCollections.find((c) => c.workspaceId === activeWorkspace?.id) ??
            allCollections[0] ??
            null;
          daily = await api.createNote(
            preferredCol?.workspaceId ?? activeWorkspace?.id ?? workspaces[0].id,
            preferredCol?.id ?? null,
            today,
            "",
            false,
            null,
          );
        }
        const nextMd = daily.contentMd.trim()
          ? `${daily.contentMd.trimEnd()}\n- ${text}`
          : `- ${text}`;
        const updated = await api.updateNote(daily.id, daily.title, nextMd);
        await refreshData(scope, filterQuery, sortBy);
        if (activeNote?.id === updated.id) {
          setActiveNote(updated);
          setExternalReloadVersion((v) => v + 1);
        }
        showToast(`Added to ${today}`);
      } else {
        const wsId = activeWorkspace?.id ?? workspaces[0].id;
        const colId =
          activeCollection?.workspaceId === wsId
            ? activeCollection.id
            : allCollections.find((c) => c.workspaceId === wsId)?.id ?? null;
        const created = await api.createNote(wsId, colId, text, "", false, null);
        await refreshData(scope, filterQuery, sortBy);
        setAppMode("notes");
        setActiveNote(created);
        setExternalReloadVersion((v) => v + 1);
        showToast("Created note");
      }
    },
    [workspaces, allNotesMeta, allCollections, activeWorkspace?.id, activeCollection, refreshData, scope, filterQuery, sortBy, activeNote?.id, showToast],
  );

  const handleDropNoteToCollection = useCallback(
    async (noteId: string, _workspaceId: string, collectionId: string) => {
      setDraggingNote(null);
      await handleMoveOrReparentNote(noteId, collectionId, null);
    },
    [handleMoveOrReparentNote],
  );

  const handleReparentNote = useCallback(
    async (noteId: string, collectionId: string, parentNoteId: string | null) => {
      setDraggingNote(null);
      await handleMoveOrReparentNote(noteId, collectionId, parentNoteId);
    },
    [handleMoveOrReparentNote],
  );

  const handleDropNoteToTag = useCallback(
    async (noteId: string, tag: string) => {
      try {
        const note = await api.getNote(noteId);
        const cleanTag = tag.replace(/^#/, "").toLowerCase();
        if (note.tags.includes(cleanTag)) {
          showToast(`Already tagged #${cleanTag}`);
          return;
        }
        const nextMd = note.contentMd.trim()
          ? `${note.contentMd.trimEnd()}\n\n#${cleanTag}`
          : `#${cleanTag}`;
        const updated = await api.updateNote(note.id, note.title, nextMd);
        await refreshData(scope, filterQuery, sortBy);
        if (activeNote?.id === updated.id) {
          setActiveNote(updated);
          setExternalReloadVersion((v) => v + 1);
        }
        showToast(`Tagged #${cleanTag}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not tag note");
      }
    },
    [refreshData, scope, filterQuery, sortBy, activeNote?.id, showToast],
  );

  // Listen for native global hotkey & system tray events
  useEffect(() => {
    let cancelled = false;
    let unCapture = () => {};
    let unDaily = () => {};
    void listenQuickCapture(() => setQuickCaptureOpen(true)).then((fn) => {
      if (cancelled) fn();
      else unCapture = fn;
    });
    void listenOpenDailyNote(() => void handleOpenDailyNote()).then((fn) => {
      if (cancelled) fn();
      else unDaily = fn;
    });
    return () => {
      cancelled = true;
      unCapture();
      unDaily();
    };
  }, [handleOpenDailyNote]);

  const toggleCalculator = useCallback(() => {
    const next = !settingsRef.current.showCalculator;
    persistSettings({ ...settingsRef.current, showCalculator: next });
    showToast(next ? "Calculator on" : "Calculator off");
  }, [persistSettings, showToast]);

  const toggleFocusMode = useCallback(() => {
    const curr = settingsRef.current;
    if (appMode === "tasks") {
      persistSettings({
        ...curr,
        showTasksSidebar: !(curr.showTasksSidebar ?? true),
      });
      return;
    }
    const anyVisible = curr.showSidebar || curr.showNoteList;
    persistSettings({
      ...curr,
      showSidebar: !anyVisible,
      showNoteList: !anyVisible,
    });
  }, [appMode, persistSettings]);

  const handleNoteContextMenu = useCallback(
    (e: React.MouseEvent, targetNote: NoteSummary) => {
      const targetWs = workspaces.find((w) => w.id === targetNote.workspaceId) ?? null;
      const isTargetOutline = targetWs?.kind === "outline";
      const targetWsCollections = allCollections.filter(
        (c) => c.workspaceId === targetNote.workspaceId,
      );

      const entries: ContextMenuState["entries"] = [
        // Group 1: Organize & Create
        {
          kind: "item",
          id: "note-pin",
          label: targetNote.pinned ? "Unpin Note" : "Pin Note",
          icon: <Pin size={13.5} />,
          shortcut: "Ctrl+Shift+P",
          onSelect: () => {
            void (async () => {
              const updated = await api.setNotePinned(targetNote.id, !targetNote.pinned);
              setActiveNote((curr) => (curr?.id === targetNote.id ? updated : curr));
              await refreshData(scope, filterQuery, sortBy);
            })();
          },
        },
        {
          kind: "item",
          id: "note-duplicate",
          label: "Duplicate Note",
          icon: <Copy size={13.5} />,
          shortcut: "Ctrl+Shift+D",
          onSelect: () => void handleDuplicateNote(targetNote.id),
        },
        {
          kind: "item",
          id: "note-subnote",
          label: "New Sub-note",
          icon: <FilePlus2 size={13.5} />,
          shortcut: "Ctrl+Shift+N",
          onSelect: () => void handleCreateNote(targetNote.id),
        },
      ];

      if (targetNote.parentNoteId && targetNote.collectionId) {
        const targetColId = targetNote.collectionId;
        entries.push({
          kind: "item",
          id: "note-top-level",
          label: "Move to Top Level",
          icon: <CornerLeftUp size={13.5} />,
          onSelect: () => void handleMoveOrReparentNote(targetNote.id, targetColId, null),
        });
      }

      if (targetWsCollections.length > 1) {
        entries.push({
          kind: "submenu",
          id: "note-move",
          label: "Move to…",
          icon: <FolderInput size={13.5} />,
          items: targetWsCollections.map((col) => ({
            id: `move-${col.id}`,
            label: col.name,
            dotColor: col.color || "var(--text-faint)",
            checked: col.id === targetNote.collectionId,
            disabled: col.id === targetNote.collectionId,
            onSelect: () => void handleMoveNote(col.id, targetNote.id),
          })),
        });
      }

      // Group 2: Workflow, Share & Export
      entries.push({ kind: "divider", id: "div-note-actions" });

      if (isTargetOutline || targetNote.isDraft) {
        entries.push({
          kind: "item",
          id: "note-publish",
          label: targetNote.isDraft ? "Publish Draft" : "Unpublish to Draft",
          icon: <ArrowUpCircle size={13.5} />,
          onSelect: () => void handleTogglePublished(targetNote.id),
        });
      }

      if (isTargetOutline) {
        entries.push(
          {
            kind: "item",
            id: "note-share",
            label: "Share…",
            icon: <Share2 size={13.5} />,
            onSelect: () => void handleOpenShare(targetNote.id),
          },
          {
            kind: "item",
            id: "note-history",
            label: "Version History",
            icon: <History size={13.5} />,
            onSelect: () => void handleOpenHistory(targetNote.id),
          },
        );
      }

      entries.push(
        {
          kind: "item",
          id: "note-copy-md",
          label: "Copy Markdown",
          icon: <ClipboardCopy size={13.5} />,
          onSelect: () => {
            void (async () => {
              const full = await api.getNote(targetNote.id);
              const md = full.contentMd.trimStart().startsWith("# ")
                ? full.contentMd
                : `# ${full.title}\n\n${full.contentMd}`;
              void navigator.clipboard?.writeText(md);
              showToast("Markdown copied");
            })();
          },
        },
        {
          kind: "submenu",
          id: "note-export",
          label: "Export…",
          icon: <Download size={13.5} />,
          items: [
            {
              id: "note-export-pdf",
              label: "PDF (.pdf)",
              onSelect: () => void handleExportPdf(targetNote.id),
            },
            {
              id: "note-export-html",
              label: "Styled HTML (.html)",
              onSelect: () => void handleExportHtml(targetNote.id),
            },
            {
              id: "note-export-md",
              label: "Markdown (.md)",
              onSelect: () => void handleExportMarkdown(targetNote.id),
            },
            {
              id: "note-export-options",
              label: "Export Options…",
              onSelect: () => handleOpenExportModal(targetNote.id, "pdf"),
            },
          ],
        },
      );

      if (isTargetOutline && targetWs?.baseUrl) {
        entries.push({
          kind: "item",
          id: "note-open-browser",
          label: "Open in Browser",
          icon: <ExternalLink size={13.5} />,
          onSelect: () => openNoteInBrowser(targetNote),
        });
      }

      // Group 3: Lifecycle (Archive directly above Delete)
      entries.push({ kind: "divider", id: "div-note-lifecycle" });

      if (isTargetOutline) {
        entries.push({
          kind: "item",
          id: "note-archive",
          label: "Archive Note",
          icon: <Archive size={13.5} />,
          onSelect: () => void handleArchiveNote(targetNote.id),
        });
      }

      entries.push({
        kind: "item",
        id: "note-delete",
        label: "Delete Note",
        icon: <Trash2 size={13.5} />,
        danger: true,
        onSelect: () => {
          void (async () => {
            if (!window.confirm(`Delete “${targetNote.title || "Untitled"}”?`)) return;
            await api.deleteNote(targetNote.id);
            const { scoped } = await refreshData(scope, filterQuery, sortBy);
            if (activeNote?.id === targetNote.id) {
              if (scoped.length > 0) {
                const next = await api.getNote(scoped[0].id);
                setActiveNote(next);
                setExternalReloadVersion((v) => v + 1);
                persistSettings({
                  ...settingsRef.current,
                  lastNoteId: next.id,
                  lastWorkspaceId: next.workspaceId,
                });
              } else {
                setActiveNote(null);
                persistSettings({
                  ...settingsRef.current,
                  lastNoteId: null,
                });
              }
            }
            showToast("Note deleted");
          })();
        },
      });

      setContextMenu({ x: e.clientX, y: e.clientY, entries });
    },
    [
      workspaces,
      allCollections,
      refreshData,
      scope,
      filterQuery,
      sortBy,
      handleDuplicateNote,
      handleCreateNote,
      handleMoveNote,
      handleMoveOrReparentNote,
      handleTogglePublished,
      handleOpenShare,
      handleOpenHistory,
      handleExportMarkdown,
      handleExportHtml,
      handleExportPdf,
      handleOpenExportModal,
      openNoteInBrowser,
      handleArchiveNote,
      activeNote?.id,
      persistSettings,
      showToast,
    ],
  );

  const handleTaskContextMenu = useCallback(
    (e: React.MouseEvent, task: TaskItem) => {
      const tomorrow = new Date(Date.now() + 86_400_000);
      const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
      const entries: ContextMenuState["entries"] = [
        {
          kind: "item",
          id: "task-complete",
          label: task.completed ? "Reopen Task" : "Complete Task",
          icon: <Check size={13.5} />,
          shortcut: "Space",
          onSelect: () => void handleToggleTaskComplete(task.id, !task.completed),
        },
        {
          kind: "item",
          id: "task-today",
          label: "Schedule Today",
          icon: <Calendar size={13.5} />,
          onSelect: () => void handleUpdateTask(task.id, { dueString: "today", dueDate: isoToday() }),
        },
        {
          kind: "item",
          id: "task-tomorrow",
          label: "Schedule Tomorrow",
          icon: <CalendarDays size={13.5} />,
          onSelect: () => void handleUpdateTask(task.id, { dueString: "tomorrow", dueDate: tomorrowIso }),
        },
        {
          kind: "item",
          id: "task-copy",
          label: "Copy Title",
          icon: <Copy size={13.5} />,
          onSelect: () => {
            void navigator.clipboard?.writeText(task.title);
            showToast("Task title copied");
          },
        },
      ];
      if (task.remoteUrl) {
        entries.push({
          kind: "item",
          id: "task-open-ext",
          label: "Open in Todoist",
          icon: <ExternalLink size={13.5} />,
          onSelect: () => void openExternalUrl(task.remoteUrl!),
        });
      }
      entries.push(
        { kind: "divider", id: "div-task-danger" },
        {
          kind: "item",
          id: "task-delete",
          label: "Delete Task",
          icon: <Trash2 size={13.5} />,
          danger: true,
          onSelect: () => void handleDeleteTask(task.id),
        },
      );
      setContextMenu({ x: e.clientX, y: e.clientY, entries });
    },
    [handleToggleTaskComplete, handleUpdateTask, handleDeleteTask, showToast],
  );

  // Replace raw borderless WebView2 browser context menu with Bear-designed menu.
  // Hold Shift + Right-Click to keep the native browser/spellcheck menu available.
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || e.shiftKey) return;
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const start = target.selectionStart ?? 0;
        const end = target.selectionEnd ?? 0;
        const hasSel = end > start;
        const selText = hasSel ? target.value.slice(start, end) : "";
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          entries: [
            {
              kind: "item",
              id: "in-cut",
              label: "Cut",
              icon: <Scissors size={13.5} />,
              shortcut: "Ctrl+X",
              disabled: !hasSel || target.readOnly || target.disabled,
              onSelect: () => {
                void navigator.clipboard?.writeText(selText);
                target.focus();
                target.setRangeText("", start, end, "end");
                target.dispatchEvent(new Event("input", { bubbles: true }));
              },
            },
            {
              kind: "item",
              id: "in-copy",
              label: "Copy",
              icon: <Copy size={13.5} />,
              shortcut: "Ctrl+C",
              disabled: !hasSel,
              onSelect: () => void navigator.clipboard?.writeText(selText),
            },
            {
              kind: "item",
              id: "in-paste",
              label: "Paste",
              icon: <Clipboard size={13.5} />,
              shortcut: "Ctrl+V",
              disabled: target.readOnly || target.disabled,
              onSelect: () => {
                void (async () => {
                  try {
                    const txt = await navigator.clipboard?.readText();
                    if (txt) {
                      target.focus();
                      target.setRangeText(txt, start, end, "end");
                      target.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                  } catch {
                    target.focus();
                    document.execCommand?.("paste");
                  }
                })();
              },
            },
            { kind: "divider", id: "div-in" },
            {
              kind: "item",
              id: "in-all",
              label: "Select All",
              shortcut: "Ctrl+A",
              onSelect: () => {
                target.focus();
                target.select();
              },
            },
          ],
        });
        return;
      }

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          {
            kind: "item",
            id: "app-new-note",
            label: "New Note",
            icon: <FilePlus2 size={13.5} />,
            shortcut: "Ctrl+N",
            onSelect: () => void handleCreateNote(null),
          },
          {
            kind: "item",
            id: "app-daily",
            label: "Today's Daily Note",
            icon: <CalendarDays size={13.5} />,
            shortcut: "Ctrl+Shift+T",
            onSelect: () => void handleOpenDailyNote(),
          },
          {
            kind: "item",
            id: "app-capture",
            label: "Quick Capture",
            icon: <Sparkles size={13.5} />,
            shortcut: "Ctrl+Alt+Space",
            onSelect: () => setQuickCaptureOpen(true),
          },
          {
            kind: "item",
            id: "app-search",
            label: "Search Everywhere",
            icon: <Search size={13.5} />,
            shortcut: "Ctrl+K",
            onSelect: () => setPaletteOpen(true),
          },
          { kind: "divider", id: "div-app" },
          {
            kind: "item",
            id: "app-sync",
            label: "Sync Now",
            icon: <RefreshCw size={13.5} />,
            shortcut: "Ctrl+Shift+S",
            onSelect: handleManualSync,
          },
          {
            kind: "item",
            id: "app-focus",
            label: "Toggle Focus Mode",
            icon: <Maximize2 size={13.5} />,
            shortcut: "Ctrl+\\",
            onSelect: () => toggleFocusMode(),
          },
        ],
      });
    };
    window.addEventListener("contextmenu", onGlobalContextMenu);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu);
  }, [handleCreateNote, handleOpenDailyNote, handleManualSync, toggleFocusMode]);

  // Global keyboard shortcuts & Ctrl+Wheel smooth zoom
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      if (!mod) return;
      const lower = e.key.toLowerCase();
      if ((lower === "k" || lower === "o") && !e.shiftKey) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (lower === "f" && !e.shiftKey) {
        e.preventDefault();
        setFindOpen(true);
      } else if (e.key === "/") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (lower === "n" && e.shiftKey) {
        e.preventDefault();
        void handleCreateNote(activeNote?.id ?? null);
      } else if (lower === "n") {
        e.preventDefault();
        void handleCreateNote(null);
      } else if (lower === "d" && e.shiftKey) {
        e.preventDefault();
        void handleDuplicateNote();
      } else if (lower === "p" && e.shiftKey) {
        e.preventDefault();
        void handleTogglePin();
      } else if (lower === "p" && !e.shiftKey && appMode === "notes" && activeNote?.id) {
        e.preventDefault();
        void handleExportPdf(activeNote.id, { forcePrintDialog: true });
      } else if (lower === "e" && e.shiftKey && appMode === "notes" && activeNote?.id) {
        e.preventDefault();
        handleOpenExportModal(activeNote.id, "pdf");
      } else if (e.key === "1") {
        e.preventDefault();
        toggleSidebar();
      } else if (e.key === "2") {
        e.preventDefault();
        toggleNoteList();
      } else if (e.key === "3" && hasTaskAccount) {
        e.preventDefault();
        handleToggleTasksMode();
      } else if (e.shiftKey && lower === "a" && hasTaskAccount) {
        e.preventDefault();
        setQuickTaskOpen(true);
      } else if (e.shiftKey && lower === "j" && hasTaskAccount) {
        e.preventDefault();
        if (appMode === "tasks") {
          setAppMode("notes");
          setTodayDrawerOpen(true);
        } else {
          handleToggleTodayDrawer();
        }
      } else if (e.shiftKey && lower === "l" && hasTaskAccount && appMode === "notes") {
        e.preventDefault();
        setPromoteTaskTriggerVersion((v) => v + 1);
      } else if (e.shiftKey && lower === "t") {
        e.preventDefault();
        void handleOpenDailyNote();
      } else if (e.shiftKey && lower === "o" && appMode === "notes") {
        e.preventDefault();
        setTocOpen((v) => !v);
      } else if (e.altKey && e.code === "Space") {
        e.preventDefault();
        setQuickCaptureOpen(true);
      } else if (lower === "z" && !e.shiftKey && appMode === "tasks" && lastTaskUndoRef.current) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          const fn = lastTaskUndoRef.current;
          lastTaskUndoRef.current = null;
          void fn();
        }
      } else if (e.key === "\\") {
        e.preventDefault();
        toggleFocusMode();
      } else if (e.shiftKey && lower === "s") {
        e.preventDefault();
        handleManualSync();
      } else if (e.shiftKey && lower === "m") {
        e.preventDefault();
        toggleCalculator();
      } else if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") {
        e.preventDefault();
        setZoom((settingsRef.current.zoomLevel || 1) + 0.1);
      } else if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
        e.preventDefault();
        setZoom((settingsRef.current.zoomLevel || 1) - 0.1);
      } else if (e.key === "0" || e.code === "Numpad0") {
        e.preventDefault();
        setZoom(1.0);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((settingsRef.current.zoomLevel || 1) + delta);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
    };
  }, [
    shortcutsOpen,
    activeNote?.id,
    handleCreateNote,
    handleDuplicateNote,
    handleTogglePin,
    handleExportPdf,
    handleOpenExportModal,
    toggleSidebar,
    toggleNoteList,
    toggleCalculator,
    toggleFocusMode,
    handleManualSync,
    setZoom,
    hasTaskAccount,
    appMode,
    handleToggleTasksMode,
    handleToggleTodayDrawer,
    handleOpenDailyNote,
  ]);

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

  const tagWorkspaceOptions = useMemo(() => {
    if (scope.kind !== "tag") return [];
    const counts = new Map<string, number>();
    for (const n of visibleNotes) {
      counts.set(n.workspaceId, (counts.get(n.workspaceId) ?? 0) + 1);
    }
    return workspaces
      .filter((w) => (counts.get(w.id) ?? 0) > 0)
      .map((w) => ({
        workspaceId: w.id,
        name: w.name,
        count: counts.get(w.id) ?? 0,
      }));
  }, [scope.kind, visibleNotes, workspaces]);

  const displayedNotes = useMemo(() => {
    if (scope.kind === "tag" && tagWorkspaceFilter) {
      return visibleNotes.filter((n) => n.workspaceId === tagWorkspaceFilter);
    }
    return visibleNotes;
  }, [scope.kind, tagWorkspaceFilter, visibleNotes]);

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
      ? () => openNoteInBrowser(activeNote)
      : null;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ border: "1px solid var(--border-subtle)" }}
    >
      <HeaderBar
        showSidebar={appMode === "tasks" ? (settings.showTasksSidebar ?? true) : settings.showSidebar}
        showNoteList={settings.showNoteList}
        onToggleSidebar={toggleSidebar}
        onToggleNoteList={toggleNoteList}
        activeWorkspace={activeWorkspace}
        activeCollection={activeCollection}
        collections={allCollections}
        activeNote={activeNote}
        parentNote={activeParentNote}
        onSelectParentNote={
          activeParentNote ? () => void handleSelectNote(activeParentNote.id) : undefined
        }
        wordCount={wordCount}
        charCount={charCount}
        syncing={syncing}
        syncDotColor={syncDotColor}
        saveStatus={saveStatus}
        settings={settings}
        onUpdateSettings={persistSettings}
        updateState={updateState}
        onCheckForUpdates={() => void handleCheckForUpdates(false)}
        onInstallUpdate={() => void handleInstallUpdate()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleCalculator={toggleCalculator}
        onOpenSearch={() => setPaletteOpen(true)}
        onCreateNote={() => void handleCreateNote(null)}
        onCreateSubNote={() => void handleCreateNote(activeNote?.id ?? null)}
        onDuplicateNote={() => void handleDuplicateNote()}
        onSync={() => void handleSync(undefined, false)}
        onTogglePin={() => void handleTogglePin()}
        onTogglePublished={() => void handleTogglePublished()}
        onMoveNote={(cid) => void handleMoveNote(cid)}
        onMoveToTopLevel={
          activeNote?.parentNoteId && activeNote.collectionId
            ? () =>
                void handleMoveOrReparentNote(activeNote.id, activeNote.collectionId!, null)
            : undefined
        }
        onCopyMarkdown={handleCopyMarkdown}
        onExportMarkdown={() => void handleExportMarkdown()}
        onExportHtml={() => void handleExportHtml()}
        onExportPdf={() => void handleExportPdf()}
        onOpenExportOptions={() => handleOpenExportModal(undefined, "pdf")}
        onOpenInBrowser={openInBrowser}
        onDeleteNote={() => void handleDeleteNote()}
        onOpenWorkspaces={() => setWorkspacesOpen(true)}
        onBreadcrumbClick={() => {
          if (activeWorkspace && activeCollection) {
            handleSelectScope({
              kind: "collection",
              workspaceId: activeWorkspace.id,
              collectionId: activeCollection.id,
            });
            if (!settingsRef.current.showNoteList) {
              persistSettings({ ...settingsRef.current, showNoteList: true });
            }
          }
        }}
        isOutlineWorkspace={Boolean(isOutlineWorkspace)}
        notifications={notifications}
        unseenNotifications={unseenNotifications}
        notificationsLoading={notificationsLoading}
        onOpenNotifications={() => {
          if (activeWorkspace && isOutlineWorkspace) {
            void loadNotifications(activeWorkspace.id);
          }
        }}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onSelectNotification={handleSelectNotification}
        commentsOpen={commentsOpen}
        openCommentCount={openCommentCount}
        onToggleComments={handleToggleComments}
        onOpenHistory={() => void handleOpenHistory()}
        onOpenShare={() => void handleOpenShare()}
        onSaveAsTemplate={() => void handleSaveAsTemplate()}
        onArchiveNote={() => void handleArchiveNote()}
        appMode={appMode}
        hasTaskAccount={hasTaskAccount}
        todayTaskCount={todayTaskCount}
        tasksBreadcrumb={tasksBreadcrumb}
        todayDrawerOpen={todayDrawerOpen}
        onToggleTasksMode={handleToggleTasksMode}
        onToggleTodayDrawer={handleToggleTodayDrawer}
        onQuickAddTask={() => setQuickTaskOpen(true)}
        onSyncTasks={() => void handleSyncTasks()}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {appMode === "tasks" ? (
          <>
            <TasksSidebar
              visible={settings.showTasksSidebar ?? true}
              account={activeTaskAccount}
              folders={tasksData.folders}
              projects={tasksData.projects}
              filters={tasksData.filters}
              tasks={tasksData.tasks}
              noteTasksOpenCount={noteTasksOpenCount}
              todayCount={todayTaskCount}
              scope={taskScope}
              syncing={tasksSyncing}
              onSelectScope={handleSelectTaskScope}
              onSync={() => void handleSyncTasks()}
              onOpenIntegrations={() => setWorkspacesOpen(true)}
              collapsedFolderIds={settings.collapsedTaskFolders ?? []}
              onToggleFolder={handleToggleTaskFolder}
              collapsedSectionIds={settings.collapsedTaskSections ?? []}
              onToggleSection={handleToggleTaskSection}
            />
            <TaskSheet
              settings={settings}
              scope={taskScope}
              account={activeTaskAccount}
              folders={tasksData.folders}
              projects={tasksData.projects}
              sections={tasksData.sections}
              collaborators={tasksData.collaborators}
              filters={tasksData.filters}
              tasks={tasksData.tasks}
              noteTasks={tasksData.noteTasks}
              activeOutlineUserId={activeWorkspace?.remoteUserId ?? null}
              focusedTaskId={focusedTaskId}
              onClearFocusedTask={() => setFocusedTaskId(null)}
              onToggleComplete={handleToggleTaskComplete}
              onUpdateTask={handleUpdateTask}
              onDeleteTask={handleDeleteTask}
              onQuickAdd={handleQuickAddTask}
              onRescheduleOverdue={handleRescheduleOverdue}
              onLoadComments={(tid) => api.listTaskComments(tid)}
              onCreateComment={async (tid, content) => {
                const c = await api.createTaskComment(tid, content);
                await refreshTasksData();
                return c;
              }}
              onOpenLinkedNote={(noteId) => {
                setAppMode("notes");
                persistSettings({ ...settingsRef.current, lastAppMode: "notes" });
                void handleSelectNote(noteId);
              }}
              onToggleNoteTask={handleToggleNoteTask}
              onPromoteNoteTask={handlePromoteNoteTask}
              notes={allNotesMeta}
              onCreateNoteForTask={handleCreateNoteForTask}
              onLinkTaskToNote={handleLinkTaskToNote}
              onTaskContextMenu={handleTaskContextMenu}
            />
          </>
        ) : (
          <>
            <Sidebar
              visible={settings.showSidebar}
              workspaces={workspaces}
              collections={allCollections}
              tags={tags}
              scope={scope}
              onSelectScope={handleSelectScope}
              onCreateCollection={handleCreateCollection}
              draggingNote={draggingNote}
              onDropNoteToCollection={handleDropNoteToCollection}
              onDropNoteToTag={handleDropNoteToTag}
              onRenameTag={handleRenameTag}
              collapsedWorkspaceIds={settings.collapsedWorkspaces ?? []}
              onToggleWorkspaceCollapsed={handleToggleWorkspaceCollapsed}
              tagsCollapsed={Boolean(settings.tagsCollapsed)}
              onToggleTagsCollapsed={handleToggleTagsCollapsed}
              tagSortBy={settings.tagSortBy ?? "name"}
              onChangeTagSortBy={handleChangeTagSortBy}
              tagMinCount={settings.tagMinCount ?? 1}
              onChangeTagMinCount={handleChangeTagMinCount}
              pinnedTags={settings.pinnedTags ?? []}
              hiddenTags={settings.hiddenTags ?? []}
              onUnhideTag={handleUnhideTag}
              onRestoreAllHiddenTags={handleRestoreAllHiddenTags}
              onTagContextMenu={handleTagContextMenu}
              conflictCount={conflictCount}
              draftCount={draftCount}
              pinnedCount={pinnedCount}
              totalCount={allNotesMeta.length}
            />
            <NoteList
              visible={settings.showNoteList}
              scopeTitle={scopeTitle}
              groupHierarchy={scope.kind === "collection"}
              notes={displayedNotes}
              activeNoteId={activeNote?.id ?? null}
              onSelectNote={(id) => void handleSelectNote(id)}
              onCreateNote={() => void handleCreateNote(null)}
              onOpenDailyNote={() => void handleOpenDailyNote()}
              filterQuery={filterQuery}
              onFilterQueryChange={setFilterQuery}
              sortBy={sortBy}
              onSortByChange={handleSortByChange}
              workspaces={workspaces}
              showWorkspaceOrigin={scope.kind !== "collection"}
              tagWorkspaceOptions={tagWorkspaceOptions}
              selectedTagWorkspaceId={tagWorkspaceFilter}
              onSelectTagWorkspaceId={setTagWorkspaceFilter}
              onNoteContextMenu={handleNoteContextMenu}
              allNotes={allNotesMeta}
              draggingNote={draggingNote}
              onDragNoteStart={setDraggingNote}
              onDragNoteEnd={() => setDraggingNote(null)}
              onReparentNote={handleReparentNote}
            />
            <EditorPane
              workspace={activeWorkspace}
              note={activeNote}
              externalReloadVersion={externalReloadVersion}
              settings={settings}
              findOpen={findOpen}
              onCloseFind={() => setFindOpen(false)}
              onSaveContent={handleSaveContent}
              onStatsChange={(w, c) => {
                setWordCount(w);
                setCharCount(c);
              }}
              onResolveConflict={(id, res) => void handleResolveConflict(id, res)}
              onReauthSso={() => void handleReauthSso()}
              authExpired={authExpired}
              onNavigateInternalLink={handleNavigateInternalLink}
              onSelectCollection={handleSelectCollection}
              onSelectTag={(tag) => handleSelectScope({ kind: "tag", tag })}
              workspaceUsers={workspaceUsers}
              workspaceGroups={workspaceGroups}
              workspaceNotes={allNotesMeta}
              workspaceCollections={allCollections}
              backlinks={backlinks}
              onNotify={showToast}
              hasTaskAccount={hasTaskAccount}
              todoistTasks={tasksData.tasks}
              todoistProjects={tasksData.projects}
              todoistCollaborators={tasksData.collaborators}
              defaultTaskProjectId={defaultTaskProjectId}
              onOpenTodoistTask={handleOpenTodoistTaskByRemoteId}
              onPromoteTaskLine={handlePromoteNoteTask}
              onBatchPromoteTaskLines={handleBatchPromoteNoteTasks}
              onToggleTodoistTask={handleToggleTaskComplete}
              onUpdateTodoistTask={handleUpdateTask}
              onLoadTaskComments={(tid) => api.listTaskComments(tid)}
              onCreateTaskComment={async (tid, content) => {
                const c = await api.createTaskComment(tid, content);
                await refreshTasksData();
                return c;
              }}
              onLinkTaskToNote={handleLinkTaskToNote}
              promoteTaskTriggerVersion={promoteTaskTriggerVersion}
              tocOpen={tocOpen}
              onToggleToc={() => setTocOpen((v) => !v)}
              isDailyNote={activeNote?.title.trim() === isoToday()}
              todayTasksCount={todayTaskCount}
              onPullTodayTasksIntoNote={handlePullTodayTasksIntoNote}
              onSetNoteIcon={handleSetNoteIcon}
              iconPickerTriggerVersion={iconPickerTriggerVersion}
              allTags={tags}
              workspaces={workspaces}
              onOpenFind={() => setFindOpen(true)}
              onOpenContextMenu={setContextMenu}
            />
            <TodayDrawer
              open={todayDrawerOpen && hasTaskAccount && !commentsOpen && !historyOpen}
              onClose={() => {
                setTodayDrawerOpen(false);
                persistSettings({ ...settingsRef.current, showTodayDrawer: false });
              }}
              tasks={tasksData.tasks}
              projects={tasksData.projects}
              collaborators={tasksData.collaborators}
              myRemoteUserId={activeTaskAccount?.remoteUserId ?? null}
              onToggleComplete={(tid, completed) => void handleToggleTaskComplete(tid, completed)}
              onQuickAdd={(text, projectId) => handleQuickAddTask(text, projectId)}
              onOpenFullTasks={() => {
                setAppMode("tasks");
                setTaskScope({ kind: "today" });
                persistSettings({
                  ...settingsRef.current,
                  lastAppMode: "tasks",
                  lastTaskScope: { kind: "today" },
                });
              }}
              onDropNoteTaskToToday={handleDropNoteTaskToToday}
            />
            <CommentsDrawer
              open={commentsOpen && Boolean(isOutlineWorkspace && activeNote)}
              onClose={() => setCommentsOpen(false)}
              comments={comments}
              loading={commentsLoading}
              users={workspaceUsers}
              currentUserId={activeWorkspace?.remoteUserId ?? null}
              onCreateComment={handleCreateComment}
              onResolveComment={handleResolveComment}
              onDeleteComment={handleDeleteComment}
              onToggleReaction={handleToggleCommentReaction}
            />
            <HistoryDrawer
              open={historyOpen && Boolean(isOutlineWorkspace && activeNote)}
              onClose={() => setHistoryOpen(false)}
              revisions={revisions}
              selectedRevision={selectedRevision}
              loading={revisionsLoading}
              restoring={restoringRevision}
              onSelectRevision={(rev) => void handleSelectRevision(rev)}
              onRestoreRevision={(revId) => void handleRestoreRevision(revId)}
            />
          </>
        )}
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        workspaces={workspaces}
        collections={allCollections}
        tags={tags}
        onSelectNote={(id) => {
          setAppMode("notes");
          persistSettings({ ...settingsRef.current, lastAppMode: "notes" });
          void handleSelectNote(id);
        }}
        onSelectTag={(tag) => {
          setAppMode("notes");
          persistSettings({ ...settingsRef.current, lastAppMode: "notes" });
          handleSelectScope({ kind: "tag", tag });
        }}
        onSetNoteIcon={
          activeNote
            ? () => {
                setAppMode("notes");
                setIconPickerTriggerVersion((v) => v + 1);
              }
            : undefined
        }
        onCreateNote={() => {
          setAppMode("notes");
          void handleCreateNote(null);
        }}
        onDuplicateNote={() => void handleDuplicateNote()}
        onFindInNote={() => setFindOpen(true)}
        onResetZoom={() => setZoom(1.0)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleCalculator={toggleCalculator}
        onCheckForUpdates={() => void handleCheckForUpdates(false)}
        onToggleFocus={toggleFocusMode}
        onSync={() => void handleSync(undefined, false)}
        onOpenWorkspaces={() => setWorkspacesOpen(true)}
        isOutlineWorkspace={Boolean(isOutlineWorkspace)}
        onOpenTemplates={() => void handleOpenTemplates()}
        onOpenHistory={() => void handleOpenHistory()}
        onOpenShare={() => void handleOpenShare()}
        onToggleComments={handleToggleComments}
        onOpenArchive={() => void handleOpenArchive()}
        hasTaskAccount={hasTaskAccount}
        tasks={tasksData.tasks}
        taskProjects={tasksData.projects}
        onSwitchToTasks={() => {
          setAppMode("tasks");
          persistSettings({ ...settingsRef.current, lastAppMode: "tasks" });
        }}
        onQuickAddTask={() => setQuickTaskOpen(true)}
        onSelectTask={(taskId) => {
          const match = tasksData.tasks.find((t) => t.id === taskId);
          setAppMode("tasks");
          persistSettings({ ...settingsRef.current, lastAppMode: "tasks" });
          if (match?.projectId) setTaskScope({ kind: "project", projectId: match.projectId });
          else setTaskScope({ kind: "today" });
          setFocusedTaskId(taskId);
        }}
        onSelectTaskProject={(projectId) => {
          setAppMode("tasks");
          setTaskScope({ kind: "project", projectId });
          persistSettings({
            ...settingsRef.current,
            lastAppMode: "tasks",
            lastTaskScope: { kind: "project", projectId },
          });
        }}
        onOpenDailyNote={() => void handleOpenDailyNote()}
        onToggleToc={() => setTocOpen((v) => !v)}
        onOpenQuickCapture={() => setQuickCaptureOpen(true)}
        onOpenExport={
          activeNote ? () => handleOpenExportModal(activeNote.id, "pdf") : undefined
        }
        onExportPdf={
          activeNote ? () => void handleExportPdf(activeNote.id) : undefined
        }
        onExportHtml={
          activeNote ? () => void handleExportHtml(activeNote.id) : undefined
        }
        onExportMarkdown={
          activeNote ? () => void handleExportMarkdown(activeNote.id) : undefined
        }
        onPrintNote={
          activeNote
            ? () => void handleExportPdf(activeNote.id, { forcePrintDialog: true })
            : undefined
        }
      />

      <QuickCaptureModal
        open={quickCaptureOpen}
        onClose={() => setQuickCaptureOpen(false)}
        hasTaskAccount={hasTaskAccount}
        projects={tasksData.projects}
        collaborators={tasksData.collaborators}
        defaultProjectId={defaultTaskProjectId}
        onCaptureTask={(text, projectId) => handleQuickAddTask(text, projectId)}
        onCaptureNote={handleQuickCaptureNote}
      />

      <QuickTaskModal
        open={quickTaskOpen}
        onClose={() => setQuickTaskOpen(false)}
        projects={tasksData.projects}
        collaborators={tasksData.collaborators}
        defaultProjectId={
          taskScope.kind === "project"
            ? taskScope.projectId
            : tasksData.projects.find((p) => p.isInbox)?.id ?? tasksData.projects[0]?.id ?? null
        }
        onSubmit={(text, projectId) => handleQuickAddTask(text, projectId)}
      />

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        noteTitle={activeNote?.title ?? ""}
        share={docShare}
        collaborators={docCollaborators}
        users={workspaceUsers}
        groups={workspaceGroups}
        onTogglePublic={handleTogglePublicShare}
        onRevokeShare={handleRevokeShare}
        onAddCollaborator={handleAddCollaborator}
        onRemoveCollaborator={handleRemoveCollaborator}
        onNotify={showToast}
      />

      <TemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        templates={templates}
        loading={templatesLoading}
        onUseTemplate={(tid) => void handleUseTemplate(tid)}
      />

      <ArchiveTrashModal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        data={archiveData}
        loading={archiveLoading}
        onRestore={(rid) => void handleRestoreArchived(rid)}
      />

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      <ExportModal
        open={Boolean(exportModalTarget)}
        noteTitle={exportModalTarget?.noteTitle ?? ""}
        activeTheme={settings.theme}
        initialFormat={exportModalTarget?.initialFormat ?? "pdf"}
        supportsDirectPdf={supportsDirectPdf}
        busy={exportBusy}
        onClose={() => setExportModalTarget(null)}
        onExport={handleRunModalExport}
      />

      <AddWorkspaceModal
        open={workspacesOpen}
        onClose={() => setWorkspacesOpen(false)}
        workspaces={workspaces}
        taskAccounts={tasksData.accounts}
        expiredWorkspaceIds={authExpiredWsIds}
        onWorkspaceAdded={(ws) => void handleWorkspaceAdded(ws)}
        onDeleteWorkspace={(id) => void handleDeleteWorkspace(id)}
        onSyncWorkspace={(id) => void handleSync(id, false)}
        onReauthWorkspace={(ws) => void handleReauthSso(ws)}
        onTodoistConnected={(acc) => void handleTodoistConnected(acc)}
        onDeleteTaskAccount={(id) => void handleDeleteTaskAccount(id)}
        onSyncTaskAccount={(id) => void handleSyncTasks(id)}
      />

      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />

      {toast && (
        <div
          className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl px-3.5 py-2 text-[12.5px] font-medium"
          style={{
            background: "var(--text-primary)",
            color: "var(--bg-editor)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                const fn = toast.onAction!;
                setToast(null);
                fn();
              }}
              className="rounded-md px-2 py-0.5 text-[11.5px] font-semibold underline-offset-2 hover:underline"
              style={{ color: "#f6b0ab" }}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
