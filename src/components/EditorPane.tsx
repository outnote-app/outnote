import React, { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import Typography from "@tiptap/extension-typography";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { all, createLowlight } from "lowlight";
import {
  AlertTriangle,
  Bold,
  CheckSquare,
  Code,
  ExternalLink,
  Heading2,
  Italic,
  List,
  Maximize2,
  Minimize2,
  Pin,
  Quote,
  Strikethrough,
  Table2,
  Trash2,
} from "lucide-react";
import { api, openExternalUrl } from "../lib/api";
import { fileToBase64, resolveAttachmentSrc } from "../lib/attachments";
import type {
  AppSettings,
  Collection,
  ConflictResolution,
  Note,
  Workspace,
} from "../lib/types";

const lowlight = createLowlight(all);

interface EditorPaneProps {
  workspace: Workspace | null;
  collection: Collection | null;
  note: Note | null;
  externalReloadVersion: number;
  settings: AppSettings;
  focusMode: boolean;
  onToggleFocus: () => void;
  onSaveContent: (noteId: string, title: string, contentMd: string) => void;
  onTogglePin: (noteId: string, pinned: boolean) => void;
  onDeleteNote: (noteId: string) => void;
  onResolveConflict: (noteId: string, resolution: ConflictResolution) => void;
  onReauthSso: () => void;
  authExpired: boolean;
  onNavigateInternalLink: (target: string) => void;
  onSelectTag: (tag: string) => void;
  saveStatus: "saved" | "saving" | "dirty" | "synced";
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
    desc: "Large section title",
    run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    label: "Heading 2",
    desc: "Medium section heading",
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    label: "Heading 3",
    desc: "Small subheading",
    run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "task",
    label: "Checklist",
    desc: "Interactive task list",
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bullet List",
    desc: "Simple unordered list",
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "quote",
    label: "Quote",
    desc: "Highlighted callout or quote",
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "code",
    label: "Code Block",
    desc: "Syntax-highlighted snippet",
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "table",
    label: "Table",
    desc: "Insert 3×3 table",
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "hr",
    label: "Divider",
    desc: "Horizontal rule",
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
];

export const EditorPane: React.FC<EditorPaneProps> = ({
  workspace,
  collection,
  note,
  externalReloadVersion,
  settings,
  focusMode,
  onToggleFocus,
  onSaveContent,
  onTogglePin,
  onDeleteNote,
  onResolveConflict,
  onReauthSso,
  authExpired,
  onNavigateInternalLink,
  onSelectTag,
  saveStatus,
}) => {
  const [title, setTitle] = useState(note?.title ?? "");
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashFilter, setSlashFilter] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [showConflictDiff, setShowConflictDiff] = useState(false);
  const [wordCount, setWordCount] = useState(0);

  const noteRef = useRef<Note | null>(note);
  const titleRef = useRef(title);
  const workspaceRef = useRef<Workspace | null>(workspace);
  const suppressUpdateRef = useRef(false);
  const loadedKeyRef = useRef<string>("");

  noteRef.current = note;
  titleRef.current = title;
  workspaceRef.current = workspace;

  const hydrateImages = async (container: HTMLElement | null) => {
    const ws = workspaceRef.current;
    if (!container || !ws) return;
    const imgs = container.querySelectorAll("img");
    for (const img of imgs) {
      const rawSrc = img.getAttribute("data-outnote-src") || img.getAttribute("src") || "";
      if (!rawSrc || rawSrc.startsWith("data:") || rawSrc.startsWith("blob:")) continue;
      if (rawSrc.startsWith("https://") && ws.kind === "local_folder") continue;
      img.setAttribute("data-outnote-src", rawSrc);
      const resolved = await resolveAttachmentSrc(ws.id, rawSrc);
      if (resolved && img.getAttribute("src") !== resolved) {
        img.setAttribute("src", resolved);
      }
    }
  };

  const countWords = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        link: {
          openOnClick: false,
          autolink: true,
        },
      }),
      Markdown,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Image.configure({ inline: false, allowBase64: true }),
      Typography,
      Placeholder.configure({
        placeholder: "Start writing… type / for blocks",
      }),
      CodeBlockLowlight.configure({ lowlight }),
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
      handlePaste(view, event) {
        const items = Array.from(event.clipboardData?.items ?? []);
        const imageItem = items.find((i) => i.type.startsWith("image/"));
        const ws = workspaceRef.current;
        const currentNote = noteRef.current;
        if (!imageItem || !ws || !currentNote) return false;
        const file = imageItem.getAsFile();
        if (!file) return false;
        event.preventDefault();
        void (async () => {
          const b64 = await fileToBase64(file);
          const url = await api.uploadImage(
            ws.id,
            currentNote.id,
            file.name || "pasted-image.png",
            file.type || "image/png",
            b64,
          );
          const { schema } = view.state;
          const imgNode = schema.nodes.image?.create({
            src: url,
            alt: file.name || "image",
          });
          if (imgNode) {
            view.dispatch(view.state.tr.replaceSelectionWith(imgNode));
          }
        })();
        return true;
      },
    },
    onUpdate({ editor: ed }) {
      if (suppressUpdateRef.current) return;
      const currentNote = noteRef.current;
      if (!currentNote) return;

      const md = ed.getMarkdown();
      setWordCount(countWords(ed.getText()));
      onSaveContent(currentNote.id, titleRef.current, md);

      // Detect slash command on current paragraph block
      const { $from } = ed.state.selection;
      const blockText = $from.parent.textContent;
      if ($from.parent.type.name === "paragraph" && /^\/[a-zA-Z0-9]*$/.test(blockText)) {
        setSlashOpen(true);
        setSlashFilter(blockText.slice(1).toLowerCase());
        setSlashIndex(0);
      } else {
        setSlashOpen(false);
      }

      void hydrateImages(ed.view.dom);
    },
  });

  // Update spellcheck attribute dynamically
  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute("spellcheck", settings.spellcheck ? "true" : "false");
  }, [editor, settings.spellcheck]);

  // Reload content ONLY when active note ID or external reload version changes
  useEffect(() => {
    if (!editor) return;
    if (!note) {
      loadedKeyRef.current = "";
      setTitle("");
      setWordCount(0);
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
    setSlashOpen(false);

    suppressUpdateRef.current = true;
    editor.commands.setContent(note.contentMd, { contentType: "markdown" });
    suppressUpdateRef.current = false;
    setWordCount(countWords(editor.getText()));
    void hydrateImages(editor.view.dom);
  }, [editor, note, externalReloadVersion]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    titleRef.current = nextTitle;
    if (note && editor) {
      onSaveContent(note.id, nextTitle, editor.getMarkdown());
    }
  };

  const applySlashItem = (item: SlashItem) => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    const from = $from.start();
    const to = $from.end();
    editor.chain().focus().deleteRange({ from, to }).run();
    item.run(editor);
    setSlashOpen(false);
  };

  const filteredSlash = SLASH_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(slashFilter) ||
      item.desc.toLowerCase().includes(slashFilter),
  );

  const handleEditorKeyDown = (e: React.KeyboardEvent) => {
    if (!slashOpen || filteredSlash.length === 0) return;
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
      setSlashOpen(false);
    }
  };

  const maxWidthClass =
    settings.editorWidth === "narrow"
      ? "max-w-[620px]"
      : settings.editorWidth === "wide"
        ? "max-w-[920px]"
        : "max-w-[740px]";

  const outlineBrowserUrl =
    workspace?.kind === "outline" && workspace.baseUrl && note?.remoteUrlId
      ? `${workspace.baseUrl.replace(/\/$/, "")}/doc/${note.remoteUrlId}`
      : workspace?.kind === "outline" && workspace.baseUrl
        ? workspace.baseUrl
        : null;

  if (!note) {
    return (
      <main
        className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center"
        style={{ background: "var(--bg-editor)" }}
      >
        <div
          className="text-[15px] font-medium"
          style={{ color: "var(--text-muted)" }}
        >
          Select a note or press <kbd className="rounded px-1.5 py-0.5 text-[12px]" style={{ border: "1px solid var(--border-subtle)" }}>Ctrl+N</kbd> to start writing.
        </div>
      </main>
    );
  }

  return (
    <main
      className="flex h-full min-w-0 flex-1 flex-col"
      style={{ background: "var(--bg-editor)" }}
    >
      {/* Top Toolbar / Breadcrumb */}
      <header
        className="flex h-[48px] shrink-0 items-center justify-between px-5"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div
          className="flex min-w-0 items-center gap-1.5 text-[12px]"
          style={{ color: "var(--text-muted)" }}
        >
          <span className="truncate font-medium">{workspace?.name}</span>
          {collection && (
            <>
              <span className="opacity-45">/</span>
              <span className="truncate">{collection.name}</span>
            </>
          )}
          <span className="ml-2 text-[11px] opacity-70">
            {saveStatus === "saving"
              ? "Saving…"
              : saveStatus === "dirty"
                ? "Pending sync"
                : saveStatus === "synced"
                  ? "Synced"
                  : "Saved locally"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onTogglePin(note.id, !note.pinned)}
            title={note.pinned ? "Unpin note" : "Pin note"}
            className="rounded-md p-1.5 transition-colors"
            style={{
              color: note.pinned ? "var(--accent)" : "var(--text-muted)",
              background: note.pinned ? "var(--bg-tag)" : "transparent",
            }}
          >
            <Pin size={15} />
          </button>
          {outlineBrowserUrl && (
            <button
              onClick={() => void openExternalUrl(outlineBrowserUrl)}
              title="Open in browser"
              className="rounded-md p-1.5 transition-colors"
              style={{ color: "var(--text-muted)" }}
            >
              <ExternalLink size={15} />
            </button>
          )}
          <button
            onClick={onToggleFocus}
            title={focusMode ? "Exit Focus Mode (Ctrl+\\)" : "Focus Mode (Ctrl+\\)"}
            className="rounded-md p-1.5 transition-colors"
            style={{ color: focusMode ? "var(--accent)" : "var(--text-muted)" }}
          >
            {focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            onClick={() => {
              if (window.confirm(`Delete "${note.title || "Untitled"}"?`)) {
                onDeleteNote(note.id);
              }
            }}
            title="Delete note"
            className="rounded-md p-1.5 transition-colors"
            style={{ color: "var(--text-muted)" }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </header>

      {/* Auth Expired Banner */}
      {authExpired && workspace?.kind === "outline" && (
        <div
          className="flex items-center justify-between gap-3 px-5 py-2.5 text-[12.5px]"
          style={{
            background: "var(--warn-bg)",
            borderBottom: "1px solid var(--warn-border)",
            color: "var(--warn-text)",
          }}
        >
          <span>Your SSO session for <strong>{workspace.name}</strong> expired. Edits are saved locally.</span>
          <button
            onClick={onReauthSso}
            className="shrink-0 rounded-md px-2.5 py-1 text-[12px] font-semibold"
            style={{ background: "var(--warn-text)", color: "#fff" }}
          >
            Sign in again
          </button>
        </div>
      )}

      {/* Revision Conflict Banner */}
      {note.conflictRemoteMd !== null && (
        <div
          className="px-5 py-3 text-[12.5px]"
          style={{
            background: "var(--danger-bg)",
            borderBottom: "1px solid var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle size={15} />
              <span>A teammate updated this document on the server while you had local edits.</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setShowConflictDiff((v) => !v)}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                style={{ border: "1px solid var(--danger-border)", background: "var(--bg-editor)", color: "var(--text-primary)" }}
              >
                {showConflictDiff ? "Hide remote" : "Compare remote"}
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "save_copy")}
                className="rounded-md px-2.5 py-1 text-[12px] font-semibold"
                style={{ background: "var(--danger-text)", color: "#fff" }}
              >
                Save my copy & accept remote
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "use_remote")}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                style={{ border: "1px solid var(--danger-border)" }}
              >
                Use remote
              </button>
              <button
                onClick={() => onResolveConflict(note.id, "keep_mine")}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                style={{ border: "1px solid var(--danger-border)" }}
              >
                Overwrite with mine
              </button>
            </div>
          </div>

          {showConflictDiff && (
            <pre
              className="mt-3 max-h-[180px] overflow-auto rounded-lg p-3 text-[12px] whitespace-pre-wrap font-mono"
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

      {/* Editor Scroll Canvas */}
      <div
        className="outnote-prose-wrap relative flex-1 overflow-y-auto px-8 pt-10"
        data-font={settings.fontFamily}
        onKeyDown={handleEditorKeyDown}
      >
        <div className={`mx-auto w-full ${maxWidthClass}`}>
          <input
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            placeholder="Note title"
            className="mb-3 w-full bg-transparent text-[32px] font-bold tracking-[-0.025em] leading-tight outline-none"
            style={{
              color: "var(--text-primary)",
              fontFamily:
                settings.fontFamily === "serif" ? "var(--font-serif)" : "var(--font-sans)",
            }}
          />

          {note.tags.length > 0 && (
            <div className="mb-5 flex flex-wrap gap-1.5">
              {note.tags.map((tag) => (
                <button
                  key={tag}
                  onClick={() => onSelectTag(tag)}
                  className="rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-opacity hover:opacity-80"
                  style={{ background: "var(--bg-tag)", color: "var(--accent)" }}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {editor && (
            <BubbleMenu
              editor={editor}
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
                  title: "Bold",
                  icon: <Bold size={14} />,
                  run: () => editor.chain().focus().toggleBold().run(),
                },
                {
                  active: editor.isActive("italic"),
                  title: "Italic",
                  icon: <Italic size={14} />,
                  run: () => editor.chain().focus().toggleItalic().run(),
                },
                {
                  active: editor.isActive("strike"),
                  title: "Strikethrough",
                  icon: <Strikethrough size={14} />,
                  run: () => editor.chain().focus().toggleStrike().run(),
                },
                {
                  active: editor.isActive("code"),
                  title: "Inline code",
                  icon: <Code size={14} />,
                  run: () => editor.chain().focus().toggleCode().run(),
                },
                {
                  active: editor.isActive("heading", { level: 2 }),
                  title: "Heading",
                  icon: <Heading2 size={14} />,
                  run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
                },
                {
                  active: editor.isActive("bulletList"),
                  title: "List",
                  icon: <List size={14} />,
                  run: () => editor.chain().focus().toggleBulletList().run(),
                },
                {
                  active: editor.isActive("taskList"),
                  title: "Checklist",
                  icon: <CheckSquare size={14} />,
                  run: () => editor.chain().focus().toggleTaskList().run(),
                },
                {
                  active: editor.isActive("blockquote"),
                  title: "Quote",
                  icon: <Quote size={14} />,
                  run: () => editor.chain().focus().toggleBlockquote().run(),
                },
                {
                  active: editor.isActive("table"),
                  title: "Table",
                  icon: <Table2 size={14} />,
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
                  className="rounded-lg p-1.5 transition-colors"
                  style={{
                    background: btn.active ? "var(--bg-sidebar-active)" : "transparent",
                    color: btn.active ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  {btn.icon}
                </button>
              ))}
            </BubbleMenu>
          )}

          <EditorContent editor={editor} />

          {/* Slash Command Menu */}
          {slashOpen && filteredSlash.length > 0 && (
            <div
              className="fixed bottom-14 left-1/2 z-40 w-[280px] -translate-x-1/2 rounded-xl p-1.5"
              style={{
                background: "var(--bg-elevated)",
                boxShadow: "var(--shadow-pop)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Insert Block
              </div>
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
                    background: idx === slashIndex ? "var(--bg-sidebar-active)" : "transparent",
                  }}
                >
                  <span
                    className="text-[13px] font-medium"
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

      {/* Footer Status Bar */}
      <footer
        className="flex h-[32px] shrink-0 items-center justify-between px-5 text-[11.5px] select-none"
        style={{
          borderTop: "1px solid var(--border-subtle)",
          color: "var(--text-muted)",
        }}
      >
        <div className="flex items-center gap-3 tabular-nums">
          <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
          <span>{Math.max(1, Math.round(wordCount / 220))} min read</span>
        </div>
        <div className="flex items-center gap-3">
          {note.remoteRevision > 0 && (
            <span className="tabular-nums opacity-75">rev {note.remoteRevision}</span>
          )}
          <span className="opacity-70">Type / for blocks · Ctrl+K to search</span>
        </div>
      </footer>
    </main>
  );
};
