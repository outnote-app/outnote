import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { resetDemoStateForTests } from "../lib/api";
import App from "../App";

describe("Outline Wave 2 collaboration, history, sharing & templates (v1.2.0)", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  it("hides Outline-only Bell and Comments icons on local folders and shows them on Outline", async () => {
    const app = render(<App />);
    await waitFor(() => {
      expect(app.getByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });

    // Local folder workspace: Bell & Comments must stay hidden
    expect(app.queryByLabelText("Notifications")).toBeNull();
    expect(app.queryByLabelText("Toggle Comments")).toBeNull();

    // Switch to Outline note "Deployment Runbook"
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });

    expect(app.getByLabelText("Notifications")).toBeTruthy();
    expect(app.getByLabelText("Toggle Comments")).toBeTruthy();
  });

  it("opens Notifications popover and marks all notifications read", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByLabelText("Notifications")).toBeTruthy();
    });

    fireEvent.click(app.getByLabelText("Notifications"));
    const dialog = await app.findByRole("dialog", { name: "Notifications" });
    expect(within(dialog).getByText(/Notifications \(2\)/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Mark all read/ }));
    await waitFor(() => {
      expect(within(dialog).queryByRole("button", { name: /Mark all read/ })).toBeNull();
    });
  });

  it("posts, reacts, and resolves threads inside the Comments drawer", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByLabelText("Toggle Comments")).toBeTruthy();
    });

    fireEvent.click(app.getByLabelText("Toggle Comments"));
    const drawer = await app.findByRole("complementary", { name: "Comments" });
    expect(within(drawer).getByText(/double-check rollback latency/)).toBeTruthy();

    fireEvent.change(within(drawer).getByPlaceholderText(/Leave a comment/), {
      target: { value: "Added canary check!" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "Post comment" }));
    await waitFor(() => {
      expect(within(drawer).getByText("Added canary check!")).toBeTruthy();
    });

    fireEvent.click(within(drawer).getAllByRole("button", { name: "Resolve" })[0]);
    await waitFor(() => {
      expect(within(drawer).queryByText(/double-check rollback latency/)).toBeNull();
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "resolved" }));
    expect(within(drawer).getByText(/double-check rollback latency/)).toBeTruthy();
  });

  it("previews and restores versions in History drawer and toggles public share link", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });

    // Version History
    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    fireEvent.click(app.getByRole("button", { name: "Version History" }));
    const hist = await app.findByRole("complementary", { name: "Version History" });
    await waitFor(() => {
      expect(within(hist).getByText(/Initial draft of release checklist/)).toBeTruthy();
    });
    fireEvent.click(within(hist).getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(app.queryByRole("complementary", { name: "Version History" })).toBeNull();
    });

    // Share modal
    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    fireEvent.click(app.getByRole("button", { name: "Share…" }));
    const shareDlg = await app.findByRole("dialog", { name: "Share Note" });
    const toggle = within(shareDlg).getByRole("switch");
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(within(shareDlg).getByRole("button", { name: /Copy/ })).toBeTruthy();
    });
  });

  it("creates a new note from a template via Command Palette", async () => {
    const app = render(<App />);
    fireEvent.click(await app.findByRole("button", { name: /Engineering/ }));
    fireEvent.click(await app.findByRole("button", { name: /Deployment Runbook/ }));
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.click(await app.findByRole("button", { name: /New from Template/ }));
    const tplDlg = await app.findByRole("dialog", { name: "New from Template" });
    fireEvent.click(await within(tplDlg).findByRole("button", { name: /Weekly Team Sync/ }));
    await waitFor(() => {
      expect(app.getByDisplayValue("Weekly Team Sync")).toBeTruthy();
    });
  });
});
