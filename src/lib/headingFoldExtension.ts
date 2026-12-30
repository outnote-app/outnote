import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const headingFoldPluginKey = new PluginKey<Set<number>>("outnoteHeadingFold");

export interface EditorHeadingItem {
  pos: number;
  level: number;
  text: string;
  folded: boolean;
}

function sectionEndIndex(
  blocks: Array<{ pos: number; node: PMNode }>,
  headingIdx: number,
  level: number,
): number {
  let end = headingIdx + 1;
  while (end < blocks.length) {
    const next = blocks[end].node;
    if (next.type.name === "heading" && Number(next.attrs.level || 1) <= level) {
      break;
    }
    end += 1;
  }
  return end;
}

/**
 * Bear 2-style collapsible headings (H1–H3).
 * Fold chevron stays hidden in the left margin until hover — or stays visible when folded.
 */
export const HeadingFold = Extension.create({
  name: "headingFold",

  addProseMirrorPlugins() {
    return [
      new Plugin<Set<number>>({
        key: headingFoldPluginKey,
        state: {
          init() {
            return new Set<number>();
          },
          apply(tr, prev) {
            const meta = tr.getMeta(headingFoldPluginKey) as
              | { type: "toggle"; pos: number }
              | { type: "unfold"; pos: number }
              | { type: "reset" }
              | undefined;
            if (meta?.type === "reset") return new Set<number>();

            const next = new Set<number>();
            for (const oldPos of prev) {
              if (tr.docChanged) {
                const mapped = tr.mapping.mapResult(oldPos);
                if (!mapped.deleted) {
                  const n = tr.doc.nodeAt(mapped.pos);
                  if (n && n.type.name === "heading") next.add(mapped.pos);
                }
              } else {
                next.add(oldPos);
              }
            }

            if (meta?.type === "toggle") {
              if (next.has(meta.pos)) next.delete(meta.pos);
              else next.add(meta.pos);
            } else if (meta?.type === "unfold") {
              next.delete(meta.pos);
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            const folded = headingFoldPluginKey.getState(state);
            const blocks: Array<{ pos: number; node: PMNode }> = [];
            state.doc.forEach((node, pos) => {
              blocks.push({ pos, node });
            });

            const decos: Decoration[] = [];
            const hiddenIdx = new Set<number>();

            for (let i = 0; i < blocks.length; i++) {
              const { pos, node } = blocks[i];
              if (node.type.name !== "heading") continue;
              const level = Number(node.attrs.level || 1);
              if (level > 3) continue;

              const endIdx = sectionEndIndex(blocks, i, level);
              const count = endIdx - (i + 1);
              if (count <= 0) continue;

              const isFolded = Boolean(folded?.has(pos));
              if (!hiddenIdx.has(i)) {
                decos.push(
                  Decoration.widget(
                    pos + 1,
                    () => {
                      const btn = document.createElement("button");
                      btn.type = "button";
                      btn.className = "outnote-heading-fold-btn";
                      btn.setAttribute("contenteditable", "false");
                      btn.setAttribute("data-heading-pos", String(pos));
                      btn.setAttribute("aria-label", isFolded ? "Expand section" : "Fold section");
                      btn.setAttribute("title", isFolded ? "Expand section" : "Fold section");
                      btn.textContent = isFolded ? "▸" : "▾";
                      return btn;
                    },
                    { side: -1, ignoreSelection: true, key: `hfold-${pos}-${isFolded}` },
                  ),
                );
              }

              if (isFolded) {
                decos.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: "outnote-heading-folded",
                  }),
                );
                decos.push(
                  Decoration.widget(
                    pos + node.nodeSize - 1,
                    () => {
                      const badge = document.createElement("button");
                      badge.type = "button";
                      badge.className = "outnote-heading-fold-badge";
                      badge.setAttribute("contenteditable", "false");
                      badge.setAttribute("data-heading-pos", String(pos));
                      badge.textContent = `… ${count}`;
                      badge.title = "Expand folded section";
                      return badge;
                    },
                    { side: 1, ignoreSelection: true, key: `hbadge-${pos}-${count}` },
                  ),
                );
                for (let j = i + 1; j < endIdx; j++) {
                  hiddenIdx.add(j);
                }
              }
            }

            for (const j of hiddenIdx) {
              const blk = blocks[j];
              decos.push(
                Decoration.node(blk.pos, blk.pos + blk.node.nodeSize, {
                  class: "outnote-folded-block",
                }),
              );
            }

            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

export function toggleHeadingFold(editor: Editor | null, pos: number) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(headingFoldPluginKey, { type: "toggle", pos }),
  );
}

export function unfoldHeading(editor: Editor | null, pos: number) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(headingFoldPluginKey, { type: "unfold", pos }),
  );
}

export function resetHeadingFolds(editor: Editor | null) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(headingFoldPluginKey, { type: "reset" }),
  );
}

export function extractEditorHeadings(editor: Editor | null): EditorHeadingItem[] {
  if (!editor || editor.isDestroyed) return [];
  const folded = headingFoldPluginKey.getState(editor.state);
  const items: EditorHeadingItem[] = [];
  editor.state.doc.forEach((node, pos) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent.trim();
    if (!text) return;
    items.push({
      pos,
      level: Number(node.attrs.level || 1),
      text,
      folded: Boolean(folded?.has(pos)),
    });
  });
  return items;
}
