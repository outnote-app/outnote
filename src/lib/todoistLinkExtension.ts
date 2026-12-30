import { Node, mergeAttributes } from "@tiptap/core";

const TODOIST_LINK_RE = /^\[([^\]\n]+)\]\(todoist:\/\/task\/([^)\s]+)\)/;

/**
 * Inline pill linking an Outline/local Markdown checklist item two-way with a Todoist task.
 * Round-trips losslessly as `[✓ Mark · Today](todoist://task/<remoteId>)`.
 */
export const TodoistTaskLink = Node.create({
  name: "todoistTaskLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      remoteId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-todoist-task-id") || "",
      },
      label: {
        default: "Todoist",
        parseHTML: (el) => el.getAttribute("data-todoist-label") || el.textContent || "Todoist",
      },
    };
  },

  parseHTML() {
    return [{ tag: "span.outnote-todoist-pill[data-todoist-task-id]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const label = String(node.attrs.label || "Todoist");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "outnote-todoist-pill",
        "data-todoist-task-id": String(node.attrs.remoteId || ""),
        "data-todoist-label": label,
        title: "Open task in Tasks mode",
        contenteditable: "false",
      }),
      label,
    ];
  },

  markdownTokenName: "todoistTaskLink",

  markdownTokenizer: {
    name: "todoistTaskLink",
    level: "inline" as const,
    start(src: string) {
      const m = /\[[^\]\n]+\]\(todoist:\/\/task\//.exec(src);
      return m ? m.index : -1;
    },
    tokenize(src: string) {
      const match = TODOIST_LINK_RE.exec(src);
      if (!match) return undefined;
      return {
        type: "todoistTaskLink",
        raw: match[0],
        label: match[1],
        remoteId: match[2],
      };
    },
  },

  parseMarkdown(token, h) {
    const t = token as unknown as { label?: string; remoteId?: string };
    return h.createNode("todoistTaskLink", {
      label: t.label || "Todoist",
      remoteId: t.remoteId || "",
    });
  },

  renderMarkdown(node) {
    const label = String(node.attrs?.label ?? "Todoist");
    const remoteId = String(node.attrs?.remoteId ?? "");
    return `[${label}](todoist://task/${remoteId})`;
  },
});
