import React, { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import TaskList from "@tiptap/extension-task-list";
import { TableKit } from "@tiptap/extension-table";
import Placeholder from "@tiptap/extension-placeholder";
import Typography from "@tiptap/extension-typography";
import { DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { all, createLowlight } from "lowlight";
import {
  AlertTriangle,
  Bold,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clipboard,
  ClipboardCopy,
  Code,
  Columns,
  Copy,
  ExternalLink,
  FileText,
  Folder,
  Hash,
  Heading2,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListTree,
  Maximize2,
  Quote,
  Rows,
  Scissors,
  Search,
  Send,
  SmilePlus,
  Strikethrough,
  Table2,
  Trash2,
  Type,
  Underline as UnderlineIcon,
  Users,
  X,
} from "lucide-react";
import { api, countNoteTasksClient, openExternalUrl } from "../lib/api";
import { OutNoteAttachment } from "../lib/attachmentExtension";
import {
  cleanImageAlt,
  fileToDataUrl,
  inferMimeType,
  isImageFile,
  primeAttachmentCache,
  resolveAttachmentSrc,
} from "../lib/attachments";
import {
  computePresetWidth,
  detectActiveWidthPreset,
  IMAGE_WIDTH_PRESETS,
  OutNoteImage,
  type ImageLightboxState,
} from "../lib/imageExtension";
import { evaluateNoteLines, type CalcLineInput } from "../lib/calculator";
import { Callout } from "../lib/calloutExtension";
import { extractDisplayEmoji } from "../lib/emojiIcons";
import {
  extractEditorHeadings,
  HeadingFold,
  resetHeadingFolds,
  toggleHeadingFold,
  unfoldHeading,
} from "../lib/headingFoldExtension";
import {
  looksLikeMarkdown,
  OutNoteDetails,
  OutNoteHighlight,
  OutNoteItalic,
  OutNoteMarkdownShortcuts,
  OutNoteSubscript,
  OutNoteSuperscript,
  OutNoteTaskItem,
} from "../lib/markdownExtensions";
import { OutNoteMathBlock, OutNoteMathInline } from "../lib/mathExtension";
import { OutlineMention } from "../lib/mentionExtension";
import {
  buildMentionGroups,
  detectMentionTrigger,
  type MentionOption,
} from "../lib/mentionItems";
import { OutNoteCodeBlock } from "../lib/mermaidCodeBlock";
import {
  collectSelectedUnlinkedTasks,
  collectUnlinkedTasksUnderHeading,
  findActiveUnlinkedTaskLine,
  findMarkdownLineForTaskPos,
  NoteTaskBridge,
  refreshNoteTaskBridgeDecorations,
  type DetectedNoteTask,
} from "../lib/noteTaskBridgeExtension";
import { InNoteSearch, inNoteSearchKey } from "../lib/searchHighlight";
import {
  ParagraphSpotlight,
  refreshSpotlightDecorations,
} from "../lib/spotlightExtension";
import { InlineTagHighlight } from "../lib/tagDecoration";
import { detectTagTrigger } from "../lib/tagAutocomplete";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import { TodoistTaskLink } from "../lib/todoistLinkExtension";
import type {
  AppSettings,
  Collection,
  ConflictResolution,
  Note,
  NoteSummary,
  PromoteTaskOptions,
  TagCount,
  TaskCollaborator,
  TaskComment,
  TaskItem,
  TaskProject,
  UpdateTaskPatch,
  Workspace,
  WorkspaceGroup,
  WorkspaceUser,
} from "../lib/types";
import type { ContextMenuEntry, ContextMenuState } from "./ContextMenu";
import { EmojiIconPicker } from "./EmojiIconPicker";
import { ImageLightbox } from "./ImageLightbox";
import {
  TaskBridgePopover,
  type TaskBridgePopoverState,
} from "./TaskBridgePopover";
import { TocPopover } from "./TocPopover";

const lowlight = createLowlight(all);

interface EditorPaneProps {
  workspace: Workspace | null;
  note: Note | null;
  externalReloadVersion: number;
  settings: AppSettings;
  findOpen: boolean;
  onCloseFind: () => void;
  onSaveContent: (noteId: string, title: string, contentMd: string) => void;
  onStatsChange: (words: number, chars: number) => void;
  onResolveConflict: (noteId: string, resolution: ConflictResolution) => void;
  onReauthSso: () => void;
  authExpired: boolean;
  onNavigateInternalLink: (target: string) => void;
  onSelectCollection: (workspaceId: string, collectionId: string) => void;
  onSelectTag: (tag: string) => void;
  workspaceUsers: WorkspaceUser[];
  workspaceGroups: WorkspaceGroup[];
  workspaceNotes: NoteSummary[];
  workspaceCollections: Collection[];
  backlinks: NoteSummary[];
  onNotify?: (msg: string) => void;
  hasTaskAccount?: boolean;
  todoistTasks?: TaskItem[];
  todoistProjects?: TaskProject[];
  todoistCollaborators?: TaskCollaborator[];
  defaultTaskProjectId?: string | null;
  onOpenTodoistTask?: (remoteId: string) => void;
  onPromoteTaskLine?: (
    noteId: string,
    lineIndex: number,
    projectId: string | null,
    options?: PromoteTaskOptions,
    freshMd?: string,
  ) => Promise<void>;
  onBatchPromoteTaskLines?: (
    noteId: string,
    items: DetectedNoteTask[],
    projectId: string | null,
    dueString: string | null,
    freshMd?: string,
  ) => Promise<void>;
  onToggleTodoistTask?: (taskId: string, completed: boolean) => Promise<void>;
  onUpdateTodoistTask?: (taskId: string, patch: UpdateTaskPatch) => Promise<void>;
  onLoadTaskComments?: (taskId: string) => Promise<TaskComment[]>;
  onCreateTaskComment?: (taskId: string, content: string) => Promise<TaskComment | null>;
  onLinkTaskToNote?: (taskId: string, noteId: string | null) => Promise<void>;
  promoteTaskTriggerVersion?: number;
  tocOpen?: boolean;
  onToggleToc?: () => void;
  isDailyNote?: boolean;
  todayTasksCount?: number;
  onPullTodayTasksIntoNote?: (noteId: string) => Promise<void>;
  onSetNoteIcon?: (noteId: string, icon: string | null) => Promise<void>;
  iconPickerTriggerVersion?: number;
  allTags?: TagCount[];
  workspaces?: Workspace[];
  onOpenFind?: () => void;
  onOpenContextMenu?: (menu: ContextMenuState) => void;
}

interface CalcRow {
  id: string;
  top: number;
  height: number;
  display: string;
  el: HTMLElement;
  subLineIndex: number;
  subLineCount: number;
}

interface SlashItem {
  id: string;
  label: string;
  desc: string;
  run: (editor: NonNullable<ReturnType<typeof useEditor>>) => void;
}

const SLASH_ITEMS: SlashItem[] = [
  {
    id: "h1",
    label: "Heading 1",
    desc: "Title",
    run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    label: "Heading 2",
    desc: "Section",
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    label: "Heading 3",
    desc: "Sub-section",
    run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "task",
    label: "Checklist",
    desc: "[] to-do items",
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bullet list",
    desc: "Simple list",
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "ol",
    label: "Numbered list",
    desc: "Ordered items",
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "toggle",
    label: "Toggle section",
    desc: "+++ or >>>",
    run: (e) => e.chain().focus().setDetails().run(),
  },
  {
    id: "date",
    label: "Date",
    desc: "Insert today",
    run: (e) => {
      const today = new Date();
      const label = today.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      e.chain().focus().insertContent(`${label} `).run();
    },
  },
  {
    id: "time",
    label: "Time",
    desc: "Current time",
    run: (e) => {
      const label = new Date().toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      e.chain().focus().insertContent(`${label} `).run();
    },
  },
  {
    id: "datetime",
    label: "Date & Time",
    desc: "Timestamp",
    run: (e) => {
      const now = new Date();
      const dateStr = now.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      const timeStr = now.toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      e.chain().focus().insertContent(`${dateStr} ${timeStr} `).run();
    },
  },
  {
    id: "math",
    label: "Math block",
    desc: "$$ LaTeX $$",
    run: (e) => e.chain().focus().insertMathBlock("").run(),
  },
  {
    id: "mermaid",
    label: "Mermaid diagram",
    desc: "Flowchart / sequence",
    run: (e) =>
      e
        .chain()
        .focus()
        .setCodeBlock({ language: "mermaid" })
        .insertContent("flowchart LR\n  A[Start] --> B[Done]")
        .run(),
  },
  {
    id: "highlight",
    label: "Highlight",
    desc: "==marked text==",
    run: (e) => e.chain().focus().toggleHighlight().run(),
  },
  {
    id: "callout-tip",
    label: "Tip callout",
    desc: ":::tip box",
    run: (e) => e.chain().focus().toggleCallout("tip").run(),
  },
  {
    id: "callout-info",
    label: "Info callout",
    desc: ":::info box",
    run: (e) => e.chain().focus().toggleCallout("info").run(),
  },
  {
    id: "callout-warning",
    label: "Warning callout",
    desc: ":::warning box",
    run: (e) => e.chain().focus().toggleCallout("warning").run(),
  },
  {
    id: "callout-success",
    label: "Success callout",
    desc: ":::success box",
    run: (e) => e.chain().focus().toggleCallout("success").run(),
  },
  {
    id: "quote",
    label: "Quote",
    desc: "Blockquote",
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "code",
    label: "Code block",
    desc: "Highlighted snippet",
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "table",
    label: "Table",
    desc: "3 × 3 grid",
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "image",
    label: "Image",
    desc: "PNG, JPG, GIF, WebP",
    run: () => {},
  },
  {
    id: "attach",
    label: "Attach file / PDF",
    desc: "PDF, doc, or archive",
    run: () => {},
  },
  {
    id: "hr",
    label: "Divider",
    desc: "Horizontal line",
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
];

export const EditorPane: React.FC<EditorPaneProps> = ({
  workspace,
  note,
  externalReloadVersion,
  settings,
  findOpen,
  onCloseFind,
  onSaveContent,
  onStatsChange,
  onResolveConflict,
  onReauthSso,
  authExpired,
  onNavigateInternalLink,
  onSelectCollection,
  onSelectTag,
  workspaceUsers,
  workspaceGroups,
  workspaceNotes,
  workspaceCollections,
  backlinks,
  onNotify,
  hasTaskAccount = false,
  todoistTasks = [],
  todoistProjects = [],
  todoistCollaborators = [],
  defaultTaskProjectId = null,
  onOpenTodoistTask,
  onPromoteTaskLine,
  onBatchPromoteTaskLines,
  onToggleTodoistTask,
  onUpdateTodoistTask,
  onLoadTaskComments,
  onCreateTaskComment,
  onLinkTaskToNote,
  promoteTaskTriggerVersion = 0,
  tocOpen = false,
  onToggleToc,
  isDailyNote = false,
  todayTasksCount = 0,
  onPullTodayTasksIntoNote,
  onSetNoteIcon,
  iconPickerTriggerVersion = 0,
  allTags = [],
  workspaces = [],
  onOpenFind,
  onOpenContextMenu,
}) => {
  const [title, setTitle] = useState(note?.title ?? "");
  const [wordCount, setWordCount] = useState(0);
  const [inTable, setInTable] = useState(false);
  const [calcRows, setCalcRows] = useState<CalcRow[]>([]);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const iconTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [slashState, setSlashState] = useState<{
    open: boolean;
    filter: string;
    top: number;
    left: number;
  }>({ open: false, filter: "", top: 0, left: 0 });
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionState, setMentionState] = useState<{
    open: boolean;
    query: string;
    top: number;
    left: number;
  }>({ open: false, query: "", top: 0, left: 0 });
  const [mentionIndex, setMentionIndex] = useState(0);
  const [tagMenuState, setTagMenuState] = useState<{
    open: boolean;
    query: string;
    top: number;
    left: number;
  }>({ open: false, query: "", top: 0, left: 0 });
  const [tagMenuIndex, setTagMenuIndex] = useState(0);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [showConflictDiff, setShowConflictDiff] = useState(false);
  const [bridgePopover, setBridgePopover] = useState<TaskBridgePopoverState | null>(null);
  const [dismissedPullPromptNoteId, setDismissedPullPromptNoteId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<ImageLightboxState | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  const [findTerm, setFindTerm] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findTotal, setFindTotal] = useState(0);

  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const calcOuterRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileDragDepthRef = useRef(0);
  const uploadSeqRef = useRef(0);
  const noteRef = useRef<Note | null>(note);
  const titleRef = useRef(title);
  const workspaceRef = useRef<Workspace | null>(workspace);
  const typewriterRef = useRef(settings.typewriterMode);
  const showCalcRef = useRef(Boolean(settings.showCalculator));
  const spotlightRef = useRef(Boolean(settings.paragraphSpotlight));
  const hasTaskAccountRef = useRef(hasTaskAccount);
  const todoistTasksRef = useRef(todoistTasks);
  const allTagsRef = useRef(allTags);
  const onLinkTaskToNoteRef = useRef(onLinkTaskToNote);
  const onSaveContentRef = useRef(onSaveContent);
  const onNotifyRef = useRef(onNotify);
  const suppressUpdateRef = useRef(false);
  const loadedKeyRef = useRef<string>("");
  const handleSetLinkRef = useRef<() => void>(() => {});
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const recomputeCalcRef = useRef<() => void>(() => {});
  const uploadFilesRef = useRef<(files: File[], insertAtPos?: number) => Promise<void>>(
    async () => {},
  );

  noteRef.current = note;
  titleRef.current = title;
  workspaceRef.current = workspace;
  typewriterRef.current = settings.typewriterMode;
  showCalcRef.current = Boolean(settings.showCalculator);
  spotlightRef.current = Boolean(settings.paragraphSpotlight);
  hasTaskAccountRef.current = hasTaskAccount;
  todoistTasksRef.current = todoistTasks;
  allTagsRef.current = allTags;
  onLinkTaskToNoteRef.current = onLinkTaskToNote;
  onSaveContentRef.current = onSaveContent;
  onNotifyRef.current = onNotify;

  const isExternalFileDrag = (dt: DataTransfer | null): boolean => {
    if (!dt) return false;
    const types = Array.from(dt.types ?? []);
    if (!types.includes("Files")) return false;
    if (
      types.includes("application/x-outnote-note") ||
      types.includes("application/x-outnote-todoist-task") ||
      types.includes("application/x-outnote-note-task")
    ) {
      return false;
    }
    return true;
  };

  const findUploadingImagePos = (
    ed: NonNullable<ReturnType<typeof useEditor>>,
    uploadId: string,
  ): { pos: number; size: number; attrs: Record<string, unknown> } | null => {
    let found: { pos: number; size: number; attrs: Record<string, unknown> } | null = null;
    ed.state.doc.descendants((node, pos) => {
      if (found) return false;
      if (node.type.name === "image" && node.attrs.uploadId === uploadId) {
        found = {
          pos,
          size: node.nodeSize,
          attrs: { ...(node.attrs as Record<string, unknown>) },
        };
        return false;
      }
      return true;
    });
    return found;
  };

  uploadFilesRef.current = async (files: File[], insertAtPos?: number) => {
    const ws = workspaceRef.current;
    const currentNote = noteRef.current;
    const ed = editorRef.current;
    if (!ws || !currentNote || !ed || files.length === 0) return;

    const targetNoteId = currentNote.id;
    const targetWsId = ws.id;

    interface PendingImageUpload {
      kind: "image";
      file: File;
      filename: string;
      mime: string;
      alt: string;
      uploadId: string;
      objectUrl: string | null;
      previewSrc: string;
      preRead?: { dataUrl: string; base64: string };
    }
    interface PendingAttachmentUpload {
      kind: "file";
      file: File;
      filename: string;
      mime: string;
    }

    const queue: Array<PendingImageUpload | PendingAttachmentUpload> = [];
    for (const file of files) {
      const mime = inferMimeType(file);
      if (isImageFile(file)) {
        const filename = file.name || "pasted-image.png";
        const uploadId = `outnote-upload-${Date.now()}-${++uploadSeqRef.current}`;
        let objectUrl: string | null = null;
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          try {
            objectUrl = URL.createObjectURL(file) || null;
          } catch {
            objectUrl = null;
          }
        }
        let previewSrc = objectUrl || "";
        let preRead: { dataUrl: string; base64: string } | undefined;
        if (!previewSrc) {
          try {
            preRead = await fileToDataUrl(file);
            previewSrc = preRead.dataUrl;
          } catch {
            previewSrc = "";
          }
        }
        queue.push({
          kind: "image",
          file,
          filename,
          mime,
          alt: cleanImageAlt(file.name),
          uploadId,
          objectUrl,
          previewSrc,
          preRead,
        });
      } else {
        queue.push({
          kind: "file",
          file,
          filename: file.name || "attachment",
          mime,
        });
      }
    }

    // Insert optimistic preview nodes for all images immediately in exact drop/paste order
    const pendingImages = queue.filter((q): q is PendingImageUpload => q.kind === "image");
    if (pendingImages.length > 0 && noteRef.current?.id === targetNoteId) {
      const optimisticNodes = pendingImages.map((img) => ({
        type: "image",
        attrs: {
          src: img.previewSrc,
          previewSrc: img.previewSrc,
          alt: img.alt || null,
          uploadId: img.uploadId,
          uploading: true,
        },
      }));
      if (insertAtPos !== undefined) {
        const safePos = Math.max(0, Math.min(insertAtPos, ed.state.doc.content.size));
        ed.chain().focus().insertContentAt(safePos, optimisticNodes).run();
      } else {
        ed.chain().focus().insertContent(optimisticNodes).run();
      }
    }

    // Process uploads cleanly without losing cursor or user edits made while uploading
    for (const item of queue) {
      if (item.kind === "image") {
        try {
          const { dataUrl, base64 } = item.preRead ?? (await fileToDataUrl(item.file));
          const url = await api.uploadImage(
            targetWsId,
            targetNoteId,
            item.filename,
            item.mime,
            base64,
          );
          primeAttachmentCache(targetWsId, url, dataUrl);

          const liveEd = editorRef.current;
          if (liveEd && noteRef.current?.id === targetNoteId) {
            const located = findUploadingImagePos(liveEd, item.uploadId);
            if (located) {
              const tr = liveEd.state.tr.setNodeMarkup(located.pos, undefined, {
                ...located.attrs,
                src: url,
                uploading: false,
                uploadId: null,
                previewSrc: null,
              });
              liveEd.view.dispatch(tr);
            }
          }
        } catch (err) {
          const liveEd = editorRef.current;
          if (liveEd && noteRef.current?.id === targetNoteId) {
            const located = findUploadingImagePos(liveEd, item.uploadId);
            if (located) {
              const tr = liveEd.state.tr.delete(located.pos, located.pos + located.size);
              liveEd.view.dispatch(tr);
            }
          }
          onNotifyRef.current?.(
            err instanceof Error ? err.message : `Could not upload ${item.filename}`,
          );
        } finally {
          if (
            item.objectUrl &&
            typeof URL !== "undefined" &&
            typeof URL.revokeObjectURL === "function"
          ) {
            URL.revokeObjectURL(item.objectUrl);
          }
        }
      } else {
        try {
          const { base64 } = await fileToDataUrl(item.file);
          const url = await api.uploadAttachment(
            targetWsId,
            targetNoteId,
            item.filename,
            item.mime,
            base64,
          );
          const liveEd = editorRef.current;
          if (liveEd && noteRef.current?.id === targetNoteId) {
            const content = {
              type: "fileAttachment",
              attrs: {
                title: item.filename,
                href: url,
                size: item.file.size > 0 ? item.file.size : null,
              },
            };
            if (insertAtPos !== undefined && pendingImages.length === 0) {
              const safePos = Math.max(0, Math.min(insertAtPos, liveEd.state.doc.content.size));
              liveEd.chain().focus().insertContentAt(safePos, content).run();
            } else {
              liveEd.chain().focus().insertContent(content).run();
            }
          }
          onNotifyRef.current?.(`Attached ${item.filename}`);
        } catch (err) {
          onNotifyRef.current?.(
            err instanceof Error ? err.message : `Could not attach ${item.filename}`,
          );
        }
      }
    }
  };

  const emitStats = (text: string) => {
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    setWordCount(words);
    onStatsChange(words, text.length);
  };

  const scrollToActiveMatch = (ed: NonNullable<ReturnType<typeof useEditor>>, idx: number) => {
    const pluginState = inNoteSearchKey.getState(ed.state);
    if (!pluginState || pluginState.matches.length === 0) return;
    const target = pluginState.matches[idx % pluginState.matches.length];
    const container = scrollWrapRef.current;
    if (!target || !container) return;
    const coords = ed.view.coordsAtPos(target.from);
    const box = container.getBoundingClientRect();
    if (coords.top < box.top + 60 || coords.bottom > box.bottom - 60) {
      container.scrollTop += coords.top - box.top - box.height * 0.35;
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        italic: false,
        link: {
          openOnClick: false,
          autolink: true,
        },
      }),
      OutNoteItalic,
      Markdown,
      Callout,
      OutlineMention,
      TodoistTaskLink,
      NoteTaskBridge.configure({
        isEnabled: () => hasTaskAccountRef.current,
      }),
      HeadingFold,
      ParagraphSpotlight.configure({
        isEnabled: () => spotlightRef.current,
      }),
      OutNoteMathInline,
      OutNoteMathBlock,
      OutNoteHighlight,
      OutNoteSubscript,
      OutNoteSuperscript,
      InlineTagHighlight,
      InNoteSearch,
      TaskList,
      OutNoteTaskItem.configure({ nested: true }),
      OutNoteDetails.configure({
        persist: true,
        HTMLAttributes: { class: "outnote-details" },
      }),
      DetailsSummary,
      DetailsContent,
      TableKit,
      OutNoteImage.configure({
        inline: false,
        allowBase64: true,
        getWorkspaceId: () => workspaceRef.current?.id ?? null,
        getWorkspaceKind: () => workspaceRef.current?.kind ?? null,
        onPreviewImage: (info) => setLightboxImage(info),
        onOpenImage: async (src, alt) => {
          const ws = workspaceRef.current;
          if (!ws) return;
          await api.openAttachment(ws.id, src, alt || "image");
        },
        onNotify: (msg) => onNotifyRef.current?.(msg),
      }),
      OutNoteAttachment.configure({
        getWorkspaceId: () => workspaceRef.current?.id ?? null,
        onOpenAttachment: async (href, filename) => {
          const ws = workspaceRef.current;
          if (!ws) return;
          await api.openAttachment(ws.id, href, filename);
        },
        onNotify: (msg) => onNotifyRef.current?.(msg),
      }),
      Typography,
      Placeholder.configure({
        placeholder: "Start writing… (type [] for a task, @ to mention, or / for blocks)",
      }),
      OutNoteCodeBlock.configure({ lowlight }),
      OutNoteMarkdownShortcuts.configure({
        onRequestLink: () => handleSetLinkRef.current(),
      }),
    ],
    content: note?.contentMd ?? "",
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: "outnote-editor",
        spellcheck: settings.spellcheck ? "true" : "false",
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const mentionEl = target?.closest(".outnote-mention[data-mention-type]") as HTMLElement | null;
        if (mentionEl) {
          const mType = mentionEl.getAttribute("data-mention-type");
          const modelId = mentionEl.getAttribute("data-model-id") || "";
          if (mType === "document" && modelId) {
            event.preventDefault();
            onNavigateInternalLink(`/doc/${modelId}`);
            return true;
          }
          if (mType === "collection" && modelId && workspaceRef.current) {
            event.preventDefault();
            onSelectCollection(workspaceRef.current.id, modelId);
            return true;
          }
        }
        const wikiEl = target?.closest("[data-outnote-wikilink]") as HTMLElement | null;
        if (wikiEl) {
          const dest = wikiEl.getAttribute("data-outnote-wikilink");
          if (dest) {
            event.preventDefault();
            onNavigateInternalLink(dest);
            return true;
          }
        }
        const tagEl = target?.closest("[data-outnote-tag]") as HTMLElement | null;
        if (tagEl) {
          const tag = tagEl.getAttribute("data-outnote-tag");
          if (tag) {
            event.preventDefault();
            onSelectTag(tag);
            return true;
          }
        }
        const anchor = target?.closest("a");
        if (anchor) {
          const href = anchor.getAttribute("href") || "";
          if (href.startsWith("/doc/") || href.startsWith("[[")) {
            event.preventDefault();
            onNavigateInternalLink(href);
            return true;
          }
          if (href.startsWith("http://") || href.startsWith("https://")) {
            event.preventDefault();
            void openExternalUrl(href);
            return true;
          }
        }
        return false;
      },
      handleDOMEvents: {
        click(_view, event) {
          const target = event.target as HTMLElement | null;
          const ed = editorRef.current;

          const foldEl = target?.closest(
            ".outnote-heading-fold-btn[data-heading-pos], .outnote-heading-fold-badge[data-heading-pos]",
          ) as HTMLElement | null;
          if (foldEl && ed) {
            event.preventDefault();
            event.stopPropagation();
            const hPos = Number(foldEl.getAttribute("data-heading-pos"));
            if (Number.isFinite(hPos)) toggleHeadingFold(ed, hPos);
            return true;
          }

          const sendBtn = target?.closest(".outnote-task-send-btn[data-task-pos]") as HTMLElement | null;
          if (sendBtn && ed && hasTaskAccountRef.current) {
            event.preventDefault();
            event.stopPropagation();
            const taskPos = Number(sendBtn.getAttribute("data-task-pos"));
            const detected = Number.isFinite(taskPos)
              ? findMarkdownLineForTaskPos(ed, taskPos)
              : null;
            if (detected) {
              const rect = sendBtn.getBoundingClientRect();
              setBridgePopover({
                mode: "send",
                top: rect.bottom + 6,
                left: rect.left - 240,
                task: detected,
              });
              return true;
            }
          }

          const sectionBtn = target?.closest(".outnote-section-send-btn[data-heading-pos]") as HTMLElement | null;
          if (sectionBtn && ed && hasTaskAccountRef.current) {
            event.preventDefault();
            event.stopPropagation();
            const headingPos = Number(sectionBtn.getAttribute("data-heading-pos"));
            const items = Number.isFinite(headingPos)
              ? collectUnlinkedTasksUnderHeading(ed, headingPos)
              : [];
            if (items.length > 0) {
              const rect = sectionBtn.getBoundingClientRect();
              setBridgePopover({
                mode: "batch",
                top: rect.bottom + 6,
                left: rect.left,
                tasks: items,
              });
              return true;
            }
          }

          const tdEl = target?.closest(".outnote-todoist-pill[data-todoist-task-id]") as HTMLElement | null;
          if (tdEl) {
            const remoteId = tdEl.getAttribute("data-todoist-task-id") || "";
            if (remoteId) {
              event.preventDefault();
              event.stopPropagation();
              const matched = todoistTasksRef.current.find((t) => t.remoteId === remoteId);
              if (matched) {
                const rect = tdEl.getBoundingClientRect();
                setBridgePopover({
                  mode: "peek",
                  top: rect.bottom + 6,
                  left: rect.left,
                  taskId: matched.id,
                });
                return true;
              }
              if (onOpenTodoistTask) {
                onOpenTodoistTask(remoteId);
                return true;
              }
            }
          }
          return false;
        },
        dragstart(_view, event) {
          const target = event.target as HTMLElement | null;
          const handle = target?.closest(".outnote-task-drag-handle[data-task-pos]") as HTMLElement | null;
          const ed = editorRef.current;
          const currNote = noteRef.current;
          if (!handle || !ed || !currNote || !event.dataTransfer) return false;
          const taskPos = Number(handle.getAttribute("data-task-pos"));
          const detected = Number.isFinite(taskPos)
            ? findMarkdownLineForTaskPos(ed, taskPos)
            : null;
          if (!detected) return false;
          event.dataTransfer.effectAllowed = "copyMove";
          event.dataTransfer.setData(
            "application/x-outnote-note-task",
            JSON.stringify({
              noteId: currNote.id,
              lineIndex: detected.lineIndex,
              text: detected.text,
              freshMd: ed.getMarkdown(),
            }),
          );
          return true;
        },
        dragover(_view, event) {
          const types = Array.from(event.dataTransfer?.types ?? []);
          if (
            !types.includes("application/x-outnote-todoist-task") &&
            !types.includes("Files")
          ) {
            return false;
          }
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
          return true;
        },
        drop(view, event) {
          const raw = event.dataTransfer?.getData("application/x-outnote-todoist-task");
          const ed = editorRef.current;
          const currNote = noteRef.current;
          if (raw && ed && currNote) {
            event.preventDefault();
            try {
              const payload = JSON.parse(raw) as {
                taskId: string;
                remoteId: string;
                title: string;
                projectName?: string;
                dueLabel?: string;
              };
              const badge = payload.dueLabel
                ? `✓ ${payload.projectName || "Todoist"} · ${payload.dueLabel}`
                : `✓ ${payload.projectName || "Todoist"}`;
              const mdLine = `- [ ] ${payload.title} [${badge}](todoist://task/${payload.remoteId})`;
              const dropPos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
              const insertAt = dropPos ?? view.state.doc.content.size;
              ed.chain().focus().insertContentAt(insertAt, mdLine, { contentType: "markdown" }).run();
              onSaveContentRef.current(currNote.id, titleRef.current, ed.getMarkdown());
              if (payload.taskId && onLinkTaskToNoteRef.current) {
                void onLinkTaskToNoteRef.current(payload.taskId, currNote.id);
              }
              onNotifyRef.current?.(`Embedded “${payload.title}”`);
            } catch {
              // Ignore malformed drag payload
            }
            return true;
          }

          const droppedFiles = Array.from(event.dataTransfer?.files ?? []);
          if (droppedFiles.length > 0 && ed && currNote) {
            event.preventDefault();
            fileDragDepthRef.current = 0;
            setIsFileDragOver(false);
            const dropPos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void uploadFilesRef.current(droppedFiles, dropPos);
            return true;
          }
          return false;
        },
      },
      handlePaste(_view, event) {
        const items = Array.from(event.clipboardData?.items ?? []);
        const itemFiles = items
          .filter((i) => i.kind === "file")
          .map((i) => i.getAsFile())
          .filter((f): f is File => f !== null);
        const clipboardFiles =
          itemFiles.length > 0
            ? itemFiles
            : Array.from(event.clipboardData?.files ?? []);
        const ws = workspaceRef.current;
        const currentNote = noteRef.current;
        if (clipboardFiles.length > 0 && ws && currentNote) {
          event.preventDefault();
          void uploadFilesRef.current(clipboardFiles);
          return true;
        }

        // Smart Markdown paste: convert plain-text Markdown into rich blocks automatically
        const html = event.clipboardData?.getData("text/html") ?? "";
        const plain = event.clipboardData?.getData("text/plain") ?? "";
        if (!html && plain && looksLikeMarkdown(plain) && editorRef.current) {
          event.preventDefault();
          editorRef.current.commands.insertContent(plain, { contentType: "markdown" });
          return true;
        }
        return false;
      },
    },
    onSelectionUpdate({ editor: ed }) {
      setInTable(ed.isFocused && ed.isActive("table"));
      if (typewriterRef.current && scrollWrapRef.current) {
        const container = scrollWrapRef.current;
        const { $from } = ed.state.selection;
        const coords = ed.view.coordsAtPos($from.pos);
        const box = container.getBoundingClientRect();
        const delta = coords.top - (box.top + box.height * 0.45);
        if (Math.abs(delta) > 36) {
          container.scrollTop += delta;
        }
      }
    },
    onUpdate({ editor: ed }) {
      if (suppressUpdateRef.current) return;
      const currentNote = noteRef.current;
      if (!currentNote) return;

      const md = ed.getMarkdown();
      emitStats(ed.getText());
      onSaveContent(currentNote.id, titleRef.current, md);
      setInTable(ed.isActive("table"));

      // Anchor slash menu directly below active cursor
      const { $from } = ed.state.selection;
      const blockText = $from.parent.textContent;
      if ($from.parent.type.name === "paragraph" && /^\/[a-zA-Z0-9]*$/.test(blockText)) {
        const coords = ed.view.coordsAtPos($from.pos);
        const menuWidth = 256;
        const menuHeight = 300;
        const left = Math.max(16, Math.min(coords.left, window.innerWidth - menuWidth - 16));
        const top =
          coords.bottom + 8 + menuHeight > window.innerHeight
            ? Math.max(52, coords.top - menuHeight - 6)
            : coords.bottom + 8;
        setSlashState({
          open: true,
          filter: blockText.slice(1).toLowerCase(),
          top,
          left,
        });
        setSlashIndex(0);
        setMentionState((m) => (m.open ? { ...m, open: false } : m));
        setTagMenuState((t) => (t.open ? { ...t, open: false } : t));
      } else {
        setSlashState((s) => (s.open ? { ...s, open: false } : s));

        // Anchor @mention menu (People/Groups on Outline; Docs/Collections/Dates everywhere)
        const allowMention =
          $from.parent.type.name === "paragraph" ||
          $from.parent.type.name === "heading" ||
          $from.parent.type.name === "detailsSummary";
        const textBefore = allowMention
          ? $from.parent.textBetween(0, $from.parentOffset, "", "\ufffc")
          : "";
        const trigger = allowMention ? detectMentionTrigger(textBefore) : null;
        if (trigger) {
          const coords = ed.view.coordsAtPos($from.pos);
          const menuWidth = 276;
          const menuHeight = 320;
          const left = Math.max(16, Math.min(coords.left, window.innerWidth - menuWidth - 16));
          const top =
            coords.bottom + 8 + menuHeight > window.innerHeight
              ? Math.max(52, coords.top - menuHeight - 6)
              : coords.bottom + 8;
          setMentionState({
            open: true,
            query: trigger.query,
            top,
            left,
          });
          setMentionIndex(0);
          setTagMenuState((t) => (t.open ? { ...t, open: false } : t));
        } else {
          setMentionState((m) => (m.open ? { ...m, open: false } : m));

          // Quiet cross-workspace #tag autocomplete (never triggers on `# ` headings)
          const allowTag =
            $from.parent.type.name === "paragraph" ||
            $from.parent.type.name === "detailsSummary";
          const tagTrigger = allowTag ? detectTagTrigger(textBefore) : null;
          if (tagTrigger && allTagsRef.current.length > 0) {
            const coords = ed.view.coordsAtPos($from.pos);
            const menuWidth = 248;
            const menuHeight = 240;
            const left = Math.max(16, Math.min(coords.left, window.innerWidth - menuWidth - 16));
            const top =
              coords.bottom + 8 + menuHeight > window.innerHeight
                ? Math.max(52, coords.top - menuHeight - 6)
                : coords.bottom + 8;
            setTagMenuState({
              open: true,
              query: tagTrigger.query.toLowerCase(),
              top,
              left,
            });
            setTagMenuIndex(0);
          } else {
            setTagMenuState((t) => (t.open ? { ...t, open: false } : t));
          }
        }
      }

      if (showCalcRef.current) {
        window.requestAnimationFrame(() => recomputeCalcRef.current());
      }
    },
  });
  editorRef.current = editor;

  const recomputeCalc = () => {
    const ed = editorRef.current;
    const outer = calcOuterRef.current;
    if (!ed || !outer || !showCalcRef.current) {
      setCalcRows([]);
      return;
    }
    const root = ed.view.dom;
    const outerRect = outer.getBoundingClientRect();
    const blocks = Array.from(
      root.querySelectorAll("p, h1, h2, h3, h4, h5, h6"),
    ) as HTMLElement[];

    const inputs: CalcLineInput[] = [];
    const meta = new Map<
      string,
      { top: number; height: number; el: HTMLElement; subLineIndex: number; subLineCount: number }
    >();

    blocks.forEach((el, bIdx) => {
      if (el.closest("pre, table")) return;
      const isHeading = /^H[1-6]$/.test(el.tagName);
      const rect = el.getBoundingClientRect();
      const computed = window.getComputedStyle(el);
      const fontSize = parseFloat(computed.fontSize) || 15;
      const parsedLh = parseFloat(computed.lineHeight);
      const lineH = Number.isFinite(parsedLh) ? parsedLh : fontSize * 1.65;
      const baseTop = rect.top - outerRect.top;

      if (isHeading) {
        const id = `b-${bIdx}`;
        inputs.push({ id, text: el.textContent ?? "", isHeading: true });
        return;
      }

      // Support paragraphs containing explicit Shift+Enter hard breaks
      const realBrs = Array.from(el.querySelectorAll("br")).filter(
        (br) => !br.classList.contains("ProseMirror-trailingBreak"),
      );
      if (realBrs.length > 0) {
        const rawText = (el.innerText || el.textContent || "").replace(/\r\n/g, "\n");
        const parts = rawText.split("\n");
        parts.forEach((part, sIdx) => {
          const id = `b-${bIdx}-${sIdx}`;
          inputs.push({ id, text: part });
          meta.set(id, {
            top: baseTop + sIdx * lineH,
            height: lineH,
            el,
            subLineIndex: sIdx,
            subLineCount: parts.length,
          });
        });
      } else {
        const id = `b-${bIdx}`;
        inputs.push({ id, text: el.textContent ?? "" });
        meta.set(id, {
          top: baseTop,
          height: lineH,
          el,
          subLineIndex: 0,
          subLineCount: 1,
        });
      }
    });

    const evaluated = evaluateNoteLines(inputs);
    const nextRows: CalcRow[] = [];
    for (const [id, result] of evaluated.entries()) {
      const m = meta.get(id);
      if (!m) continue;
      nextRows.push({
        id,
        top: m.top,
        height: m.height,
        display: result.display,
        el: m.el,
        subLineIndex: m.subLineIndex,
        subLineCount: m.subLineCount,
      });
    }
    setCalcRows(nextRows);
  };
  recomputeCalcRef.current = recomputeCalc;

  useEffect(() => {
    if (!settings.showCalculator || !editor) {
      setCalcRows([]);
      return;
    }
    const raf = window.requestAnimationFrame(() => recomputeCalcRef.current());
    const root = editor.view.dom;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => recomputeCalcRef.current());
      observer.observe(root);
    }
    const onResize = () => recomputeCalcRef.current();
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [
    editor,
    note?.id,
    externalReloadVersion,
    settings.showCalculator,
    settings.fontSize,
    settings.lineHeight,
    settings.editorWidth,
    settings.fontFamily,
  ]);

  const handleCalcChipClick = (row: CalcRow, e: React.MouseEvent) => {
    if (e.shiftKey && editor) {
      try {
        const text = (row.el.textContent ?? "").trimEnd();
        const suffix = ` = ${row.display}`;
        if (row.subLineCount === 1 && !text.endsWith(suffix)) {
          const endPos = editor.view.posAtDOM(row.el, row.el.childNodes.length);
          editor.chain().focus().insertContentAt(endPos, suffix).run();
          onNotify?.(`Inserted = ${row.display}`);
          return;
        }
      } catch {
        // Fall through to clipboard copy if DOM node moved
      }
    }
    void navigator.clipboard?.writeText(row.display);
    onNotify?.(`Copied ${row.display}`);
  };

  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute("spellcheck", settings.spellcheck ? "true" : "false");
  }, [editor, settings.spellcheck]);

  useEffect(() => {
    refreshNoteTaskBridgeDecorations(editor);
  }, [editor, hasTaskAccount, externalReloadVersion]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dom.classList.toggle("outnote-spotlight-on", Boolean(settings.paragraphSpotlight));
    refreshSpotlightDecorations(editor);
  }, [editor, settings.paragraphSpotlight]);

  useEffect(() => {
    if (!editor) return;
    if (!note) {
      loadedKeyRef.current = "";
      setTitle("");
      setWordCount(0);
      onStatsChange(0, 0);
      suppressUpdateRef.current = true;
      editor.commands.setContent("", { contentType: "markdown" });
      suppressUpdateRef.current = false;
      return;
    }

    const key = `${note.id}:${externalReloadVersion}`;
    if (loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    setTitle(note.title);
    setShowConflictDiff(false);
    setIconPickerOpen(false);
    setSlashState((s) => ({ ...s, open: false }));
    setMentionState((m) => ({ ...m, open: false }));
    setTagMenuState((t) => ({ ...t, open: false }));
    setBacklinksOpen(false);
    resetHeadingFolds(editor);

    suppressUpdateRef.current = true;
    editor.commands.setContent(note.contentMd, { contentType: "markdown" });
    suppressUpdateRef.current = false;
    setInTable(false);
    setLightboxImage(null);
    emitStats(editor.getText());
  }, [editor, note, externalReloadVersion]);

  // Prevent OS file drops outside the editor from navigating the desktop webview
  useEffect(() => {
    const onWinDragOver = (e: DragEvent) => {
      if (isExternalFileDrag(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    const onWinDrop = (e: DragEvent) => {
      fileDragDepthRef.current = 0;
      setIsFileDragOver(false);
      if (isExternalFileDrag(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    const onWinDragEnd = () => {
      fileDragDepthRef.current = 0;
      setIsFileDragOver(false);
    };
    window.addEventListener("dragover", onWinDragOver);
    window.addEventListener("drop", onWinDrop);
    window.addEventListener("dragend", onWinDragEnd);
    return () => {
      window.removeEventListener("dragover", onWinDragOver);
      window.removeEventListener("drop", onWinDrop);
      window.removeEventListener("dragend", onWinDragEnd);
    };
  }, []);

  // Synchronize Ctrl+F in-note search decorations
  useEffect(() => {
    if (!editor) return;
    if (!findOpen) {
      editor.commands.clearInNoteSearch();
      setFindTotal(0);
      setFindIndex(0);
      return;
    }
    window.setTimeout(() => findInputRef.current?.focus(), 0);
  }, [editor, findOpen]);

  useEffect(() => {
    if (!editor || !findOpen) return;
    editor.commands.setInNoteSearch(findTerm, findIndex);
    const pluginState = inNoteSearchKey.getState(editor.state);
    const total = pluginState?.matches.length ?? 0;
    setFindTotal(total);
    if (total > 0) {
      scrollToActiveMatch(editor, pluginState?.activeIndex ?? 0);
    }
  }, [editor, findOpen, findTerm, findIndex]);

  const handleSetLink = () => {
    if (!editor) return;
    const prev = editor.getAttributes("link").href || "";
    const url = window.prompt("Link URL", prev);
    if (url === null) return;
    if (!url.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };
  handleSetLinkRef.current = handleSetLink;

  const findActiveTaskLineIndex = (): number | null => {
    const ed = editorRef.current;
    const currNote = noteRef.current;
    if (!ed || !currNote || !ed.isActive("taskItem")) return null;
    const { $from } = ed.state.selection;
    let taskText = "";
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === "taskItem") {
        taskText = node.textContent.trim();
        break;
      }
    }
    if (!taskText) return null;
    const mdLines = ed.getMarkdown().split(/\r?\n/);
    const idx = mdLines.findIndex(
      (l) =>
        /^[ \t]*[-*+]\s+\[[ xX]\]/.test(l) &&
        !l.includes("](todoist://task/") &&
        l.toLowerCase().includes(taskText.toLowerCase()),
    );
    return idx >= 0 ? idx : null;
  };

  useEffect(() => {
    if (!promoteTaskTriggerVersion || !hasTaskAccount || !note || !editor) return;
    const selected = collectSelectedUnlinkedTasks(editor);
    const { from } = editor.state.selection;
    const coords = editor.view.coordsAtPos(from);
    if (selected.length >= 2) {
      setBridgePopover({
        mode: "batch",
        top: coords.bottom + 8,
        left: coords.left,
        tasks: selected,
      });
      return;
    }
    const active = findActiveUnlinkedTaskLine(editor);
    if (active) {
      setBridgePopover({
        mode: "send",
        top: coords.bottom + 8,
        left: coords.left,
        task: active,
      });
    } else {
      onNotify?.("Put your cursor inside an unlinked checklist line first");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoteTaskTriggerVersion]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    titleRef.current = nextTitle;
    if (note && editor) {
      onSaveContent(note.id, nextTitle, editor.getMarkdown());
    }
  };

  useEffect(() => {
    if (!iconPickerTriggerVersion || !note || !onSetNoteIcon) return;
    setIconPickerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iconPickerTriggerVersion]);

  const applySlashItem = (item: SlashItem) => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    editor.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run();
    if (item.id === "image") {
      imageInputRef.current?.click();
    } else if (item.id === "attach") {
      fileInputRef.current?.click();
    } else {
      item.run(editor);
    }
    setSlashState((s) => ({ ...s, open: false }));
  };

  const filteredSlash = SLASH_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(slashState.filter) ||
      item.desc.toLowerCase().includes(slashState.filter),
  );

  const filteredTags = tagMenuState.open
    ? allTags
        .filter((t) => t.tag.toLowerCase().includes(tagMenuState.query))
        .filter((t) => t.tag.toLowerCase() !== tagMenuState.query)
        .slice(0, 7)
    : [];

  const applyTagOption = (tag: string) => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "", "\ufffc");
    const trigger = detectTagTrigger(textBefore);
    const deleteLen = trigger ? trigger.charCount : tagMenuState.query.length + 1;
    const from = Math.max($from.start(), $from.pos - deleteLen);
    const to = $from.pos;
    editor.chain().focus().deleteRange({ from, to }).insertContent(`#${tag} `).run();
    setTagMenuState((t) => ({ ...t, open: false }));
  };

  const mentionGroups = mentionState.open
    ? buildMentionGroups({
        query: mentionState.query,
        workspace,
        users: workspaceUsers,
        groups: workspaceGroups,
        notes: workspaceNotes,
        collections: workspaceCollections,
      })
    : [];
  const flatMentionItems: MentionOption[] = mentionGroups.flatMap((g) => g.items);

  const applyMentionOption = (item: MentionOption) => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "", "\ufffc");
    const trigger = detectMentionTrigger(textBefore);
    const deleteLen = trigger ? trigger.charCount : mentionState.query.length + 1;
    const from = Math.max($from.start(), $from.pos - deleteLen);
    const to = $from.pos;
    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .insertOutlineMention({
        id:
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `m-${Date.now()}`,
        mentionType: item.mentionType,
        modelId: item.modelId,
        label: item.label,
        color: item.color ?? null,
      })
      .run();
    setMentionState((m) => ({ ...m, open: false }));
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent) => {
    if (mentionState.open && flatMentionItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % flatMentionItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + flatMentionItems.length) % flatMentionItems.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMentionOption(flatMentionItems[mentionIndex] ?? flatMentionItems[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionState((m) => ({ ...m, open: false }));
        return;
      }
    } else if (mentionState.open && e.key === "Escape") {
      e.preventDefault();
      setMentionState((m) => ({ ...m, open: false }));
      return;
    }

    if (tagMenuState.open && filteredTags.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setTagMenuIndex((i) => (i + 1) % filteredTags.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setTagMenuIndex((i) => (i - 1 + filteredTags.length) % filteredTags.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyTagOption((filteredTags[tagMenuIndex] ?? filteredTags[0]).tag);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setTagMenuState((t) => ({ ...t, open: false }));
        return;
      }
    } else if (tagMenuState.open && e.key === "Escape") {
      e.preventDefault();
      setTagMenuState((t) => ({ ...t, open: false }));
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && hasTaskAccount && note && editor && onPromoteTaskLine) {
      const { $from } = editor.state.selection;
      const inTask = (() => {
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === "taskItem") return true;
        }
        return false;
      })();
      if (inTask) {
        const lineText = $from.parent.textContent.trim();
        if (/\s>>$/.test(lineText) && lineText.replace(/\s*>>$/, "").trim().length > 0) {
          const active = findActiveUnlinkedTaskLine(editor);
          if (active) {
            e.preventDefault();
            const cleanedRaw = active.text.replace(/\s*>>$/, "").trim();
            const parsed = parseTaskQuickAdd(cleanedRaw, todoistCollaborators, todoistProjects);
            const mentioned = active.mentionedName
              ? todoistCollaborators.find((c) =>
                  c.name.toLowerCase().includes(active.mentionedName!.toLowerCase()),
                )
              : null;
            const chosenProject = parsed.project?.id ?? defaultTaskProjectId;
            const opts: PromoteTaskOptions = {
              titleOverride: parsed.title || cleanedRaw,
              dueString: parsed.dueString ?? undefined,
              dueDate: parsed.dueDate ?? undefined,
              priority: parsed.priority,
              assigneeRemoteId: parsed.assignee?.remoteId ?? mentioned?.remoteId ?? undefined,
              labels: parsed.labels,
            };
            void onPromoteTaskLine(
              note.id,
              active.lineIndex,
              chosenProject,
              opts,
              editor.getMarkdown(),
            );
            return;
          }
        }
      }
    }

    if (!slashState.open || filteredSlash.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashIndex((i) => Math.min(i + 1, filteredSlash.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      applySlashItem(filteredSlash[slashIndex]);
    } else if (e.key === "Escape") {
      setSlashState((s) => ({ ...s, open: false }));
    }
  };

  const stepFind = (delta: number) => {
    if (findTotal === 0) return;
    setFindIndex((prev) => (prev + delta + findTotal) % findTotal);
  };

  const maxWidthClass =
    settings.editorWidth === "narrow"
      ? "max-w-[600px]"
      : settings.editorWidth === "wide"
        ? "max-w-[920px]"
        : settings.editorWidth === "full"
          ? "max-w-none"
          : "max-w-[720px]";

  const fontSizePx = Math.max(12, Math.min(24, settings.fontSize || 15));
  const lineHeightVal = Math.max(1.3, Math.min(2.1, settings.lineHeight || 1.65));
  const headingTop =
    lineHeightVal <= 1.52 ? "1rem" : lineHeightVal >= 1.8 ? "1.5rem" : "1.22rem";
  const paraGap =
    lineHeightVal <= 1.52 ? "0.4em" : lineHeightVal >= 1.8 ? "0.66em" : "0.52em";

  if (!note) {
    return (
      <main
        className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center"
        style={{ background: "var(--bg-editor)" }}
      >
        <p className="text-[14px]" style={{ color: "var(--text-muted)" }}>
          Select a note or press{" "}
          <kbd
            className="rounded px-1.5 py-0.5 text-[11.5px]"
            style={{ border: "1px solid var(--border-strong)" }}
          >
            Ctrl+N
          </kbd>{" "}
          to begin writing.
        </p>
      </main>
    );
  }

  const noteDisplayEmoji = extractDisplayEmoji(note.icon);

  return (
    <main
      className="relative flex h-full min-w-0 flex-1 flex-col"
      style={{ background: "var(--bg-editor)" }}
      onDragEnter={(e) => {
        if (!isExternalFileDrag(e.dataTransfer)) return;
        e.preventDefault();
        fileDragDepthRef.current += 1;
        setIsFileDragOver(true);
      }}
      onDragOver={(e) => {
        if (!isExternalFileDrag(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!isFileDragOver) setIsFileDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!isExternalFileDrag(e.dataTransfer)) return;
        fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
        if (fileDragDepthRef.current === 0) {
          setIsFileDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (!isExternalFileDrag(e.dataTransfer)) return;
        fileDragDepthRef.current = 0;
        setIsFileDragOver(false);
        if (e.defaultPrevented || e.nativeEvent.defaultPrevented) return;
        const droppedFiles = Array.from(e.dataTransfer.files ?? []);
        if (droppedFiles.length > 0) {
          e.preventDefault();
          const endPos = editorRef.current?.state.doc.content.size;
          void uploadFilesRef.current(droppedFiles, endPos);
        }
      }}
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label="Insert images"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) {
            void uploadFilesRef.current(picked);
          }
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        aria-label="Attach files"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) {
            void uploadFilesRef.current(picked);
          }
        }}
      />

      {/* Whisper-quiet Bear-style external file drop indicator */}
      {isFileDragOver && (
        <div
          aria-live="polite"
          className="outnote-file-drop-overlay pointer-events-none absolute inset-2.5 z-40 flex items-start justify-center rounded-2xl pt-5"
        >
          <div className="outnote-file-drop-pill">
            <ImagePlus size={14} strokeWidth={1.85} />
            <span>Drop image or file to insert</span>
          </div>
        </div>
      )}
      {/* Floating Ctrl+F In-Note Find Bar */}
      {findOpen && (
        <div
          className="absolute right-6 top-3 z-30 flex items-center gap-1 rounded-xl px-2.5 py-1.5"
          style={{
            background: "var(--bg-elevated)",
            boxShadow: "var(--shadow-pop)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <input
            ref={findInputRef}
            value={findTerm}
            onChange={(e) => {
              setFindTerm(e.target.value);
              setFindIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onCloseFind();
              } else if (e.key === "Enter") {
                e.preventDefault();
                stepFind(e.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Find in note…"
            className="w-[170px] bg-transparent text-[12.5px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          <span
            className="min-w-[38px] text-center text-[11px] tabular-nums"
            style={{ color: "var(--text-muted)" }}
          >
            {findTerm.trim() ? `${findTotal > 0 ? findIndex + 1 : 0}/${findTotal}` : ""}
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => stepFind(-1)}
            disabled={findTotal === 0}
            aria-label="Previous match"
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => stepFind(1)}
            disabled={findTotal === 0}
            aria-label="Next match"
          >
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={onCloseFind}
            aria-label="Close find bar"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Auth Expired Banner (only when needed) */}
      {authExpired && workspace?.kind === "outline" && (
        <div
          className="flex items-center justify-between gap-3 px-6 py-2 text-[12px]"
          style={{
            background: "var(--warn-bg)",
            borderBottom: "1px solid var(--warn-border)",
            color: "var(--warn-text)",
          }}
        >
          <span>
            Session expired for <strong>{workspace.name}</strong> — edits stay safe locally.
          </span>
          <button
            onClick={onReauthSso}
            className="shrink-0 rounded-md px-2.5 py-1 text-[11.5px] font-semibold"
            style={{ background: "var(--warn-text)", color: "#fff" }}
          >
            Sign in
          </button>
        </div>
      )}

      {/* Conflict Banner (only when a teammate edited a newer remote revision) */}
      {note.conflictRemoteMd !== null && (
        <div
          className="px-6 py-2.5 text-[12px]"
          style={{
            background: "var(--danger-bg)",
            borderBottom: "1px solid var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle size={14} />
              <span>Updated remotely while you edited locally.</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setShowConflictDiff((v) => !v)}
                className="rounded-md px-2 py-1 text-[11.5px] font-medium"
                style={{
                  border: "1px solid var(--danger-border)",
                  background: "var(--bg-editor)",
                  color: "var(--text-primary)",
                }}
              >
                {showConflictDiff ? "Hide remote" : "Compare"}
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "save_copy")}
                className="rounded-md px-2.5 py-1 text-[11.5px] font-semibold"
                style={{ background: "var(--danger-text)", color: "#fff" }}
              >
                Keep both
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "use_remote")}
                className="rounded-md px-2 py-1 text-[11.5px] font-medium"
                style={{ border: "1px solid var(--danger-border)" }}
              >
                Use remote
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "keep_mine")}
                className="rounded-md px-2 py-1 text-[11.5px] font-medium"
                style={{ border: "1px solid var(--danger-border)" }}
              >
                Keep mine
              </button>
            </div>
          </div>

          {showConflictDiff && (
            <pre
              className="mt-2.5 max-h-[180px] overflow-auto rounded-lg p-3 text-[12px] whitespace-pre-wrap font-mono"
              style={{
                background: "var(--bg-editor)",
                color: "var(--text-primary)",
                border: "1px solid var(--danger-border)",
              }}
            >
              {`# ${note.conflictRemoteTitle || note.title}\n\n${note.conflictRemoteMd}`}
            </pre>
          )}
        </div>
      )}

      {/* Contextual Table Mini-Bar */}
      {inTable && editor && (
        <div
          className="flex items-center justify-center gap-1 px-4 py-1 text-[11.5px]"
          style={{
            background: "var(--bg-chrome)",
            borderBottom: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <button
            type="button"
            className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            <Rows size={12} /> +Row
          </button>
          <button
            type="button"
            className="rounded px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            −Row
          </button>
          <span className="mx-1 h-3 w-[1px]" style={{ background: "var(--border-strong)" }} />
          <button
            type="button"
            className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            <Columns size={12} /> +Col
          </button>
          <button
            type="button"
            className="rounded px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            −Col
          </button>
          <span className="mx-1 h-3 w-[1px]" style={{ background: "var(--border-strong)" }} />
          <button
            type="button"
            className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--danger-bg)]"
            style={{ color: "var(--danger-text)" }}
            onClick={() => editor.chain().focus().deleteTable().run()}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}

      {/* Pure Writing Canvas + Optional Live Calculator Gutter */}
      <div
        ref={scrollWrapRef}
        className="outnote-prose-wrap relative flex-1 overflow-y-auto"
        data-font={settings.fontFamily}
        style={
          {
            "--editor-font-size": `${fontSizePx}px`,
            "--editor-line-height": `${lineHeightVal}`,
            "--editor-heading-top": headingTop,
            "--editor-para-gap": paraGap,
          } as React.CSSProperties
        }
        onKeyDown={handleEditorKeyDown}
        onContextMenu={(e) => {
          if (e.shiftKey || e.defaultPrevented || !editor || !onOpenContextMenu) return;
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.tagName === "INPUT" || targetEl?.tagName === "TEXTAREA") return;
          e.preventDefault();
          e.stopPropagation();

          // Quiet Bear-style context menu when right-clicking an image block
          const imgBlock = targetEl?.closest?.(".outnote-image-block[data-image-pos]") as HTMLElement | null;
          if (imgBlock) {
            const imgPos = Number(imgBlock.getAttribute("data-image-pos"));
            const imgNode = Number.isFinite(imgPos) ? editor.state.doc.nodeAt(imgPos) : null;
            if (imgNode && imgNode.type.name === "image" && !imgNode.attrs.uploading) {
              editor.chain().focus().setNodeSelection(imgPos).run();
              const rawSrc = String(imgNode.attrs.src || "");
              const currentAlt = typeof imgNode.attrs.alt === "string" ? imgNode.attrs.alt : "";
              const currentTitle =
                typeof imgNode.attrs.title === "string" && imgNode.attrs.title
                  ? imgNode.attrs.title
                  : null;
              const currentWidth =
                typeof imgNode.attrs.width === "number" ? imgNode.attrs.width : null;
              const containerW = imgBlock.clientWidth || null;
              const activePreset = detectActiveWidthPreset(currentWidth, containerW);

              const updateImgAttrs = (patch: Record<string, unknown>) => {
                const liveNode = editor.state.doc.nodeAt(imgPos);
                if (!liveNode || liveNode.type.name !== "image") return;
                const tr = editor.state.tr.setNodeMarkup(imgPos, undefined, {
                  ...liveNode.attrs,
                  ...patch,
                });
                editor.view.dispatch(tr);
              };

              const imgEntries: ContextMenuEntry[] = [
                {
                  kind: "format-strip",
                  id: "image-width-strip",
                  buttons: IMAGE_WIDTH_PRESETS.map((preset) => ({
                    id: `img-w-${preset.id}`,
                    label: preset.label,
                    title: preset.title,
                    active: activePreset === preset.id,
                    onSelect: () => {
                      const nextW = computePresetWidth(preset.id, containerW);
                      updateImgAttrs({ width: nextW, height: null });
                    },
                  })),
                },
                { kind: "divider", id: "img-div-1" },
                {
                  kind: "item",
                  id: "img-preview",
                  label: "Preview Image",
                  icon: <Maximize2 size={13.5} />,
                  onSelect: () => {
                    void (async () => {
                      const ws = workspaceRef.current;
                      const resolved =
                        ws && rawSrc && !rawSrc.startsWith("data:") && !rawSrc.startsWith("blob:")
                          ? await resolveAttachmentSrc(ws.id, rawSrc)
                          : rawSrc;
                      setLightboxImage({
                        src: resolved || rawSrc,
                        rawSrc,
                        alt: currentAlt || currentTitle || "Image",
                        title: currentTitle,
                      });
                    })();
                  },
                },
                {
                  kind: "item",
                  id: "img-alt",
                  label: "Edit Alt Text…",
                  icon: <Type size={13.5} />,
                  onSelect: () => {
                    const next = window.prompt("Image alt text", currentAlt);
                    if (next === null) return;
                    updateImgAttrs({ alt: next.trim() || null });
                  },
                },
                {
                  kind: "item",
                  id: "img-open",
                  label: "Open Image",
                  icon: <ExternalLink size={13.5} />,
                  onSelect: () => {
                    const ws = workspaceRef.current;
                    if (!ws) return;
                    void api.openAttachment(ws.id, rawSrc, currentAlt || "image").catch((err) => {
                      onNotifyRef.current?.(
                        err instanceof Error ? err.message : "Could not open image",
                      );
                    });
                  },
                },
                {
                  kind: "item",
                  id: "img-copy-url",
                  label: "Copy Image URL",
                  icon: <Copy size={13.5} />,
                  onSelect: () => {
                    void navigator.clipboard?.writeText(rawSrc);
                    onNotify?.("Image URL copied");
                  },
                },
                { kind: "divider", id: "img-div-2" },
                {
                  kind: "item",
                  id: "img-delete",
                  label: "Delete Image",
                  icon: <Trash2 size={13.5} />,
                  danger: true,
                  onSelect: () => {
                    const liveNode = editor.state.doc.nodeAt(imgPos);
                    if (!liveNode || liveNode.type.name !== "image") return;
                    editor
                      .chain()
                      .focus()
                      .deleteRange({ from: imgPos, to: imgPos + liveNode.nodeSize })
                      .run();
                  },
                },
              ];

              onOpenContextMenu({ x: e.clientX, y: e.clientY, entries: imgEntries });
              return;
            }
          }

          const hasSelection = !editor.state.selection.empty;
          const { from, to } = editor.state.selection;
          const selectedText = hasSelection
            ? editor.state.doc.textBetween(from, to, "\n")
            : "";

          const entries: ContextMenuEntry[] = [];
          if (hasSelection) {
            entries.push({
              kind: "format-strip",
              id: "fmt",
              buttons: [
                {
                  id: "bold",
                  label: "B",
                  title: "Bold (Ctrl+B)",
                  active: editor.isActive("bold"),
                  onSelect: () => editor.chain().focus().toggleBold().run(),
                },
                {
                  id: "italic",
                  label: "I",
                  title: "Italic (Ctrl+I)",
                  active: editor.isActive("italic"),
                  onSelect: () => editor.chain().focus().toggleItalic().run(),
                },
                {
                  id: "highlight",
                  label: "H",
                  title: "Highlight (Ctrl+Shift+H)",
                  active: editor.isActive("highlight"),
                  onSelect: () => editor.chain().focus().toggleHighlight().run(),
                },
                {
                  id: "code",
                  label: "</>",
                  title: "Inline Code",
                  active: editor.isActive("code"),
                  onSelect: () => editor.chain().focus().toggleCode().run(),
                },
                {
                  id: "strike",
                  label: "S",
                  title: "Strikethrough",
                  active: editor.isActive("strike"),
                  onSelect: () => editor.chain().focus().toggleStrike().run(),
                },
              ],
            });
            entries.push({ kind: "divider", id: "div-fmt" });
          }

          entries.push(
            {
              kind: "item",
              id: "cut",
              label: "Cut",
              icon: <Scissors size={13.5} />,
              shortcut: "Ctrl+X",
              disabled: !hasSelection,
              onSelect: () => {
                void navigator.clipboard?.writeText(selectedText);
                editor.chain().focus().deleteSelection().run();
              },
            },
            {
              kind: "item",
              id: "copy",
              label: "Copy",
              icon: <Copy size={13.5} />,
              shortcut: "Ctrl+C",
              disabled: !hasSelection,
              onSelect: () => {
                void navigator.clipboard?.writeText(selectedText);
              },
            },
            {
              kind: "item",
              id: "copy-md",
              label: "Copy as Markdown",
              icon: <ClipboardCopy size={13.5} />,
              onSelect: () => {
                const md = editor.getMarkdown();
                void navigator.clipboard?.writeText(hasSelection ? selectedText : md);
                onNotify?.("Markdown copied");
              },
            },
            {
              kind: "item",
              id: "paste",
              label: "Paste",
              icon: <Clipboard size={13.5} />,
              shortcut: "Ctrl+V",
              onSelect: () => {
                void (async () => {
                  try {
                    const txt = await navigator.clipboard?.readText();
                    if (txt) editor.chain().focus().insertContent(txt).run();
                  } catch {
                    document.execCommand?.("paste");
                  }
                })();
              },
            },
            {
              kind: "item",
              id: "paste-plain",
              label: "Paste Plain Text",
              icon: <Clipboard size={13.5} />,
              shortcut: "Ctrl+Shift+V",
              onSelect: () => {
                void (async () => {
                  try {
                    const txt = await navigator.clipboard?.readText();
                    if (txt) editor.chain().focus().insertContent({ type: "text", text: txt }).run();
                  } catch {
                    document.execCommand?.("paste");
                  }
                })();
              },
            },
            { kind: "divider", id: "div-actions" },
          );

          const taskLi = targetEl?.closest?.('li[data-type="taskItem"]');
          if (taskLi && hasTaskAccount && onPromoteTaskLine && note) {
            const activeTask = findActiveUnlinkedTaskLine(editor);
            if (activeTask) {
              entries.push({
                kind: "item",
                id: "send-todoist",
                label: "Send to Todoist",
                icon: <Send size={13.5} />,
                shortcut: "Ctrl+Shift+L",
                onSelect: () => {
                  setBridgePopover({
                    mode: "send",
                    top: e.clientY,
                    left: e.clientX,
                    task: activeTask,
                  });
                },
              });
            }
          }

          entries.push({
            kind: "item",
            id: "toggle-check",
            label: "Toggle Checklist",
            icon: <CheckSquare size={13.5} />,
            shortcut: "Ctrl+T",
            onSelect: () => editor.chain().focus().toggleTaskList().run(),
          });
          if (onOpenFind) {
            entries.push({
              kind: "item",
              id: "find",
              label: "Find in Note",
              icon: <Search size={13.5} />,
              shortcut: "Ctrl+F",
              onSelect: onOpenFind,
            });
          }
          if (onToggleToc) {
            entries.push({
              kind: "item",
              id: "toc",
              label: "Table of Contents",
              icon: <ListTree size={13.5} />,
              shortcut: "Ctrl+Shift+O",
              onSelect: onToggleToc,
            });
          }

          onOpenContextMenu({ x: e.clientX, y: e.clientY, entries });
        }}
      >
        <div ref={calcOuterRef} className="relative flex min-h-full w-full items-stretch">
          <div className="min-w-0 flex-1 px-10 pt-8 pb-28">
            <div className={`mx-auto w-full ${maxWidthClass}`}>
              <div className="group relative mb-3 flex items-center gap-2">
                {noteDisplayEmoji ? (
                  <button
                    ref={iconTriggerRef}
                    type="button"
                    data-emoji-picker-trigger
                    onClick={() => onSetNoteIcon && setIconPickerOpen((v) => !v)}
                    title="Change note icon"
                    aria-label="Change note icon"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[26px] leading-none transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    {noteDisplayEmoji}
                  </button>
                ) : onSetNoteIcon ? (
                  <button
                    ref={iconTriggerRef}
                    type="button"
                    data-emoji-picker-trigger
                    onClick={() => setIconPickerOpen((v) => !v)}
                    title="Add note icon"
                    aria-label="Add note icon"
                    className="absolute -left-8 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-60 hover:!opacity-100 focus:opacity-100"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <SmilePlus size={15} strokeWidth={1.75} />
                  </button>
                ) : null}

                <input
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "ArrowDown") {
                      e.preventDefault();
                      editor?.commands.focus("start");
                    }
                  }}
                  placeholder="Untitled"
                  className="min-w-0 flex-1 bg-transparent tracking-[-0.028em] leading-[1.2] outline-none"
                  style={{
                    color: "var(--text-primary)",
                    fontWeight: 750,
                    fontSize: `calc(${fontSizePx}px * 1.75)`,
                    fontFamily:
                      settings.fontFamily === "serif" ? "var(--font-serif)" : "var(--font-sans)",
                  }}
                />

                {onSetNoteIcon && (
                  <EmojiIconPicker
                    open={iconPickerOpen}
                    anchorRef={iconTriggerRef}
                    currentIcon={noteDisplayEmoji}
                    onSelect={(emoji) => void onSetNoteIcon(note.id, emoji)}
                    onClose={() => setIconPickerOpen(false)}
                  />
                )}
              </div>

              {editor && (
                <BubbleMenu
                  editor={editor}
                  shouldShow={({ editor: ed, state }) => {
                    if (state.selection.empty) return false;
                    if (ed.isActive("image") || ed.isActive("fileAttachment")) return false;
                    return (
                      state.doc.textBetween(state.selection.from, state.selection.to).trim()
                        .length > 0
                    );
                  }}
                  className="flex items-center gap-0.5 rounded-xl p-1"
                  style={{
                    background: "var(--bg-elevated)",
                    boxShadow: "var(--shadow-pop)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {[
                    {
                      active: editor.isActive("bold"),
                      title: "Bold (Ctrl+B)",
                      icon: <Bold size={13.5} />,
                      run: () => editor.chain().focus().toggleBold().run(),
                    },
                    {
                      active: editor.isActive("italic"),
                      title: "Italic (Ctrl+I)",
                      icon: <Italic size={13.5} />,
                      run: () => editor.chain().focus().toggleItalic().run(),
                    },
                    {
                      active: editor.isActive("underline"),
                      title: "Underline (Ctrl+U)",
                      icon: <UnderlineIcon size={13.5} />,
                      run: () => editor.chain().focus().toggleUnderline().run(),
                    },
                    {
                      active: editor.isActive("strike"),
                      title: "Strikethrough (Ctrl+Shift+X)",
                      icon: <Strikethrough size={13.5} />,
                      run: () => editor.chain().focus().toggleStrike().run(),
                    },
                    {
                      active: editor.isActive("highlight"),
                      title: "Highlight (Ctrl+Shift+H)",
                      icon: <Highlighter size={13.5} />,
                      run: () => editor.chain().focus().toggleHighlight().run(),
                    },
                    {
                      active: editor.isActive("code"),
                      title: "Code (Ctrl+E)",
                      icon: <Code size={13.5} />,
                      run: () => editor.chain().focus().toggleCode().run(),
                    },
                    {
                      active: editor.isActive("link"),
                      title: "Link (Ctrl+Shift+K)",
                      icon: <Link2 size={13.5} />,
                      run: handleSetLink,
                    },
                    {
                      active: editor.isActive("heading", { level: 2 }),
                      title: "Heading",
                      icon: <Heading2 size={13.5} />,
                      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
                    },
                    {
                      active: editor.isActive("bulletList"),
                      title: "List",
                      icon: <List size={13.5} />,
                      run: () => editor.chain().focus().toggleBulletList().run(),
                    },
                    {
                      active: editor.isActive("taskList"),
                      title: "Checklist (Ctrl+T)",
                      icon: <CheckSquare size={13.5} />,
                      run: () => editor.chain().focus().toggleTaskList().run(),
                    },
                    {
                      active: editor.isActive("blockquote"),
                      title: "Quote",
                      icon: <Quote size={13.5} />,
                      run: () => editor.chain().focus().toggleBlockquote().run(),
                    },
                    {
                      active: editor.isActive("table"),
                      title: "Table",
                      icon: <Table2 size={13.5} />,
                      run: () =>
                        editor
                          .chain()
                          .focus()
                          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                          .run(),
                    },
                  ].map((btn) => (
                    <button
                      key={btn.title}
                      type="button"
                      title={btn.title}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        btn.run();
                      }}
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      data-active={btn.active}
                    >
                      {btn.icon}
                    </button>
                  ))}
                  {hasTaskAccount &&
                    note &&
                    onPromoteTaskLine &&
                    (() => {
                      const multi = collectSelectedUnlinkedTasks(editor);
                      if (multi.length >= 2 && onBatchPromoteTaskLines) {
                        return (
                          <button
                            type="button"
                            title="Send selected items to Todoist"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              const coords = editor.view.coordsAtPos(editor.state.selection.to);
                              setBridgePopover({
                                mode: "batch",
                                top: coords.bottom + 8,
                                left: coords.left,
                                tasks: multi,
                              });
                            }}
                            className="ml-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-active)]"
                            style={{ color: "var(--calc-result)" }}
                          >
                            → {multi.length} to Todoist
                          </button>
                        );
                      }
                      if (editor.isActive("taskItem") && findActiveTaskLineIndex() !== null) {
                        return (
                          <button
                            type="button"
                            title="Send task line to Todoist (Ctrl+Shift+L)"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              const active = findActiveUnlinkedTaskLine(editor);
                              if (active) {
                                const coords = editor.view.coordsAtPos(editor.state.selection.to);
                                setBridgePopover({
                                  mode: "send",
                                  top: coords.bottom + 8,
                                  left: coords.left,
                                  task: active,
                                });
                              }
                            }}
                            className="ml-0.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-active)]"
                            style={{ color: "var(--calc-result)" }}
                          >
                            → Todoist
                          </button>
                        );
                      }
                      return null;
                    })()}
                </BubbleMenu>
              )}

              <EditorContent editor={editor} />

              {isDailyNote &&
                hasTaskAccount &&
                todayTasksCount > 0 &&
                onPullTodayTasksIntoNote &&
                dismissedPullPromptNoteId !== note.id &&
                !note.contentMd.includes("todoist://task/") &&
                note.contentMd.trim().length === 0 && (
                  <div
                    className="mt-4 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px]"
                    style={{
                      background: "var(--callout-tip-bg)",
                      color: "var(--calc-result)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => void onPullTodayTasksIntoNote(note.id)}
                      className="font-medium hover:underline"
                    >
                      Pull today&apos;s {todayTasksCount} task{todayTasksCount === 1 ? "" : "s"} ↓
                    </button>
                    <button
                      type="button"
                      aria-label="Dismiss pull tasks prompt"
                      onClick={() => setDismissedPullPromptNoteId(note.id)}
                      className="opacity-65 hover:opacity-100"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}

              {/* Whisper-quiet collapsible Backlinks footer (only when links exist) */}
              {backlinks.length > 0 && (
                <section className="outnote-backlinks" aria-label="Backlinks">
                  <button
                    type="button"
                    onClick={() => setBacklinksOpen((v) => !v)}
                    className="flex items-center gap-1.5 rounded-md px-1 py-1 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {backlinksOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>
                      Linked by {backlinks.length} note{backlinks.length === 1 ? "" : "s"}
                    </span>
                  </button>
                  {backlinksOpen && (
                    <div className="mt-1.5 space-y-1">
                      {backlinks.map((b) => {
                        const bEmoji = extractDisplayEmoji(b.icon);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => onNavigateInternalLink(`/doc/${b.remoteId ?? b.id}`)}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                          >
                            {bEmoji ? (
                              <span className="shrink-0 text-[13px] leading-none" aria-hidden="true">
                                {bEmoji}
                              </span>
                            ) : (
                              <FileText size={13} className="shrink-0 opacity-55" style={{ color: "var(--text-muted)" }} />
                            )}
                            <span className="truncate text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                              {b.title || "Untitled"}
                            </span>
                            {b.excerpt && (
                              <span className="flex-1 truncate text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                                {b.excerpt}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Cursor-anchored @Mention Popover (Outline People/Groups + Docs/Collections/Dates) */}
              {mentionState.open && flatMentionItems.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Mentions"
                  className="fixed z-40 w-[276px] max-h-[320px] overflow-y-auto rounded-xl p-1.5"
                  style={{
                    top: mentionState.top,
                    left: mentionState.left,
                    background: "var(--bg-elevated)",
                    boxShadow: "var(--shadow-menu)",
                    border: "1px solid var(--border-strong)",
                  }}
                >
                  {mentionGroups.map((group) => (
                    <div key={group.id} className="mb-1.5 last:mb-0">
                      <div
                        className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.06em]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {group.title}
                      </div>
                      {group.items.map((item) => {
                        const globalIdx = flatMentionItems.indexOf(item);
                        const active = globalIdx === mentionIndex;
                        const initials = item.label
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((p) => p[0]?.toUpperCase() ?? "")
                          .join("");
                        return (
                          <button
                            key={item.key}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyMentionOption(item);
                            }}
                            onMouseEnter={() => setMentionIndex(globalIdx)}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left"
                            style={{
                              background: active ? "var(--bg-active)" : "transparent",
                            }}
                          >
                            {item.mentionType === "user" ? (
                              <span
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold text-white"
                                style={{ background: item.color || "var(--accent)" }}
                              >
                                {initials || "@"}
                              </span>
                            ) : item.mentionType === "group" ? (
                              <Users size={13} className="shrink-0 opacity-65" style={{ color: "var(--text-muted)" }} />
                            ) : item.mentionType === "date" ? (
                              <Calendar size={13} className="shrink-0 opacity-65" style={{ color: "var(--text-muted)" }} />
                            ) : item.mentionType === "collection" ? (
                              extractDisplayEmoji(item.icon) ? (
                                <span className="shrink-0 text-[13px] leading-none">
                                  {extractDisplayEmoji(item.icon)}
                                </span>
                              ) : (
                                <Folder size={13} className="shrink-0 opacity-65" style={{ color: item.color || "var(--text-muted)" }} />
                              )
                            ) : extractDisplayEmoji(item.icon) ? (
                              <span className="shrink-0 text-[13px] leading-none">
                                {extractDisplayEmoji(item.icon)}
                              </span>
                            ) : (
                              <FileText size={13} className="shrink-0 opacity-65" style={{ color: "var(--text-muted)" }} />
                            )}
                            <span
                              className="flex-1 truncate text-[12.6px] font-medium"
                              style={{
                                color: active ? "var(--accent)" : "var(--text-primary)",
                              }}
                            >
                              {item.label}
                            </span>
                            {item.subtitle && (
                              <span
                                className="max-w-[96px] shrink-0 truncate text-[10.8px]"
                                style={{ color: "var(--text-muted)" }}
                              >
                                {item.subtitle}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}

              {/* Cursor-anchored Cross-Workspace #Tag Autocomplete */}
              {tagMenuState.open && filteredTags.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Tag suggestions"
                  className="fixed z-40 w-[248px] max-h-[240px] overflow-y-auto rounded-xl p-1.5"
                  style={{
                    top: tagMenuState.top,
                    left: tagMenuState.left,
                    background: "var(--bg-elevated)",
                    boxShadow: "var(--shadow-menu)",
                    border: "1px solid var(--border-strong)",
                  }}
                >
                  {filteredTags.map((t, idx) => {
                    const active = idx === tagMenuIndex;
                    const wsCount = t.workspaceIds?.length ?? 0;
                    const singleWsName =
                      wsCount === 1 && workspaces.length > 1
                        ? workspaces.find((w) => w.id === t.workspaceIds?.[0])?.name
                        : null;
                    const meta =
                      wsCount > 1
                        ? `${wsCount} workspaces`
                        : singleWsName || `${t.count}`;
                    return (
                      <button
                        key={t.tag}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyTagOption(t.tag);
                        }}
                        onMouseEnter={() => setTagMenuIndex(idx)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left"
                        style={{
                          background: active ? "var(--bg-active)" : "transparent",
                        }}
                      >
                        <Hash
                          size={12.5}
                          className="shrink-0 opacity-65"
                          style={{ color: active ? "var(--accent)" : "var(--text-muted)" }}
                        />
                        <span
                          className="flex-1 truncate text-[12.5px] font-medium"
                          style={{ color: active ? "var(--accent)" : "var(--text-primary)" }}
                        >
                          {t.tag}
                        </span>
                        <span className="shrink-0 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                          {meta}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Cursor-anchored Slash Menu */}
              {slashState.open && filteredSlash.length > 0 && (
                <div
                  className="fixed z-40 w-[256px] max-h-[300px] overflow-y-auto rounded-xl p-1.5"
                  style={{
                    top: slashState.top,
                    left: slashState.left,
                    background: "var(--bg-elevated)",
                    boxShadow: "var(--shadow-menu)",
                    border: "1px solid var(--border-strong)",
                  }}
                >
                  {filteredSlash.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySlashItem(item);
                      }}
                      onMouseEnter={() => setSlashIndex(idx)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left"
                      style={{
                        background: idx === slashIndex ? "var(--bg-active)" : "transparent",
                      }}
                    >
                      <span
                        className="text-[12.8px] font-medium"
                        style={{
                          color: idx === slashIndex ? "var(--accent)" : "var(--text-primary)",
                        }}
                      >
                        {item.label}
                      </span>
                      <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {item.desc}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {settings.showCalculator && (
            <aside aria-label="Calculator results" className="outnote-calc-gutter">
              {calcRows.length === 0 ? (
                <div
                  className="sticky top-8 px-3 text-[11px] leading-relaxed"
                  style={{ color: "var(--text-faint)" }}
                >
                  Try <code className="font-mono">5+5</code>,{" "}
                  <code className="font-mono">15% of $400</code>,{" "}
                  <code className="font-mono">x = 10</code>, or{" "}
                  <code className="font-mono">sum</code>
                </div>
              ) : (
                calcRows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="outnote-calc-chip"
                    style={{ top: row.top, height: row.height }}
                    title={`Click to copy ${row.display} · Shift+Click to insert`}
                    onClick={(e) => handleCalcChipClick(row, e)}
                  >
                    {row.display}
                  </button>
                ))
              )}
            </aside>
          )}
        </div>
      </div>

      {/* Quiet floating Table of Contents + optional word-count pill */}
      <div className="absolute bottom-3.5 right-5 flex items-center gap-1.5">
        {settings.showWordCount && (
          <div
            className="pointer-events-none rounded-full px-2.5 py-1 text-[11px] tabular-nums"
            style={{
              background: "var(--bg-chrome)",
              color: "var(--text-muted)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {wordCount} words · {Math.max(1, Math.round(wordCount / 220))} min
          </div>
        )}
        {onToggleToc && (
          <button
            type="button"
            data-toc-trigger
            onClick={onToggleToc}
            title="Table of Contents (Ctrl+Shift+O)"
            aria-label="Table of Contents"
            className="flex h-7 w-7 items-center justify-center rounded-full opacity-55 transition-opacity hover:opacity-100"
            style={{
              background: tocOpen ? "var(--bg-active)" : "var(--bg-chrome)",
              color: tocOpen ? "var(--accent)" : "var(--text-muted)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <ListTree size={13.5} />
          </button>
        )}
      </div>

      {tocOpen && onToggleToc && (
        <TocPopover
          open={tocOpen}
          onClose={onToggleToc}
          headings={extractEditorHeadings(editor)}
          tasksCompleted={countNoteTasksClient(editor?.getMarkdown() ?? note.contentMd).completed}
          tasksTotal={countNoteTasksClient(editor?.getMarkdown() ?? note.contentMd).total}
          wordCount={wordCount}
          onJumpToHeading={(pos) => {
            if (!editor) return;
            unfoldHeading(editor, pos);
            editor.commands.focus(pos + 1, { scrollIntoView: false });
            const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
            dom?.scrollIntoView?.({ behavior: "smooth", block: "start" });
          }}
        />
      )}

      {note && (
        <TaskBridgePopover
          state={bridgePopover}
          onClose={() => setBridgePopover(null)}
          projects={todoistProjects}
          collaborators={todoistCollaborators}
          tasks={todoistTasks}
          defaultProjectId={defaultTaskProjectId}
          onSendSingle={async (lineIndex, projectId, opts) => {
            if (!onPromoteTaskLine || !editor) return;
            await onPromoteTaskLine(note.id, lineIndex, projectId, opts, editor.getMarkdown());
          }}
          onSendBatch={async (items, projectId, dueString) => {
            if (!onBatchPromoteTaskLines || !editor) return;
            await onBatchPromoteTaskLines(note.id, items, projectId, dueString, editor.getMarkdown());
          }}
          onToggleComplete={async (taskId, completed) => {
            if (!onToggleTodoistTask) return;
            await onToggleTodoistTask(taskId, completed);
          }}
          onUpdateTask={async (taskId, patch) => {
            if (!onUpdateTodoistTask) return;
            await onUpdateTodoistTask(taskId, patch);
          }}
          onLoadComments={async (taskId) =>
            onLoadTaskComments ? onLoadTaskComments(taskId) : []
          }
          onCreateComment={async (taskId, content) =>
            onCreateTaskComment ? onCreateTaskComment(taskId, content) : null
          }
          onOpenInTasks={(remoteId) => onOpenTodoistTask?.(remoteId)}
        />
      )}

      <ImageLightbox
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        onOpenExternal={(rawSrc, alt) => {
          const ws = workspaceRef.current;
          if (!ws) return;
          void api.openAttachment(ws.id, rawSrc, alt).catch((err) => {
            onNotifyRef.current?.(
              err instanceof Error ? err.message : "Could not open image",
            );
          });
        }}
      />
    </main>
  );
};
