import { Extension, InputRule, markInputRule, type MarkdownToken } from "@tiptap/core";
import { Details } from "@tiptap/extension-details";
import Highlight from "@tiptap/extension-highlight";
import Italic from "@tiptap/extension-italic";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import TaskItem from "@tiptap/extension-task-item";
import type { CalloutTone } from "./calloutExtension";

/**
 * Italic mark following CommonMark flanking rules so spaced multiplication
 * (`leads * close * $12k`) never accidentally italicizes the middle variable.
 */
export const OutNoteItalic = Italic.extend({
  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|\s)(\*(?!\s)((?:[^*\n]*[^\s*]))\*)$/,
        type: this.type,
      }),
      markInputRule({
        find: /(?:^|\s)(_(?!\s)((?:[^_\n]*[^\s_]))_)$/,
        type: this.type,
      }),
    ];
  },
});

/**
 * Highlight mark (`==text==`) with built-in Markdown tokenizer, serializer,
 * input rule, and `Mod-Shift-h` shortcut.
 */
export const OutNoteHighlight = Highlight.configure({ multicolor: false });

/**
 * Subscript mark (`~text~` or `<sub>text</sub>`), avoiding conflicts with `~~strike~~`.
 */
export const OutNoteSubscript = Subscript.extend({
  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|[^~\w])~([^~\s](?:[^~]*[^~\s])?)~$/,
        type: this.type,
      }),
    ];
  },
  markdownTokenName: "subscript",
  markdownTokenizer: {
    name: "subscript",
    level: "inline" as const,
    start(src: string) {
      const m = /(?<!~)~(?!~|\s)/.exec(src);
      return m ? m.index : -1;
    },
    tokenize(src, _tokens, h) {
      const match = /^~(?!~|\s)([^~]+?)~(?!~)/.exec(src);
      if (!match) return undefined;
      return {
        type: "subscript",
        raw: match[0],
        text: match[1],
        tokens: h.inlineTokens(match[1]) as MarkdownToken[],
      };
    },
  },
  parseMarkdown(token, h) {
    return h.applyMark("subscript", h.parseInline(token.tokens || []));
  },
  renderMarkdown(node, h) {
    return `~${h.renderChildren(node)}~`;
  },
});

/**
 * Superscript mark (`^text^` or `<sup>text</sup>`).
 */
export const OutNoteSuperscript = Superscript.extend({
  addInputRules() {
    return [
      markInputRule({
        find: /\^([^\^\s](?:[^\^]*[^\^\s])?)\^$/,
        type: this.type,
      }),
    ];
  },
  markdownTokenName: "superscript",
  markdownTokenizer: {
    name: "superscript",
    level: "inline" as const,
    start(src: string) {
      return src.indexOf("^");
    },
    tokenize(src, _tokens, h) {
      const match = /^\^(?!\s)([^\^]+?)\^/.exec(src);
      if (!match) return undefined;
      return {
        type: "superscript",
        raw: match[0],
        text: match[1],
        tokens: h.inlineTokens(match[1]) as MarkdownToken[],
      };
    },
  },
  parseMarkdown(token, h) {
    return h.applyMark("superscript", h.parseInline(token.tokens || []));
  },
  renderMarkdown(node, h) {
    return `^${h.renderChildren(node)}^`;
  },
});

/**
 * TaskItem with built-in input rules cleared so `OutNoteMarkdownShortcuts`
 * handles EVERY checkbox syntax (`[] `, `[ ] `, `[x] `, `- [] `, `- [ ] `, `* [x] `)
 * reliably — both in plain paragraphs AND inside existing bullet list items.
 */
export const OutNoteTaskItem = TaskItem.extend({
  addInputRules() {
    return [];
  },
});

/**
 * Collapsible toggle block with lossless Outline Markdown parity (`+++`)
 * and automatic parsing of legacy HTML `<details><summary>...</summary>...</details>`.
 */
export const OutNoteDetails = Details.extend({
  markdownTokenName: "details",

  markdownTokenizer: {
    name: "details",
    level: "block" as const,
    start(src: string) {
      const idxPlus = src.indexOf("+++");
      const idxHtml = src.indexOf("<details");
      if (idxPlus === -1) return idxHtml;
      if (idxHtml === -1) return idxPlus;
      return Math.min(idxPlus, idxHtml);
    },
    tokenize(src, _tokens, lexer) {
      const outlineMatch = /^(\+{3,})[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n|$)/.exec(
        src,
      );
      if (outlineMatch) {
        const inner = outlineMatch[2];
        const lines = inner.split(/\r?\n/);
        const firstIdx = lines.findIndex((l) => l.trim().length > 0);
        const summary = firstIdx >= 0 ? lines[firstIdx].trim() : "";
        const bodyRaw =
          firstIdx >= 0 ? lines.slice(firstIdx + 1).join("\n").trim() : "";
        return {
          type: "details",
          raw: outlineMatch[0],
          summary,
          tokens: bodyRaw ? (lexer.blockTokens(bodyRaw) as MarkdownToken[]) : [],
        };
      }

      const htmlMatch =
        /^<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>[ \t]*(?:\r?\n|$)/i.exec(
          src,
        );
      if (htmlMatch) {
        const summary = htmlMatch[1].trim();
        const bodyRaw = htmlMatch[2].trim();
        return {
          type: "details",
          raw: htmlMatch[0],
          summary,
          tokens: bodyRaw ? (lexer.blockTokens(bodyRaw) as MarkdownToken[]) : [],
        };
      }

      return undefined;
    },
  },

  parseMarkdown(token, helpers) {
    const summaryText = String((token as { summary?: string }).summary ?? "");
    const bodyNodes = helpers.parseChildren(token.tokens || []);
    return helpers.createNode("details", {}, [
      helpers.createNode(
        "detailsSummary",
        {},
        summaryText ? [{ type: "text", text: summaryText }] : [],
      ),
      helpers.createNode(
        "detailsContent",
        {},
        bodyNodes.length > 0 ? bodyNodes : [helpers.createNode("paragraph")],
      ),
    ]);
  },

  renderMarkdown(node, h) {
    const children = Array.isArray(node.content) ? node.content : [];
    const summaryNode = children.find((c) => c?.type === "detailsSummary");
    const contentNode = children.find((c) => c?.type === "detailsContent");
    const summaryText = summaryNode
      ? h.renderChildren(summaryNode.content || []).trim()
      : "";
    const bodyText = contentNode
      ? h.renderChildren(contentNode.content || []).trim()
      : "";
    if (!summaryText && !bodyText) {
      return "+++\n\n+++";
    }
    if (!bodyText) {
      return `+++\n${summaryText}\n+++`;
    }
    return `+++\n${summaryText}\n\n${bodyText}\n+++`;
  },
});

const EMOJI_SHORTCODES: Record<string, string> = {
  rocket: "🚀",
  check: "✅",
  white_check_mark: "✅",
  fire: "🔥",
  sparkles: "✨",
  warning: "⚠️",
  tada: "🎉",
  star: "⭐",
  heart: "❤️",
  thumbsup: "👍",
  "+1": "👍",
  bulb: "💡",
  memo: "📝",
  calendar: "📅",
  pin: "📌",
  pushpin: "📌",
  link: "🔗",
  lock: "🔒",
  key: "🔑",
  bug: "🐛",
  wrench: "🔧",
  eyes: "👀",
  wave: "👋",
  clap: "👏",
  "100": "💯",
  x: "❌",
  info: "ℹ️",
  clock: "🕒",
};

const CHECKBOX_INPUT_RE = /^(?:[-*+]\s+)?\[([ xX]?)\]\s$/;
const CALLOUT_INPUT_RE = /^:::(info|tip|warning|success)\s$/;
const TOGGLE_INPUT_RE = /^(?:>>>|\+\+\+)\s$/;
const LINK_INPUT_RE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|\/doc\/[^\s)]+)\)\s$/;
const EMOJI_SHORTCODE_RE = /:([a-z0-9_+]+):$/;

export interface MarkdownShortcutsOptions {
  onRequestLink?: () => void;
}

/**
 * Table-stakes Bear + Outline Markdown input rules and keyboard shortcuts:
 * - Instant checkboxes (`[] `, `[ ] `, `[x] `, `- [ ] `, `- [x] `, `* [ ] `, including inside bullets)
 * - Live callouts (`:::tip `, `:::info `, `:::warning `, `:::success `)
 * - Live collapsible toggles (`>>> `)
 * - Live Markdown links (`[Label](https://...) `)
 * - Bear formatting shortcuts (`Ctrl+T`, `Ctrl+Enter`, `Ctrl+E`, `Ctrl+Shift+K/X/7/8/9/B`, `Ctrl+Alt+0..6/C`)
 */
export const OutNoteMarkdownShortcuts = Extension.create<MarkdownShortcutsOptions>({
  name: "outnoteMarkdownShortcuts",

  addOptions() {
    return {
      onRequestLink: undefined,
    };
  },

  addInputRules() {
    return [
      // Instant checkbox conversion for [], [ ], [x], - [], - [ ], - [x], * [ ], etc.
      new InputRule({
        find: CHECKBOX_INPUT_RE,
        handler: ({ state, range, match, chain }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return;
          // Don't double-convert when already inside a taskItem
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === "taskItem") return;
          }
          const checked = (match[1] || "").toLowerCase() === "x";
          const inBulletList = (() => {
            for (let d = $from.depth; d > 0; d--) {
              if ($from.node(d).type.name === "listItem") return true;
            }
            return false;
          })();
          const c = chain().deleteRange(range);
          if (inBulletList) {
            c.liftListItem("listItem");
          }
          c.toggleTaskList();
          if (checked) {
            c.updateAttributes("taskItem", { checked: true });
          }
          c.run();
        },
      }),

      // Live Outline callout blocks (`:::tip `, `:::info `, `:::warning `, `:::success `)
      new InputRule({
        find: CALLOUT_INPUT_RE,
        handler: ({ state, range, match, chain }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return;
          const tone = (match[1] || "info") as CalloutTone;
          chain().deleteRange(range).toggleCallout(tone).run();
        },
      }),

      // Live collapsible toggle block (`>>> ` or Outline native `+++ `)
      new InputRule({
        find: TOGGLE_INPUT_RE,
        handler: ({ state, range, chain }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return;
          chain().deleteRange(range).setDetails().run();
        },
      }),

      // Common `:emoji:` shortcodes
      new InputRule({
        find: EMOJI_SHORTCODE_RE,
        handler: ({ state, range, match }) => {
          const key = (match[1] || "").toLowerCase();
          const emoji = EMOJI_SHORTCODES[key];
          if (!emoji) return;
          state.tr.replaceWith(range.from, range.to, state.schema.text(emoji));
        },
      }),

      // Inline Markdown link (`[Label](https://example.com) `)
      new InputRule({
        find: LINK_INPUT_RE,
        handler: ({ state, range, match }) => {
          const label = match[1];
          const href = match[2];
          if (!label || !href) return;
          const linkMark = state.schema.marks.link;
          if (!linkMark) return;
          const tr = state.tr;
          const linkText = state.schema.text(label, [linkMark.create({ href })]);
          const trailingSpace = state.schema.text(" ");
          tr.replaceWith(range.from, range.to, [linkText, trailingSpace]);
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const toggleHeadingLevel = (level: 1 | 2 | 3 | 4 | 5 | 6) => () =>
      this.editor.chain().focus().toggleHeading({ level }).run();

    return {
      // Bear's signature To-do shortcut
      "Mod-t": () => this.editor.chain().focus().toggleTaskList().run(),

      // Toggle checked state on the current checklist item
      "Mod-Enter": () => {
        const { $from } = this.editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const node = $from.node(d);
          if (node.type.name === "taskItem") {
            const pos = $from.before(d);
            const tr = this.editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              checked: !node.attrs.checked,
            });
            this.editor.view.dispatch(tr);
            return true;
          }
        }
        return false;
      },

      // Bear inline code, link, strikethrough
      "Mod-e": () => this.editor.chain().focus().toggleCode().run(),
      "Mod-Shift-k": () => {
        if (this.options.onRequestLink) {
          this.options.onRequestLink();
          return true;
        }
        return false;
      },
      "Mod-Shift-x": () => this.editor.chain().focus().toggleStrike().run(),

      // Bear list & block shortcuts
      "Mod-Shift-7": () => this.editor.chain().focus().toggleOrderedList().run(),
      "Mod-Shift-8": () => this.editor.chain().focus().toggleBulletList().run(),
      "Mod-Shift-9": () => this.editor.chain().focus().toggleTaskList().run(),
      "Mod-Shift-b": () => this.editor.chain().focus().toggleBlockquote().run(),
      "Mod-Alt-c": () => this.editor.chain().focus().toggleCodeBlock().run(),

      // Headings 1–6 & normal paragraph
      "Mod-Alt-0": () => this.editor.chain().focus().setParagraph().run(),
      "Mod-Alt-1": toggleHeadingLevel(1),
      "Mod-Alt-2": toggleHeadingLevel(2),
      "Mod-Alt-3": toggleHeadingLevel(3),
      "Mod-Alt-4": toggleHeadingLevel(4),
      "Mod-Alt-5": toggleHeadingLevel(5),
      "Mod-Alt-6": toggleHeadingLevel(6),

      // Indent inside code blocks & nest/un-nest list/task items cleanly
      Tab: () => {
        if (this.editor.isActive("codeBlock")) {
          return this.editor.commands.insertContent("  ");
        }
        if (this.editor.isActive("taskItem")) {
          return this.editor.commands.sinkListItem("taskItem");
        }
        if (this.editor.isActive("listItem")) {
          return this.editor.commands.sinkListItem("listItem");
        }
        return false;
      },
      "Shift-Tab": () => {
        if (this.editor.isActive("taskItem")) {
          return this.editor.commands.liftListItem("taskItem");
        }
        if (this.editor.isActive("listItem")) {
          return this.editor.commands.liftListItem("listItem");
        }
        return false;
      },
    };
  },
});

/**
 * Heuristic check for plain-text clipboard pastes that contain Markdown syntax
 * so pasting checklists, headings, lists, links, tables, or fenced code converts
 * immediately into rich editor blocks.
 */
export function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const patterns = [
    /^#{1,6}\s+\S/m,
    /^[-*+]\s+\[[ xX]?\]\s/m,
    /^\[[ xX]?\]\s+\S/m,
    /^:::(?:info|tip|warning|success)\s*$/m,
    /^(\+{3,})\r?\n/m,
    /^\$\$\r?\n/m,
    /^```[\s\S]*```$/m,
    /^\|.+\|\r?\n\|[-: |]+\|/m,
    /\*\*[^*\n]+\*\*/,
    /==[^=\n]+==/,
    /!\[[^\]]*\]\([^)\s]+/,
    /\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)/,
    /^>\s+\S/m,
    /^[-*+]\s+\S/m,
    /^\d+\.\s+\S/m,
  ];
  return patterns.some((re) => re.test(trimmed));
}
