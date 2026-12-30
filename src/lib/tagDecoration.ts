import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { isHexColorToken } from "./api";

const tagDecoKey = new PluginKey<DecorationSet>("outnoteTagHighlight");
const TAG_RE = /(?:^|[\s(\[{"',;:])(#[a-zA-Z][\w\-/]*)/g;
const WIKI_LINK_RE = /\[\[([^\]\n]+)\]\]/g;
const BARE_URL_RE = /(?:https?:\/\/|mailto:)[^\s)\]>"]+/gi;

function buildTagDecorations(doc: Parameters<typeof DecorationSet.create>[0]): DecorationSet {
  const decos: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    // Skip text inside code blocks or inline code marks
    if (node.marks.some((m) => m.type.name === "code" || m.type.name === "link")) {
      return;
    }
    const parent = doc.resolve(pos).parent;
    if (parent.type.name === "codeBlock") {
      return;
    }

    // Bear-style clickable `[[Wiki Link]]` pills
    WIKI_LINK_RE.lastIndex = 0;
    let wikiMatch: RegExpExecArray | null;
    while ((wikiMatch = WIKI_LINK_RE.exec(node.text)) !== null) {
      const start = pos + wikiMatch.index;
      const end = start + wikiMatch[0].length;
      const target = wikiMatch[1].trim();
      if (!target) continue;
      decos.push(
        Decoration.inline(start, end, {
          class: "outnote-wiki-link",
          "data-outnote-wikilink": target,
        }),
      );
    }

    if (parent.type.name === "heading") {
      return;
    }

    const urlRanges: Array<[number, number]> = [];
    BARE_URL_RE.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = BARE_URL_RE.exec(node.text)) !== null) {
      urlRanges.push([urlMatch.index, urlMatch.index + urlMatch[0].length]);
    }

    TAG_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TAG_RE.exec(node.text)) !== null) {
      const token = match[1];
      const offsetInMatch = match[0].indexOf(token);
      const localStart = match.index + offsetInMatch;
      if (localStart > 0 && node.text[localStart - 1] === "\\") continue;
      if (urlRanges.some(([u0, u1]) => localStart >= u0 && localStart < u1)) continue;
      const start = pos + localStart;
      const end = start + token.length;
      const cleaned = token.slice(1).replace(/^\/+|\/+$/g, "").toLowerCase();
      if (!cleaned || cleaned.includes("//") || isHexColorToken(cleaned)) continue;
      decos.push(
        Decoration.inline(start, end, {
          class: "outnote-inline-tag",
          "data-outnote-tag": cleaned,
        }),
      );
    }
  });

  return DecorationSet.create(doc, decos);
}

/**
 * Bear-style inline `#tag` and `#nested/tag` highlighting.
 * Tags remain pure Markdown text; clicking one navigates to the tag filter.
 */
export const InlineTagHighlight = Extension.create({
  name: "inlineTagHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tagDecoKey,
        state: {
          init: (_, state) => buildTagDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? buildTagDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return tagDecoKey.getState(state);
          },
        },
      }),
    ];
  },
});
