import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import {
  api,
  buildNestedNoteTree,
  buildNoteTree,
  collectDescendantNoteIds,
  resetDemoStateForTests,
} from "../lib/api";

function makeDragDataTransfer(noteId: string) {
  const store = new Map<string, string>([["application/x-outnote-note-id", noteId]]);
  return {
    types: ["application/x-outnote-note-id"],
    dropEffect: "move",
    effectAllowed: "move",
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
  };
}

describe("Drag-and-drop cross-collection moving & sub-note reparenting", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("preserves 3-level sub-note hierarchies in buildNestedNoteTree and buildNoteTree without dropping grandchildren", async () => {
    const grandchild = await api.createNote(
      "ws-wiki",
      "col-eng",
      "Canary Checklist",
      "Verify canary error rates",
      false,
      "note-rollback",
    );
    const notes = await api.listNotes({ workspaceId: "ws-wiki", collectionId: "col-eng" });

    const nested = buildNestedNoteTree(notes);
    expect(nested.length).toBe(1);
    expect(nested[0].note.id).toBe("note-runbook");
    expect(nested[0].depth).toBe(0);
    expect(nested[0].children[0].note.id).toBe("note-rollback");
    expect(nested[0].children[0].depth).toBe(1);
    expect(nested[0].children[0].children[0].note.id).toBe(grandchild.id);
    expect(nested[0].children[0].children[0].depth).toBe(2);

    // Flattened 1-level view keeps grandchildren visible too
    const flatTree = buildNoteTree(notes);
    expect(flatTree.length).toBe(1);
    expect(flatTree[0].children.map((c) => c.id)).toEqual(["note-rollback", grandchild.id]);

    // Descendant helper finds both direct and nested descendants
    const descendants = collectDescendantNoteIds(notes, "note-runbook");
    expect(descendants.has("note-rollback")).toBe(true);
    expect(descendants.has(grandchild.id)).toBe(true);
    expect(descendants.has("note-runbook")).toBe(false);
  });

  it("nests a note under another note via drag-and-drop in NoteList and restores it via Undo", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /^Notes$/ }));

    const noteList = app.getByLabelText("Notes");
    const welcomeCard = await within(noteList).findByRole("button", {
      name: /Welcome to OutNote/,
    });
    const designCard = await within(noteList).findByRole("button", {
      name: /Quiet Writing Principles/,
    });

    const dt = makeDragDataTransfer("note-design");
    fireEvent.dragStart(designCard, { dataTransfer: dt });
    fireEvent.dragOver(welcomeCard, { dataTransfer: dt });
    expect(within(welcomeCard).getByText("↳ Sub-note")).toBeTruthy();

    fireEvent.drop(welcomeCard, { dataTransfer: dt });
    fireEvent.dragEnd(designCard);

    await waitFor(async () => {
      const updated = await api.getNote("note-design");
      expect(updated.parentNoteId).toBe("note-welcome");
      expect(updated.collectionId).toBe("col-inbox");
    });

    expect(await app.findByText(/Nested under “Welcome to OutNote”/)).toBeTruthy();

    // Undo restores the note back to top-level
    fireEvent.click(await app.findByRole("button", { name: "Undo" }));
    await waitFor(async () => {
      const restored = await api.getNote("note-design");
      expect(restored.parentNoteId).toBeNull();
    });
  });

  it("un-nests a sub-note via the top-level drop zone while dragging and shows parent breadcrumb", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Engineering/ }));

    const noteList = app.getByLabelText("Notes");
    const rollbackCard = await within(noteList).findByRole("button", {
      name: /Rollback Procedure/,
    });

    // Clicking the sub-note shows its parent in the quiet header breadcrumb
    fireEvent.click(rollbackCard);
    await app.findByDisplayValue("Rollback Procedure");
    expect(
      await app.findByTitle("Open parent note: Deployment Runbook"),
    ).toBeTruthy();

    // Dragging the sub-note reveals the quiet top-level drop strip
    const dt = makeDragDataTransfer("note-rollback");
    fireEvent.dragStart(rollbackCard, { dataTransfer: dt });

    const topZone = await within(noteList).findByRole("region", {
      name: "Move to top level",
    });
    fireEvent.dragOver(topZone, { dataTransfer: dt });
    fireEvent.drop(topZone, { dataTransfer: dt });
    fireEvent.dragEnd(rollbackCard);

    await waitFor(async () => {
      const updated = await api.getNote("note-rollback");
      expect(updated.parentNoteId).toBeNull();
      expect(updated.collectionId).toBe("col-eng");
    });
    expect(await app.findByText("Moved to top level")).toBeTruthy();
  });

  it("moves a parent note and its sub-notes together across collections via Sidebar drop with Undo", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Engineering/ }));

    const noteList = app.getByLabelText("Notes");
    const runbookCard = await within(noteList).findByRole("button", {
      name: /Deployment Runbook/,
    });
    const handbookBtn = within(sidebar).getByRole("button", { name: /Handbook/ });

    const dt = makeDragDataTransfer("note-runbook");
    fireEvent.dragStart(runbookCard, { dataTransfer: dt });
    fireEvent.dragOver(handbookBtn, { dataTransfer: dt });
    fireEvent.drop(handbookBtn, { dataTransfer: dt });
    fireEvent.dragEnd(runbookCard);

    await waitFor(async () => {
      const movedParent = await api.getNote("note-runbook");
      const movedChild = await api.getNote("note-rollback");
      expect(movedParent.collectionId).toBe("col-handbook");
      expect(movedChild.collectionId).toBe("col-handbook");
      expect(movedChild.parentNoteId).toBe("note-runbook");
    });

    expect(await app.findByText(/Moved to Handbook \(with 1 sub-note\)/)).toBeTruthy();

    // Undo brings both parent and child back to Engineering
    fireEvent.click(await app.findByRole("button", { name: "Undo" }));
    await waitFor(async () => {
      const restoredParent = await api.getNote("note-runbook");
      const restoredChild = await api.getNote("note-rollback");
      expect(restoredParent.collectionId).toBe("col-eng");
      expect(restoredChild.collectionId).toBe("col-eng");
      expect(restoredChild.parentNoteId).toBe("note-runbook");
    });
  });

  it("prevents cycle reparenting and cross-workspace drops gracefully", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Engineering/ }));

    const noteList = app.getByLabelText("Notes");
    const runbookCard = await within(noteList).findByRole("button", {
      name: /Deployment Runbook/,
    });
    const rollbackCard = await within(noteList).findByRole("button", {
      name: /Rollback Procedure/,
    });

    // Attempt to nest parent under its own child -> rejected cleanly
    const cycleDt = makeDragDataTransfer("note-runbook");
    fireEvent.dragStart(runbookCard, { dataTransfer: cycleDt });
    fireEvent.drop(rollbackCard, { dataTransfer: cycleDt });
    fireEvent.dragEnd(runbookCard);

    expect(await app.findByText("Cannot nest a note inside itself")).toBeTruthy();
    const stillRoot = await api.getNote("note-runbook");
    expect(stillRoot.parentNoteId).toBeNull();

    // Attempt to drop Team Wiki note into Personal's Journal collection -> blocked cleanly
    const journalBtn = within(sidebar).getByRole("button", { name: /Journal/ });
    const crossDt = makeDragDataTransfer("note-runbook");
    fireEvent.drop(journalBtn, { dataTransfer: crossDt });

    expect(
      await app.findByText("Notes can only be moved between collections in the same workspace"),
    ).toBeTruthy();
    const stillInEng = await api.getNote("note-runbook");
    expect(stillInEng.collectionId).toBe("col-eng");
    expect(stillInEng.workspaceId).toBe("ws-wiki");
  });

  it("supports Move to Top Level from right-click context menu and Header ... menu", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Engineering/ }));

    const noteList = app.getByLabelText("Notes");
    const rollbackCard = await within(noteList).findByRole("button", {
      name: /Rollback Procedure/,
    });

    // Right-click sub-note -> Move to Top Level
    fireEvent.contextMenu(rollbackCard, { clientX: 260, clientY: 260 });
    const menu = await app.findByRole("menu", { name: "Context menu" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Move to Top Level/ }));

    await waitFor(async () => {
      expect((await api.getNote("note-rollback")).parentNoteId).toBeNull();
    });

    // Nest it back via Undo, open it, then un-nest via Header ... menu
    fireEvent.click(await app.findByRole("button", { name: "Undo" }));
    await waitFor(async () => {
      expect((await api.getNote("note-rollback")).parentNoteId).toBe("note-runbook");
    });

    fireEvent.click(
      await within(noteList).findByRole("button", { name: /Rollback Procedure/ }),
    );
    await app.findByDisplayValue("Rollback Procedure");

    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    const actionsMenu = await app.findByRole("menu", { name: "Note Info and Actions" });
    fireEvent.click(within(actionsMenu).getByRole("button", { name: /Move to top level/ }));

    await waitFor(async () => {
      expect((await api.getNote("note-rollback")).parentNoteId).toBeNull();
    });
  });
});
