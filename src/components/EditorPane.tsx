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
  Heading2,
  Italic,
  Link2,
  List,
  Quote,
  Strikethrough,
  Table2,
} from "lucide-react";
import { api, openExternalUrl } from "../lib/api";
import { fileToBase64, resolveAttachmentSrc } from "../lib/attachments";
import { Callout } from "../lib/calloutExtension";
import { InlineTagHighlight } from "../lib/tagDecoration";
import type { AppSettings, ConflictResolution, Note, Workspace } from "../lib/types";

const lowlight = createLowlight(all);

interface EditorPaneProps {
  workspace: Workspace | null;
  note: Note | null;
  externalReloadVersion: number;
  settings: AppSettings;
  onSaveContent: (noteId: string, title: string, contentMd: string) => void;
  onStatsChange: (words: number, chars: number) => void;
  onResolveConflict: (noteId: string, resolution: ConflictResolution) => void;
  onReauthSso: () => void;
  authExpired: boolean;
  onNavigateInternalLink: (target: string) => void;
  onSelectTag: (tag: string) => void;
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
    id: "task",
    label: "Checklist",
    desc: "To-do items",
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bullet list",
    desc: "Simple list",
    run: (e) => e.chain().focus().toggleBulletList().run(),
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
  onSaveContent,
  onStatsChange,
  onResolveConflict,
  onReauthSso,
  authExpired,
  onNavigateInternalLink,
  onSelectTag,
}) => {
  const [title, setTitle] = useState(note?.title ?? "");
  const [slashState, setSlashState] = useState<{
    open: boolean;
    filter: string;
    top: number;
    left: number;
  }>({ open: false, filter: "", top: 0, left: 0 });
  const [slashIndex, setSlashIndex] = useState(0);
  const [showConflictDiff, setShowConflictDiff] = useState(false);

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

  const emitStats = (text: string) => {
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    onStatsChange(words, text.length);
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
      Callout,
      InlineTagHighlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Image.configure({ inline: false, allowBase64: true }),
      Typography,
      Placeholder.configure({
        placeholder: "Start writing…",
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
      emitStats(ed.getText());
      onSaveContent(currentNote.id, titleRef.current, md);

      // Anchor slash menu directly below active cursor
      const { $from } = ed.state.selection;
      const blockText = $from.parent.textContent;
      if ($from.parent.type.name === "paragraph" && /^\/[a-zA-Z0-9]*$/.test(blockText)) {
        const coords = ed.view.coordsAtPos($from.pos);
        const menuWidth = 248;
        const menuHeight = 290;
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
      } else {
        setSlashState((s) => (s.open ? { ...s, open: false } : s));
      }

      void hydrateImages(ed.view.dom);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute("spellcheck", settings.spellcheck ? "true" : "false");
  }, [editor, settings.spellcheck]);

  useEffect(() => {
    if (!editor) return;
    if (!note) {
      loadedKeyRef.current = "";
      setTitle("");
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
    setSlashState((s) => ({ ...s, open: false }));

    suppressUpdateRef.current = true;
    editor.commands.setContent(note.contentMd, { contentType: "markdown" });
    suppressUpdateRef.current = false;
    emitStats(editor.getText());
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
    editor.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run();
    item.run(editor);
    setSlashState((s) => ({ ...s, open: false }));
  };

  const filteredSlash = SLASH_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(slashState.filter) ||
      item.desc.toLowerCase().includes(slashState.filter),
  );

  const handleEditorKeyDown = (e: React.KeyboardEvent) => {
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

  const maxWidthClass =
    settings.editorWidth === "narrow"
      ? "max-w-[610px]"
      : settings.editorWidth === "wide"
        ? "max-w-[900px]"
        : "max-w-[710px]";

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

  return (
    <main
      className="flex h-full min-w-0 flex-1 flex-col"
      style={{ background: "var(--bg-editor)" }}
    >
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

      {/* Pure Writing Canvas */}
      <div
        className="outnote-prose-wrap relative flex-1 overflow-y-auto px-10 pt-12 pb-28"
        data-font={settings.fontFamily}
        onKeyDown={handleEditorKeyDown}
      >
        <div className={`mx-auto w-full ${maxWidthClass}`}>
          <input
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            placeholder="Untitled"
            className="mb-5 w-full bg-transparent text-[33px] font-bold tracking-[-0.028em] leading-[1.2] outline-none"
            style={{
              color: "var(--text-primary)",
              fontFamily:
                settings.fontFamily === "serif" ? "var(--font-serif)" : "var(--font-sans)",
            }}
          />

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
                  icon: <Bold size={13.5} />,
                  run: () => editor.chain().focus().toggleBold().run(),
                },
                {
                  active: editor.isActive("italic"),
                  title: "Italic",
                  icon: <Italic size={13.5} />,
                  run: () => editor.chain().focus().toggleItalic().run(),
                },
                {
                  active: editor.isActive("strike"),
                  title: "Strikethrough",
                  icon: <Strikethrough size={13.5} />,
                  run: () => editor.chain().focus().toggleStrike().run(),
                },
                {
                  active: editor.isActive("code"),
                  title: "Code",
                  icon: <Code size={13.5} />,
                  run: () => editor.chain().focus().toggleCode().run(),
                },
                {
                  active: editor.isActive("link"),
                  title: "Link",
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
                  title: "Checklist",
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
            </BubbleMenu>
          )}

          <EditorContent editor={editor} />

          {/* Cursor-anchored Slash Menu */}
          {slashState.open && filteredSlash.length > 0 && (
            <div
              className="fixed z-40 w-[248px] max-h-[290px] overflow-y-auto rounded-xl p-1.5"
              style={{
                top: slashState.top,
                left: slashState.left,
                background: "var(--bg-elevated)",
                boxShadow: "var(--shadow-pop)",
                border: "1px solid var(--border-subtle)",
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
    </main>
  );
};
