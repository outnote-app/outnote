import { beforeEach, describe, expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import {
  api,
  buildExcerpt,
  buildNoteTree,
  buildTagTree,
  extractTagsClient,
  resetDemoStateForTests,
} from "../lib/api";
import { Callout } from "../lib/calloutExtension";
import App from "../App";

describe("OutNote v1.0 frontend helpers & editor extensions", () => {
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

  it("round-trips Outline callouts cleanly through TipTap MarkdownManager", () => {
    const mgr = new MarkdownManager({
      extensions: [StarterKit, Callout],
    });
    const input = ":::tip\nCheck CI before publishing.\n:::";
    const parsed = mgr.parse(input);
    expect(parsed.content?.[0]?.type).toBe("callout");
    expect(parsed.content?.[0]?.attrs?.tone).toBe("tip");
    const serialized = mgr.serialize(parsed);
    expect(serialized.trim()).toBe(input);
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

  it("smoke-renders App cleanly with HeaderBar, unified Sidebar, and Editor", async () => {
    const { getByLabelText, findByDisplayValue } = render(<App />);
    expect(getByLabelText("Toggle Sidebar")).toBeTruthy();
    expect(getByLabelText("Toggle Note List")).toBeTruthy();
    expect(getByLabelText("Appearance")).toBeTruthy();
    expect(getByLabelText("Workspaces")).toBeTruthy();
    await waitFor(async () => {
      expect(await findByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });
  });
});
