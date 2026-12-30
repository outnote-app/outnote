import { Node, mergeAttributes } from "@tiptap/core";
import type { MentionType } from "./types";

export interface OutlineMentionAttrs {
  id: string;
  mentionType: MentionType;
  modelId: string;
  label: string;
  color?: string | null;
  href?: string | null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    outlineMention: {
      insertOutlineMention: (attrs: OutlineMentionAttrs) => ReturnType;
    };
  }
}

const VALID_TYPES = new Set<string>(["user", "group", "date", "document", "collection"]);

function genUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const MENTION_URI_RE =
  /^@\[([^\]\n]+)\]\(mention:\/\/(?:([^/)\s]+)\/)?(user|group|date|document|collection)\/([^)\s"]+)(?:\s+"([^"]+)")?\)/;
const INTERNAL_LINK_RE =
  /^@?\[([^\]\n]+)\]\(\/(doc|collection)\/([^/#?)\s"]+)(?:#([^)\s"]+))?(?:\s+"([^"]+)")?\)/;

/**
 * Outline-native inline mention atom (`user`, `group`, `date`, `document`, `collection`).
 *
 * Round-trips losslessly with Outline's Markdown format:
 * - People/Groups/Dates: `@[Label](mention://<uuid>/<type>/<modelId>)`
 * - Documents:           `[Title](/doc/<docId>)`
 * - Collections:         `[Name](/collection/<collectionId>)`
 */
export const OutlineMention = Node.create({
  name: "outlineMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      id: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-mention-id") || genUuid(),
      },
      mentionType: {
        default: "user" as MentionType,
        parseHTML: (el) => {
          const val = el.getAttribute("data-mention-type") || "user";
          return (VALID_TYPES.has(val) ? val : "user") as MentionType;
        },
      },
      modelId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-model-id") || "",
      },
      label: {
        default: "",
        parseHTML: (el) =>
          el.getAttribute("data-mention-label") ||
          (el.textContent || "").replace(/^@/, ""),
      },
      color: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-mention-color") || null,
      },
      href: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-href") || null,
      },
    };
  },

  parseHTML() {
    return [{ tag: "span.outnote-mention[data-mention-type]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const mType = (VALID_TYPES.has(node.attrs.mentionType)
      ? node.attrs.mentionType
      : "user") as MentionType;
    const label = String(node.attrs.label || "");
    const text = mType === "user" || mType === "group" ? `@${label}` : label;
    const href =
      node.attrs.href ||
      (mType === "document"
        ? `/doc/${node.attrs.modelId}`
        : mType === "collection"
          ? `/collection/${node.attrs.modelId}`
          : null);
    const title =
      mType === "document"
        ? `Open note: ${label}`
        : mType === "collection"
          ? `Open collection: ${label}`
          : mType === "user"
            ? label
            : mType === "group"
              ? `${label} group`
              : String(node.attrs.modelId || label);

    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "outnote-mention",
        "data-mention-type": mType,
        "data-mention-id": node.attrs.id || genUuid(),
        "data-model-id": node.attrs.modelId || "",
        "data-mention-label": label,
        ...(node.attrs.color ? { "data-mention-color": node.attrs.color } : {}),
        ...(href ? { "data-href": href } : {}),
        title,
        contenteditable: "false",
      }),
      text,
    ];
  },

  addCommands() {
    return {
      insertOutlineMention:
        (attrs: OutlineMentionAttrs) =>
        ({ commands }) => {
          return commands.insertContent([
            {
              type: this.name,
              attrs: {
                id: attrs.id || genUuid(),
                mentionType: attrs.mentionType,
                modelId: attrs.modelId,
                label: attrs.label,
                color: attrs.color ?? null,
                href: attrs.href ?? null,
              },
            },
            { type: "text", text: " " },
          ]);
        },
    };
  },

  markdownTokenName: "outlineMention",

  markdownTokenizer: {
    name: "outlineMention",
    level: "inline" as const,
    start(src: string) {
      const m = /@\[|\[[^\]\n]+\]\(\/(?:doc|collection)\//.exec(src);
      return m ? m.index : -1;
    },
    tokenize(src: string) {
      const uriMatch = MENTION_URI_RE.exec(src);
      if (uriMatch) {
        const [, label, maybeUuid, mType, modelId] = uriMatch;
        return {
          type: "outlineMention",
          raw: uriMatch[0],
          id: maybeUuid || genUuid(),
          mentionType: mType as MentionType,
          modelId,
          label,
          href: null,
        };
      }

      const internalMatch = INTERNAL_LINK_RE.exec(src);
      if (internalMatch) {
        const [, label, kind, modelId] = internalMatch;
        const mType: MentionType = kind === "collection" ? "collection" : "document";
        return {
          type: "outlineMention",
          raw: internalMatch[0],
          id: genUuid(),
          mentionType: mType,
          modelId,
          label,
          href: `/${kind}/${modelId}`,
        };
      }

      return undefined;
    },
  },

  parseMarkdown(token, h) {
    const t = token as unknown as {
      id?: string;
      mentionType?: MentionType;
      modelId?: string;
      label?: string;
      href?: string | null;
    };
    return h.createNode("outlineMention", {
      id: t.id || genUuid(),
      mentionType: t.mentionType || "user",
      modelId: t.modelId || "",
      label: t.label || "",
      color: null,
      href: t.href ?? null,
    });
  },

  renderMarkdown(node) {
    const attrs = (node.attrs ?? {}) as Partial<OutlineMentionAttrs>;
    const mType = (VALID_TYPES.has(String(attrs.mentionType))
      ? attrs.mentionType
      : "user") as MentionType;
    const label = String(attrs.label ?? "");
    const modelId = String(attrs.modelId ?? "");
    const id = String(attrs.id || genUuid());

    if (mType === "document") {
      return `[${label}](/doc/${modelId})`;
    }
    if (mType === "collection") {
      return `[${label}](/collection/${modelId})`;
    }
    return `@[${label}](mention://${id}/${mType}/${modelId})`;
  },
});
