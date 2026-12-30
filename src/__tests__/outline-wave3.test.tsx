import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { api, buildTagTree, resetDemoStateForTests } from "../lib/api";
import {
  classifyAttachmentKind,
  formatFileSize,
  isAttachmentHref,
  OutNoteAttachment,
  parseAttachmentLabel,
} from "../lib/attachmentExtension";
import { extractDisplayEmoji, filterEmojiIconGroups } from "../lib/emojiIcons";
import { detectTagTrigger, renameTagInMarkdownClient } from "../lib/tagAutocomplete";
import App from "../App";

describe("Outline Wave 3: Document emoji icons, PDF/file attachment cards & cross-workspace tags", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  it("distinguishes real Unicode emojis from legacy Outline ASCII icon slugs", () => {
    expect(extractDisplayEmoji("🚀")).toBe("🚀");
    expect(extractDisplayEmoji(" 🧭 ")).toBe("🧭");
    expect(extractDisplayEmoji("collection")).toBeNull();
    expect(extractDisplayEmoji("academic-cap")).toBeNull();
    expect(extractDisplayEmoji("")).toBeNull();
    expect(extractDisplayEmoji(null)).toBeNull();

    const matches = filterEmojiIconGroups("rocket");
    expect(matches.some((g) => g.items.some((i) => i.emoji === "🚀"))).toBe(true);
  });

  it("parses and classifies Outline & local attachment links without matching regular web links", () => {
    expect(parseAttachmentLabel("Quarterly-Report.pdf 245760")).toEqual({
      title: "Quarterly-Report.pdf",
      size: 245760,
    });
    expect(parseAttachmentLabel("Specs.docx")).toEqual({
      title: "Specs.docx",
      size: null,
    });
    expect(formatFileSize(148200)).toBe("145 KB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");

    expect(isAttachmentHref("/api/attachments.redirect?id=abc", "Spec.pdf 1024")).toBe(true);
    expect(isAttachmentHref("_assets/123.pdf", "Spec.pdf")).toBe(true);
    expect(isAttachmentHref("https://files.example.org/handbook.pdf")).toBe(true);
    expect(isAttachmentHref("https://www.getoutline.com", "Outline")).toBe(false);
    expect(isAttachmentHref("/doc/remote-1", "Runbook")).toBe(false);
    expect(isAttachmentHref("todoist://task/td-1", "✓ Ops")).toBe(false);
    expect(isAttachmentHref("_assets/shot.png", "shot.png")).toBe(false);

    expect(classifyAttachmentKind("Release-Checklist.pdf", "/api/attachments.redirect?id=1")).toEqual({
      kind: "pdf",
      badge: "PDF",
      isPdf: true,
    });
    expect(classifyAttachmentKind("Budget.xlsx", "_assets/a.xlsx").badge).toBe("SHEET");
    expect(classifyAttachmentKind("Bundle.zip", "_assets/b.zip").badge).toBe("ZIP");
  });

  it("round-trips file attachment cards in TipTap Markdown without breaking inline links", () => {
    const md = [
      "Visit [Outline](https://www.getoutline.com) for docs.",
      "",
      "[Release-Checklist.pdf 148200](/api/attachments.redirect?id=demo-release-pdf)",
      "",
      "[Architecture.docx](_assets/arch.docx)",
    ].join("\n");

    const editor = new Editor({
      extensions: [StarterKit, Markdown, OutNoteAttachment],
      content: md,
      contentType: "markdown",
    });

    const json = editor.getJSON();
    const attachmentNodes = (json.content ?? []).filter((n) => n.type === "fileAttachment");
    expect(attachmentNodes).toHaveLength(2);
    expect(attachmentNodes[0].attrs).toMatchObject({
      title: "Release-Checklist.pdf",
      href: "/api/attachments.redirect?id=demo-release-pdf",
      size: 148200,
    });
    expect(attachmentNodes[1].attrs).toMatchObject({
      title: "Architecture.docx",
      href: "_assets/arch.docx",
      size: null,
    });

    const out = editor.getMarkdown();
    expect(out).toContain("[Outline](https://www.getoutline.com)");
    expect(out).toContain(
      "[Release-Checklist.pdf 148200](/api/attachments.redirect?id=demo-release-pdf)",
    );
    expect(out).toContain("[Architecture.docx](_assets/arch.docx)");
    editor.destroy();
  });

  it("detects #tag triggers safely (never on Markdown headings) and renames tags across prose", () => {
    expect(detectTagTrigger("# ")).toBeNull();
    expect(detectTagTrigger("## Heading")).toBeNull();
    expect(detectTagTrigger("#123")).toBeNull();
    expect(detectTagTrigger("https://example.org/#ops")).toBeNull();
    expect(detectTagTrigger("Tagged #ops/rel")).toEqual({ query: "ops/rel", charCount: 8 });
    expect(detectTagTrigger("#design")).toEqual({ query: "design", charCount: 7 });

    const renamed = renameTagInMarkdownClient(
      "# ops heading\nNotes #ops #ops/releases #options `#ops`\n[url](https://example.org#ops)",
      "ops",
      "shipping",
    );
    expect(renamed).toContain("# ops heading\n");
    expect(renamed).toContain("Notes #shipping #shipping/releases #options `#ops`");
    expect(renamed).toContain("[url](https://example.org#ops)");
  });

  it("lets users set and remove document emoji icons in EditorPane and displays them in NoteList", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    // Outline notes already display their emoji icons in NoteList
    const noteList = app.getByRole("region", { name: "Notes" });
    expect(within(noteList).getByText("🚀")).toBeTruthy();

    // Add an emoji icon to Welcome to OutNote
    fireEvent.click(app.getByLabelText("Add note icon"));
    const picker = await app.findByRole("dialog", { name: "Note icon" });
    fireEvent.click(within(picker).getByRole("button", { name: "Sparkles" }));

    await waitFor(async () => {
      const updated = await api.getNote("note-welcome");
      expect(updated.icon).toBe("✨");
    });
    expect(app.getByLabelText("Change note icon").textContent).toBe("✨");

    // Remove the emoji icon
    fireEvent.click(app.getByLabelText("Change note icon"));
    const picker2 = await app.findByRole("dialog", { name: "Note icon" });
    fireEvent.click(within(picker2).getByRole("button", { name: /Remove icon/ }));
    await waitFor(async () => {
      const cleared = await api.getNote("note-welcome");
      expect(cleared.icon).toBeNull();
    });
  });

  it("renders PDF attachment cards with collapsible inline PDF preview", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    fireEvent.click(await app.findByText("Deployment Runbook"));
    await app.findByDisplayValue("Deployment Runbook");

    expect(await app.findByText("Release-Checklist.pdf")).toBeTruthy();
    expect(app.getByText(/PDF · 145 KB/)).toBeTruthy();

    // Toggle inline PDF preview
    fireEvent.click(app.getByLabelText("Preview PDF"));
    await waitFor(() => {
      expect(app.getByTitle("PDF preview: Release-Checklist.pdf")).toBeTruthy();
    });

    fireEvent.click(app.getByLabelText("Hide PDF preview"));
    await waitFor(() => {
      expect(app.queryByTitle("PDF preview: Release-Checklist.pdf")).toBeNull();
    });
  });

  it("unifies tags across workspaces with workspace filter pills, rename/merge, and Command Palette search", async () => {
    const tags = await api.listTags(null);
    const designWriting = tags.find((t) => t.tag === "design/writing");
    expect(designWriting?.count).toBe(3);
    expect(designWriting?.workspaceIds).toEqual(["ws-personal", "ws-wiki"]);

    const tree = buildTagTree(tags);
    const designRoot = tree.find((t) => t.fullTag === "design");
    expect(designRoot?.workspaceIds).toEqual(["ws-personal", "ws-wiki"]);

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    // Click unified #design tag in Sidebar -> spans Personal (2) + Team Wiki (1)
    const sidebar = app.getByRole("complementary", { name: "Sidebar" });
    fireEvent.click(within(sidebar).getByRole("button", { name: /^design\s*3$/ }));

    const filterGroup = await app.findByRole("group", { name: "Filter tag by workspace" });
    expect(within(filterGroup).getByRole("button", { name: "All (3)" })).toBeTruthy();
    expect(within(filterGroup).getByRole("button", { name: "Personal (2)" })).toBeTruthy();
    expect(within(filterGroup).getByRole("button", { name: "Team Wiki (1)" })).toBeTruthy();

    // Narrow to Team Wiki -> only Start Here remains in NoteList
    fireEvent.click(within(filterGroup).getByRole("button", { name: "Team Wiki (1)" }));
    const noteList = app.getByRole("region", { name: "Notes" });
    await waitFor(() => {
      expect(within(noteList).getByText("Start Here")).toBeTruthy();
      expect(within(noteList).queryByText("Welcome to OutNote")).toBeNull();
    });

    // Rename #design -> #craft across ALL workspaces from Sidebar
    const renameBtn = sidebar.querySelector<HTMLButtonElement>('button[data-rename-tag="design"]');
    expect(renameBtn).toBeTruthy();
    fireEvent.click(renameBtn!);
    const renameInput = await within(sidebar).findByLabelText("New name for tag #design");
    fireEvent.change(renameInput, { target: { value: "craft" } });
    fireEvent.submit(renameInput.closest("form")!);

    await waitFor(async () => {
      const nextTags = await api.listTags(null);
      expect(nextTags.some((t) => t.tag === "craft/writing" && t.count === 3)).toBe(true);
      expect(nextTags.some((t) => t.tag.startsWith("design"))).toBe(false);
    });

    // Command Palette surfaces unified tags with multi-workspace metadata
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await app.findByRole("dialog", { name: "Command Palette" });
    const paletteInput = within(palette).getByPlaceholderText(/Search across all workspaces/);
    fireEvent.change(paletteInput, { target: { value: "#craft" } });
    expect(await within(palette).findByText("#craft/writing")).toBeTruthy();
    expect(within(palette).getByText("2 workspaces · 3 notes")).toBeTruthy();
  });
});
