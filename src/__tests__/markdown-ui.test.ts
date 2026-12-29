import { beforeEach, describe, expect, it } from "vitest";
import {
  api,
  buildExcerpt,
  buildTagTree,
  extractTagsClient,
  resetDemoStateForTests,
} from "../lib/api";

describe("OutNote frontend helpers", () => {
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

  it("builds a clean excerpt stripping duplicate title heading", () => {
    const md = "# Release Notes\n\nShipped **v0.1** with [fast search](https://example.com).";
    expect(buildExcerpt(md, "Release Notes")).toBe(
      "Shipped v0.1 with fast search.",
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

  it("supports demo workspace search, editing, and conflict resolution", async () => {
    const workspaces = await api.listWorkspaces();
    expect(workspaces.length).toBe(2);

    const hits = await api.searchNotes("ws-wiki", "runbook");
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].title).toContain("Runbook");

    const before = await api.getNote("note-runbook");
    expect(before.conflictRemoteMd).not.toBeNull();

    const resolved = await api.resolveConflict("note-runbook", "save_copy");
    expect(resolved.conflictRemoteMd).toBeNull();

    const wikiNotes = await api.listNotes({ workspaceId: "ws-wiki" });
    expect(wikiNotes.some((n) => n.title.includes("(Local Copy)"))).toBe(true);
  });
});
