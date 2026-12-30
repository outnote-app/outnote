import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import {
  api,
  buildStickyProjectDefault,
  formatTodoistPillLabel,
  resetDemoStateForTests,
} from "../lib/api";
import type { AppSettings, Note, TaskProject } from "../lib/types";

describe("Seamless Bear Note <-> Todoist Bridge (v1.4.0)", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("formats Todoist pill labels and resolves sticky per-note/collection project defaults", () => {
    expect(formatTodoistPillLabel("Auction Ops", "today", null)).toBe("✓ Auction Ops · Today");
    expect(formatTodoistPillLabel("Personal", "tomorrow", null)).toBe("✓ Personal · Tomorrow");
    expect(formatTodoistPillLabel("Marketplace", null, "2027-01-12")).toBe(
      "✓ Marketplace · 2027-01-12",
    );
    expect(formatTodoistPillLabel("Inbox", null, null)).toBe("✓ Inbox");

    const projects: TaskProject[] = [
      {
        id: "tp-inbox",
        accountId: "ta-1",
        remoteId: "p-in",
        folderId: null,
        workspaceId: null,
        workspaceName: null,
        name: "Inbox",
        color: null,
        isInbox: true,
        isFavorite: false,
        isShared: false,
        sortOrder: 0,
      },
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
        sortOrder: 1,
      },
      {
        id: "tp-personal",
        accountId: "ta-1",
        remoteId: "p-per",
        folderId: null,
        workspaceId: null,
        workspaceName: null,
        name: "Personal",
        color: null,
        isInbox: false,
        isFavorite: false,
        isShared: false,
        sortOrder: 2,
      },
    ];
    const baseNote = { id: "n-1", collectionId: "c-ops" } as Note;
    const s1 = { noteTaskProjects: {}, collectionTaskProjects: {} } as unknown as AppSettings;
    expect(buildStickyProjectDefault(s1, baseNote, projects)).toBe("tp-inbox");

    const s2 = {
      noteTaskProjects: {},
      collectionTaskProjects: { "c-ops": "tp-ops" },
    } as unknown as AppSettings;
    expect(buildStickyProjectDefault(s2, baseNote, projects)).toBe("tp-ops");

    const s3 = {
      noteTaskProjects: { "n-1": "tp-personal" },
      collectionTaskProjects: { "c-ops": "tp-ops" },
    } as unknown as AppSettings;
    expect(buildStickyProjectDefault(s3, baseNote, projects)).toBe("tp-personal");
  });

  it("promotes a single task via hover ↗ popover and updates sticky default", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sendBtns = await app.findAllByLabelText("Send task to Todoist");
    expect(sendBtns.length).toBeGreaterThan(0);

    fireEvent.click(sendBtns[0]);
    const dialog = await app.findByRole("dialog", { name: "Send task to Todoist" });
    const projSelect = within(dialog).getByLabelText("Project");
    fireEvent.change(projSelect, { target: { value: "tp-auction" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Today" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send to Todoist" }));

    await waitFor(async () => {
      const settings = await api.getSettings();
      expect(settings.noteTaskProjects?.["note-welcome"]).toBe("tp-auction");
    });

    const data = await api.getTasksWorkspaceData();
    expect(
      data.tasks.some((t) => t.projectId === "tp-auction" && t.linkedNoteId === "note-welcome"),
    ).toBe(true);
  });

  it("batch-sends unlinked tasks under a heading via hover section action", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sectionBtns = await app.findAllByTitle("Send section tasks to Todoist");
    expect(sectionBtns.length).toBeGreaterThan(0);

    fireEvent.click(sectionBtns[0]);
    const dialog = await app.findByRole("dialog", { name: "Send tasks to Todoist" });
    const submitBtn = within(dialog).getByRole("button", { name: /Send \d+ task/ });
    fireEvent.click(submitBtn);

    await waitFor(async () => {
      const data = await api.getTasksWorkspaceData();
      const linkedToWelcome = data.tasks.filter((t) => t.linkedNoteId === "note-welcome");
      expect(linkedToWelcome.length).toBeGreaterThan(0);
    });
  });

  it("opens inline Peek/Edit popover when clicking a linked Todoist pill inside a note", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    // Open Deployment Runbook which has [✓ Ops](todoist://task/td-runbook-1)
    fireEvent.click(await app.findByText("Deployment Runbook"));
    await app.findByDisplayValue("Deployment Runbook");

    const pill = await app.findByText("✓ Ops");
    fireEvent.click(pill);

    const dialog = await app.findByRole("dialog", { name: "Linked Todoist task" });
    expect(within(dialog).getByText("Run migration dry-run check")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Task priority"), {
      target: { value: "1" },
    });

    await waitFor(async () => {
      const data = await api.getTasksWorkspaceData();
      const task = data.tasks.find((t) => t.remoteId === "td-runbook-1");
      expect(task?.priority).toBe(1);
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Open in Tasks →" }));
    await app.findByLabelText("Tasks Sidebar");
  });

  it("promotes plain bullets and supports createNoteForTask & linkTaskToNote", async () => {
    const note = await api.createNote(
      "ws-personal",
      "col-inbox",
      "Meeting Scratchpad",
      "## Follow-ups\n- Send updated spec tomorrow\n- [ ] Book demo room >>\n",
    );
    const [updated, task] = await api.promoteNoteTaskToTodoist(
      note.id,
      1,
      "tp-auction",
      { titleOverride: "Send updated spec", dueString: "tomorrow", priority: 2 },
    );
    expect(updated.contentMd).toContain("- [ ] Send updated spec [✓ Auction Ops · Tomorrow]");
    expect(task.priority).toBe(2);
    expect(task.linkedNoteId).toBe(note.id);

    const [createdNote, linkedTask] = await api.createNoteForTask(
      "ti-inbox-1",
      "ws-personal",
      "col-inbox",
    );
    expect(linkedTask.linkedNoteId).toBe(createdNote.id);
    expect(createdNote.contentMd).toContain("todoist://task/td-105");

    const unlinked = await api.linkTaskToNote("ti-inbox-1", null);
    expect(unlinked.linkedNoteId).toBeNull();
  });

  it("shows + New note inside expanded task in Tasks mode and opens the created note", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));
    const sidebar = await app.findByLabelText("Tasks Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Inbox/ }));

    const row = await app.findByText("Evaluate local-first backup schedule");
    fireEvent.click(row);
    fireEvent.click(await app.findByRole("button", { name: "+ New note" }));

    expect(
      await app.findByDisplayValue("Evaluate local-first backup schedule"),
    ).toBeTruthy();
    expect(app.queryByLabelText("Tasks Sidebar")).toBeNull();
  });

  it("supports Today Drawer drag-and-drop payload handling in both directions", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    fireEvent.click(await app.findByLabelText("Toggle Today Drawer"));
    const drawer = await app.findByLabelText("Today Tasks Drawer");

    const noteTaskPayload = JSON.stringify({
      noteId: "note-welcome",
      lineIndex: 13,
      text: "Type [] or / on a new line",
    });

    const dataTransfer = {
      types: ["application/x-outnote-note-task"],
      dropEffect: "copy",
      getData: (type: string) =>
        type === "application/x-outnote-note-task" ? noteTaskPayload : "",
      setData: () => {},
    };

    fireEvent.dragOver(drawer, { dataTransfer });
    expect(within(drawer).getByText("Drop to add to Today")).toBeTruthy();
    fireEvent.drop(drawer, { dataTransfer });

    await waitFor(async () => {
      const data = await api.getTasksWorkspaceData();
      expect(data.tasks.some((t) => t.linkedNoteId === "note-welcome")).toBe(true);
    });
  });
});
