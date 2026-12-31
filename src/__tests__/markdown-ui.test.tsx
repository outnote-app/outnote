import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import { TableKit } from "@tiptap/extension-table";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import {
  api,
  buildExcerpt,
  buildNoteTree,
  buildTagTree,
  extractTagsClient,
  resetDemoStateForTests,
} from "../lib/api";
import {
  UPDATE_FOCUS_COOLDOWN_MS,
  UPDATE_POLL_INTERVAL_MS,
  shouldCheckForUpdates,
} from "../lib/updater";
import { Callout } from "../lib/calloutExtension";
import {
  looksLikeMarkdown,
  OutNoteHighlight,
  OutNoteMarkdownShortcuts,
  OutNoteSubscript,
  OutNoteSuperscript,
  OutNoteTaskItem,
} from "../lib/markdownExtensions";
import { checkForAppUpdate } from "../lib/updater";
import App from "../App";

function createTestEditor(content = "") {
  return new Editor({
    extensions: [
      StarterKit,
      Markdown,
      Callout,
      OutNoteHighlight,
      OutNoteSubscript,
      OutNoteSuperscript,
      TaskList,
      OutNoteTaskItem.configure({ nested: true }),
      Details.configure({ persist: true }),
      DetailsSummary,
      DetailsContent,
      TableKit,
      OutNoteMarkdownShortcuts,
    ],
    content,
    contentType: "markdown",
  });
}

describe("OutNote v1.5.0 frontend helpers, updater & advanced Markdown", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  it("extracts nested tags while ignoring headings, code blocks, and inline code", () => {
    const md = [
      "# Title #ignored-heading",
      "Body text with #Product/Roadmap and `#inline-skip` plus #Design.",
      "```ts",
      "const x = '#code-skip';",
      "```",
    ].join("\n");
    expect(extractTagsClient(md)).toEqual(["design", "product/roadmap"]);
  });

  it("builds a clean excerpt stripping duplicate title heading and callout markers", () => {
    const md = "# Release Notes\n\n:::tip\nShipped **v1.0** with [fast search](https://example.com).\n:::";
    expect(buildExcerpt(md, "Release Notes")).toBe(
      "Shipped v1.0 with fast search.",
    );
  });

  it("builds a hierarchical nested tag tree with rolled-up counts", () => {
    const tree = buildTagTree([
      { tag: "work/q1", count: 2 },
      { tag: "work/q4", count: 3 },
      { tag: "personal", count: 1 },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["personal", "work"]);
    const work = tree.find((n) => n.name === "work")!;
    expect(work.count).toBe(5);
    expect(work.children.map((c) => c.fullTag)).toEqual(["work/q1", "work/q4"]);
  });

  it("groups child sub-notes neatly under their parent in collection view", async () => {
    const notes = await api.listNotes({
      workspaceId: "ws-wiki",
      collectionId: "col-eng",
    });
    const tree = buildNoteTree(notes);
    expect(tree.length).toBe(1);
    expect(tree[0].note.title).toBe("Deployment Runbook");
    expect(tree[0].children.map((c) => c.title)).toEqual(["Rollback Procedure"]);
  });

  it("round-trips callouts, highlight, sub/sup, task lists, and tables through MarkdownManager", () => {
    const mgr = new MarkdownManager({
      extensions: [
        StarterKit,
        Callout,
        OutNoteHighlight,
        OutNoteSubscript,
        OutNoteSuperscript,
        TaskList,
        OutNoteTaskItem,
        TableKit,
      ],
    });
    const input = ":::tip\nCheck CI before publishing.\n:::";
    const parsed = mgr.parse(input);
    expect(parsed.content?.[0]?.type).toBe("callout");
    expect(parsed.content?.[0]?.attrs?.tone).toBe("tip");
    expect(mgr.serialize(parsed).trim()).toBe(input);

    const hlMd = "Important ==highlighted text== with H~2~O and X^2^.";
    const hlOut = mgr.serialize(mgr.parse(hlMd)).trim();
    expect(hlOut).toContain("==highlighted text==");
    expect(hlOut).toContain("~2~");
    expect(hlOut).toContain("^2^");

    const taskMd = "- [ ] First item\n- [x] Done item";
    const taskParsed = mgr.parse(taskMd);
    expect(taskParsed.content?.[0]?.type).toBe("taskList");
    const taskOut = mgr.serialize(taskParsed).trim();
    expect(taskOut).toContain("[ ] First item");
    expect(taskOut).toContain("[x] Done item");
  });

  it("converts [], - [ ], [x], and bullet-list [] input rules into checkboxes", () => {
    const ed = createTestEditor("");
    const fireInput = (text: string) => {
      const { from, to } = ed.state.selection;
      ed.view.someProp("handleTextInput", (fn) =>
        fn(ed.view, from, to, text, () => ed.state.tr.insertText(text, from, to)),
      );
    };

    // Plain `[] `
    ed.commands.setContent("[]");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("taskList")).toBe(true);
    expect(ed.isActive("taskItem", { checked: false })).toBe(true);

    // Checked `[x] `
    ed.commands.setContent("[x]");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("taskList")).toBe(true);
    expect(ed.isActive("taskItem", { checked: true })).toBe(true);

    // Spaced `[ ] `
    ed.commands.setContent("[ ]");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("taskList")).toBe(true);
    expect(ed.isActive("taskItem", { checked: false })).toBe(true);

    // Real-user sequence: type `- ` (turns into bullet list), then `[] ` (converts to checkbox)
    ed.commands.setContent("-");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("bulletList")).toBe(true);
    ed.commands.insertContent("[]");
    fireInput(" ");
    expect(ed.isActive("taskList")).toBe(true);
    expect(ed.isActive("bulletList")).toBe(false);

    // `- [ ] ` directly in a paragraph
    ed.commands.setContent("- [ ]");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("taskList")).toBe(true);

    // Live callout `:::tip `
    ed.commands.setContent(":::tip");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("callout", { tone: "tip" })).toBe(true);

    // Live collapsible toggle `>>> `
    ed.commands.setContent(">>>");
    ed.commands.focus("end");
    fireInput(" ");
    expect(ed.isActive("details")).toBe(true);

    ed.destroy();
  });

  it("detects plain-text Markdown pastes accurately", () => {
    expect(looksLikeMarkdown("# Heading\n- [ ] Task")).toBe(true);
    expect(looksLikeMarkdown("==highlight== and **bold**")).toBe(true);
    expect(looksLikeMarkdown("Just a regular sentence.")).toBe(false);
  });

  it("safely returns null from checkForAppUpdate outside Tauri", async () => {
    await expect(checkForAppUpdate()).resolves.toBeNull();
  });

  it("supports cross-workspace search, collection creation, moving, and conflict resolution", async () => {
    const allCols = await api.listAllCollections();
    expect(allCols.length).toBe(4);

    const newCol = await api.createCollection("ws-personal", "Reading");
    expect(newCol.name).toBe("Reading");

    const moved = await api.moveNote("note-design", newCol.id, null);
    expect(moved.collectionId).toBe(newCol.id);

    const hits = await api.searchNotes(null, "runbook");
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].title).toContain("Runbook");

    const resolved = await api.resolveConflict("note-runbook", "save_copy");
    expect(resolved.conflictRemoteMd).toBeNull();
    const wikiNotes = await api.listNotes({ workspaceId: "ws-wiki" });
    expect(wikiNotes.some((n) => n.title.includes("(Local Copy)"))).toBe(true);
  });

  it("renders v1.5.0 Appearance controls, updater button, Calculator toggle, and Ctrl+/ Shortcuts modal", async () => {
    const { getByLabelText, getByRole, getByText, findByDisplayValue } = render(<App />);
    expect(getByLabelText("Toggle Sidebar")).toBeTruthy();
    expect(getByLabelText("Toggle Note List")).toBeTruthy();
    expect(getByLabelText("Toggle Calculator")).toBeTruthy();
    expect(getByLabelText("Workspaces")).toBeTruthy();
    await waitFor(async () => {
      expect(await findByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });

    fireEvent.click(getByLabelText("Appearance"));
    expect(getByText("OutNote v1.7.8")).toBeTruthy();
    expect(getByText("Check for updates")).toBeTruthy();
    expect(getByText("15px")).toBeTruthy();
    expect(getByText("100%")).toBeTruthy();

    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    expect(getByRole("heading", { name: "Keyboard Shortcuts & Markdown" })).toBeTruthy();
  });

  it("remembers the last selected collection across app reopen", async () => {
    const first = render(<App />);
    await waitFor(() => {
      expect(first.getByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });

    fireEvent.click(first.getByRole("button", { name: /Journal/ }));
    await waitFor(() => {
      expect(first.getByRole("heading", { name: "Journal" })).toBeTruthy();
    });

    const saved = await api.getSettings();
    expect(saved.lastScope).toEqual({
      kind: "collection",
      workspaceId: "ws-personal",
      collectionId: "col-journal",
    });

    first.unmount();

    // Mount fresh without resetting demo state to simulate close/reopen or auto-update restart
    const reopened = render(<App />);
    await waitFor(() => {
      expect(reopened.getByRole("heading", { name: "Journal" })).toBeTruthy();
      expect(reopened.getByDisplayValue("Morning Notes")).toBeTruthy();
    });
    expect(reopened.queryByRole("heading", { name: "All Notes" })).toBeNull();
  });

  it("falls back to All Notes if the saved collection no longer exists", async () => {
    const current = await api.getSettings();
    await api.saveSettings({
      ...current,
      lastScope: {
        kind: "collection",
        workspaceId: "ws-personal",
        collectionId: "col-deleted",
      },
    });

    const app = render(<App />);
    await waitFor(() => {
      expect(app.getByRole("heading", { name: "All Notes" })).toBeTruthy();
      expect(app.getByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });
  });

  it("checks for updates on launch, hourly poll, and focus/online with 30m cooldown while skipping busy/hidden/offline states", () => {
    const base = { status: "idle" as const, isHidden: false, isOffline: false };
    expect(shouldCheckForUpdates("launch", 10_000, 0, base)).toBe(true);
    expect(shouldCheckForUpdates("launch", 20_000, 10_000, base)).toBe(false);

    const last = 100_000;
    expect(shouldCheckForUpdates("focus", last + UPDATE_FOCUS_COOLDOWN_MS - 1, last, base)).toBe(false);
    expect(shouldCheckForUpdates("focus", last + UPDATE_FOCUS_COOLDOWN_MS, last, base)).toBe(true);
    expect(shouldCheckForUpdates("online", last + UPDATE_FOCUS_COOLDOWN_MS - 1, last, base)).toBe(false);
    expect(shouldCheckForUpdates("online", last + UPDATE_FOCUS_COOLDOWN_MS, last, base)).toBe(true);

    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS - 1, last, base)).toBe(false);
    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS, last, base)).toBe(true);

    expect(shouldCheckForUpdates("focus", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, isHidden: true })).toBe(false);
    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, isOffline: true })).toBe(false);
    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, status: "checking" })).toBe(false);
    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, status: "available" })).toBe(false);
    expect(shouldCheckForUpdates("focus", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, status: "downloading" })).toBe(false);
    expect(shouldCheckForUpdates("focus", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, status: "installing" })).toBe(false);
    expect(shouldCheckForUpdates("poll", last + UPDATE_POLL_INTERVAL_MS, last, { ...base, status: "up-to-date" })).toBe(true);
  });
});
