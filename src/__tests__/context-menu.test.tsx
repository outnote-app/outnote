import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { api, resetDemoStateForTests } from "../lib/api";

describe("OutNote v1.7.3 Bear-designed custom ContextMenu", () => {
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

  it("opens note-specific actions on NoteList right-click and toggles pin state", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const card = await app.findByRole("button", { name: /Quiet Writing Principles/ });
    fireEvent.contextMenu(card, { clientX: 280, clientY: 260 });

    const menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: /Duplicate Note/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Copy as Markdown/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Delete Note/ })).toBeTruthy();

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Pin Note/ }));
    await waitFor(async () => {
      const notes = await api.listNotes({});
      const quiet = notes.find((n) => n.title === "Quiet Writing Principles");
      expect(quiet?.pinned).toBe(true);
    });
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
