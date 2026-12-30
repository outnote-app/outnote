import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { resetDemoStateForTests } from "../lib/api";
import { OutNoteTaskItem } from "../lib/markdownExtensions";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import { TodoistTaskLink } from "../lib/todoistLinkExtension";
import type { TaskCollaborator, TaskProject } from "../lib/types";

describe("Todoist Tasks mode, Quick Add parser & two-way note bridge (v1.3.0)", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("parses natural-language Quick Add tokens (priority, assignee, project, labels, due dates)", () => {
    const collaborators: TaskCollaborator[] = [
      {
        id: "tc-priya",
        accountId: "ta-1",
        remoteId: "u-priya",
        name: "Priya Nair",
        email: "priya@example.org",
        avatarUrl: null,
      },
    ];
    const projects: TaskProject[] = [
      {
        id: "tp-ops",
        accountId: "ta-1",
        remoteId: "p-ops",
        folderId: null,
        workspaceId: "tw-1",
        workspaceName: "Company",
        name: "Auction Ops",
        color: null,
        isInbox: false,
        isFavorite: false,
        isShared: true,
        sortOrder: 0,
      },
    ];
    const base = new Date("2026-12-29T12:00:00");

    const parsed = parseTaskQuickAdd(
      "Call vendor tomorrow @Priya p1 #auction-ops #urgent",
      collaborators,
      projects,
      base,
    );
    expect(parsed.title).toBe("Call vendor");
    expect(parsed.priority).toBe(1);
    expect(parsed.assignee?.remoteId).toBe("u-priya");
    expect(parsed.project?.id).toBe("tp-ops");
    expect(parsed.labels).toEqual(["urgent"]);
    expect(parsed.dueDate).toBe("2026-12-30");
    expect(parsed.isRecurring).toBe(false);

    const recurring = parseTaskQuickAdd(
      "Weekly ops review every Wednesday",
      collaborators,
      projects,
      base,
    );
    expect(recurring.title).toBe("Weekly ops review");
    expect(recurring.isRecurring).toBe(true);
    expect(recurring.dueString?.toLowerCase()).toBe("every wednesday");

    const iso = parseTaskQuickAdd("Audit invoices 2027-01-15 p2", collaborators, projects, base);
    expect(iso.dueDate).toBe("2027-01-15");
    expect(iso.priority).toBe(2);
    expect(iso.title).toBe("Audit invoices");
  });

  it("round-trips TodoistTaskLink pills cleanly in TipTap Markdown", () => {
    const editor = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        TaskList,
        OutNoteTaskItem.configure({ nested: true }),
        TodoistTaskLink,
      ],
      content: "- [ ] Run migration dry-run check [✓ Ops](todoist://task/td-runbook-1)",
      contentType: "markdown",
    });

    const html = editor.getHTML();
    expect(html).toContain('data-todoist-task-id="td-runbook-1"');
    expect(html).toContain("outnote-todoist-pill");

    const md = editor.getMarkdown();
    expect(md).toContain("[✓ Ops](todoist://task/td-runbook-1)");
    editor.destroy();
  });

  it("switches to Tasks mode via top-left icon and Ctrl+3, navigates scopes, expands, completes, and quick-adds", async () => {
    const app = render(<App />);
    const toggleTasksBtn = await app.findByLabelText("Toggle Tasks");
    expect(toggleTasksBtn).toBeTruthy();

    fireEvent.click(toggleTasksBtn);

    // Bear Tasks sidebar & Living Task Sheet for Today render without a 4th column
    const sidebar = await app.findByLabelText("Tasks Sidebar");
    expect(within(sidebar).getByRole("button", { name: /Today/ })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: /Personal/ })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: /Auction Ops/ })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: /From Notes/ })).toBeTruthy();

    expect(await app.findByText("Review shipping status vs label created")).toBeTruthy();

    // Expand task inline to reveal Things 3-style details & comments
    fireEvent.click(app.getByText("Review shipping status vs label created"));
    expect(await app.findByText("Export stalled shipment CSV")).toBeTruthy();
    expect(await app.findByText(/Carrier API shows 3 packages/)).toBeTruthy();

    // Switch to Personal project and quick-add a task
    fireEvent.click(within(sidebar).getByRole("button", { name: /Personal/ }));
    expect(await app.findByText("Reading & Strategy")).toBeTruthy();
    const qaInput = app.getByPlaceholderText(/Add task…/);
    fireEvent.change(qaInput, { target: { value: "Book flight tomorrow p2" } });
    fireEvent.click(app.getByRole("button", { name: "Add" }));
    expect(await app.findByText("Book flight")).toBeTruthy();

    // Switch to Auction Ops project and complete a task
    fireEvent.click(within(sidebar).getByRole("button", { name: /Auction Ops/ }));
    expect(await app.findByText("Cataloging & Fulfillment")).toBeTruthy();
    fireEvent.click(app.getByLabelText("Complete Review shipping status vs label created"));
    await waitFor(() => {
      expect(app.queryByText("Review shipping status vs label created")).toBeNull();
    });

    // Switch to From Notes smart view and verify linked checklist pill
    fireEvent.click(within(sidebar).getByRole("button", { name: /From Notes/ }));
    expect(await app.findByText("✓ Synced with Todoist")).toBeTruthy();

    // Ctrl+3 toggles cleanly back to Notes mode
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    await waitFor(() => {
      expect(app.queryByLabelText("Tasks Sidebar")).toBeNull();
    });
  });

  it("opens Today Peek Drawer in Notes mode and remembers Tasks mode & scope across remount", async () => {
    const first = render(<App />);
    const drawerBtn = await first.findByLabelText("Toggle Today Drawer");
    fireEvent.click(drawerBtn);
    const drawer = await first.findByLabelText("Today Tasks Drawer");
    expect(within(drawer).getByText("Draft Q1 roadmap outline")).toBeTruthy();

    // Switch to Tasks mode > Auction Ops, then unmount & remount
    fireEvent.click(first.getByLabelText("Toggle Tasks"));
    const sidebar1 = await first.findByLabelText("Tasks Sidebar");
    fireEvent.click(within(sidebar1).getByRole("button", { name: /Auction Ops/ }));
    await first.findByText("Cataloging & Fulfillment");
    first.unmount();

    const second = render(<App />);
    await second.findByLabelText("Tasks Sidebar");
    expect(await second.findByText("Cataloging & Fulfillment")).toBeTruthy();
  });
});
