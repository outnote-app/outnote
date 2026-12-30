import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import {
  api,
  countNoteTasksClient,
  resetDemoStateForTests,
  updateLinkedTodoistPillInMd,
} from "../lib/api";

describe("OutNote v1.5.0 Bear craft, Daily Note, Quick Capture & keyboard-first Tasks", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("counts note checkboxes outside code fences and updates linked Todoist pill labels", () => {
    const md = [
      "# Plan",
      "- [x] First task",
      "- [ ] Second [✓ Ops · Today](todoist://task/td-7)",
      "```md",
      "- [ ] Ignored inside fence",
      "```",
    ].join("\n");
    expect(countNoteTasksClient(md)).toEqual({ completed: 1, total: 2 });

    const relabelled = updateLinkedTodoistPillInMd(md, "td-7", "✓ Ops · Tomorrow");
    expect(relabelled).toContain("[✓ Ops · Tomorrow](todoist://task/td-7)");
    expect(relabelled).not.toContain("[✓ Ops · Today]");
  });

  it("renders task progress ring count on Note List cards and toggles Spotlight in Appearance", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const noteList = app.getByLabelText("Notes");
    expect(within(noteList).getByText("2/3")).toBeTruthy();

    fireEvent.click(app.getByLabelText("Appearance"));
    const spotlightCheckbox = app.getByLabelText("Spotlight") as HTMLInputElement;
    expect(spotlightCheckbox.checked).toBe(false);
    fireEvent.click(spotlightCheckbox);
    expect(spotlightCheckbox.checked).toBe(true);
  });

  it("folds headings in place and jumps via floating Table of Contents (Ctrl+Shift+O)", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const foldBtns = await app.findAllByLabelText("Fold section");
    expect(foldBtns.length).toBeGreaterThan(0);

    fireEvent.click(foldBtns[0]);
    await waitFor(() => {
      expect(document.querySelectorAll(".outnote-folded-block").length).toBeGreaterThan(0);
    });

    fireEvent.keyDown(window, { key: "o", ctrlKey: true, shiftKey: true });
    const toc = await app.findByRole("dialog", { name: "Table of Contents" });
    expect(within(toc).getByText("Designed to stay out of your way")).toBeTruthy();
    expect(within(toc).getByText(/2 \/ 3/)).toBeTruthy();

    // Jumping to a heading unfolds it automatically
    fireEvent.click(within(toc).getByRole("button", { name: /Designed to stay out of your way/ }));
    await waitFor(() => {
      expect(app.queryByRole("dialog", { name: "Table of Contents" })).toBeNull();
    });
  });

  it("opens Today's Daily Note (Ctrl+Shift+T) and pulls today's Todoist tasks inline", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    fireEvent.keyDown(window, { key: "t", ctrlKey: true, shiftKey: true });
    const today = new Date();
    const todayTitle = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    await app.findByDisplayValue(todayTitle);
    const pullBtn = await app.findByRole("button", { name: /Pull today's \d+ tasks/ });
    fireEvent.click(pullBtn);

    await waitFor(async () => {
      const notes = await api.listNotes({});
      const daily = notes.find((n) => n.title === todayTitle);
      expect(daily).toBeTruthy();
      const full = await api.getNote(daily!.id);
      expect(full.contentMd).toContain("todoist://task/");
      expect(full.contentMd).toContain("## Today's Tasks");
    });
  });

  it("supports dragging a note onto a Sidebar #tag to tag it", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByLabelText("Sidebar");
    const tagBtn = within(sidebar).getByRole("button", { name: /journal/ });
    const dataTransfer = {
      types: ["application/x-outnote-note-id"],
      dropEffect: "copy",
      getData: (t: string) => (t === "application/x-outnote-note-id" ? "note-welcome" : ""),
      setData: () => {},
    };

    fireEvent.dragOver(tagBtn, { dataTransfer });
    fireEvent.drop(tagBtn, { dataTransfer });

    await waitFor(async () => {
      const welcome = await api.getNote("note-welcome");
      expect(welcome.tags).toContain("journal");
    });
  });

  it("supports keyboard-first Tasks navigation and Undo toast on completion", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));
    await app.findByLabelText("Tasks Sidebar");
    await app.findByText("Review shipping status vs label created");

    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: " " });

    const undoBtn = await app.findByRole("button", { name: "Undo" });
    await waitFor(() => {
      expect(app.queryByText("Review shipping status vs label created")).toBeNull();
    });

    fireEvent.click(undoBtn);
    expect(await app.findByText("Review shipping status vs label created")).toBeTruthy();
  });

  it("opens Global Quick Capture (Ctrl+Alt+Space) and captures a note into Daily Note", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    fireEvent.keyDown(window, { code: "Space", ctrlKey: true, altKey: true });
    const dialog = await app.findByRole("dialog", { name: "Quick Capture" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Note" }));
    const input = within(dialog).getByPlaceholderText(/Today's Daily Note/);
    fireEvent.change(input, { target: { value: "Follow up on mobile prototype" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Append" }));

    const today = new Date();
    const todayTitle = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    await waitFor(async () => {
      const notes = await api.listNotes({});
      const daily = notes.find((n) => n.title === todayTitle);
      expect(daily).toBeTruthy();
      const full = await api.getNote(daily!.id);
      expect(full.contentMd).toContain("Follow up on mobile prototype");
    });
  });
});
