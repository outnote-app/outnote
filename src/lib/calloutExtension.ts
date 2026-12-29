import { Node, mergeAttributes, type MarkdownToken } from "@tiptap/core";

export type CalloutTone = "info" | "tip" | "warning" | "success";

const VALID_TONES = new Set<string>(["info", "tip", "warning", "success"]);

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      toggleCallout: (tone?: CalloutTone) => ReturnType;
    };
  }
}

/**
 * Outline-compatible callout / admonition block (`:::info`, `:::tip`, `:::warning`, `:::success`).
 * Renders as a clean tinted editorial card and round-trips cleanly through `@tiptap/markdown`.
 */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: "info" as CalloutTone,
        parseHTML: (el) => {
          const val = el.getAttribute("data-callout-tone") || "info";
          return VALID_TONES.has(val) ? val : "info";
        },
        renderHTML: (attrs) => ({
          "data-callout-tone": attrs.tone || "info",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout-tone]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { class: "outnote-callout" }),
      0,
    ];
  },

  addCommands() {
    return {
      toggleCallout:
        (tone: CalloutTone = "info") =>
        ({ commands }) => {
          return commands.toggleWrap(this.name, { tone });
        },
    };
  },

  markdownTokenName: "callout",

  markdownTokenizer: {
    name: "callout",
    level: "block" as const,
    start(src: string) {
      return src.indexOf(":::");
    },
    tokenize(src, _tokens, lexer) {
      const match = /^:::(info|tip|warning|success)[ \t]*\r?\n([\s\S]*?)\r?\n:::[ \t]*(?:\r?\n|$)/.exec(
        src,
      );
      if (!match) return undefined;
      const tone = match[1] as CalloutTone;
      const body = match[2];
      return {
        type: "callout",
        raw: match[0],
        tone,
        tokens: lexer.blockTokens(body) as MarkdownToken[],
      };
    },
  },

  parseMarkdown(token, helpers) {
    const tone = VALID_TONES.has(String((token as { tone?: string }).tone))
      ? (token as { tone: CalloutTone }).tone
      : "info";
    const inner = helpers.parseChildren(token.tokens || []);
    return helpers.createNode(
      "callout",
      { tone },
      inner.length > 0 ? inner : [helpers.createNode("paragraph")],
    );
  },

  renderMarkdown(node, h) {
    const tone = VALID_TONES.has(String(node.attrs?.tone))
      ? String(node.attrs?.tone)
      : "info";
    const inner = h.renderChildren(node.content || []).trim();
    return `:::${tone}\n${inner}\n:::`;
  },
});
