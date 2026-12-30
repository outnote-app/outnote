import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const noteTaskBridgePluginKey = new PluginKey<DecorationSet>("outnoteNoteTaskBridge");

export interface NoteTaskBridgeOptions {
  isEnabled: () => boolean;
}

export interface DetectedNoteTask {
  lineIndex: number;
  text: string;
  mentionedName: string | null;
  isBullet: boolean;
}

function stripMarkdownMentionsAndBadges(raw: string): string {
  return raw
    .replace(/\[[^\]]+\]\(todoist:\/\/task\/[^)\s]+\)/g, "")
    .replace(/@\[([^\]]+)\]\(mention:\/\/[^)]+\)/g, "@$1")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForMatch(raw: string): string {
  return stripMarkdownMentionsAndBadges(raw)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[`*_~=]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function extractMentionedUserName(raw: string): string | null {
  const mdMention = /@\[([^\]]+)\]\(mention:\/\/[^/]+\/user\/[^)/]+\)/.exec(raw);
  if (mdMention?.[1]) return mdMention[1].trim();
  const plain = /(?:^|\s)@([a-zA-Z][a-zA-Z0-9._-]*)/.exec(raw);
  return plain?.[1]?.trim() ?? null;
}

function taskItemHasTodoistLink(taskNode: PMNode): boolean {
  let found = false;
  taskNode.descendants((child) => {
    if (child.type.name === "todoistTaskLink") {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

function taskItemFirstLineText(taskNode: {
  firstChild: { textContent: string; type: { name: string } } | null;
}): string {
  return taskNode.firstChild?.textContent?.trim() ?? "";
}

/**
 * Quiet, Bear-style ProseMirror decorations for Note ↔ Todoist workflows.
 * Every control is completely invisible until hover/focus so plain notes stay serene.
 */
export const NoteTaskBridge = Extension.create<NoteTaskBridgeOptions>({
  name: "noteTaskBridge",

  addOptions() {
    return {
      isEnabled: () => false,
    };
  },

  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: noteTaskBridgePluginKey,
        props: {
          decorations(state) {
            if (!ext.options.isEnabled()) return DecorationSet.empty;

            const decorations: Decoration[] = [];
            const doc = state.doc;

            // Collect top-level blocks so headings can count unlinked checkboxes in their section
            const blocks: Array<{ pos: number; node: typeof doc.firstChild & NonNullable<typeof doc.firstChild> }> = [];
            doc.forEach((node, pos) => {
              blocks.push({ pos, node });
            });

            // 1. Hover-only drag handle + ↗ send button on unlinked non-empty taskItems
            doc.descendants((node, pos) => {
              if (node.type.name !== "taskItem") return true;
              const firstPara = node.firstChild;
              if (!firstPara || firstPara.type.name !== "paragraph") return true;
              const text = firstPara.textContent.trim();
              if (!text || taskItemHasTodoistLink(node)) return true;

              const paraStart = pos + 1;
              const contentStart = paraStart + 1;
              const contentEnd = paraStart + firstPara.nodeSize - 1;

              decorations.push(
                Decoration.widget(
                  contentStart,
                  () => {
                    const handle = document.createElement("span");
                    handle.className = "outnote-task-drag-handle";
                    handle.setAttribute("draggable", "true");
                    handle.setAttribute("contenteditable", "false");
                    handle.setAttribute("data-task-pos", String(pos));
                    handle.setAttribute("title", "Drag to Today drawer");
                    handle.setAttribute("aria-label", "Drag task to Today drawer");
                    handle.textContent = "⋮⋮";
                    return handle;
                  },
                  { side: -1, ignoreSelection: true, key: `drag-${pos}` },
                ),
              );

              decorations.push(
                Decoration.widget(
                  contentEnd,
                  () => {
                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "outnote-task-send-btn";
                    btn.setAttribute("contenteditable", "false");
                    btn.setAttribute("data-task-pos", String(pos));
                    btn.setAttribute("title", "Send to Todoist (Ctrl+Shift+L)");
                    btn.setAttribute("aria-label", "Send task to Todoist");
                    btn.textContent = "↗";
                    return btn;
                  },
                  { side: 1, ignoreSelection: true, key: `send-${pos}` },
                ),
              );

              return true;
            });

            // 2. Hover-only "Send N tasks →" trigger on headings with unlinked taskItems beneath them
            for (let i = 0; i < blocks.length; i++) {
              const { pos, node } = blocks[i];
              if (node.type.name !== "heading") continue;
              const level = Number(node.attrs.level || 1);
              let unlinkedCount = 0;

              for (let j = i + 1; j < blocks.length; j++) {
                const next = blocks[j].node;
                if (next.type.name === "heading" && Number(next.attrs.level || 1) <= level) {
                  break;
                }
                next.descendants((child) => {
                  if (
                    child.type.name === "taskItem" &&
                    taskItemFirstLineText(child) &&
                    !taskItemHasTodoistLink(child)
                  ) {
                    unlinkedCount += 1;
                  }
                  return true;
                });
              }

              if (unlinkedCount > 0) {
                const endPos = pos + node.nodeSize - 1;
                decorations.push(
                  Decoration.widget(
                    endPos,
                    () => {
                      const btn = document.createElement("button");
                      btn.type = "button";
                      btn.className = "outnote-section-send-btn";
                      btn.setAttribute("contenteditable", "false");
                      btn.setAttribute("data-heading-pos", String(pos));
                      btn.setAttribute("title", "Send section tasks to Todoist");
                      btn.textContent = `Send ${unlinkedCount} task${unlinkedCount === 1 ? "" : "s"} →`;
                      return btn;
                    },
                    { side: 1, ignoreSelection: true, key: `sec-${pos}-${unlinkedCount}` },
                  ),
                );
              }
            }

            return DecorationSet.create(doc, decorations);
          },
        },
      }),
    ];
  },
});

function buildLineMatcher(editor: Editor) {
  const mdLines = editor.getMarkdown().split(/\r?\n/);
  const used = new Set<number>();

  return (rawText: string, allowBullet: boolean): DetectedNoteTask | null => {
    const needle = normalizeForMatch(rawText);
    if (!needle) return null;

    const findIdx = (requireCheckbox: boolean) => {
      for (let i = 0; i < mdLines.length; i++) {
        if (used.has(i)) continue;
        const line = mdLines[i];
        if (line.includes("](todoist://task/")) continue;
        const isCheckbox = /^[ \t]*[-*+]\s+\[[ xX]\]\s*/.test(line);
        const isBullet = !isCheckbox && /^[ \t]*[-*+]\s+\S/.test(line);
        if (requireCheckbox ? !isCheckbox : !isBullet) continue;

        const body = line
          .replace(/^[ \t]*[-*+]\s+\[[ xX]\]\s*/, "")
          .replace(/^[ \t]*[-*+]\s+/, "");
        const cleanBody = normalizeForMatch(body);
        if (cleanBody === needle || cleanBody.includes(needle) || needle.includes(cleanBody)) {
          used.add(i);
          return {
            lineIndex: i,
            text: stripMarkdownMentionsAndBadges(body),
            mentionedName: extractMentionedUserName(body),
            isBullet: !isCheckbox,
          };
        }
      }
      return null;
    };

    const hit = findIdx(true);
    if (hit) return hit;
    return allowBullet ? findIdx(false) : null;
  };
}

/** Resolves the Markdown line index for a ProseMirror `taskItem` node position. */
export function findMarkdownLineForTaskPos(
  editor: Editor,
  taskPos: number,
): DetectedNoteTask | null {
  const node = editor.state.doc.nodeAt(taskPos);
  if (!node || node.type.name !== "taskItem") return null;
  const text = taskItemFirstLineText(node);
  if (!text) return null;
  const match = buildLineMatcher(editor);
  return match(text, false);
}

/** Collects all unlinked `taskItem`s under the heading at `headingPos` (until next equal/higher heading). */
export function collectUnlinkedTasksUnderHeading(
  editor: Editor,
  headingPos: number,
): DetectedNoteTask[] {
  const target = editor.state.doc.nodeAt(headingPos);
  if (!target || target.type.name !== "heading") return [];
  const level = Number(target.attrs.level || 1);

  const rawTexts: string[] = [];
  let inSection = false;
  let done = false;

  editor.state.doc.forEach((block, pos) => {
    if (done) return;
    if (pos === headingPos) {
      inSection = true;
      return;
    }
    if (!inSection) return;
    if (block.type.name === "heading" && Number(block.attrs.level || 1) <= level) {
      done = true;
      return;
    }
    block.descendants((child) => {
      if (child.type.name === "taskItem" && !taskItemHasTodoistLink(child)) {
        const text = taskItemFirstLineText(child);
        if (text) rawTexts.push(text);
      }
      return true;
    });
  });

  const match = buildLineMatcher(editor);
  const results: DetectedNoteTask[] = [];
  for (const t of rawTexts) {
    const found = match(t, false);
    if (found) results.push(found);
  }
  return results;
}

/** Collects all unlinked checkboxes (and plain bullets!) intersecting the current selection. */
export function collectSelectedUnlinkedTasks(editor: Editor): DetectedNoteTask[] {
  const { from, to } = editor.state.selection;
  const seenPos = new Set<number>();
  const rawItems: Array<{ text: string; isBullet: boolean }> = [];

  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "taskItem" && !taskItemHasTodoistLink(node)) {
      if (!seenPos.has(pos)) {
        seenPos.add(pos);
        const text = taskItemFirstLineText(node);
        if (text) rawItems.push({ text, isBullet: false });
      }
      return false;
    }
    if (node.type.name === "listItem") {
      if (!seenPos.has(pos)) {
        seenPos.add(pos);
        const text = node.firstChild?.type.name === "paragraph" ? node.firstChild.textContent.trim() : "";
        if (text) rawItems.push({ text, isBullet: true });
      }
      return false;
    }
    return true;
  });

  const match = buildLineMatcher(editor);
  const results: DetectedNoteTask[] = [];
  for (const item of rawItems) {
    const found = match(item.text, item.isBullet);
    if (found) results.push(found);
  }
  return results;
}

/** Returns the unlinked `taskItem` currently holding the cursor, if any. */
export function findActiveUnlinkedTaskLine(editor: Editor): DetectedNoteTask | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === "taskItem") {
      if (taskItemHasTodoistLink(node)) return null;
      const pos = $from.before(d);
      return findMarkdownLineForTaskPos(editor, pos);
    }
  }
  return null;
}

/** Forces ProseMirror to recompute bridge decorations (e.g. after connecting Todoist). */
export function refreshNoteTaskBridgeDecorations(editor: Editor | null) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(noteTaskBridgePluginKey, Date.now()));
}
