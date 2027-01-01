import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { api, resetDemoStateForTests } from "../lib/api";
import {
  cleanImageAlt,
  clearAttachmentCache,
  getCachedAttachmentSrc,
  inferMimeType,
  isImageFile,
} from "../lib/attachments";
import {
  clampImageWidth,
  computePresetWidth,
  detectActiveWidthPreset,
  formatImageWidthBadge,
  OutNoteImage,
  parseImageTitleMeta,
  serializeImageTitleMeta,
} from "../lib/imageExtension";
import App from "../App";

const TINY_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120,
  156, 99, 248, 255, 255, 255, 127, 0, 9, 251, 3, 253, 167, 179, 171, 87, 0, 0,
  0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9p7OrVwAAAABJRU5ErkJggg==";

function makePngFile(name = "diagram.png", type = "image/png"): File {
  return new File([TINY_PNG_BYTES], name, { type });
}

describe("Image drag-and-drop, paste preview polish & inline image width controls", () => {
  beforeEach(() => {
    resetDemoStateForTests();
    clearAttachmentCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses and serializes Outline-compatible Markdown image width and metadata losslessly", () => {
    expect(parseImageTitleMeta(" =480x")).toEqual({
      title: null,
      width: 480,
      height: null,
      layoutClass: null,
      source: null,
    });
    expect(parseImageTitleMeta("Architecture =520x310")).toEqual({
      title: "Architecture",
      width: 520,
      height: 310,
      layoutClass: null,
      source: null,
    });
    expect(parseImageTitleMeta("source=diagrams.net full-width =640x")).toEqual({
      title: null,
      width: 640,
      height: null,
      layoutClass: "full-width",
      source: "diagrams.net",
    });
    expect(parseImageTitleMeta("=320x")).toEqual({
      title: null,
      width: 320,
      height: null,
      layoutClass: null,
      source: null,
    });
    expect(parseImageTitleMeta(null)).toEqual({
      title: null,
      width: null,
      height: null,
      layoutClass: null,
      source: null,
    });

    expect(serializeImageTitleMeta({ width: 480 })).toBe(" =480x");
    expect(serializeImageTitleMeta({ title: "Diagram", width: 420 })).toBe("Diagram =420x");
    expect(
      serializeImageTitleMeta({ source: "diagrams.net", layoutClass: "full-width", width: 640 }),
    ).toBe("source=diagrams.net full-width =640x");
    expect(serializeImageTitleMeta({ width: null, title: null })).toBeNull();
  });

  it("computes clamped widths, presets, active preset detection, and attachment helpers", () => {
    expect(clampImageWidth(50, 720)).toBe(120);
    expect(clampImageWidth(999, 720)).toBe(720);
    expect(computePresetWidth("sm", 800)).toBe(200);
    expect(computePresetWidth("md", 800)).toBe(400);
    expect(computePresetWidth("lg", 800)).toBe(600);
    expect(computePresetWidth("full", 800)).toBeNull();
    expect(computePresetWidth("md", 0)).toBe(360);

    expect(detectActiveWidthPreset(null, 800)).toBe("full");
    expect(detectActiveWidthPreset(400, 800)).toBe("md");
    expect(detectActiveWidthPreset(410, 800)).toBe("md");
    expect(detectActiveWidthPreset(312, 800)).toBe("custom");
    expect(formatImageWidthBadge(360, 720)).toBe("360px · 50%");

    expect(isImageFile({ name: "photo.webp", type: "" })).toBe(true);
    expect(isImageFile({ name: "spec.pdf", type: "application/pdf" })).toBe(false);
    expect(inferMimeType({ name: "shot.JPG", type: "" })).toBe("image/jpeg");
    expect(cleanImageAlt("image.png")).toBe("");
    expect(cleanImageAlt("Architecture-Overview.png")).toBe("Architecture-Overview");
  });

  it("round-trips inline image widths in TipTap Markdown and omits transient uploading nodes", () => {
    const md = [
      "Intro paragraph.",
      "",
      '![Architecture](_assets/arch.png " =420x")',
      "",
      '![Flow](https://example.org/flow.png "System overview =560x")',
      "",
      "![Plain](_assets/plain.png)",
    ].join("\n");

    const editor = new Editor({
      extensions: [StarterKit, Markdown, OutNoteImage],
      content: md,
      contentType: "markdown",
    });

    const images = (editor.getJSON().content ?? []).filter((n) => n.type === "image");
    expect(images).toHaveLength(3);
    expect(images[0].attrs).toMatchObject({
      src: "_assets/arch.png",
      alt: "Architecture",
      width: 420,
      title: null,
    });
    expect(images[1].attrs).toMatchObject({
      src: "https://example.org/flow.png",
      alt: "Flow",
      title: "System overview",
      width: 560,
    });
    expect(images[2].attrs).toMatchObject({
      src: "_assets/plain.png",
      alt: "Plain",
      width: null,
      title: null,
    });

    const serialized = editor.getMarkdown();
    expect(serialized).toContain('![Architecture](_assets/arch.png " =420x")');
    expect(serialized).toContain('![Flow](https://example.org/flow.png "System overview =560x")');
    expect(serialized).toContain("![Plain](_assets/plain.png)");

    // Transient optimistic upload placeholder must never leak blob URLs into Markdown
    editor.commands.insertContent({
      type: "image",
      attrs: {
        src: "blob:https://local/temp-1",
        previewSrc: "blob:https://local/temp-1",
        uploadId: "up-1",
        uploading: true,
      },
    });
    expect(editor.getMarkdown()).not.toContain("blob:");
    editor.destroy();
  });

  it("shows a calm drop overlay on external file drag and uploads dropped images with optimistic preview", async () => {
    let resolveUpload!: (url: string) => void;
    const uploadSpy = vi.spyOn(api, "uploadImage").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveUpload = resolve;
        }),
    );

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const main = app.container.querySelector("main")!;
    expect(main).toBeTruthy();

    // Dragging an external image file over the editor shows the quiet drop indicator
    fireEvent.dragEnter(main, {
      dataTransfer: { types: ["Files"], files: [] },
    });
    expect(await app.findByText("Drop image or file to insert")).toBeTruthy();

    // Dropping the file clears the overlay and immediately renders an optimistic Uploading preview
    const file = makePngFile("Architecture-Diagram.png");
    fireEvent.drop(main, {
      dataTransfer: {
        types: ["Files"],
        files: [file],
      },
    });

    await waitFor(() => {
      expect(app.queryByText("Drop image or file to insert")).toBeNull();
    });
    expect(await app.findByText("Uploading…")).toBeTruthy();

    // While upload is in flight, no blob URL leaks into persisted note Markdown
    const duringNote = await api.getNote("note-welcome");
    expect(duringNote.contentMd).not.toContain("blob:");

    // Complete upload -> optimistic veil disappears, persisted asset URL is saved & cached
    resolveUpload("_assets/uploaded-arch.png");

    await waitFor(() => {
      expect(app.queryByText("Uploading…")).toBeNull();
    });
    expect(uploadSpy).toHaveBeenCalledWith(
      "ws-personal",
      "note-welcome",
      "Architecture-Diagram.png",
      "image/png",
      expect.any(String),
    );
    await waitFor(async () => {
      const saved = await api.getNote("note-welcome");
      expect(saved.contentMd).toContain("![Architecture-Diagram](_assets/uploaded-arch.png)");
    });
    expect(getCachedAttachmentSrc("ws-personal", "_assets/uploaded-arch.png")).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it("ignores internal note drags for the external file drop overlay", async () => {
    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");
    const main = app.container.querySelector("main")!;

    fireEvent.dragEnter(main, {
      dataTransfer: {
        types: ["application/x-outnote-note", "Files"],
        files: [],
      },
    });
    expect(app.queryByText("Drop image or file to insert")).toBeNull();
  });

  it("supports inline width preset controls, drag-to-resize handles, lightbox preview, and image context menu", async () => {
    const welcome = await api.getNote("note-welcome");
    await api.updateNote(
      welcome.id,
      welcome.title,
      `Intro text.\n\n![System Diagram](${TINY_PNG_DATA_URL})\n`,
    );

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const img = (await app.findByAltText("System Diagram")) as HTMLImageElement;
    const figure = img.closest("figure")!;

    // Width controls are hidden at rest (calm Bear minimalist canvas)
    expect(app.queryByRole("toolbar", { name: "Image width controls" })).toBeNull();

    // Clicking the image selects it and reveals the quiet inline width preset pill
    fireEvent.click(figure);
    const toolbar = await app.findByRole("toolbar", { name: "Image width controls" });
    expect(within(toolbar).getByRole("button", { name: "Medium width (50%)" })).toBeTruthy();

    // Click Medium (50%) -> sets explicit width and persists Outline-compatible Markdown
    fireEvent.click(within(toolbar).getByRole("button", { name: "Medium width (50%)" }));
    await waitFor(async () => {
      const updated = await api.getNote("note-welcome");
      expect(updated.contentMd).toContain(`![System Diagram](${TINY_PNG_DATA_URL} " =360x")`);
    });
    expect(figure.style.width).toBe("360px");

    // Drag right resize handle +80px -> updates width to 440px and persists
    const rightHandle = app.getByLabelText("Resize image from right edge");
    fireEvent.mouseDown(rightHandle, { clientX: 400 });
    fireEvent.mouseMove(window, { clientX: 480 });
    expect(await app.findByText("440px")).toBeTruthy();
    fireEvent.mouseUp(window, { clientX: 480 });

    await waitFor(async () => {
      const updated = await api.getNote("note-welcome");
      expect(updated.contentMd).toContain(`![System Diagram](${TINY_PNG_DATA_URL} " =440x")`);
    });

    // Click Preview button -> opens calm full-screen lightbox, closes on Escape
    const freshToolbar = await app.findByRole("toolbar", { name: "Image width controls" });
    fireEvent.click(within(freshToolbar).getByRole("button", { name: "Preview image" }));
    const dialog = await app.findByRole("dialog", { name: /Image preview: System Diagram/ });
    expect(dialog).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(app.queryByRole("dialog", { name: /Image preview:/ })).toBeNull();
    });

    // Right-click on the image opens Bear context menu with width presets & Delete Image
    fireEvent.contextMenu(img, { clientX: 220, clientY: 220 });
    const ctxMenu = await app.findByRole("menu", { name: "Context menu" });
    expect(within(ctxMenu).getByText("Preview Image")).toBeTruthy();
    expect(within(ctxMenu).getByText("Edit Alt Text…")).toBeTruthy();
    expect(within(ctxMenu).getByText("Delete Image")).toBeTruthy();

    // Select Full width from context menu strip -> clears explicit width cleanly
    fireEvent.click(within(ctxMenu).getByTitle("Full width (100%)"));
    await waitFor(async () => {
      const updated = await api.getNote("note-welcome");
      expect(updated.contentMd).toContain(`![System Diagram](${TINY_PNG_DATA_URL})`);
      expect(updated.contentMd).not.toContain(" =440x");
    });
  });

  it("removes optimistic preview and notifies clearly if image upload fails", async () => {
    vi.spyOn(api, "uploadImage").mockRejectedValue(new Error("Server rejected attachment"));

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const main = app.container.querySelector("main")!;
    fireEvent.drop(main, {
      dataTransfer: {
        types: ["Files"],
        files: [makePngFile("broken.png")],
      },
    });

    expect(await app.findByText("Server rejected attachment")).toBeTruthy();
    await waitFor(() => {
      expect(app.queryByText("Uploading…")).toBeNull();
      expect(app.queryByAltText("broken")).toBeNull();
    });
  });

  it("uploads pasted clipboard images with instant optimistic preview and clean alt text", async () => {
    let resolvePasteUpload!: (url: string) => void;
    const uploadSpy = vi.spyOn(api, "uploadImage").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvePasteUpload = resolve;
        }),
    );

    const app = render(<App />);
    await app.findByDisplayValue("Welcome to OutNote");

    const editorEl = app.container.querySelector(".outnote-editor")!;
    const file = makePngFile("image.png");
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as Event & {
      clipboardData: {
        items: Array<{ kind: string; type: string; getAsFile: () => File }>;
        files: File[];
        getData: () => string;
      };
    };
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
        files: [file],
        getData: () => "",
      },
    });
    editorEl.dispatchEvent(pasteEvent);

    expect(await app.findByText("Uploading…")).toBeTruthy();

    resolvePasteUpload("_assets/pasted-shot.png");

    await waitFor(() => {
      expect(app.queryByText("Uploading…")).toBeNull();
    });
    expect(uploadSpy).toHaveBeenCalledWith(
      "ws-personal",
      "note-welcome",
      "image.png",
      "image/png",
      expect.any(String),
    );
    await waitFor(async () => {
      const saved = await api.getNote("note-welcome");
      expect(saved.contentMd).toContain("![](_assets/pasted-shot.png)");
    });
  });
});
