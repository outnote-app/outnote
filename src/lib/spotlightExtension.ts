import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const spotlightPluginKey = new PluginKey("outnoteParagraphSpotlight");

export interface ParagraphSpotlightOptions {
  isEnabled: () => boolean;
}

/**
 * Optional Bear-inspired Paragraph Spotlight: highlights the active top-level
 * block while gently dimming surrounding prose for calm deep focus.
 */
export const ParagraphSpotlight = Extension.create<ParagraphSpotlightOptions>({
  name: "paragraphSpotlight",

  addOptions() {
    return {
      isEnabled: () => false,
    };
  },

  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: spotlightPluginKey,
        props: {
          decorations(state) {
            if (!ext.options.isEnabled()) return DecorationSet.empty;
            const { $from } = state.selection;
            if ($from.depth < 1) return DecorationSet.empty;
            const start = $from.before(1);
            const node = state.doc.nodeAt(start);
            if (!node) return DecorationSet.empty;
            return DecorationSet.create(state.doc, [
              Decoration.node(start, start + node.nodeSize, {
                class: "outnote-spotlight-active",
              }),
            ]);
          },
        },
      }),
    ];
  },
});

export function refreshSpotlightDecorations(editor: Editor | null) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(spotlightPluginKey, Date.now()));
}
