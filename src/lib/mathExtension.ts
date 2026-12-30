import React, { useEffect, useRef, useState } from "react";
import { InputRule, Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import katex from "katex";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mathBlock: {
      insertMathBlock: (latex?: string) => ReturnType;
    };
  }
}

/**
 * Guard so currency prose (`$100k to $200k`, `$50 + $20`, `$100K+ per Month`)
 * never accidentally parses as inline LaTeX math.
 */
export function isLikelyCurrencyRange(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  if (/^\d[\d,.]*\s*[kKmMbB]?\+?(?:\s|$)/.test(trimmed)) {
    const hasLatex = /\\[a-zA-Z]+|[_^{}=]/.test(trimmed);
    const hasProse = /\b(?:to|per|and|or|vs|month|year|usd|each|mo|yr|week|day|hour)\b/i.test(
      trimmed,
    );
    if (!hasLatex || hasProse) return true;
  }
  return false;
}

function renderLatex(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      throwOnError: false,
      displayMode,
      strict: "ignore",
    });
  } catch {
    return latex;
  }
}

const MathInlineView: React.FC<ReactNodeViewProps> = ({
  node,
  updateAttributes,
  editor,
}) => {
  const latex = String(node.attrs.latex ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(latex);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(latex);
  }, [latex]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
    editor?.commands.focus();
  };

  if (editing) {
    return React.createElement(
      NodeViewWrapper,
      { as: "span", className: "outnote-math-inline outnote-math-editing" },
      React.createElement("input", {
        ref: inputRef,
        value: draft,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
        onBlur: commit,
        onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(latex);
            setEditing(false);
            editor?.commands.focus();
          }
        },
        style: { width: `${Math.max(4, draft.length + 1)}ch` },
        className: "outnote-math-input",
        "aria-label": "Inline LaTeX",
      }),
    );
  }

  return React.createElement(NodeViewWrapper, {
    as: "span",
    className: "outnote-math-inline",
    contentEditable: false,
    onClick: () => setEditing(true),
    title: "Click to edit math",
    dangerouslySetInnerHTML: { __html: renderLatex(latex || "x", false) },
  });
};

const MathBlockView: React.FC<ReactNodeViewProps> = ({
  node,
  updateAttributes,
  editor,
}) => {
  const latex = String(node.attrs.latex ?? "");
  const [editing, setEditing] = useState(!latex.trim());
  const [draft, setDraft] = useState(latex);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(latex);
  }, [latex]);

  useEffect(() => {
    if (editing) areaRef.current?.focus();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
  };

  return React.createElement(
    NodeViewWrapper,
    {
      className: `outnote-math-block${editing ? " outnote-math-block-editing" : ""}`,
      contentEditable: false,
    },
    editing
      ? React.createElement(
          "div",
          { className: "space-y-2" },
          React.createElement("textarea", {
            ref: areaRef,
            value: draft,
            rows: Math.max(2, draft.split("\n").length),
            placeholder: "\\sum_{i=1}^{n} x_i",
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value),
            onBlur: commit,
            onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                commit();
                editor?.commands.focus();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setDraft(latex);
                setEditing(false);
                editor?.commands.focus();
              }
            },
            className: "outnote-math-textarea",
            "aria-label": "Block LaTeX",
          }),
          draft.trim()
            ? React.createElement("div", {
                className: "outnote-math-preview",
                dangerouslySetInnerHTML: { __html: renderLatex(draft, true) },
              })
            : null,
        )
      : React.createElement("div", {
          className: "outnote-math-preview cursor-pointer",
          title: "Click to edit equation",
          onClick: () => setEditing(true),
          dangerouslySetInnerHTML: {
            __html: renderLatex(latex || "\\text{equation}", true),
          },
        }),
  );
};

export const OutNoteMathInline = Node.create({
  name: "mathInline",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-latex") || el.textContent || "",
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-math-inline]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "outnote-math-inline",
        "data-math-inline": "",
        "data-latex": node.attrs.latex || "",
      }),
      `$${node.attrs.latex || ""}$`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathInlineView);
  },

  markdownTokenName: "mathInline",

  markdownTokenizer: {
    name: "mathInline",
    level: "inline" as const,
    start(src: string) {
      return src.indexOf("$");
    },
    tokenize(src: string) {
      const match = /^\$(?!\$|\s)([^$\n]+?)(?<!\s)\$(?!\d)/.exec(src);
      if (!match) return undefined;
      if (isLikelyCurrencyRange(match[1])) return undefined;
      return {
        type: "mathInline",
        raw: match[0],
        latex: match[1],
      };
    },
  },

  parseMarkdown(token, h) {
    return h.createNode("mathInline", {
      latex: String((token as { latex?: string }).latex ?? ""),
    });
  },

  renderMarkdown(node) {
    return `$${String(node.attrs?.latex ?? "")}$`;
  },
});

export const OutNoteMathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-latex") || el.textContent || "",
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-math-block]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "outnote-math-block",
        "data-math-block": "",
        "data-latex": node.attrs.latex || "",
      }),
      `$$\n${node.attrs.latex || ""}\n$$`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockView);
  },

  addCommands() {
    return {
      insertMathBlock:
        (latex = "") =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: { latex },
          });
        },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ state, range, chain }) => {
          if (state.selection.$from.parent.type.name !== "paragraph") return;
          chain().deleteRange(range).insertMathBlock("").run();
        },
      }),
    ];
  },

  markdownTokenName: "mathBlock",

  markdownTokenizer: {
    name: "mathBlock",
    level: "block" as const,
    start(src: string) {
      return src.indexOf("$$");
    },
    tokenize(src: string) {
      const multi = /^\$\$[ \t]*\r?\n([\s\S]*?)\r?\n\$\$[ \t]*(?:\r?\n|$)/.exec(src);
      if (multi) {
        return {
          type: "mathBlock",
          raw: multi[0],
          latex: multi[1],
        };
      }
      const single = /^\$\$([^$\n]+?)\$\$[ \t]*(?:\r?\n|$)/.exec(src);
      if (single) {
        return {
          type: "mathBlock",
          raw: single[0],
          latex: single[1].trim(),
        };
      }
      return undefined;
    },
  },

  parseMarkdown(token, h) {
    return h.createNode("mathBlock", {
      latex: String((token as { latex?: string }).latex ?? ""),
    });
  },

  renderMarkdown(node) {
    return `$$\n${String(node.attrs?.latex ?? "").trim()}\n$$`;
  },
});
