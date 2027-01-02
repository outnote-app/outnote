import React, { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowUpCircle,
  Bell,
  Calculator,
  CalendarCheck2,
  CheckSquare,
  ChevronRight,
  Columns2,
  Copy,
  CornerLeftUp,
  Download,
  ExternalLink,
  FilePlus2,
  FolderInput,
  History,
  Keyboard,
  Layers,
  Loader2,
  MessageSquare,
  Minus,
  MoreHorizontal,
  PanelLeft,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { isTauri } from "../lib/api";
import { useOutsideDismiss } from "../lib/useOutsideDismiss";
import { useAnchoredPopover } from "../lib/useAnchoredPopover";
import type { UpdateState } from "../lib/updater";
import type {
  AppMode,
  AppSettings,
  Collection,
  EditorWidthId,
  FontFamilyId,
  Note,
  NoteSummary,
  OutlineNotification,
  TaskDensityId,
  ThemeId,
  Workspace,
} from "../lib/types";
import { NotificationsPopover } from "./NotificationsPopover";

interface HeaderBarProps {
  showSidebar: boolean;
  showNoteList: boolean;
  onToggleSidebar: () => void;
  onToggleNoteList: () => void;
  activeWorkspace: Workspace | null;
  activeCollection: Collection | null;
  collections: Collection[];
  activeNote: Note | null;
  parentNote?: NoteSummary | null;
  onSelectParentNote?: () => void;
  wordCount: number;
  charCount: number;
  syncing: boolean;
  syncDotColor: string | null;
  saveStatus: "saved" | "saving" | "dirty" | "synced";
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  updateState: UpdateState;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenShortcuts: () => void;
  onToggleCalculator: () => void;
  onOpenSearch: () => void;
  onCreateNote: () => void;
  onCreateSubNote: () => void;
  onDuplicateNote?: () => void;
  onSync: () => void;
  onTogglePin: () => void;
  onTogglePublished: () => void;
  onMoveNote: (collectionId: string) => void;
  onMoveToTopLevel?: () => void;
  onCopyMarkdown: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportPdf: () => void;
  onOpenExportOptions: () => void;
  onOpenInBrowser: (() => void) | null;
  onDeleteNote: () => void;
  onOpenWorkspaces: () => void;
  onBreadcrumbClick: () => void;
  isOutlineWorkspace: boolean;
  notifications: OutlineNotification[];
  unseenNotifications: number;
  notificationsLoading: boolean;
  onOpenNotifications: () => void;
  onMarkAllNotificationsRead: () => void;
  onSelectNotification: (n: OutlineNotification) => void;
  commentsOpen: boolean;
  openCommentCount: number;
  onToggleComments: () => void;
  onOpenHistory: () => void;
  onOpenShare: () => void;
  onSaveAsTemplate: () => void;
  onArchiveNote: () => void;
  appMode: AppMode;
  hasTaskAccount: boolean;
  todayTaskCount: number;
  tasksBreadcrumb: string | null;
  todayDrawerOpen: boolean;
  onToggleTasksMode: () => void;
  onToggleTodayDrawer: () => void;
  onQuickAddTask: () => void;
  onSyncTasks: () => void;
}

const THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: "paper-light", label: "Paper", bg: "#ffffff", accent: "#d44d49" },
  { id: "warm-sepia", label: "Sepia", bg: "#fcf8f1", accent: "#b94a38" },
  { id: "dark-graphite", label: "Graphite", bg: "#232325", accent: "#e86e68" },
];

const LINE_HEIGHTS: Array<{ value: number; label: string }> = [
  { value: 1.48, label: "Compact" },
  { value: 1.65, label: "Cozy" },
  { value: 1.85, label: "Relaxed" },
];

export const HeaderBar: React.FC<HeaderBarProps> = ({
  showSidebar,
  showNoteList,
  onToggleSidebar,
  onToggleNoteList,
  activeWorkspace,
  activeCollection,
  collections,
  activeNote,
  parentNote = null,
  onSelectParentNote,
  wordCount,
  charCount,
  syncing,
  syncDotColor,
  saveStatus,
  settings,
  onUpdateSettings,
  updateState,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenShortcuts,
  onToggleCalculator,
  onOpenSearch,
  onCreateNote,
  onCreateSubNote,
  onDuplicateNote,
  onSync,
  onTogglePin,
  onTogglePublished,
  onMoveNote,
  onMoveToTopLevel,
  onCopyMarkdown,
  onExportMarkdown,
  onExportHtml,
  onExportPdf,
  onOpenExportOptions,
  onOpenInBrowser,
  onDeleteNote,
  onOpenWorkspaces,
  onBreadcrumbClick,
  isOutlineWorkspace,
  notifications,
  unseenNotifications,
  notificationsLoading,
  onOpenNotifications,
  onMarkAllNotificationsRead,
  onSelectNotification,
  commentsOpen,
  openCommentCount,
  onToggleComments,
  onOpenHistory,
  onOpenShare,
  onSaveAsTemplate,
  onArchiveNote,
  appMode,
  hasTaskAccount,
  todayTaskCount,
  tasksBreadcrumb,
  todayDrawerOpen,
  onToggleTasksMode,
  onToggleTodayDrawer,
  onQuickAddTask,
  onSyncTasks,
}) => {
  const [openMenu, setOpenMenu] = useState<"appearance" | "more" | "notifications" | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const notificationsBtnRef = useRef<HTMLButtonElement | null>(null);
  const appearanceRef = useRef<HTMLDivElement | null>(null);
  const appearanceBtnRef = useRef<HTMLButtonElement | null>(null);
  const appearancePopRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const morePopRef = useRef<HTMLDivElement | null>(null);

  const closeMenus = () => {
    setOpenMenu(null);
    setMoveOpen(false);
    setExportOpen(false);
  };

  useOutsideDismiss(notificationsRef, openMenu === "notifications", closeMenus);
  useOutsideDismiss(appearanceRef, openMenu === "appearance", closeMenus);
  useOutsideDismiss(moreRef, openMenu === "more", closeMenus);

  const appearancePos = useAnchoredPopover({
    open: openMenu === "appearance",
    anchorRef: appearanceBtnRef,
    popoverRef: appearancePopRef,
    align: "end",
    gap: 8,
    preferredWidth: 284,
    preferredHeight: 420,
  });

  const morePos = useAnchoredPopover({
    open: openMenu === "more",
    anchorRef: moreBtnRef,
    popoverRef: morePopRef,
    align: "end",
    gap: 8,
    preferredWidth: 236,
    preferredHeight: 400,
  });

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    let unlisten = () => {};
    void (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      const max = await win.isMaximized().catch(() => false);
      if (!cancelled) setIsMaximized(max);
      const fn = await win.onResized(async () => {
        const nextMax = await win.isMaximized().catch(() => false);
        if (!cancelled) setIsMaximized(nextMax);
      });
      if (cancelled) fn();
      else unlisten = fn;
    })();
    return () => {
      cancelled = true;
      unlisten();
    };
  }, []);

  const handleWindowAction = async (action: "min" | "max" | "close") => {
    if (!isTauri) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (action === "min") await win.minimize();
    else if (action === "max") await win.toggleMaximize();
    else await win.close();
  };

  const setSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onUpdateSettings({ ...settings, [key]: value });
  };

  const adjustFontSize = (delta: number) => {
    if (appMode === "tasks") {
      const current = settings.taskFontSize ?? settings.fontSize ?? 15;
      const next = Math.max(12, Math.min(24, current + delta));
      setSetting("taskFontSize", next);
      return;
    }
    const next = Math.max(12, Math.min(24, (settings.fontSize || 15) + delta));
    setSetting("fontSize", next);
  };

  const adjustZoom = (nextZoom: number) => {
    const clamped = Math.max(0.7, Math.min(1.6, Number(nextZoom.toFixed(2))));
    setSetting("zoomLevel", clamped);
  };

  const segBtn = (active: boolean): React.CSSProperties => ({
    background: active ? "var(--bg-active)" : "var(--bg-sidebar)",
    color: active ? "var(--accent)" : "var(--text-secondary)",
    fontWeight: active ? 600 : 450,
  });

  const wsCollections = activeNote
    ? collections.filter((c) => c.workspaceId === activeNote.workspaceId)
    : [];

  const renderUpdateStatusButton = () => {
    if (updateState.status === "available") {
      return (
        <button
          type="button"
          onClick={() => {
            closeMenus();
            onInstallUpdate();
          }}
          className="font-semibold hover:underline"
          style={{ color: "var(--accent)" }}
        >
          Install v{updateState.version}
        </button>
      );
    }
    if (updateState.status === "downloading") {
      return (
        <span style={{ color: "var(--accent)" }}>
          {updateState.progress !== null
            ? `Downloading ${updateState.progress}%…`
            : "Downloading…"}
        </span>
      );
    }
    if (updateState.status === "installing") {
      return <span style={{ color: "var(--accent)" }}>Restarting…</span>;
    }
    if (updateState.status === "checking") {
      return <span>Checking…</span>;
    }
    if (updateState.status === "up-to-date") {
      return (
        <button
          type="button"
          onClick={onCheckForUpdates}
          className="hover:underline"
        >
          Up to date
        </button>
      );
    }
    if (updateState.status === "error") {
      return (
        <button
          type="button"
          onClick={onCheckForUpdates}
          className="hover:underline"
          style={{ color: "var(--accent)" }}
        >
          Retry check
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={onCheckForUpdates}
        className="hover:underline"
      >
        Check for updates
      </button>
    );
  };

  return (
    <header
      className={`relative z-30 flex h-[40px] shrink-0 items-center justify-between select-none ${
        isTauri ? "pl-3 pr-0" : "px-3"
      }`}
      style={{
        background: "var(--bg-chrome)",
        borderBottom: "1px solid var(--border-subtle)",
      }}
    >
      {/* Left: subtle app mark + pane toggles + quiet breadcrumb */}
      <div className="flex min-w-0 items-center gap-1">
        <span
          className="mr-1.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
          style={{ background: "#2a2724" }}
          aria-hidden="true"
          data-tauri-drag-region
        >
          <span
            className="relative flex h-[11px] w-[9px] flex-col justify-between rounded-[1.5px] p-[1.5px]"
            style={{ background: "#faf6ee" }}
          >
            <span
              className="absolute left-[1.5px] top-0 h-[4.5px] w-[1.8px] rounded-b-[1px]"
              style={{ background: "#d44d49" }}
            />
            <span />
            <span className="h-[1px] w-full rounded bg-[#8b8177]/60" />
            <span className="h-[1px] w-[70%] rounded bg-[#d44d49]/85" />
          </span>
        </span>
        <button
          className="icon-btn"
          data-active={showSidebar}
          onClick={onToggleSidebar}
          title={
            appMode === "tasks"
              ? "Toggle Tasks Sidebar (Ctrl+1)"
              : "Toggle Sidebar (Ctrl+1)"
          }
          aria-label="Toggle Sidebar"
        >
          <PanelLeft size={15} strokeWidth={1.75} />
        </button>
        <button
          className="icon-btn"
          data-active={appMode === "notes" && showNoteList}
          onClick={onToggleNoteList}
          title={
            appMode === "tasks"
              ? "Back to Notes (Ctrl+2)"
              : "Toggle Note List (Ctrl+2)"
          }
          aria-label="Toggle Note List"
        >
          <Columns2 size={15} strokeWidth={1.75} />
        </button>
        {hasTaskAccount && (
          <button
            className="icon-btn relative"
            data-active={appMode === "tasks"}
            data-accent={appMode === "tasks"}
            onClick={onToggleTasksMode}
            title="Tasks (Ctrl+3)"
            aria-label="Toggle Tasks"
          >
            <CheckSquare size={15} strokeWidth={1.75} />
            {todayTaskCount > 0 && appMode !== "tasks" && (
              <span
                className="absolute right-1 top-1 h-[6px] w-[6px] rounded-full"
                style={{ background: "var(--accent)" }}
              />
            )}
          </button>
        )}

        {appMode === "tasks" ? (
          <>
            <span
              className="mx-1.5 h-3.5 w-[1px]"
              style={{ background: "var(--border-strong)" }}
            />
            <span
              className="flex min-w-0 items-center gap-1 px-1.5 py-1 text-[12.5px]"
              style={{ color: "var(--text-muted)" }}
            >
              <span className="truncate font-medium" style={{ color: "var(--text-secondary)" }}>
                Todoist
              </span>
              {tasksBreadcrumb && (
                <>
                  <ChevronRight size={12} className="shrink-0 opacity-50" />
                  <span className="truncate">{tasksBreadcrumb}</span>
                </>
              )}
            </span>
          </>
        ) : activeWorkspace ? (
          <>
            <span
              className="mx-1.5 h-3.5 w-[1px]"
              style={{ background: "var(--border-strong)" }}
            />
            <button
              onClick={onBreadcrumbClick}
              className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-muted)" }}
              title="Jump to collection"
            >
              <span className="truncate font-medium" style={{ color: "var(--text-secondary)" }}>
                {activeWorkspace.name}
              </span>
              {activeCollection && (
                <>
                  <ChevronRight size={12} className="shrink-0 opacity-50" />
                  <span className="truncate">{activeCollection.name}</span>
                </>
              )}
            </button>
            {parentNote && onSelectParentNote && (
              <>
                <ChevronRight
                  size={12}
                  className="shrink-0 opacity-45"
                  style={{ color: "var(--text-muted)" }}
                />
                <button
                  type="button"
                  onClick={onSelectParentNote}
                  className="max-w-[150px] truncate rounded-md px-1.5 py-1 text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                  title={`Open parent note: ${parentNote.title || "Untitled"}`}
                >
                  {parentNote.title || "Untitled"}
                </button>
              </>
            )}
          </>
        ) : null}
      </div>

      {/* Middle: frameless window drag region */}
      <div
        data-tauri-drag-region
        onDoubleClick={() => void handleWindowAction("max")}
        className="h-full min-w-[28px] flex-1"
      />

      {/* Right: Antigravity-style icon toolbar + quiet update pill + native window controls */}
      <div className="flex items-center gap-0.5">
        {updateState.status === "available" && (
          <button
            type="button"
            onClick={onInstallUpdate}
            title={`Install OutNote v${updateState.version} and restart`}
            className="mr-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
            style={{ background: "var(--bg-active)", color: "var(--accent)" }}
          >
            <ArrowUpCircle size={12.5} strokeWidth={2} />
            <span>v{updateState.version}</span>
          </button>
        )}
        {updateState.status === "downloading" && (
          <span
            className="mr-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
            style={{ background: "var(--bg-active)", color: "var(--accent)" }}
          >
            <Loader2 size={11.5} className="animate-spin" />
            <span>{updateState.progress !== null ? `${updateState.progress}%` : "Updating…"}</span>
          </span>
        )}
        {updateState.status === "installing" && (
          <span
            className="mr-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{ background: "var(--bg-active)", color: "var(--accent)" }}
          >
            <Loader2 size={11.5} className="animate-spin" />
            <span>Restarting…</span>
          </span>
        )}

        <button
          className="icon-btn"
          onClick={onOpenSearch}
          title="Search & Command Palette (Ctrl+K)"
          aria-label="Search"
        >
          <Search size={15} strokeWidth={1.75} />
        </button>
        <button
          className="icon-btn"
          onClick={appMode === "tasks" ? onQuickAddTask : onCreateNote}
          title={appMode === "tasks" ? "Quick Add Task (Ctrl+Shift+A)" : "New Note (Ctrl+N)"}
          aria-label={appMode === "tasks" ? "Quick Add Task" : "New Note"}
        >
          {appMode === "tasks" ? (
            <Plus size={15} strokeWidth={1.9} />
          ) : (
            <SquarePen size={15} strokeWidth={1.75} />
          )}
        </button>
        <button
          className="icon-btn relative"
          onClick={appMode === "tasks" ? onSyncTasks : onSync}
          disabled={syncing || (appMode === "notes" && !activeWorkspace)}
          title={
            syncing
              ? "Syncing…"
              : appMode === "tasks"
                ? "Sync Todoist"
                : saveStatus === "dirty"
                  ? "Unsynced changes — Sync now (Ctrl+Shift+S)"
                  : "Sync Workspace (Ctrl+Shift+S)"
          }
          aria-label={appMode === "tasks" ? "Sync Todoist" : "Sync Workspace"}
        >
          <RefreshCw
            size={14}
            strokeWidth={1.75}
            className={syncing ? "animate-spin" : ""}
          />
          {appMode === "notes" && syncDotColor && !syncing && (
            <span
              className="absolute right-1 top-1 h-[6px] w-[6px] rounded-full"
              style={{ background: syncDotColor }}
            />
          )}
        </button>

        {appMode === "notes" && activeNote?.isDraft && (
          <button
            type="button"
            onClick={onTogglePublished}
            title={
              activeWorkspace?.kind === "outline"
                ? "Publish draft to Outline"
                : "Publish draft"
            }
            className="mr-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
            style={{ background: "var(--bg-active)", color: "var(--accent)" }}
          >
            Publish
          </button>
        )}

        <span
          className="mx-1.5 h-3.5 w-[1px]"
          style={{ background: "var(--border-strong)" }}
        />

        {appMode === "notes" && (
          <button
            className="icon-btn"
            data-accent={Boolean(settings.showCalculator)}
            onClick={onToggleCalculator}
            title="Calculator Gutter (Ctrl+Shift+M)"
            aria-label="Toggle Calculator"
          >
            <Calculator size={14} strokeWidth={1.75} />
          </button>
        )}

        {appMode === "notes" && hasTaskAccount && (
          <button
            className="icon-btn relative"
            data-accent={todayDrawerOpen}
            onClick={onToggleTodayDrawer}
            title="Today Tasks Drawer (Ctrl+Shift+J)"
            aria-label="Toggle Today Drawer"
          >
            <CalendarCheck2 size={14} strokeWidth={1.75} />
            {todayTaskCount > 0 && !todayDrawerOpen && (
              <span
                className="absolute right-1 top-1 h-[5.5px] w-[5.5px] rounded-full"
                style={{ background: "var(--accent)" }}
              />
            )}
          </button>
        )}

        {appMode === "notes" && isOutlineWorkspace && activeNote && (
          <button
            className="icon-btn relative"
            data-accent={commentsOpen}
            onClick={onToggleComments}
            title="Comments"
            aria-label="Toggle Comments"
          >
            <MessageSquare size={14} strokeWidth={1.75} />
            {openCommentCount > 0 && (
              <span
                className="absolute right-0.5 top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-semibold tabular-nums text-white"
                style={{ background: "var(--accent)" }}
              >
                {openCommentCount > 9 ? "9+" : openCommentCount}
              </span>
            )}
          </button>
        )}

        {appMode === "notes" && isOutlineWorkspace && (
          <div ref={notificationsRef} className="relative">
            <button
              ref={notificationsBtnRef}
              className="icon-btn relative"
              data-active={openMenu === "notifications"}
              onClick={() => {
                setMoveOpen(false);
                setOpenMenu((m) => {
                  const next = m === "notifications" ? null : "notifications";
                  if (next === "notifications") onOpenNotifications();
                  return next;
                });
              }}
              title="Notifications"
              aria-label="Notifications"
            >
              <Bell size={14} strokeWidth={1.75} />
              {unseenNotifications > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 h-[6px] w-[6px] rounded-full"
                  style={{ background: "var(--accent)" }}
                />
              )}
            </button>
            <NotificationsPopover
              open={openMenu === "notifications"}
              onClose={closeMenus}
              anchorRef={notificationsBtnRef}
              notifications={notifications}
              unseen={unseenNotifications}
              loading={notificationsLoading}
              onMarkAllRead={onMarkAllNotificationsRead}
              onSelectNotification={onSelectNotification}
            />
          </div>
        )}

        {appMode === "notes" && activeNote && (
          <button
            className="icon-btn"
            data-accent={activeNote.pinned}
            onClick={onTogglePin}
            title={
              activeWorkspace?.kind === "outline"
                ? activeNote.pinned
                  ? "Unstar in Outline (Ctrl+Shift+P)"
                  : "Star in Outline (Ctrl+Shift+P)"
                : activeNote.pinned
                  ? "Unpin note (Ctrl+Shift+P)"
                  : "Pin note (Ctrl+Shift+P)"
            }
            aria-label={activeNote.pinned ? "Unpin note" : "Pin note"}
          >
            <Pin size={14} strokeWidth={1.75} />
          </button>
        )}

        {/* Appearance & Preferences Popover */}
        <div ref={appearanceRef} className="relative">
          <button
            ref={appearanceBtnRef}
            className="icon-btn"
            data-active={openMenu === "appearance"}
            onClick={() => {
              setMoveOpen(false);
              setOpenMenu((m) => (m === "appearance" ? null : "appearance"));
            }}
            title="Appearance & Preferences"
            aria-label="Appearance"
          >
            <SlidersHorizontal size={14} strokeWidth={1.75} />
          </button>

          {openMenu === "appearance" && (
            <div
              ref={appearancePopRef}
              className="fixed z-[80] w-[284px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl p-3.5"
              style={{
                left: appearancePos.left,
                top: appearancePos.top,
                maxHeight: appearancePos.maxHeight,
                background: "var(--bg-elevated)",
                boxShadow: "var(--shadow-menu)",
                border: "1px solid var(--border-strong)",
              }}
            >
                <div
                  className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--text-muted)" }}
                >
                  Theme
                </div>
                <div className="grid grid-cols-3 gap-2 mb-3">
                  {THEMES.map((t) => {
                    const active = settings.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => setSetting("theme", t.id)}
                        className="flex flex-col items-center gap-1.5 rounded-xl p-2 transition-all"
                        style={{
                          background: "var(--bg-sidebar)",
                          boxShadow: active
                            ? "0 0 0 1.5px var(--accent)"
                            : "0 0 0 1px var(--border-subtle)",
                        }}
                      >
                        <div
                          className="flex h-6 w-full items-center justify-center rounded-md"
                          style={{ background: t.bg, border: "1px solid rgba(128,128,128,0.18)" }}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: t.accent }}
                          />
                        </div>
                        <span className="text-[11px] font-medium" style={{ color: "var(--text-primary)" }}>
                          {t.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div
                  className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--text-muted)" }}
                >
                  Font
                </div>
                <div className="grid grid-cols-3 gap-1.5 mb-3">
                  {(
                    [
                      ["sans", "Sans"],
                      ["serif", "Serif"],
                      ["mono", "Mono"],
                    ] as Array<[FontFamilyId, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setSetting("fontFamily", id)}
                      className="rounded-lg py-1.5 text-[12px]"
                      style={{
                        ...segBtn(settings.fontFamily === id),
                        fontFamily:
                          id === "serif"
                            ? "var(--font-serif)"
                            : id === "mono"
                              ? "var(--font-mono)"
                              : "var(--font-sans)",
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Text Size & Global Zoom steppers */}
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div>
                    <div
                      className="mb-1 text-[10px] font-semibold uppercase tracking-wider"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Text Size
                    </div>
                    <div
                      className="flex items-center justify-between rounded-lg px-1 py-0.5"
                      style={{ background: "var(--bg-sidebar)" }}
                    >
                      <button
                        type="button"
                        aria-label="Decrease text size"
                        className="icon-btn"
                        style={{ width: 22, height: 22 }}
                        onClick={() => adjustFontSize(-1)}
                      >
                        <Minus size={12} />
                      </button>
                      <button
                        type="button"
                        title={appMode === "tasks" ? "Reset task text size to 14px" : "Reset to 15px"}
                        className="text-[11.5px] font-medium tabular-nums"
                        style={{ color: "var(--text-primary)" }}
                        onClick={() =>
                          appMode === "tasks"
                            ? setSetting("taskFontSize", 14)
                            : setSetting("fontSize", 15)
                        }
                      >
                        {appMode === "tasks"
                          ? `${settings.taskFontSize ?? settings.fontSize ?? 15}px`
                          : `${settings.fontSize || 15}px`}
                      </button>
                      <button
                        type="button"
                        aria-label="Increase text size"
                        className="icon-btn"
                        style={{ width: 22, height: 22 }}
                        onClick={() => adjustFontSize(1)}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div
                      className="mb-1 text-[10px] font-semibold uppercase tracking-wider"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Zoom
                    </div>
                    <div
                      className="flex items-center justify-between rounded-lg px-1 py-0.5"
                      style={{ background: "var(--bg-sidebar)" }}
                    >
                      <button
                        type="button"
                        aria-label="Zoom out"
                        className="icon-btn"
                        style={{ width: 22, height: 22 }}
                        onClick={() => adjustZoom((settings.zoomLevel || 1) - 0.1)}
                      >
                        <Minus size={12} />
                      </button>
                      <button
                        type="button"
                        title="Reset zoom to 100% (Ctrl+0)"
                        className="text-[11.5px] font-medium tabular-nums"
                        style={{ color: "var(--text-primary)" }}
                        onClick={() => adjustZoom(1)}
                      >
                        {Math.round((settings.zoomLevel || 1) * 100)}%
                      </button>
                      <button
                        type="button"
                        aria-label="Zoom in"
                        className="icon-btn"
                        style={{ width: 22, height: 22 }}
                        onClick={() => adjustZoom((settings.zoomLevel || 1) + 0.1)}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                {appMode === "tasks" ? (
                  <>
                    <div
                      className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider flex items-center justify-between"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <span>Task Density</span>
                      {(settings.taskDensity ?? "cozy") === "compact" && (
                        <span className="font-normal normal-case tracking-normal text-[10px]">
                          Single-line rows
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 mb-3">
                      {(
                        [
                          ["compact", "Compact"],
                          ["cozy", "Cozy"],
                          ["relaxed", "Relaxed"],
                        ] as Array<[TaskDensityId, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setSetting("taskDensity", id)}
                          className="rounded-lg py-1 text-[11.5px]"
                          style={segBtn((settings.taskDensity ?? "cozy") === id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Task Width
                    </div>
                    <div className="grid grid-cols-4 gap-1 mb-3">
                      {(
                        [
                          ["narrow", "Narrow"],
                          ["comfortable", "Medium"],
                          ["wide", "Wide"],
                          ["full", "Full"],
                        ] as Array<[EditorWidthId, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setSetting("taskWidth", id)}
                          className="rounded-lg py-1 text-[11px]"
                          style={segBtn((settings.taskWidth ?? "comfortable") === id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="flex items-center justify-between pt-2.5 text-[12px]"
                      style={{ borderTop: "1px solid var(--border-subtle)" }}
                    >
                      <label className="flex w-full items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Auto-sync</span>
                        <input
                          type="checkbox"
                          checked={settings.autoSync}
                          onChange={(e) => setSetting("autoSync", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Line Spacing
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 mb-3">
                      {LINE_HEIGHTS.map((lh) => (
                        <button
                          key={lh.label}
                          onClick={() => setSetting("lineHeight", lh.value)}
                          className="rounded-lg py-1 text-[11.5px]"
                          style={segBtn(Math.abs((settings.lineHeight || 1.65) - lh.value) < 0.05)}
                        >
                          {lh.label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Width
                    </div>
                    <div className="grid grid-cols-4 gap-1 mb-3">
                      {(
                        [
                          ["narrow", "Narrow"],
                          ["comfortable", "Medium"],
                          ["wide", "Wide"],
                          ["full", "Full"],
                        ] as Array<[EditorWidthId, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setSetting("editorWidth", id)}
                          className="rounded-lg py-1 text-[11px]"
                          style={segBtn(settings.editorWidth === id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="grid grid-cols-2 gap-y-2 gap-x-3 pt-2.5 text-[12px]"
                      style={{ borderTop: "1px solid var(--border-subtle)" }}
                    >
                      <label className="flex items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Typewriter</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.typewriterMode)}
                          onChange={(e) => setSetting("typewriterMode", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Word count</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.showWordCount)}
                          onChange={(e) => setSetting("showWordCount", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Auto-sync</span>
                        <input
                          type="checkbox"
                          checked={settings.autoSync}
                          onChange={(e) => setSetting("autoSync", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Spellcheck</span>
                        <input
                          type="checkbox"
                          checked={settings.spellcheck}
                          onChange={(e) => setSetting("spellcheck", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer" style={{ color: "var(--text-primary)" }}>
                        <span>Spotlight</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.paragraphSpotlight)}
                          onChange={(e) => setSetting("paragraphSpotlight", e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#d44d49]"
                        />
                      </label>
                    </div>
                  </>
                )}

                <div
                  className="mt-2.5 pt-2 text-[10.5px] flex items-center justify-between gap-2"
                  style={{ borderTop: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}
                >
                  <span>OutNote v1.7.8</span>
                  {renderUpdateStatusButton()}
                  <button
                    type="button"
                    onClick={() => {
                      closeMenus();
                      onOpenShortcuts();
                    }}
                    className="inline-flex items-center gap-1 hover:underline"
                    title="Keyboard Shortcuts (Ctrl+/)"
                  >
                    <Keyboard size={11} />
                    <span>Ctrl+/</span>
                  </button>
                </div>
              </div>
          )}
        </div>

        {/* Note Info & Actions Popover */}
        {appMode === "notes" && activeNote && (
          <div ref={moreRef} className="relative">
            <button
              ref={moreBtnRef}
              className="icon-btn"
              data-active={openMenu === "more"}
              onClick={() => {
                setMoveOpen(false);
                setOpenMenu((m) => (m === "more" ? null : "more"));
              }}
              title="Note Info & Actions"
              aria-label="Note Info and Actions"
            >
              <MoreHorizontal size={15} strokeWidth={1.75} />
            </button>

            {openMenu === "more" && (
              <div
                ref={morePopRef}
                role="menu"
                aria-label="Note Info and Actions"
                className="fixed z-[80] w-[236px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl p-1.5"
                style={{
                  left: morePos.left,
                  top: morePos.top,
                  maxHeight: morePos.maxHeight,
                  background: "var(--bg-elevated)",
                  boxShadow: "var(--shadow-menu)",
                  border: "1px solid var(--border-strong)",
                }}
              >
                <div
                  className="px-2.5 py-2 text-[11px] flex items-center justify-between tabular-nums"
                  style={{
                    color: "var(--text-muted)",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}
                >
                  <span>
                    {wordCount}w · {charCount}c · {Math.max(1, Math.round(wordCount / 220))}m
                  </span>
                  {activeNote.remoteRevision > 0 && <span>rev {activeNote.remoteRevision}</span>}
                </div>

                {/* Group 1: Organize */}
                <div className="py-1 space-y-0.5 text-[12.5px]">
                  <button
                    onClick={() => {
                      closeMenus();
                      onCreateSubNote();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-primary)" }}
                  >
                    <FilePlus2 size={14} style={{ color: "var(--text-muted)" }} />
                    New sub-note
                  </button>

                  {activeNote.parentNoteId && activeNote.collectionId && onMoveToTopLevel && (
                    <button
                      onClick={() => {
                        closeMenus();
                        onMoveToTopLevel();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <CornerLeftUp size={14} style={{ color: "var(--text-muted)" }} />
                      Move to top level
                    </button>
                  )}

                  {onDuplicateNote && (
                    <button
                      onClick={() => {
                        closeMenus();
                        onDuplicateNote();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <Copy size={14} style={{ color: "var(--text-muted)" }} />
                      Duplicate note
                    </button>
                  )}

                  {(isOutlineWorkspace || activeNote.isDraft) && (
                    <button
                      onClick={() => {
                        closeMenus();
                        onTogglePublished();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <ArrowUpCircle size={14} style={{ color: "var(--text-muted)" }} />
                      {activeNote.isDraft ? "Publish draft" : "Unpublish to draft"}
                    </button>
                  )}

                  {wsCollections.length > 1 && (
                    <div>
                      <button
                        onClick={() => setMoveOpen((v) => !v)}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                        style={{ color: "var(--text-primary)" }}
                      >
                        <FolderInput size={14} style={{ color: "var(--text-muted)" }} />
                        <span className="flex-1">Move to…</span>
                        <ChevronRight
                          size={12}
                          className={`opacity-60 transition-transform ${moveOpen ? "rotate-90" : ""}`}
                        />
                      </button>
                      {moveOpen && (
                        <div className="ml-6 my-0.5 space-y-0.5">
                          {wsCollections.map((col) => (
                            <button
                              key={col.id}
                              disabled={col.id === activeNote.collectionId}
                              onClick={() => {
                                closeMenus();
                                onMoveNote(col.id);
                              }}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                              style={{ color: "var(--text-secondary)" }}
                            >
                              <span
                                className="h-2 w-2 rounded-[2px]"
                                style={{ background: col.color || "var(--text-faint)" }}
                              />
                              <span className="truncate">{col.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Group 2: Outline Collab */}
                {isOutlineWorkspace && (
                  <div
                    className="py-1 space-y-0.5 text-[12.5px]"
                    style={{ borderTop: "1px solid var(--border-subtle)" }}
                  >
                    <button
                      onClick={() => {
                        closeMenus();
                        onOpenShare();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <Share2 size={14} style={{ color: "var(--text-muted)" }} />
                      Share…
                    </button>
                    <button
                      onClick={() => {
                        closeMenus();
                        onOpenHistory();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <History size={14} style={{ color: "var(--text-muted)" }} />
                      Version History
                    </button>
                    <button
                      onClick={() => {
                        closeMenus();
                        onSaveAsTemplate();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <FilePlus2 size={14} style={{ color: "var(--text-muted)" }} />
                      Save as Template
                    </button>
                  </div>
                )}

                {/* Group 3: Export & Open */}
                <div
                  className="py-1 space-y-0.5 text-[12.5px]"
                  style={{ borderTop: "1px solid var(--border-subtle)" }}
                >
                  <button
                    onClick={() => {
                      closeMenus();
                      onCopyMarkdown();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-primary)" }}
                  >
                    <Copy size={14} style={{ color: "var(--text-muted)" }} />
                    Copy Markdown
                  </button>

                  <div>
                    <button
                      onClick={() => setExportOpen((v) => !v)}
                      aria-expanded={exportOpen}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <Download size={14} style={{ color: "var(--text-muted)" }} />
                      <span className="flex-1">Export…</span>
                      <ChevronRight
                        size={12}
                        className={`opacity-60 transition-transform ${exportOpen ? "rotate-90" : ""}`}
                      />
                    </button>
                    {exportOpen && (
                      <div className="ml-6 my-0.5 space-y-0.5">
                        <button
                          onClick={() => {
                            closeMenus();
                            onExportPdf();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <span>PDF (.pdf)</span>
                        </button>
                        <button
                          onClick={() => {
                            closeMenus();
                            onExportHtml();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <span>Styled HTML (.html)</span>
                        </button>
                        <button
                          onClick={() => {
                            closeMenus();
                            onExportMarkdown();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <span>Markdown (.md)</span>
                        </button>
                        <button
                          onClick={() => {
                            closeMenus();
                            onOpenExportOptions();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <span>Export options…</span>
                          <span className="text-[10.5px]">Ctrl+Shift+E</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {onOpenInBrowser && (
                    <button
                      onClick={() => {
                        closeMenus();
                        onOpenInBrowser();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <ExternalLink size={14} style={{ color: "var(--text-muted)" }} />
                      Open in browser
                    </button>
                  )}
                </div>

                {/* Group 4: Lifecycle */}
                <div
                  className="pt-1 space-y-0.5 text-[12.5px]"
                  style={{ borderTop: "1px solid var(--border-subtle)" }}
                >
                  {isOutlineWorkspace && (
                    <button
                      onClick={() => {
                        closeMenus();
                        onArchiveNote();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <Archive size={14} style={{ color: "var(--text-muted)" }} />
                      Archive note
                    </button>
                  )}
                  <button
                    onClick={() => {
                      closeMenus();
                      onDeleteNote();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--danger-bg)]"
                    style={{ color: "var(--danger-text)" }}
                  >
                    <Trash2 size={14} />
                    Delete note
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <button
          className="icon-btn"
          onClick={onOpenWorkspaces}
          title="Connections"
          aria-label="Workspaces"
        >
          <Layers size={14} strokeWidth={1.75} />
        </button>

        {isTauri && (
          <div className="ml-2 flex items-center" style={{ borderLeft: "1px solid var(--border-subtle)" }}>
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void handleWindowAction("min")}
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minus size={14} strokeWidth={1.6} />
            </button>
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void handleWindowAction("max")}
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore window" : "Maximize window"}
            >
              {isMaximized ? (
                <Copy size={11} strokeWidth={1.6} style={{ transform: "scaleX(-1)" }} />
              ) : (
                <Square size={11} strokeWidth={1.6} />
              )}
            </button>
            <button
              type="button"
              className="win-ctrl-btn win-ctrl-close"
              onClick={() => void handleWindowAction("close")}
              title="Close"
              aria-label="Close window"
            >
              <X size={15} strokeWidth={1.6} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
