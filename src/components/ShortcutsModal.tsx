import React from "react";
import { X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS: Array<{
  title: string;
  items: Array<{ keys: string; desc: string }>;
}> = [
  {
    title: "Navigation & Window",
    items: [
      { keys: "Ctrl+K / Ctrl+O", desc: "Search & command palette" },
      { keys: "Ctrl+F", desc: "Find inside current note" },
      { keys: "Ctrl+N", desc: "New note" },
      { keys: "Ctrl+Shift+N", desc: "New sub-note" },
      { keys: "Ctrl+Shift+D", desc: "Duplicate note" },
      { keys: "Ctrl+Shift+P", desc: "Pin / unpin note" },
      { keys: "Ctrl+Shift+E", desc: "Export note (PDF / HTML / MD)" },
      { keys: "Ctrl+P", desc: "Print / Save as PDF" },
      { keys: "Ctrl+Shift+S", desc: "Sync workspace now" },
      { keys: "Ctrl+1 / Ctrl+2", desc: "Toggle sidebar / note list" },
      { keys: "Ctrl+3", desc: "Switch to Tasks mode (Todoist)" },
      { keys: "Ctrl+Shift+A", desc: "Quick add task anywhere" },
      { keys: "Ctrl+Shift+J", desc: "Toggle Today peek drawer" },
      { keys: "Ctrl+Shift+L", desc: "Send task line to Todoist" },
      { keys: "Ctrl+Shift+T", desc: "Today's Daily Note" },
      { keys: "Ctrl+Shift+O", desc: "Table of Contents outline" },
      { keys: "Ctrl+Alt+Space", desc: "Global Quick Capture" },
      { keys: "Ctrl+\\", desc: "Focus mode" },
      { keys: "Ctrl+/", desc: "Keyboard shortcuts" },
    ],
  },
  {
    title: "Zoom & View",
    items: [
      { keys: "Ctrl+Shift+M", desc: "Toggle calculator gutter" },
      { keys: "Ctrl+=", desc: "Zoom in globally" },
      { keys: "Ctrl+-", desc: "Zoom out globally" },
      { keys: "Ctrl+0", desc: "Reset zoom to 100%" },
      { keys: "Ctrl+Scroll", desc: "Smooth global zoom" },
    ],
  },
  {
    title: "Formatting",
    items: [
      { keys: "Ctrl+B / Ctrl+I", desc: "Bold / italic" },
      { keys: "Ctrl+U", desc: "Underline" },
      { keys: "Ctrl+Shift+X", desc: "Strikethrough" },
      { keys: "Ctrl+Shift+H", desc: "Highlight (==text==)" },
      { keys: "Ctrl+E", desc: "Inline code" },
      { keys: "Ctrl+Shift+K", desc: "Insert / edit link" },
      { keys: "Ctrl+, / Ctrl+.", desc: "Subscript / superscript" },
      { keys: "Ctrl+T", desc: "Toggle checklist" },
      { keys: "Ctrl+Enter", desc: "Check / uncheck current task" },
      { keys: "Ctrl+Shift+7 / 8 / 9", desc: "Numbered / bullet / checklist" },
      { keys: "Ctrl+Shift+B", desc: "Blockquote" },
      { keys: "Ctrl+Alt+0..6", desc: "Paragraph / Heading 1–6" },
      { keys: "Ctrl+Alt+C", desc: "Code block" },
    ],
  },
  {
    title: "Markdown Triggers",
    items: [
      { keys: "[]  or  - [ ] ", desc: "Instant checkbox task" },
      { keys: "[x] ", desc: "Checked task item" },
      { keys: ">> + Enter", desc: "Instant send task line to Todoist" },
      { keys: "==text==", desc: "Highlight inline" },
      { keys: "~~text~~", desc: "Strikethrough" },
      { keys: "^sup^  /  ~sub~", desc: "Superscript / subscript" },
      { keys: ":::tip ", desc: "Callout (info / tip / warning / success)" },
      { keys: "@", desc: "Mention People, Docs, Groups & Dates" },
      { keys: "+++  or  >>> ", desc: "Collapsible toggle section (Outline parity)" },
      { keys: "$math$  /  $$", desc: "Inline & block LaTeX equations" },
      { keys: "```mermaid", desc: "Live flowchart & sequence diagrams" },
      { keys: ":rocket:", desc: "Emoji shortcode" },
      { keys: "[[Note Title]]", desc: "Internal wiki link" },
      { keys: "#tag/nested", desc: "Inline tag" },
      { keys: "5+5 / 15% of $400 / sum", desc: "Live calculator rows (Ctrl+Shift+M)" },
      { keys: "↑ / ↓  ·  Space", desc: "Navigate / complete task (Tasks)" },
      { keys: "Q  ·  Ctrl+Z", desc: "Quick add / undo task (Tasks)" },
      { keys: "/", desc: "Slash block menu" },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[680px] max-h-[82vh] overflow-hidden rounded-2xl flex flex-col"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div>
            <h2 className="text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Keyboard Shortcuts &amp; Markdown
            </h2>
            <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              Press <kbd className="rounded px-1 text-[10px]" style={{ border: "1px solid var(--border-subtle)" }}>Esc</kbd> to close
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn"
            aria-label="Close shortcuts"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 overflow-y-auto p-5 sm:grid-cols-2">
          {SECTIONS.map((section) => (
            <div key={section.title}>
              <div
                className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                {section.title}
              </div>
              <div className="space-y-1.5">
                {section.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-2 text-[12px]"
                  >
                    <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                      {item.desc}
                    </span>
                    <kbd
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-mono"
                      style={{
                        background: "var(--bg-sidebar)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
