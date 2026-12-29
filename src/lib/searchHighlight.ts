import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface SearchMatchRange {
  from: number;
  to: number;
}

interface SearchPluginState {
  term: string;
  activeIndex: number;
  matches: SearchMatchRange[];
  decorations: DecorationSet;
}

export const inNoteSearchKey = new PluginKey<SearchPluginState>("inNoteSearch");

function computeSearchState(
  doc: Parameters<typeof DecorationSet.create>[0],
  term: string,
  activeIndex: number,
): SearchPluginState {
  const trimmed = term.trim();
  if (!trimmed) {
    return { term: "", activeIndex: 0, matches: [], decorations: DecorationSet.empty };
  }
  const needle = trimmed.toLowerCase();
  const matches: SearchMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const hay = node.text.toLowerCase();
    let idx = 0;
    while (idx <= hay.length - needle.length) {
      const hit = hay.indexOf(needle, idx);
      if (hit === -1) break;
      matches.push({ from: pos + hit, to: pos + hit + needle.length });
      idx = hit + Math.max(1, needle.length);
    }
  });

  const safeIdx = matches.length > 0 ? ((activeIndex % matches.length) + matches.length) % matches.length : 0;
  const decos = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class: i === safeIdx ? "outnote-find-match outnote-find-active" : "outnote-find-match",
    }),
  );

  return {
    term: trimmed,
    activeIndex: safeIdx,
    matches,
    decorations: DecorationSet.create(doc, decos),
  };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    inNoteSearch: {
      setInNoteSearch: (term: string, activeIndex?: number) => ReturnType;
      clearInNoteSearch: () => ReturnType;
    };
  }
}

/**
 * Lightweight ProseMirror decoration plugin for `Ctrl+F` in-note search.
 */
export const InNoteSearch = Extension.create({
  name: "inNoteSearch",

  addCommands() {
    return {
      setInNoteSearch:
        (term: string, activeIndex = 0) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(inNoteSearchKey, { term, activeIndex }));
          }
          return true;
        },
      clearInNoteSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(inNoteSearchKey, { term: "", activeIndex: 0 }));
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: inNoteSearchKey,
        state: {
          init: () => ({
            term: "",
            activeIndex: 0,
            matches: [],
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(inNoteSearchKey) as
              | { term: string; activeIndex: number }
              | undefined;
            if (meta) {
              return computeSearchState(newState.doc, meta.term, meta.activeIndex);
            }
            if (tr.docChanged && prev.term) {
              return computeSearchState(newState.doc, prev.term, prev.activeIndex);
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return inNoteSearchKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
