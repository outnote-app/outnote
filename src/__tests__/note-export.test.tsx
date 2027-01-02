import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { resetDemoStateForTests, slugifyFilename } from "../lib/api";
import {
  buildNoteExportDocument,
  exportNoteAsPdf,
  sanitizeExportUrl,
} from "../lib/noteExport";
import type { Note, Workspace } from "../lib/types";

const SAMPLE_OUTLINE_WORKSPACE: Workspace = {
  id: "ws-outline-test",
  name: "Team Wiki",
  kind: "outline",
  baseUrl: "https://wiki.example.org",
  localPath: null,
  authMode: "api_token",
  remoteUserName: "Alex",
  remoteUserId: "u-alex",
  lastSyncedAt: "2027-01-02T09:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
};

const RICH_NOTE: Note = {
  id: "note-rich-export",
  workspaceId: SAMPLE_OUTLINE_WORKSPACE.id,
  collectionId: "col-eng",
  parentNoteId: null,
  remoteId: "doc-rich-1",
  remoteUrlId: "architecture-overview-1",
  title: "Architecture Overview",
  icon: "📐",
  contentMd: [
    "# Architecture Overview",
    "",
    "Key ==highlights==, H~2~O, E=mc^2^, and ~~legacy~~ with #engineering/docs and #ff5500 plus [[Deployment Runbook]].",
    "",
    "Budget is between $100k and $200k while inline math $E = mc^2$ renders cleanly.",
    "",
    "$$",
    "\\sum_{i=1}^{n} x_i",
    "$$",
    "",
    "- [ ] Ship PDF export [✓ Release · Today](todoist://task/td-99)",
    "- [x] Verify offline HTML styles",
    "",
    ":::tip",
    "Use **Paper Light** for crisp printable PDFs.",
    ":::",
    "",
    "+++",
    "Rollout Notes",
    "",
    "Double-check backups before migrating.",
    "+++",
    "",
    "```ts",
    "export function greet(name: string): string {",
    "  return `Hello, ${name}`;",
    "}",
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "  A[Markdown] --> B[HTML]",
    "  B --> C[PDF]",
    "```",
    "",
    "| Format | Offline | Vector |",
    "| --- | --- | --- |",
    "| HTML | Yes | Yes |",
    "| PDF | Yes | Yes |",
    "",
    "![System Diagram](_assets/diagram.png \"Core Pipeline =420x\")",
    "",
    "[Quarterly-Report.pdf 245760](/api/attachments.redirect?id=att-pdf-1)",
    "",
    "Reviewed by @[Alex Rivera](mention://11111111-1111-4111-8111-111111111111/user/u-alex) in [Engineering](/collection/c-eng) and [Runbook](/doc/doc-runbook).",
    "",
    "[Safe link](https://example.org/docs) and [Unsafe link](javascript:alert(1))",
  ].join("\n"),
  excerpt: "Key highlights",
  tags: ["engineering/docs"],
  pinned: false,
  isDraft: false,
  remoteRevision: 4,
  remoteUpdatedAt: "2027-01-02T10:00:00Z",
  localDirty: false,
  conflictRemoteMd: null,
  conflictRemoteTitle: null,
  updatedAt: "2027-01-02T10:00:00Z",
  createdAt: "2026-12-20T08:00:00Z",
};

describe("PDF & Styled HTML Export Engine", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.classList.remove("outnote-printing");
    document.getElementById("outnote-print-root")?.remove();
  });

  it("slugifies export filenames for md, html, and pdf cleanly", () => {
    expect(slugifyFilename("Q1 Architecture Overview!")).toBe("q1-architecture-overview.md");
    expect(slugifyFilename("Q1 Architecture Overview!", "html")).toBe("q1-architecture-overview.html");
    expect(slugifyFilename("Q1 Architecture Overview!", "pdf")).toBe("q1-architecture-overview.pdf");
    expect(slugifyFilename("   ", "pdf")).toBe("untitled.pdf");
  });

  it("sanitizes unsafe URL schemes while allowing https, mailto, anchors, and data:image", () => {
    expect(sanitizeExportUrl("https://example.org/guide")).toBe("https://example.org/guide");
    expect(sanitizeExportUrl("mailto:team@example.org")).toBe("mailto:team@example.org");
    expect(sanitizeExportUrl("#section-1")).toBe("#section-1");
    expect(sanitizeExportUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExportUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeExportUrl("data:text/html;base64,PHNjcmlwdD4=")).toBeNull();
    expect(
      sanitizeExportUrl("data:image/png;base64,iVBORw0KGgo=", { allowDataImage: true }),
    ).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(
      sanitizeExportUrl("data:image/png;base64,iVBORw0KGgo=", { allowDataImage: false }),
    ).toBeNull();
  });

  it("renders a complete self-contained Bear editorial HTML document with all rich blocks", async () => {
    const fakeDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const fakeMermaidSvg = '<svg viewBox="0 0 120 40"><text>Flow</text></svg>';

    const built = await buildNoteExportDocument(
      {
        note: RICH_NOTE,
        workspace: SAMPLE_OUTLINE_WORKSPACE,
        collectionName: "Engineering",
        resolveImageSrc: async (raw) => (raw === "_assets/diagram.png" ? fakeDataUrl : raw),
        renderMermaidSvg: async () => fakeMermaidSvg,
      },
      {
        theme: "warm-sepia",
        fontFamily: "serif",
        fontSize: 16,
        lineHeight: 1.7,
        includeHeader: true,
        embedImages: true,
        expandToggles: false,
        pageSize: "a4",
        forPrint: false,
      },
    );

    expect(built.suggestedHtmlName).toBe("architecture-overview.html");
    expect(built.suggestedPdfName).toBe("architecture-overview.pdf");
    expect(built.html).toContain("<!DOCTYPE html>");
    expect(built.html).toContain('data-theme="warm-sepia"');
    expect(built.html).toContain("size: A4 portrait;");

    // Deduplicated H1 header (title appears once in header, not repeated as duplicate body H1)
    expect(built.html).toContain('<h1 class="outnote-export-title">Architecture Overview</h1>');
    expect(built.html).toContain("📐");
    expect(built.html).toContain("Engineering");
    expect((built.bodyHtml.match(/<h1\b/g) ?? []).length).toBe(1);

    // Inline formatting, Bear tags (ignoring hex color #ff5500), wiki links
    expect(built.bodyHtml).toContain("<mark>highlights</mark>");
    expect(built.bodyHtml).toContain("H<sub>2</sub>O");
    expect(built.bodyHtml).toContain("E=mc<sup>2</sup>");
    expect(built.bodyHtml).toContain("<s>legacy</s>");
    expect(built.bodyHtml).toContain('<span class="outnote-inline-tag">#engineering/docs</span>');
    expect(built.bodyHtml).not.toContain('outnote-inline-tag">#ff5500');
    expect(built.bodyHtml).toContain('<span class="outnote-wiki-link">[[Deployment Runbook]]</span>');

    // Currency stays prose while LaTeX renders via MathML for offline HTML
    expect(built.bodyHtml).toContain("$100k and $200k");
    expect(built.bodyHtml).toContain('<span class="outnote-math-inline">');
    expect(built.bodyHtml).toContain("<math");
    expect(built.bodyHtml).toContain('<div class="outnote-math-block">');

    // SVG checklists + Todoist pill
    expect(built.bodyHtml).toContain('data-checked="false"');
    expect(built.bodyHtml).toContain('data-checked="true"');
    expect(built.bodyHtml).toContain("outnote-task-svg-checked");
    expect(built.bodyHtml).toContain('<span class="outnote-todoist-pill">✓ Release · Today</span>');

    // Callout + collapsible details (closed in interactive HTML when expandToggles=false)
    expect(built.bodyHtml).toContain('<div class="outnote-callout" data-callout-tone="tip">');
    expect(built.bodyHtml).toContain('<details class="outnote-details"><summary>Rollout Notes</summary>');

    // Syntax-highlighted code block + inline Mermaid SVG
    expect(built.bodyHtml).toContain("hljs-keyword");
    expect(built.bodyHtml).toContain('<figure class="outnote-mermaid-card">');
    expect(built.bodyHtml).toContain(fakeMermaidSvg);

    // Semantic table with <thead> and <tbody>
    expect(built.bodyHtml).toContain("<thead><tr><th><p>Format</p></th>");
    expect(built.bodyHtml).toContain("<tbody><tr><td><p>HTML</p></td>");

    // Embedded image with preserved Outline width and caption
    expect(built.bodyHtml).toContain('style="width: 420px; max-width: 100%;"');
    expect(built.bodyHtml).toContain(`src="${fakeDataUrl}"`);
    expect(built.bodyHtml).toContain('<figcaption class="outnote-image-caption">Core Pipeline</figcaption>');

    // PDF attachment card resolved cleanly against Outline baseUrl
    expect(built.bodyHtml).toContain('data-kind="pdf">PDF</span>');
    expect(built.bodyHtml).toContain("Quarterly-Report.pdf");
    expect(built.bodyHtml).toContain("240 KB");
    expect(built.bodyHtml).toContain("https://wiki.example.org/api/attachments.redirect?id=att-pdf-1");

    // Outline mentions (user, collection, document)
    expect(built.bodyHtml).toContain('data-mention-type="user">@Alex Rivera</span>');
    expect(built.bodyHtml).toContain('href="https://wiki.example.org/collection/c-eng"');
    expect(built.bodyHtml).toContain('href="https://wiki.example.org/doc/doc-runbook"');

    // XSS / javascript: URL stripped cleanly while preserving safe link
    expect(built.bodyHtml).toContain('href="https://example.org/docs"');
    expect(built.bodyHtml).not.toContain("javascript:");
  });

  it("expands toggles and renders print-ready HTML/MathML when built for PDF print", async () => {
    const built = await buildNoteExportDocument(
      {
        note: RICH_NOTE,
        workspace: SAMPLE_OUTLINE_WORKSPACE,
        renderMermaidSvg: async () => null, // verify graceful fallback to code block
      },
      {
        theme: "paper-light",
        fontFamily: "sans",
        expandToggles: true,
        forPrint: true,
        pageSize: "letter",
      },
    );

    expect(built.bodyHtml).toContain('<details class="outnote-details" open>');
    expect(built.bodyHtml).toContain("katex-html");
    // Mermaid fell back gracefully to a styled code block
    expect(built.bodyHtml).toContain("language-mermaid");
    expect(built.css).toContain("size: letter portrait;");
  });

  it("mounts the print surface, sets PDF filename title, calls window.print(), and cleans up on afterprint", async () => {
    const prevTitle = document.title;
    let sawPrintRootDuringPrint = false;
    let sawPrintingClassDuringPrint = false;
    let titleDuringPrint = "";

    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      sawPrintRootDuringPrint = Boolean(document.getElementById("outnote-print-root"));
      sawPrintingClassDuringPrint = document.body.classList.contains("outnote-printing");
      titleDuringPrint = document.title;
      window.dispatchEvent(new Event("afterprint"));
    });

    const outcome = await exportNoteAsPdf(
      {
        note: RICH_NOTE,
        workspace: SAMPLE_OUTLINE_WORKSPACE,
        resolveImageSrc: async (src) => src,
        renderMermaidSvg: async () => null,
      },
      {
        theme: "paper-light",
        fontFamily: "sans",
        pageSize: "letter",
      },
    );

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(sawPrintRootDuringPrint).toBe(true);
    expect(sawPrintingClassDuringPrint).toBe(true);
    expect(titleDuringPrint).toBe("architecture-overview");
    expect(outcome).toEqual({ filename: "architecture-overview.pdf", mode: "print" });

    // Cleaned up immediately on afterprint
    expect(document.getElementById("outnote-print-root")).toBeNull();
    expect(document.body.classList.contains("outnote-printing")).toBe(false);
    expect(document.title).toBe(prevTitle);
  });

  it("exposes PDF, Styled HTML, and Markdown export in Header popover, ContextMenu, Command Palette, and ExportModal", async () => {
    const createObjectUrlMock = vi.fn(() => "blob:outnote-test-export");
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectUrlMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectUrlMock,
      configurable: true,
      writable: true,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      window.dispatchEvent(new Event("afterprint"));
    });

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    // 1. Header `…` popover -> Export… expands inline
    fireEvent.click(app.getByLabelText("Note Info and Actions"));
    fireEvent.click(app.getByRole("button", { name: /Export…/ }));
    expect(app.getByRole("button", { name: "PDF (.pdf)" })).toBeTruthy();
    expect(app.getByRole("button", { name: "Styled HTML (.html)" })).toBeTruthy();
    expect(app.getByRole("button", { name: "Markdown (.md)" })).toBeTruthy();
    expect(app.getByRole("button", { name: /Export options/ })).toBeTruthy();

    // Open Export Modal via Header popover
    fireEvent.click(app.getByRole("button", { name: /Export options/ }));
    const dialog = await app.findByRole("dialog", { name: "Export Note" });
    expect(within(dialog).getByText("Welcome to OutNote")).toBeTruthy();

    // Switch to Styled HTML and export -> triggers clean HTML download + toast
    fireEvent.click(within(dialog).getByRole("button", { name: "Styled HTML" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Export HTML…" }));

    await waitFor(() => {
      expect(app.queryByRole("dialog", { name: "Export Note" })).toBeNull();
    });
    expect(createObjectUrlMock).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(await app.findByText(/Exported welcome-to-outnote\.html/)).toBeTruthy();

    // 2. Ctrl+Shift+E opens Export Note dialog again
    fireEvent.keyDown(window, { key: "E", ctrlKey: true, shiftKey: true });
    const dialog2 = await app.findByRole("dialog", { name: "Export Note" });
    fireEvent.click(within(dialog2).getByRole("button", { name: "A4" }));
    fireEvent.click(within(dialog2).getByRole("button", { name: /Save \/ Print PDF/ }));

    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledTimes(1);
    });

    // 3. Note Card right-click ContextMenu -> Export… submenu
    const card = await app.findByRole("button", { name: /Quiet Writing Principles/ });
    fireEvent.contextMenu(card, { clientX: 260, clientY: 240 });
    const ctxMenu = await app.findByRole("menu", { name: "Context menu" });
    fireEvent.click(within(ctxMenu).getByRole("menuitem", { name: /Export…/ }));
    const exportSub = await app.findByRole("menu", { name: "Export…" });
    expect(within(exportSub).getByRole("menuitem", { name: "PDF (.pdf)" })).toBeTruthy();
    expect(within(exportSub).getByRole("menuitem", { name: "Styled HTML (.html)" })).toBeTruthy();
    expect(within(exportSub).getByRole("menuitem", { name: "Markdown (.md)" })).toBeTruthy();
    expect(within(exportSub).getByRole("menuitem", { name: "Export Options…" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    // 4. Command Palette lists export & print actions
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await app.findByRole("dialog", { name: "Command Palette" });
    expect(within(palette).getByText("Export Note…")).toBeTruthy();
    expect(within(palette).getByText("Export as PDF")).toBeTruthy();
    expect(within(palette).getByText("Export as Styled HTML")).toBeTruthy();
    expect(within(palette).getByText("Print / Save as PDF")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    // 5. Ctrl+P triggers clean print/PDF
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledTimes(2);
    });
  });
});
