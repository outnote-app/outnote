import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Flag,
  MessageSquare,
  Plus,
  Repeat,
  Send,
  Trash2,
  User,
} from "lucide-react";
import { openExternalUrl } from "../lib/api";
import {
  isPersonalScheduleTask,
  isTaskAssignedToOther,
  matchesTaskFilterQuery,
} from "../lib/taskFilters";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import type {
  AppSettings,
  NoteSummary,
  NoteTaskItem,
  TaskAccount,
  TaskCollaborator,
  TaskComment,
  TaskDensityId,
  TaskFilter,
  TaskFolder,
  TaskItem,
  TaskProject,
  TaskScope,
  TaskSection,
  UpdateTaskPatch,
} from "../lib/types";

interface TaskSheetProps {
  settings: AppSettings;
  scope: TaskScope;
  account: TaskAccount | null;
  folders?: TaskFolder[];
  projects: TaskProject[];
  sections: TaskSection[];
  collaborators: TaskCollaborator[];
  filters: TaskFilter[];
  tasks: TaskItem[];
  noteTasks: NoteTaskItem[];
  activeOutlineUserId: string | null;
  focusedTaskId: string | null;
  onClearFocusedTask: () => void;
  onToggleComplete: (taskId: string, completed: boolean) => Promise<void>;
  onUpdateTask: (taskId: string, patch: UpdateTaskPatch) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onQuickAdd: (
    rawText: string,
    projectId: string | null,
    sectionId?: string | null,
    parentTaskId?: string | null,
  ) => Promise<void>;
  onRescheduleOverdue: () => Promise<void>;
  onLoadComments: (taskId: string) => Promise<TaskComment[]>;
  onCreateComment: (taskId: string, content: string) => Promise<TaskComment | null>;
  onOpenLinkedNote: (noteId: string) => void;
  onToggleNoteTask: (noteId: string, lineIndex: number, checked: boolean) => Promise<void>;
  onPromoteNoteTask: (noteId: string, lineIndex: number) => Promise<void>;
  notes?: NoteSummary[];
  onCreateNoteForTask?: (taskId: string) => Promise<void>;
  onLinkTaskToNote?: (taskId: string, noteId: string | null) => Promise<void>;
  onTaskContextMenu?: (e: React.MouseEvent, task: TaskItem) => void;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDueLabel(dueDate: string | null, today: string): string {
  if (!dueDate) return "";
  const day = dueDate.slice(0, 10);
  if (day === today) return "Today";
  const d = new Date(`${day}T12:00:00`);
  if (Number.isNaN(d.getTime())) return day;
  const t = new Date(`${today}T12:00:00`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function avatarColor(seed: string): string {
  const palette = ["#d44d49", "#4e7ab5", "#4d9170", "#c28c45", "#7a63a8", "#3b8491"];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

export const TaskSheet: React.FC<TaskSheetProps> = ({
  settings,
  scope,
  account,
  folders = [],
  projects,
  sections,
  collaborators,
  filters,
  tasks,
  noteTasks,
  activeOutlineUserId,
  focusedTaskId,
  onClearFocusedTask,
  onToggleComplete,
  onUpdateTask,
  onDeleteTask,
  onQuickAdd,
  onRescheduleOverdue,
  onLoadComments,
  onCreateComment,
  onOpenLinkedNote,
  onToggleNoteTask,
  onPromoteNoteTask,
  notes = [],
  onCreateNoteForTask,
  onLinkTaskToNote,
  onTaskContextMenu,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [commentsByTask, setCommentsByTask] = useState<Record<string, TaskComment[]>>({});
  const [commentDraft, setCommentDraft] = useState("");
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const [quickAdd, setQuickAdd] = useState("");
  const [quickSectionId, setQuickSectionId] = useState<string | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const [noteTaskFilter, setNoteTaskFilter] = useState<"all" | "mine" | "others">("all");
  const [showTeamTasks, setShowTeamTasks] = useState(false);
  const [dueEdit, setDueEdit] = useState("");
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);

  const scopeKey =
    scope.kind === "project"
      ? `p:${scope.projectId}`
      : scope.kind === "filter"
        ? `f:${scope.filterId}`
        : scope.kind;

  useEffect(() => {
    setShowTeamTasks(false);
  }, [scopeKey]);

  const density: TaskDensityId = settings.taskDensity ?? "cozy";
  const isCompact = density === "compact";
  const isRelaxed = density === "relaxed";
  const taskFontSize = Math.max(12, Math.min(24, settings.taskFontSize ?? settings.fontSize ?? 15));
  const titleFontSize = isCompact ? Math.max(11.5, taskFontSize - 1) : taskFontSize;
  const metaFontSize = Math.max(10.5, Math.min(13.5, Math.round((taskFontSize - 3) * 10) / 10));
  const checkSize = Math.max(15, Math.min(22, Math.round(taskFontSize + (isCompact ? 1 : 2))));
  const fontFamilyCss =
    settings.fontFamily === "serif"
      ? "var(--font-serif)"
      : settings.fontFamily === "mono"
        ? "var(--font-mono)"
        : "var(--font-sans)";
  const taskWidth = settings.taskWidth ?? "comfortable";
  const containerMaxWidth =
    taskWidth === "narrow"
      ? 600
      : taskWidth === "wide"
        ? 960
        : taskWidth === "full"
          ? "100%"
          : 740;

  const today = todayIso();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const collabByRemoteId = useMemo(
    () => new Map(collaborators.map((c) => [c.remoteId, c])),
    [collaborators],
  );
  const inboxProject = projects.find((p) => p.isInbox) ?? projects[0] ?? null;

  useEffect(() => {
    if (!focusedTaskId) return;
    setExpandedId(focusedTaskId);
    void onLoadComments(focusedTaskId).then((list) => {
      setCommentsByTask((prev) => ({ ...prev, [focusedTaskId]: list }));
    });
    onClearFocusedTask();
  }, [focusedTaskId, onLoadComments, onClearFocusedTask]);

  const toggleExpand = (task: TaskItem) => {
    const next = expandedId === task.id ? null : task.id;
    setExpandedId(next);
    setDueEdit(task.dueString ?? task.dueDate?.slice(0, 10) ?? "");
    setCommentDraft("");
    setSubtaskDraft("");
    if (next) {
      void onLoadComments(next).then((list) => {
        setCommentsByTask((prev) => ({ ...prev, [next]: list }));
      });
    }
  };

  const activeProject =
    scope.kind === "project" ? projectById.get(scope.projectId) ?? null : null;
  const activeFolder = useMemo(() => {
    if (!activeProject?.folderId) return null;
    return (
      folders.find(
        (f) => f.remoteId === activeProject.folderId || f.id === activeProject.folderId,
      ) ?? null
    );
  }, [activeProject?.folderId, folders]);
  const activeFilter =
    scope.kind === "filter" ? filters.find((f) => f.id === scope.filterId) ?? null : null;

  const heading = useMemo(() => {
    if (scope.kind === "today") return { title: "Today", sub: new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) };
    if (scope.kind === "upcoming") return { title: "Upcoming", sub: "Rolling schedule across all projects" };
    if (scope.kind === "inbox") return { title: "Inbox", sub: "Unfiled tasks ready to organize" };
    if (scope.kind === "assigned") return { title: "Assigned to me", sub: "Tasks across shared team projects" };
    if (scope.kind === "from_notes") return { title: "From Notes", sub: "Open checklists pulled from your Outline & local Markdown notes" };
    if (scope.kind === "filter") return { title: activeFilter?.name ?? "Filter", sub: activeFilter?.query ?? "" };
    let sub = "Personal project";
    if (activeProject?.workspaceId) {
      const wsName = activeProject.workspaceName?.trim();
      const wsLabel = wsName || "Team";
      if (activeFolder) {
        sub = `${wsLabel} / ${activeFolder.name}`;
      } else if (wsName) {
        sub = wsName;
      } else {
        sub = "Team project";
      }
    } else if (activeProject?.isShared) {
      sub = "Shared project";
    }
    return {
      title: activeProject?.name ?? "Project",
      sub,
    };
  }, [scope, activeProject, activeFolder, activeFilter]);

  const rootTasks = useMemo(() => tasks.filter((t) => !t.parentTaskId), [tasks]);
  const myUid = account?.remoteUserId ?? null;

  const teamScheduleCount = useMemo(() => {
    const open = rootTasks.filter((t) => !t.completed);
    if (scope.kind === "today") {
      return open.filter(
        (t) =>
          isTaskAssignedToOther(t, myUid) &&
          t.dueDate &&
          t.dueDate.slice(0, 10) <= today,
      ).length;
    }
    if (scope.kind === "upcoming") {
      return open.filter(
        (t) => isTaskAssignedToOther(t, myUid) && Boolean(t.dueDate),
      ).length;
    }
    return 0;
  }, [rootTasks, scope.kind, myUid, today]);

  const visibleTaskList = useMemo(() => {
    const open = rootTasks.filter((t) => !t.completed);
    if (scope.kind === "today") {
      return open
        .filter(
          (t) =>
            (showTeamTasks || isPersonalScheduleTask(t, myUid)) &&
            t.dueDate &&
            t.dueDate.slice(0, 10) <= today,
        )
        .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
    }
    if (scope.kind === "upcoming") {
      return open
        .filter(
          (t) =>
            (showTeamTasks || isPersonalScheduleTask(t, myUid)) &&
            Boolean(t.dueDate),
        )
        .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
    }
    if (scope.kind === "inbox") {
      return open.filter((t) => !t.projectId || t.projectId === inboxProject?.id);
    }
    if (scope.kind === "assigned") {
      return open.filter((t) => myUid && t.assigneeId === myUid);
    }
    if (scope.kind === "filter") {
      return open.filter((t) =>
        matchesTaskFilterQuery(t, activeFilter?.query || "", myUid, today),
      );
    }
    if (scope.kind === "project") {
      return open.filter((t) => t.projectId === scope.projectId);
    }
    return [];
  }, [rootTasks, scope, today, inboxProject?.id, myUid, showTeamTasks, activeFilter?.query]);

  // Keyboard-first Things 3 navigation: ↑/↓ (or j/k), Enter expand, Space complete, q Quick Add
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "q" || e.key === "Q") {
        if (quickAddInputRef.current) {
          e.preventDefault();
          quickAddInputRef.current.focus();
        }
        return;
      }
      if (visibleTaskList.length === 0) return;

      const idx = visibleTaskList.findIndex((t) => t.id === selectedTaskId);
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        const nextIdx = idx < 0 ? 0 : Math.min(visibleTaskList.length - 1, idx + 1);
        setSelectedTaskId(visibleTaskList[nextIdx].id);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        const nextIdx = idx <= 0 ? 0 : idx - 1;
        setSelectedTaskId(visibleTaskList[nextIdx].id);
      } else if (e.key === "Enter" && idx >= 0) {
        e.preventDefault();
        toggleExpand(visibleTaskList[idx]);
      } else if (e.key === " " && idx >= 0) {
        e.preventDefault();
        const task = visibleTaskList[idx];
        void onToggleComplete(task.id, !task.completed);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const renderTaskRow = (t: TaskItem, showProject = false) => {
    const expanded = expandedId === t.id;
    const isSelected = selectedTaskId === t.id && !expanded;
    const day = t.dueDate?.slice(0, 10) ?? "";
    const overdue = Boolean(day && day < today && !t.completed);
    const dueLabel = formatDueLabel(t.dueDate, today);
    const assignee = t.assigneeId ? collabByRemoteId.get(t.assigneeId) ?? null : null;
    const proj = t.projectId ? projectById.get(t.projectId) ?? null : null;
    const subtasks = tasks.filter((st) => st.parentTaskId === t.id);
    const comments = commentsByTask[t.id] ?? [];

    const ringColor =
      t.priority === 1
        ? "var(--accent)"
        : t.priority === 2
          ? "#c28c45"
          : t.priority === 3
            ? "#4e7ab5"
            : "var(--border-strong)";

    return (
      <div
        key={t.id}
        data-density={density}
        data-selected={isSelected ? "true" : undefined}
        onMouseEnter={() => setSelectedTaskId(t.id)}
        onContextMenu={(e) => {
          if (e.shiftKey || !onTaskContextMenu) return;
          e.preventDefault();
          e.stopPropagation();
          setSelectedTaskId(t.id);
          onTaskContextMenu(e, t);
        }}
        className="transition-all"
        style={
          expanded
            ? {
                background: "var(--bg-elevated)",
                boxShadow: "var(--shadow-card)",
                borderRadius: 12,
                padding: isRelaxed ? "14px 16px" : "12px 14px",
                margin: "8px -10px",
              }
            : {
                borderBottom: "1px solid var(--border-subtle)",
                padding: isCompact ? "5px 6px" : isRelaxed ? "13px 8px" : "9px 6px",
                borderRadius: isSelected ? 8 : 0,
                background: isSelected ? "var(--bg-hover)" : undefined,
                boxShadow: isSelected ? "inset 2px 0 0 var(--accent)" : undefined,
              }
        }
      >
        <div className={`flex ${isCompact && !expanded ? "items-center" : "items-start"} gap-2.5`}>
          <button
            type="button"
            aria-label={`Complete ${t.title}`}
            onClick={() => void onToggleComplete(t.id, !t.completed)}
            className={`${isCompact && !expanded ? "" : "mt-0.5"} flex shrink-0 items-center justify-center rounded-full border-[1.6px] transition-colors hover:bg-[var(--bg-active)]`}
            style={{
              width: checkSize,
              height: checkSize,
              borderColor: ringColor,
              background: t.completed ? "var(--accent)" : "transparent",
              color: "#fff",
            }}
          >
            {t.completed && <Check size={Math.max(9.5, checkSize - 6.5)} strokeWidth={2.5} />}
          </button>

          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleExpand(t)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleExpand(t);
              }
            }}
            className="min-w-0 flex-1 cursor-pointer"
          >
            {isCompact && !expanded ? (
              <div className="flex items-center justify-between gap-2.5 min-w-0">
                <span
                  className={`truncate ${t.completed ? "line-through opacity-50" : ""}`}
                  style={{
                    color: "var(--text-primary)",
                    fontWeight: 470,
                    fontSize: titleFontSize,
                    lineHeight: 1.35,
                  }}
                >
                  {t.title}
                </span>
                <div
                  className="flex shrink-0 items-center gap-1.5"
                  style={{ fontSize: Math.max(10, metaFontSize - 0.5) }}
                >
                  {dueLabel && (
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-[1px] tabular-nums"
                      style={{
                        background: overdue
                          ? "var(--bg-active)"
                          : t.isRecurring
                            ? "var(--callout-warn-bg)"
                            : "var(--callout-tip-bg)",
                        color: overdue
                          ? "var(--accent)"
                          : t.isRecurring
                            ? "var(--warn-text)"
                            : "var(--calc-result)",
                      }}
                    >
                      {t.isRecurring ? <Repeat size={9.5} /> : <Calendar size={9.5} />}
                      {dueLabel}
                    </span>
                  )}
                  {t.linkedNoteId && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenLinkedNote(t.linkedNoteId!);
                      }}
                      className="rounded px-1.5 py-[1px] hover:underline"
                      style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                    >
                      ↗ Note
                    </button>
                  )}
                  {t.labels.slice(0, 2).map((l) => (
                    <span
                      key={l}
                      className="hidden md:inline rounded px-1.5 py-[1px]"
                      style={{ background: "var(--bg-hover)", color: "var(--text-muted)" }}
                    >
                      #{l}
                    </span>
                  ))}
                  {t.commentCount > 0 && (
                    <span
                      className="inline-flex items-center gap-0.5 tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <MessageSquare size={10} />
                      {t.commentCount}
                    </span>
                  )}
                  {showProject && proj && (
                    <span
                      className="hidden sm:inline max-w-[120px] truncate"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {proj.name}
                    </span>
                  )}
                  {assignee && (
                    <span
                      title={assignee.name}
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                      style={{ background: avatarColor(assignee.name) }}
                    >
                      {initialsOf(assignee.name)}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={`${t.completed ? "line-through opacity-50" : ""}`}
                    style={{
                      color: "var(--text-primary)",
                      fontWeight: 480,
                      fontSize: titleFontSize,
                      lineHeight: isRelaxed ? 1.5 : 1.38,
                    }}
                  >
                    {t.title}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {t.commentCount > 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 tabular-nums"
                        style={{ color: "var(--text-muted)", fontSize: metaFontSize }}
                      >
                        <MessageSquare size={11} />
                        {t.commentCount}
                      </span>
                    )}
                    {showProject && proj && (
                      <span
                        className="hidden sm:inline"
                        style={{ color: "var(--text-muted)", fontSize: metaFontSize }}
                      >
                        {proj.name}
                      </span>
                    )}
                    {assignee && (
                      <span
                        title={assignee.name}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold text-white"
                        style={{ background: avatarColor(assignee.name) }}
                      >
                        {initialsOf(assignee.name)}
                      </span>
                    )}
                  </div>
                </div>

                {(dueLabel || t.linkedNoteId || (t.descriptionMd && !expanded) || t.labels.length > 0) && (
                  <div
                    className={`${isRelaxed ? "mt-1.5" : "mt-1"} flex flex-wrap items-center gap-1.5`}
                    style={{ fontSize: metaFontSize }}
                  >
                    {dueLabel && (
                      <span
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 tabular-nums"
                        style={{
                          background: overdue
                            ? "var(--bg-active)"
                            : t.isRecurring
                              ? "var(--callout-warn-bg)"
                              : "var(--callout-tip-bg)",
                          color: overdue
                            ? "var(--accent)"
                            : t.isRecurring
                              ? "var(--warn-text)"
                              : "var(--calc-result)",
                        }}
                      >
                        {t.isRecurring ? <Repeat size={10.5} /> : <Calendar size={10.5} />}
                        {dueLabel}
                      </span>
                    )}
                    {t.deadline && (
                      <span
                        className="rounded-md px-1.5 py-0.5 tabular-nums"
                        style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                      >
                        Deadline {t.deadline.slice(0, 10)}
                      </span>
                    )}
                    {t.linkedNoteId && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLinkedNote(t.linkedNoteId!);
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:underline"
                        style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                      >
                        ↗ Linked note
                      </button>
                    )}
                    {t.labels.map((l) => (
                      <span
                        key={l}
                        className="rounded-md px-1.5 py-0.5"
                        style={{ background: "var(--bg-hover)", color: "var(--text-muted)" }}
                      >
                        #{l}
                      </span>
                    ))}
                    {!expanded && t.descriptionMd && (
                      <span
                        className={
                          isRelaxed
                            ? "w-full line-clamp-2 leading-relaxed"
                            : "max-w-md truncate"
                        }
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.descriptionMd.replace(/\*\*/g, "")}
                      </span>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Inline Things 3-style Expanded Task Editor */}
        {expanded && (
          <div className="mt-3 pl-7 space-y-3">
            <textarea
              rows={2}
              defaultValue={t.descriptionMd}
              placeholder="Add notes or context…"
              onBlur={(e) => {
                if (e.target.value !== t.descriptionMd) {
                  void onUpdateTask(t.id, { descriptionMd: e.target.value });
                }
              }}
              className="w-full resize-y rounded-lg px-3 py-2 text-[12.5px] leading-relaxed outline-none"
              style={{
                background: "var(--bg-sidebar)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            />

            {/* Subtasks */}
            <div className="space-y-1.5">
              {subtasks.map((st) => (
                <div key={st.id} className="flex items-center gap-2 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => void onToggleComplete(st.id, !st.completed)}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded border-[1.4px]"
                    style={{
                      borderColor: st.completed ? "var(--accent)" : "var(--border-strong)",
                      background: st.completed ? "var(--accent)" : "transparent",
                      color: "#fff",
                    }}
                  >
                    {st.completed && <Check size={9.5} strokeWidth={2.5} />}
                  </button>
                  <span
                    className={st.completed ? "line-through opacity-50" : ""}
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {st.title}
                  </span>
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!subtaskDraft.trim()) return;
                  void onQuickAdd(subtaskDraft.trim(), t.projectId, t.sectionId, t.id);
                  setSubtaskDraft("");
                }}
                className="flex items-center gap-1.5"
              >
                <Plus size={12} style={{ color: "var(--text-muted)" }} />
                <input
                  value={subtaskDraft}
                  onChange={(e) => setSubtaskDraft(e.target.value)}
                  placeholder="Add subtask…"
                  className="flex-1 bg-transparent text-[12px] outline-none"
                  style={{ color: "var(--text-secondary)" }}
                />
              </form>
            </div>

            {/* Metadata Controls */}
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <div
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1"
                style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
              >
                <Calendar size={12} style={{ color: "var(--text-muted)" }} />
                <input
                  value={dueEdit}
                  onChange={(e) => setDueEdit(e.target.value)}
                  onBlur={() => {
                    const trimmed = dueEdit.trim();
                    if (!trimmed && t.dueDate) {
                      void onUpdateTask(t.id, { clearDue: true });
                    } else if (trimmed && trimmed !== (t.dueString ?? t.dueDate?.slice(0, 10))) {
                      void onUpdateTask(t.id, { dueString: trimmed });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  placeholder="Due (e.g. tomorrow)"
                  className="w-[116px] bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                />
              </div>

              <div
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1"
                style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
              >
                <User size={12} style={{ color: "var(--text-muted)" }} />
                <select
                  value={t.assigneeId ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    void onUpdateTask(
                      t.id,
                      val
                        ? { assigneeRemoteId: val }
                        : { clearAssignee: true },
                    );
                  }}
                  className="bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                >
                  <option value="">Unassigned</option>
                  {collaborators.map((c) => (
                    <option key={c.remoteId} value={c.remoteId}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1"
                style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
              >
                <Flag size={12} style={{ color: ringColor }} />
                <select
                  value={t.priority}
                  onChange={(e) =>
                    void onUpdateTask(t.id, { priority: Number(e.target.value) as 1 | 2 | 3 | 4 })
                  }
                  className="bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                >
                  <option value={1}>P1 Urgent</option>
                  <option value={2}>P2 High</option>
                  <option value={3}>P3 Medium</option>
                  <option value={4}>P4 Normal</option>
                </select>
              </div>

              {t.remoteUrl && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(t.remoteUrl!)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <ExternalLink size={11.5} /> Todoist
                </button>
              )}

              {t.linkedNoteId ? (
                <span className="inline-flex items-center gap-1 rounded-lg px-2 py-1" style={{ background: "var(--bg-hover)" }}>
                  <button
                    type="button"
                    onClick={() => onOpenLinkedNote(t.linkedNoteId!)}
                    className="font-medium hover:underline"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    ↗ {notes.find((n) => n.id === t.linkedNoteId)?.title || "Linked note"}
                  </button>
                  {onLinkTaskToNote && (
                    <button
                      type="button"
                      onClick={() => void onLinkTaskToNote(t.id, null)}
                      className="ml-0.5 text-[10.5px] opacity-65 hover:opacity-100"
                      style={{ color: "var(--text-muted)" }}
                      title="Unlink note"
                    >
                      Unlink
                    </button>
                  )}
                </span>
              ) : (
                (onCreateNoteForTask || onLinkTaskToNote) && (
                  <span className="inline-flex items-center gap-1">
                    {onCreateNoteForTask && (
                      <button
                        type="button"
                        onClick={() => void onCreateNoteForTask(t.id)}
                        className="rounded-lg px-2 py-1 font-medium hover:bg-[var(--bg-active)]"
                        style={{
                          background: "var(--bg-sidebar)",
                          border: "1px solid var(--border-subtle)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        + New note
                      </button>
                    )}
                    {onLinkTaskToNote && notes.length > 0 && (
                      <select
                        aria-label="Link existing note"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) void onLinkTaskToNote(t.id, e.target.value);
                        }}
                        className="max-w-[130px] rounded-lg px-1.5 py-1 outline-none"
                        style={{
                          background: "var(--bg-sidebar)",
                          border: "1px solid var(--border-subtle)",
                          color: "var(--text-muted)",
                        }}
                      >
                        <option value="">Link note…</option>
                        {notes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title || "Untitled"}
                          </option>
                        ))}
                      </select>
                    )}
                  </span>
                )
              )}

              <button
                type="button"
                onClick={() => void onDeleteTask(t.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-[var(--danger-bg)]"
                style={{ color: "var(--danger-text)" }}
              >
                <Trash2 size={11.5} /> Delete
              </button>
            </div>

            {/* Task Comments */}
            <div className="pt-2 space-y-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
              {comments.map((c) => (
                <div key={c.id} className="text-[12px]">
                  <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                    {c.authorName}:
                  </span>{" "}
                  <span style={{ color: "var(--text-secondary)" }}>{c.contentMd}</span>
                </div>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!commentDraft.trim()) return;
                  const created = await onCreateComment(t.id, commentDraft.trim());
                  if (created) {
                    setCommentsByTask((prev) => ({
                      ...prev,
                      [t.id]: [...(prev[t.id] ?? []), created],
                    }));
                  }
                  setCommentDraft("");
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5"
                style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
              >
                <input
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder="Write a comment…"
                  className="flex-1 bg-transparent text-[12px] outline-none"
                  style={{ color: "var(--text-primary)" }}
                />
                <button
                  type="submit"
                  disabled={!commentDraft.trim()}
                  className="text-[var(--accent)] disabled:opacity-35"
                  aria-label="Send task comment"
                >
                  <Send size={12.5} />
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderQuickAdd = (defaultProjectId: string | null) => {
    const parsed = quickAdd.trim()
      ? parseTaskQuickAdd(quickAdd, collaborators, projects)
      : null;
    return (
      <div
        className="mt-6 rounded-xl p-3"
        style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quickAdd.trim()) return;
            await onQuickAdd(
              quickAdd.trim(),
              parsed?.project?.id ?? defaultProjectId,
              quickSectionId,
            );
            setQuickAdd("");
            setQuickSectionId(null);
          }}
          className="flex items-center gap-2"
        >
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
            style={{ background: "var(--bg-active)", color: "var(--accent)" }}
          >
            <Plus size={12.5} strokeWidth={2.5} />
          </span>
          <input
            ref={quickAddInputRef}
            value={quickAdd}
            onChange={(e) => setQuickAdd(e.target.value)}
            placeholder="Add task… try: Call vendor tomorrow @Priya p1 #ops"
            className="flex-1 bg-transparent text-[13px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          <button
            type="submit"
            disabled={!quickAdd.trim()}
            className="rounded-lg px-3 py-1 text-[12px] font-semibold disabled:opacity-40"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            Add
          </button>
        </form>
        {parsed && (parsed.dueString || parsed.assignee || parsed.priority < 4 || parsed.project || parsed.labels.length > 0) && (
          <div className="mt-2 pl-7 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span style={{ color: "var(--text-muted)" }}>Detected:</span>
            {parsed.dueString && (
              <span className="rounded px-1.5 py-0.5" style={{ background: "var(--callout-tip-bg)", color: "var(--calc-result)" }}>
                {parsed.isRecurring ? "↻ " : ""}{parsed.dueString}
              </span>
            )}
            {parsed.assignee && (
              <span className="rounded px-1.5 py-0.5" style={{ background: "var(--mention-group-bg)", color: "var(--mention-group-text)" }}>
                @{parsed.assignee.name}
              </span>
            )}
            {parsed.priority < 4 && (
              <span className="rounded px-1.5 py-0.5 font-semibold" style={{ background: "var(--bg-active)", color: "var(--accent)" }}>
                P{parsed.priority}
              </span>
            )}
            {parsed.project && (
              <span className="rounded px-1.5 py-0.5" style={{ background: "var(--bg-hover)", color: "var(--text-primary)" }}>
                #{parsed.project.name}
              </span>
            )}
            {parsed.labels.map((l) => (
              <span key={l} className="rounded px-1.5 py-0.5" style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}>
                #{l}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Build view body
  let content: React.ReactNode = null;

  if (scope.kind === "today") {
    const scopePool = rootTasks.filter(
      (t) =>
        !t.completed &&
        (showTeamTasks || isPersonalScheduleTask(t, myUid)) &&
        t.dueDate,
    );
    const overdue = scopePool.filter((t) => t.dueDate!.slice(0, 10) < today);
    const personalOverdue = overdue.filter((t) => isPersonalScheduleTask(t, myUid));
    const dueToday = scopePool.filter((t) => t.dueDate!.slice(0, 10) === today);
    content = (
      <>
        {overdue.length > 0 && (
          <div className={isCompact ? "mb-4" : "mb-7"}>
            <div
              className="flex items-center justify-between pb-1.5"
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--accent)" }}>
                Overdue · {overdue.length}
              </span>
              {personalOverdue.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onRescheduleOverdue()}
                  className="text-[11.5px] font-medium hover:underline"
                  style={{ color: "var(--accent)" }}
                >
                  {showTeamTasks ? "Reschedule mine to Today" : "Reschedule all to Today"}
                </button>
              )}
            </div>
            {overdue.map((t) => renderTaskRow(t, true))}
          </div>
        )}
        <div>
          <div className="pb-1.5" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Today
            </span>
          </div>
          {dueToday.length === 0 && overdue.length === 0 ? (
            <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
              All clear for today.
            </div>
          ) : (
            dueToday.map((t) => renderTaskRow(t, true))
          )}
        </div>
        {renderQuickAdd(inboxProject?.id ?? null)}
      </>
    );
  } else if (scope.kind === "upcoming") {
    const dated = rootTasks
      .filter(
        (t) =>
          !t.completed &&
          (showTeamTasks || isPersonalScheduleTask(t, myUid)) &&
          t.dueDate,
      )
      .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
    const grouped = new Map<string, TaskItem[]>();
    for (const t of dated) {
      const key = t.dueDate!.slice(0, 10);
      const list = grouped.get(key) ?? [];
      list.push(t);
      grouped.set(key, list);
    }
    content = (
      <>
        {grouped.size === 0 ? (
          <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
            No upcoming scheduled tasks.
          </div>
        ) : (
          Array.from(grouped.entries()).map(([dayKey, list]) => (
            <div key={dayKey} className="mb-6">
              <div className="pb-1.5" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                <span
                  className="text-[11.5px] font-semibold"
                  style={{ color: dayKey < today ? "var(--accent)" : "var(--text-secondary)" }}
                >
                  {formatDueLabel(dayKey, today)} · {dayKey}
                </span>
              </div>
              {list.map((t) => renderTaskRow(t, true))}
            </div>
          ))
        )}
        {renderQuickAdd(inboxProject?.id ?? null)}
      </>
    );
  } else if (scope.kind === "inbox") {
    const list = rootTasks.filter(
      (t) => !t.completed && (!t.projectId || t.projectId === inboxProject?.id),
    );
    content = (
      <>
        {list.length === 0 ? (
          <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
            Inbox zero.
          </div>
        ) : (
          list.map((t) => renderTaskRow(t, false))
        )}
        {renderQuickAdd(inboxProject?.id ?? null)}
      </>
    );
  } else if (scope.kind === "assigned") {
    const list = rootTasks.filter(
      (t) => !t.completed && account?.remoteUserId && t.assigneeId === account.remoteUserId,
    );
    content = (
      <>
        {list.length === 0 ? (
          <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
            No tasks currently assigned to you.
          </div>
        ) : (
          list.map((t) => renderTaskRow(t, true))
        )}
        {renderQuickAdd(inboxProject?.id ?? null)}
      </>
    );
  } else if (scope.kind === "from_notes") {
    const filtered = noteTasks.filter((nt) => {
      if (noteTaskFilter === "mine") {
        return activeOutlineUserId
          ? nt.mentionedUserIds.includes(activeOutlineUserId)
          : nt.mentionedUserIds.length > 0;
      }
      if (noteTaskFilter === "others") {
        return nt.mentionedUserIds.length > 0 &&
          (!activeOutlineUserId || !nt.mentionedUserIds.includes(activeOutlineUserId));
      }
      return true;
    });
    content = (
      <>
        <div className="mb-5 flex items-center gap-1.5">
          {([
            ["all", "All"],
            ["mine", "Assigned to me"],
            ["others", "Others"],
          ] as const).map(([id, label]) => {
            const active = noteTaskFilter === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setNoteTaskFilter(id)}
                className="rounded-full px-3 py-1 text-[12px] font-medium transition-colors"
                style={{
                  background: active ? "var(--bg-active)" : "var(--bg-sidebar)",
                  color: active ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
            No matching open tasks across your notes.
          </div>
        ) : (
          filtered.map((nt) => (
            <div
              key={`${nt.noteId}:${nt.lineIndex}`}
              data-density={density}
              className={`flex ${isCompact ? "items-center py-1.5" : isRelaxed ? "items-start py-3" : "items-start py-2.5"} gap-2.5`}
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <button
                type="button"
                onClick={() => void onToggleNoteTask(nt.noteId, nt.lineIndex, !nt.checked)}
                className={`${isCompact ? "" : "mt-0.5"} flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[4.5px] border-[1.6px]`}
                style={{
                  borderColor: nt.checked ? "var(--accent)" : "var(--border-strong)",
                  background: nt.checked ? "var(--accent)" : "transparent",
                  color: "#fff",
                }}
              >
                {nt.checked && <Check size={10} strokeWidth={2.5} />}
              </button>
              {isCompact ? (
                <div className="flex min-w-0 flex-1 items-center justify-between gap-2.5">
                  <span
                    className="truncate"
                    style={{ color: "var(--text-primary)", fontSize: titleFontSize }}
                  >
                    {nt.text}
                  </span>
                  <div
                    className="flex shrink-0 items-center gap-1.5"
                    style={{ fontSize: Math.max(10, metaFontSize - 0.5) }}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenLinkedNote(nt.noteId)}
                      className="max-w-[140px] truncate rounded px-1.5 py-[1px] hover:underline"
                      style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                    >
                      ↗ {nt.noteTitle}
                    </button>
                    {nt.linkedTodoistRemoteId ? (
                      <span
                        className="rounded px-1.5 py-[1px] font-medium"
                        style={{ background: "var(--callout-tip-bg)", color: "var(--calc-result)" }}
                      >
                        ✓ Synced
                      </span>
                    ) : account ? (
                      <button
                        type="button"
                        onClick={() => void onPromoteNoteTask(nt.noteId, nt.lineIndex)}
                        className="rounded px-1.5 py-[1px] hover:bg-[var(--bg-active)]"
                        style={{ background: "var(--bg-hover)", color: "var(--text-muted)" }}
                      >
                        → Todoist
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="min-w-0 flex-1">
                  <div style={{ color: "var(--text-primary)", fontSize: titleFontSize }}>
                    {nt.text}
                  </div>
                  <div
                    className="mt-1 flex flex-wrap items-center gap-1.5"
                    style={{ fontSize: metaFontSize }}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenLinkedNote(nt.noteId)}
                      className="rounded px-1.5 py-0.5 hover:underline"
                      style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                    >
                      ↗ {nt.noteTitle}
                    </button>
                    {nt.mentionedNames.map((nm) => (
                      <span
                        key={nm}
                        className="rounded px-1.5 py-0.5"
                        style={{ background: "var(--mention-user-bg)", color: "var(--mention-user-text)" }}
                      >
                        @{nm}
                      </span>
                    ))}
                    {nt.linkedTodoistRemoteId ? (
                      <span
                        className="rounded px-1.5 py-0.5 font-medium"
                        style={{ background: "var(--callout-tip-bg)", color: "var(--calc-result)" }}
                      >
                        ✓ Synced with Todoist
                      </span>
                    ) : account ? (
                      <button
                        type="button"
                        onClick={() => void onPromoteNoteTask(nt.noteId, nt.lineIndex)}
                        className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-active)]"
                        style={{ background: "var(--bg-hover)", color: "var(--text-muted)" }}
                      >
                        → Send to Todoist
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </>
    );
  } else if (scope.kind === "filter") {
    const list = rootTasks.filter((t) =>
      matchesTaskFilterQuery(t, activeFilter?.query || "", myUid, today),
    );
    content = (
      <>
        {list.length === 0 ? (
          <div className="py-10 text-center text-[13.5px]" style={{ color: "var(--text-muted)" }}>
            No tasks match this filter.
          </div>
        ) : (
          list.map((t) => renderTaskRow(t, true))
        )}
        {renderQuickAdd(inboxProject?.id ?? null)}
      </>
    );
  } else if (activeProject) {
    const projTasks = rootTasks.filter((t) => !t.completed && t.projectId === activeProject.id);
    const projSections = sections.filter((s) => s.projectId === activeProject.id);
    const unsectioned = projTasks.filter((t) => !t.sectionId);
    content = (
      <>
        {unsectioned.map((t) => renderTaskRow(t, false))}
        {projSections.map((sec) => {
          const secTasks = projTasks.filter((t) => t.sectionId === sec.id);
          const closed = collapsedSections.has(sec.id);
          return (
            <div key={sec.id} className="mt-6">
              <div
                className="flex items-center justify-between pb-1.5"
                style={{ borderBottom: "1px solid var(--border-subtle)" }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedSections((prev) => {
                      const next = new Set(prev);
                      if (next.has(sec.id)) next.delete(sec.id);
                      else next.add(sec.id);
                      return next;
                    })
                  }
                  className="flex items-center gap-1 text-[13px] font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  {closed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <span>{sec.name}</span>
                  <span className="ml-1 text-[11px] font-normal tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {secTasks.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuickSectionId(sec.id)}
                  className="text-[11px] hover:underline"
                  style={{ color: "var(--text-muted)" }}
                >
                  + Add
                </button>
              </div>
              {!closed && secTasks.map((t) => renderTaskRow(t, false))}
            </div>
          );
        })}
        {renderQuickAdd(activeProject.id)}
      </>
    );
  }

  return (
    <main
      className="flex h-full min-w-0 flex-1 flex-col overflow-y-auto px-8 sm:px-12 pt-8 pb-24"
      style={{ background: "var(--bg-editor)", fontFamily: fontFamilyCss }}
    >
      <div
        className="mx-auto w-full transition-[max-width] duration-150"
        style={{ maxWidth: containerMaxWidth }}
      >
        <h1
          className="font-bold tracking-[-0.025em]"
          style={{
            color: "var(--text-primary)",
            fontSize: Math.round(taskFontSize * 1.72),
            lineHeight: 1.2,
          }}
        >
          {heading.title}
        </h1>
        {(heading.sub || teamScheduleCount > 0) && (
          <div
            className="mt-0.5 mb-6 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]"
            style={{ color: "var(--text-muted)" }}
          >
            {heading.sub && <span>{heading.sub}</span>}
            {teamScheduleCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowTeamTasks((v) => !v)}
                  className="hover:underline"
                  style={{
                    color: showTeamTasks ? "var(--accent)" : "var(--text-muted)",
                    fontSize: 11.5,
                  }}
                >
                  {showTeamTasks
                    ? "Showing team · Mine only"
                    : `Show team (${teamScheduleCount})`}
                </button>
              </>
            )}
          </div>
        )}
        {content}
      </div>
    </main>
  );
};
