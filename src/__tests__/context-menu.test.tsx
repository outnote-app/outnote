import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { api, resetDemoStateForTests } from "../lib/api";

describe("OutNote Bear-designed custom ContextMenu & Note Actions", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("replaces the native browser menu on canvas right-click and closes on Escape", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const ev = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 180,
      clientY: 220,
    });
    const dispatched = window.dispatchEvent(ev);
    expect(dispatched).toBe(false);
    expect(ev.defaultPrevented).toBe(true);

    const menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: /New Note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Today's Daily Note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Sync Now/ })).toBeTruthy();
    expect(within(menu).queryByText("More tools")).toBeNull();
    expect(menu.style.border).toContain("var(--border-strong)");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(app.queryByRole("menu", { name: "Context menu" })).toBeNull();
    });
  });

  it("leaves Shift+Right-Click native escape hatch untouched", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const ev = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
      clientX: 120,
      clientY: 120,
    });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(app.queryByRole("menu", { name: "Context menu" })).toBeNull();
  });

  it("opens note-specific actions on Local Folder NoteList right-click without Outline-only items", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const card = await app.findByRole("button", { name: /Quiet Writing Principles/ });
    fireEvent.contextMenu(card, { clientX: 280, clientY: 260 });

    const menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: /Duplicate Note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /New Sub-note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Copy Markdown/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Export \.md/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Delete Note/ })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: /Archive Note/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Share/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Version History/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Open in Browser/ })).toBeNull();

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Pin Note/ }));
    await waitFor(async () => {
      const notes = await api.listNotes({});
      const quiet = notes.find((n) => n.title === "Quiet Writing Principles");
      expect(quiet?.pinned).toBe(true);
    });
  });

  it("shows Bear-grouped Outline actions with Archive Note directly above Delete Note and archives cleanly", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    const card = await app.findByRole("button", { name: /Deployment Runbook/ });

    fireEvent.contextMenu(card, { clientX: 280, clientY: 260 });
    const menu = await app.findByRole("menu", { name: "Context menu" });
    const items = within(menu).getAllByRole("menuitem").map((el) => el.textContent ?? "");

    expect(items.some((t) => t.includes("Move to"))).toBe(true);
    expect(items.some((t) => /Unpublish to Draft|Publish Draft/.test(t))).toBe(true);
    expect(items.some((t) => t.includes("Share"))).toBe(true);
    expect(items.some((t) => t.includes("Version History"))).toBe(true);
    expect(items.some((t) => t.includes("Copy Markdown"))).toBe(true);
    expect(items.some((t) => t.includes("Export .md"))).toBe(true);
    expect(items.some((t) => t.includes("Open in Browser"))).toBe(true);

    const archiveIdx = items.findIndex((t) => t.includes("Archive Note"));
    const deleteIdx = items.findIndex((t) => t.includes("Delete Note"));
    expect(archiveIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBe(archiveIdx + 1);

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Archive Note/ }));
    await waitFor(async () => {
      const notes = await api.listNotes({});
      expect(notes.find((n) => n.title === "Deployment Runbook")).toBeUndefined();
    });
  });

  it("opens Move to… submenu on a Note Card and moves the note to another collection", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    const card = await app.findByRole("button", { name: /Deployment Runbook/ });
    const workspaces = await api.listWorkspaces();
    const outlineWs = workspaces.find((w) => w.kind === "outline");
    expect(outlineWs).toBeTruthy();
    const collections = await api.listCollections(outlineWs!.id);
    const notesBefore = await api.listNotes({});
    const runbook = notesBefore.find((n) => n.title === "Deployment Runbook");
    expect(runbook).toBeTruthy();
    const target = collections.find((c) => c.id !== runbook!.collectionId);
    expect(target).toBeTruthy();

    fireEvent.contextMenu(card, { clientX: 280, clientY: 260 });
    const menu = await app.findByRole("menu", { name: "Context menu" });
    const moveTrigger = within(menu).getByRole("menuitem", { name: /Move to/ });
    fireEvent.click(moveTrigger);

    const submenu = await app.findByRole("menu", { name: "Move to…" });
    fireEvent.click(within(submenu).getByRole("menuitem", { name: target!.name }));

    await waitFor(async () => {
      const notes = await api.listNotes({});
      const moved = notes.find((n) => n.title === "Deployment Runbook");
      expect(moved?.collectionId).toBe(target!.id);
    });
  });

  it("dismisses an open Header ... popover when right-clicking a Note Card and shows the Note menu", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    const card = await app.findByRole("button", { name: /Deployment Runbook/ });
    fireEvent.click(card);
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });

    // Open Header ... popover first (no blocking invisible backdrop should swallow right-click!)
    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    expect(app.getByRole("button", { name: "Archive note" })).toBeTruthy();

    fireEvent.contextMenu(card, { clientX: 280, clientY: 260 });

    const menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: /Archive Note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Delete Note/ })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: /Today's Daily Note/ })).toBeNull();
    expect(app.queryByRole("button", { name: "Archive note" })).toBeNull();
  });

  it("groups Header ... popover with Duplicate note and Archive note directly above Delete note", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });

    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    const dupBtn = app.getByRole("button", { name: "Duplicate note" });
    const archiveBtn = app.getByRole("button", { name: "Archive note" });
    expect(dupBtn).toBeTruthy();

    const menuContainer = archiveBtn.closest('[role="menu"]')!;
    const buttons = Array.from(menuContainer.querySelectorAll("button")).map((b) =>
      (b.textContent ?? "").trim(),
    );
    const archiveIdx = buttons.indexOf("Archive note");
    const deleteIdx = buttons.indexOf("Delete note");
    expect(archiveIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBe(archiveIdx + 1);
  });

  it("opens task-specific actions on TaskSheet right-click", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));
    const title = await app.findByText("Review shipping status vs label created");

    fireEvent.contextMenu(title, { clientX: 400, clientY: 260 });
    const menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: /Complete Task/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Schedule Today/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Schedule Tomorrow/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Delete Task/ })).toBeTruthy();
  });
});
