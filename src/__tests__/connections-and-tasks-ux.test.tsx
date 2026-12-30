import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { TaskSheet } from "../components/TaskSheet";
import { TasksSidebar } from "../components/TasksSidebar";
import { api, resetDemoStateForTests } from "../lib/api";

describe("OutNote v1.6.0 Connections redesign, Today personal filter, Tasks density & folder safety", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("opens Connections overview with explicit provider labels and navigates Picker → Outline setup", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Workspaces"));

    const overview = await app.findByRole("dialog", { name: "Connections" });
    expect(within(overview).getByText("Notes")).toBeTruthy();
    expect(within(overview).getByText("Tasks")).toBeTruthy();
    expect(within(overview).getByText(/Outline · Browser SSO/)).toBeTruthy();
    expect(within(overview).getByText(/Local Folder/)).toBeTruthy();
    expect(within(overview).getByText(/Todoist · Alex Rivera/)).toBeTruthy();

    // Open future-proof connector directory
    fireEvent.click(within(overview).getByRole("button", { name: /Add a Notes or Tasks connector/ }));
    const picker = await app.findByRole("dialog", { name: "Add Connection" });
    expect(within(picker).getByRole("button", { name: /Outline/ })).toBeTruthy();
    expect(within(picker).getByRole("button", { name: /Local Folder/ })).toBeTruthy();
    expect(within(picker).getByRole("button", { name: /Todoist/ })).toBeTruthy();
    expect(within(picker).getByText(/Git \/ GitHub · WebDAV \/ Nextcloud · Linear · GitHub Issues/)).toBeTruthy();

    // Drill into Outline setup — auth lives inside Outline, Server URL comes first
    fireEvent.click(within(picker).getByRole("button", { name: /Outline/ }));
    const setup = await app.findByRole("dialog", { name: "Connect Outline" });
    expect(within(setup).getByLabelText("Outline Server URL")).toBeTruthy();
    expect(within(setup).getByRole("button", { name: "Browser SSO" })).toBeTruthy();
    expect(within(setup).getByRole("button", { name: "API Token" })).toBeTruthy();
    expect(within(setup).getByRole("button", { name: "Sign in to Outline" })).toBeTruthy();
  });

  it("excludes teammates' overdue/due tasks from Today by default with quiet Show team toggle and safe reschedule", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));

    await app.findByText("Review shipping status vs label created");
    // Priya's overdue task is excluded from personal Today by default
    expect(app.queryByText("Verify carrier intake manifest")).toBeNull();

    const showTeamBtn = await app.findByRole("button", { name: "Show team (1)" });
    fireEvent.click(showTeamBtn);

    expect(await app.findByText("Verify carrier intake manifest")).toBeTruthy();
    expect(app.getByRole("button", { name: "Showing team · Mine only" })).toBeTruthy();
    expect(app.getByRole("button", { name: "Reschedule mine to Today" })).toBeTruthy();

    // Verify reschedule ONLY updates Alex's overdue task, leaving Priya's untouched
    const moved = await api.rescheduleOverdueToToday();
    expect(moved).toBe(1);
    const data = await api.getTasksWorkspaceData();
    const priyaTask = data.tasks.find((t) => t.id === "ti-team-today");
    const alexTask = data.tasks.find((t) => t.id === "ti-overdue-1");
    expect(priyaTask?.dueString).toBe("yesterday");
    expect(alexTask?.dueString).toBe("today");
  });

  it("shows contextual Tasks Appearance (Density, Width, independent Text Size) and renders single-line Compact rows", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));
    await app.findByText("Review shipping status vs label created");

    // In Cozy mode, description snippet is visible
    expect(
      app.getByText(/Check carriers with 48h\+ scan delays/),
    ).toBeTruthy();

    fireEvent.click(app.getByLabelText("Appearance"));
    expect(await app.findByText("Task Density")).toBeTruthy();
    expect(app.getByText("Task Width")).toBeTruthy();
    // Note-only toggles are hidden in Tasks mode
    expect(app.queryByText("Spotlight")).toBeNull();
    expect(app.queryByText("Spellcheck")).toBeNull();

    // Switch to Compact → single-line rows hide 2nd-line descriptions
    fireEvent.click(app.getByRole("button", { name: "Compact" }));
    await waitFor(() => {
      expect(
        app.queryByText(/Check carriers with 48h\+ scan delays/),
      ).toBeNull();
    });
    expect(document.querySelector('[data-density="compact"]')).toBeTruthy();
    expect(app.getByText("Single-line rows")).toBeTruthy();

    // Decrease task text size independently from Notes fontSize (15px)
    fireEvent.click(app.getByLabelText("Decrease text size"));
    await waitFor(async () => {
      const s = await api.getSettings();
      expect(s.taskFontSize).toBe(14);
      expect(s.fontSize).toBe(15);
      expect(s.taskDensity).toBe("compact");
    });
  });

  it("renders workspace projects in TasksSidebar even when their folder metadata is missing", () => {
    const sidebar = render(
      <TasksSidebar
        visible
        account={{
          id: "ta-1",
          provider: "todoist",
          name: "Todoist",
          remoteUserId: "u-1",
          remoteUserName: "Alex Rivera",
          remoteUserEmail: "alex@example.org",
          lastSyncedAt: null,
          createdAt: "2026-12-30T00:00:00Z",
        }}
        folders={[
          {
            id: "tf-ops",
            accountId: "ta-1",
            remoteId: "f-ops",
            workspaceId: "ws-1",
            workspaceName: "Company",
            name: "Operations",
            sortOrder: 0,
          },
        ]}
        projects={[
          {
            id: "p-1",
            accountId: "ta-1",
            remoteId: "rp-1",
            folderId: "f-ops",
            workspaceId: "ws-1",
            workspaceName: "Company",
            name: "Auction Ops",
            color: null,
            isInbox: false,
            isFavorite: false,
            isShared: true,
            sortOrder: 0,
          },
          {
            id: "p-orphan",
            accountId: "ta-1",
            remoteId: "rp-orphan",
            folderId: "f-missing",
            workspaceId: "ws-1",
            workspaceName: "Company",
            name: "Year End",
            color: null,
            isInbox: false,
            isFavorite: false,
            isShared: true,
            sortOrder: 1,
          },
        ]}
        filters={[]}
        tasks={[]}
        noteTasksOpenCount={0}
        todayCount={0}
        scope={{ kind: "today" }}
        syncing={false}
        onSelectScope={vi.fn()}
        onSync={vi.fn()}
        onOpenIntegrations={vi.fn()}
      />,
    );
    expect(within(sidebar.container).getByText("Operations")).toBeTruthy();
    expect(within(sidebar.container).getByText("Auction Ops")).toBeTruthy();
    expect(within(sidebar.container).getByText("Year End")).toBeTruthy();
  });

  it("shows workspace / folder subtitle on team projects and never labels them Personal project", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByLabelText("Toggle Tasks"));
    const sidebar = await app.findByLabelText("Tasks Sidebar");
    fireEvent.click(within(sidebar).getByRole("button", { name: /Auction Ops/ }));
    expect(await app.findByText("Company / Operations")).toBeTruthy();
    expect(app.queryByText("Personal project")).toBeNull();
  });

  it("falls back to Team project / Team / Folder when a team project has no workspaceName", async () => {
    const settings = await api.getSettings();
    const baseProps = {
      settings,
      scope: { kind: "project" as const, projectId: "p-no-ws-name" },
      account: null,
      sections: [],
      collaborators: [],
      filters: [],
      tasks: [],
      noteTasks: [],
      activeOutlineUserId: null,
      focusedTaskId: null,
      onClearFocusedTask: vi.fn(),
      onToggleComplete: vi.fn(async () => {}),
      onUpdateTask: vi.fn(async () => {}),
      onDeleteTask: vi.fn(async () => {}),
      onQuickAdd: vi.fn(async () => {}),
      onRescheduleOverdue: vi.fn(async () => {}),
      onLoadComments: vi.fn(async () => []),
      onCreateComment: vi.fn(async () => null),
      onOpenLinkedNote: vi.fn(),
      onToggleNoteTask: vi.fn(async () => {}),
      onPromoteNoteTask: vi.fn(async () => {}),
    };

    const view1 = render(
      <TaskSheet
        {...baseProps}
        folders={[]}
        projects={[
          {
            id: "p-no-ws-name",
            accountId: "ta-1",
            remoteId: "rp-1",
            folderId: null,
            workspaceId: "ws-1",
            workspaceName: null,
            name: "Auction Operations",
            color: null,
            isInbox: false,
            isFavorite: false,
            isShared: true,
            sortOrder: 0,
          },
        ]}
      />,
    );
    expect(within(view1.container).getByText("Team project")).toBeTruthy();
    expect(within(view1.container).queryByText("Personal project")).toBeNull();
    view1.unmount();

    const view2 = render(
      <TaskSheet
        {...baseProps}
        folders={[
          {
            id: "tf-1",
            accountId: "ta-1",
            remoteId: "f-ops",
            workspaceId: "ws-1",
            workspaceName: null,
            name: "Operations",
            sortOrder: 0,
          },
        ]}
        projects={[
          {
            id: "p-no-ws-name",
            accountId: "ta-1",
            remoteId: "rp-1",
            folderId: "f-ops",
            workspaceId: "ws-1",
            workspaceName: null,
            name: "Auction Operations",
            color: null,
            isInbox: false,
            isFavorite: false,
            isShared: true,
            sortOrder: 0,
          },
        ]}
      />,
    );
    expect(within(view2.container).getByText("Team / Operations")).toBeTruthy();
    expect(within(view2.container).queryByText("Personal project")).toBeNull();
  });

  it("keeps Notes and Tasks sidebars independent and lets Toggle Sidebar control Tasks sidebar in place", async () => {
    const app = render(<App />);
    const toggleSidebarBtn = await app.findByLabelText("Toggle Sidebar");
    const notesSidebar = await app.findByLabelText("Sidebar");
    expect(notesSidebar.style.width).toBe("212px");

    // Hide Notes sidebar
    fireEvent.click(toggleSidebarBtn);
    await waitFor(() => {
      expect(notesSidebar.style.width).toBe("0px");
    });

    // Switch to Tasks — Tasks sidebar starts visible regardless of Notes sidebar state
    fireEvent.click(app.getByLabelText("Toggle Tasks"));
    const tasksSidebar = await app.findByLabelText("Tasks Sidebar");
    expect(tasksSidebar.style.width).toBe("212px");
    expect(tasksSidebar.style.opacity).toBe("1");

    // Toggle Sidebar inside Tasks collapses Tasks sidebar in place without switching back to Notes
    fireEvent.click(toggleSidebarBtn);
    await waitFor(() => {
      expect(tasksSidebar.style.width).toBe("0px");
    });
    expect(app.queryByLabelText("Tasks Sidebar")).toBeTruthy();

    // Clicking Toggle Sidebar again reopens Tasks sidebar cleanly
    fireEvent.click(toggleSidebarBtn);
    await waitFor(() => {
      expect(tasksSidebar.style.width).toBe("212px");
    });

    // Returning to Notes preserves the hidden Notes sidebar state
    fireEvent.click(app.getByLabelText("Toggle Tasks"));
    const notesSidebarAgain = await app.findByLabelText("Sidebar");
    expect(notesSidebarAgain.style.width).toBe("0px");
  });

  it("persists collapsed Todoist sidebar folders across Notes/Tasks switching and app remount", async () => {
    const first = render(<App />);
    fireEvent.click(await first.findByLabelText("Toggle Tasks"));
    const sidebar1 = await first.findByLabelText("Tasks Sidebar");
    expect(within(sidebar1).getByRole("button", { name: /Auction Ops/ })).toBeTruthy();

    // Collapse Operations folder
    fireEvent.click(within(sidebar1).getByRole("button", { name: /^Operations/ }));
    await waitFor(() => {
      expect(within(sidebar1).queryByRole("button", { name: /Auction Ops/ })).toBeNull();
    });

    // Switch to Notes and back to Tasks — Operations stays collapsed
    fireEvent.click(first.getByLabelText("Toggle Tasks"));
    await first.findByLabelText("Sidebar");
    fireEvent.click(first.getByLabelText("Toggle Tasks"));
    const sidebar2 = await first.findByLabelText("Tasks Sidebar");
    expect(within(sidebar2).queryByRole("button", { name: /Auction Ops/ })).toBeNull();

    // Unmount and remount <App /> — Operations stays collapsed across restart
    first.unmount();
    const second = render(<App />);
    const sidebar3 = await second.findByLabelText("Tasks Sidebar");
    expect(within(sidebar3).queryByRole("button", { name: /Auction Ops/ })).toBeNull();

    // Re-expand Operations and verify it persists open
    fireEvent.click(within(sidebar3).getByRole("button", { name: /^Operations/ }));
    await waitFor(async () => {
      expect(within(sidebar3).getByRole("button", { name: /Auction Ops/ })).toBeTruthy();
      const s = await api.getSettings();
      expect(s.collapsedTaskFolders ?? []).toEqual([]);
    });
  });
});
