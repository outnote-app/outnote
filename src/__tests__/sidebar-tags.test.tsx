import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { Sidebar } from "../components/Sidebar";
import { api, extractTagsClient, resetDemoStateForTests } from "../lib/api";

describe("OutNote v1.7.6 Tag cleanup, collapsible sidebars, Tag options & context menu", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("extractTagsClient skips hex colors, link anchors, bare URLs, and escaped hashes while preserving real tags", () => {
    const md = [
      "Colors #b80404 #d61d45 #ffffff #fff #e0e0e0 #aabbcc80",
      "Links [doc](https://example.com/page#section) and [jump](#local-heading)",
      "Bare URL https://example.org/docs#anchor and mailto:user@example.com#ignored",
      "Escaped \\#literal and inline `#inline-skip`",
      "Valid #b2b #b2c #facade #decade #design/writing #q1",
    ].join("\n");

    expect(extractTagsClient(md)).toEqual([
      "b2b",
      "b2c",
      "decade",
      "design/writing",
      "facade",
      "q1",
    ]);
  });

  it("renders single-workspace Notebooks header as collapsible with chevron and count when folded", () => {
    const { getByRole, queryByRole } = render(
      <Sidebar
        visible
        workspaces={[
          {
            id: "ws-only",
            name: "Personal",
            kind: "local_folder",
            baseUrl: null,
            localPath: "/tmp/notes",
            authMode: "none",
            lastSyncedAt: null,
            createdAt: "2026-01-01T00:00:00Z",
          },
        ]}
        collections={[
          {
            id: "col-1",
            workspaceId: "ws-only",
            remoteId: null,
            name: "Journal",
            description: null,
            icon: null,
            color: "#d44d49",
            sortOrder: 0,
          },
        ]}
        tags={[]}
        scope={{ kind: "all" }}
        onSelectScope={() => {}}
        onCreateCollection={async () => {}}
        conflictCount={0}
        draftCount={0}
        pinnedCount={0}
        totalCount={1}
      />,
    );

    const toggle = getByRole("button", { name: /^Notebooks$/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(getByRole("button", { name: /Journal/ })).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(queryByRole("button", { name: /Journal/ })).toBeNull();
    expect(toggle.textContent).toContain("1");
  });

  it("persists collapsed Tags and multi-workspace headers across remount", async () => {
    const first = render(<App />);
    await first.findByDisplayValue("Welcome to OutNote");

    const sidebar = first.getByRole("complementary", { name: "Sidebar" });
    const wsBtn = within(sidebar).getByRole("button", { name: /^Personal$/ });
    const tagsBtn = within(sidebar).getByRole("button", { name: /^Tags/ });
    expect(wsBtn.getAttribute("aria-expanded")).toBe("true");
    expect(tagsBtn.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(wsBtn);
    fireEvent.click(tagsBtn);
    await waitFor(() => {
      expect(wsBtn.getAttribute("aria-expanded")).toBe("false");
      expect(tagsBtn.getAttribute("aria-expanded")).toBe("false");
    });

    first.unmount();

    const second = render(<App />);
    await second.findByDisplayValue("Welcome to OutNote");
    const sidebar2 = second.getByRole("complementary", { name: "Sidebar" });
    expect(
      within(sidebar2).getByRole("button", { name: /^Personal/ }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      within(sidebar2).getByRole("button", { name: /^Tags/ }).getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("persists collapsed Tasks sidebar sections across remount", async () => {
    const first = render(<App />);
    fireEvent.click(await first.findByLabelText("Toggle Tasks"));
    const tasksSidebar = await first.findByRole("complementary", { name: "Tasks Sidebar" });

    const myProjectsBtn = within(tasksSidebar).getByRole("button", { name: /My Projects/ });
    expect(myProjectsBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(myProjectsBtn);
    await waitFor(() => {
      expect(myProjectsBtn.getAttribute("aria-expanded")).toBe("false");
    });

    first.unmount();

    const second = render(<App />);
    const tasksSidebar2 = await second.findByRole("complementary", { name: "Tasks Sidebar" });
    expect(
      within(tasksSidebar2)
        .getByRole("button", { name: /My Projects/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("sorts tags by Most used, filters with min-count 2+ / 5+, resets via footer, and persists", async () => {
    const first = render(<App />);
    await first.findByDisplayValue("Welcome to OutNote");

    const sidebar = first.getByRole("complementary", { name: "Sidebar" });
    fireEvent.click(within(sidebar).getByRole("button", { name: "Tag options" }));
    const pop = await within(sidebar).findByRole("dialog", { name: "Tag options" });

    fireEvent.click(within(pop).getByRole("button", { name: "Most used" }));
    fireEvent.click(within(pop).getByRole("button", { name: "2+" }));

    await waitFor(() => {
      expect(within(sidebar).getByRole("button", { name: /^Tags.*2\+/ })).toBeTruthy();
      expect(within(sidebar).getByRole("button", { name: /under 2\+.*Show all/i })).toBeTruthy();
    });

    // Reset back to All via quiet footer link (real browser fires mousedown before click)
    const showAllBtn = within(sidebar).getByRole("button", { name: /under 2\+.*Show all/i });
    fireEvent.mouseDown(showAllBtn);
    fireEvent.click(showAllBtn);
    await waitFor(() => {
      expect(within(sidebar).queryByRole("button", { name: /under 2\+.*Show all/i })).toBeNull();
    });

    // Re-apply 2+ and confirm persistence across remount
    fireEvent.click(within(sidebar).getByRole("button", { name: "Tag options" }));
    const pop2 = await within(sidebar).findByRole("dialog", { name: "Tag options" });
    fireEvent.click(within(pop2).getByRole("button", { name: "2+" }));
    await waitFor(async () => {
      const s = await api.getSettings();
      expect(s.tagSortBy).toBe("count");
      expect(s.tagMinCount).toBe(2);
    });

    first.unmount();

    const second = render(<App />);
    await second.findByDisplayValue("Welcome to OutNote");
    const sidebar2 = second.getByRole("complementary", { name: "Sidebar" });
    expect(within(sidebar2).getByRole("button", { name: /^Tags.*2\+/ })).toBeTruthy();
  });

  it("supports tag right-click Pin, Rename…, and Hide with Restore all", async () => {
    const workspaces = await api.listWorkspaces();
    const localWs = workspaces.find((w) => w.kind === "local_folder") ?? workspaces[0];
    await api.createNote(localWs.id, null, "Solo Tag Note", "Testing #solo tag", false, null);

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const sidebar = app.getByRole("complementary", { name: "Sidebar" });
    const tagBtn = await within(sidebar).findByRole("button", { name: /^solo\s*1$/ });
    fireEvent.contextMenu(tagBtn, { clientX: 120, clientY: 320 });
    let menu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(menu).getByRole("menuitem", { name: "Pin Tag" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Rename Tag…" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Hide from Sidebar" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Pin Tag" }));

    // Apply 5+ filter — pinned 1-count tag must remain visible!
    fireEvent.click(within(sidebar).getByRole("button", { name: "Tag options" }));
    const pop = await within(sidebar).findByRole("dialog", { name: "Tag options" });
    fireEvent.click(within(pop).getByRole("button", { name: "5+" }));
    await waitFor(() => {
      expect(within(sidebar).getByRole("button", { name: /^solo\s*1$/ })).toBeTruthy();
    });

    // Right-click Rename Tag… opens inline rename input
    fireEvent.contextMenu(within(sidebar).getByRole("button", { name: /^solo\s*1$/ }), {
      clientX: 120,
      clientY: 320,
    });
    menu = await app.findByRole("menu", { name: "Context menu" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Rename Tag…" }));
    const renameInput = await within(sidebar).findByLabelText("New name for tag #solo");
    fireEvent.keyDown(renameInput, { key: "Escape" });

    // Right-click Hide from Sidebar hides it, and Tag options -> Restore all brings it back
    fireEvent.contextMenu(within(sidebar).getByRole("button", { name: /^solo\s*1$/ }), {
      clientX: 120,
      clientY: 320,
    });
    menu = await app.findByRole("menu", { name: "Context menu" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Hide from Sidebar" }));

    await waitFor(() => {
      expect(within(sidebar).queryByRole("button", { name: /^solo\s*1$/ })).toBeNull();
    });

    const optsBtn = within(sidebar).getByRole("button", { name: "Tag options" });
    fireEvent.mouseDown(optsBtn);
    fireEvent.click(optsBtn);
    const pop2 = await within(sidebar).findByRole("dialog", { name: "Tag options" });
    expect(within(pop2).getByText("Hidden (1)")).toBeTruthy();
    fireEvent.click(within(pop2).getByRole("button", { name: "Restore all" }));
    fireEvent.click(within(pop2).getByRole("button", { name: "All" }));

    await waitFor(() => {
      expect(within(sidebar).getByRole("button", { name: /^solo\s*1$/ })).toBeTruthy();
    });
  });
});
