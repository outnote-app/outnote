import React, { useEffect, useRef, useState } from "react";
import Image from "@tiptap/extension-image";
import { mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { ImageOff, Loader2, Maximize2, RotateCcw } from "lucide-react";
import {
  clearAttachmentCache,
  getCachedAttachmentSrc,
  resolveAttachmentSrc,
} from "./attachments";

export const MIN_IMAGE_WIDTH = 120;
export const MAX_IMAGE_WIDTH = 1400;

export type ImageWidthPresetId = "sm" | "md" | "lg" | "full";

export interface ImageWidthPreset {
  id: ImageWidthPresetId;
  label: string;
  title: string;
  ratio: number | null;
  fallbackPx: number | null;
}

export const IMAGE_WIDTH_PRESETS: readonly ImageWidthPreset[] = [
  { id: "sm", label: "S", title: "Small width (25%)", ratio: 0.25, fallbackPx: 200 },
  { id: "md", label: "M", title: "Medium width (50%)", ratio: 0.5, fallbackPx: 360 },
  { id: "lg", label: "L", title: "Large width (75%)", ratio: 0.75, fallbackPx: 540 },
  { id: "full", label: "Full", title: "Full width (100%)", ratio: null, fallbackPx: null },
] as const;

export interface ImageLightboxState {
  src: string;
  rawSrc: string;
  alt: string;
  title: string | null;
}

export interface OutNoteImageOptions {
  inline: boolean;
  allowBase64: boolean;
  HTMLAttributes: Record<string, unknown>;
  resize: false;
  getWorkspaceId: () => string | null;
  getWorkspaceKind: () => "local_folder" | "outline" | null;
  onPreviewImage?: (info: ImageLightboxState) => void;
  onOpenImage?: (src: string, alt: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

export interface ParsedImageTitleMeta {
  title: string | null;
  width: number | null;
  height: number | null;
  layoutClass: string | null;
  source: string | null;
}

const SOURCE_TOKEN_RE = /^\s*source=(\S+)\s*/;
const IMAGE_SIZE_RE = /(?:^|\s)=(\d+)?x(\d+)?$/;
const LAYOUT_CLASSES = ["right-50", "left-50", "full-width"] as const;

function parsePositiveDimension(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 20 || n > 6000) return null;
  return n;
}

/**
 * Parses Outline-compatible Markdown image title payloads such as:
 * - `" =480x"` -> `{ width: 480 }`
 * - `"Architecture =480x320"` -> `{ title: "Architecture", width: 480, height: 320 }`
 * - `"full-width"` -> `{ layoutClass: "full-width" }`
 * - `"source=diagrams.net =520x"` -> `{ source: "diagrams.net", width: 520 }`
 */
export function parseImageTitleMeta(rawTitle?: string | null): ParsedImageTitleMeta {
  const result: ParsedImageTitleMeta = {
    title: null,
    width: null,
    height: null,
    layoutClass: null,
    source: null,
  };
  if (!rawTitle) return result;

  let remaining = rawTitle;

  const sourceMatch = SOURCE_TOKEN_RE.exec(remaining);
  if (sourceMatch) {
    result.source = sourceMatch[1];
    remaining = remaining.slice(sourceMatch[0].length);
  }

  for (const cls of LAYOUT_CLASSES) {
    const tokenRe = new RegExp(`(?:^|\\s)${cls}(?=\\s|$)`);
    if (tokenRe.test(remaining)) {
      result.layoutClass = cls;
      remaining = remaining.replace(tokenRe, " ");
      break;
    }
  }

  const sizeMatch = IMAGE_SIZE_RE.exec(remaining);
  if (sizeMatch && (sizeMatch[1] || sizeMatch[2])) {
    result.width = parsePositiveDimension(sizeMatch[1]);
    result.height = parsePositiveDimension(sizeMatch[2]);
    remaining = remaining.slice(0, sizeMatch.index);
  }

  const cleaned = remaining.trim();
  result.title = cleaned.length > 0 ? cleaned : null;
  return result;
}

/**
 * Serializes image metadata back into Outline's canonical CommonMark title syntax:
 * `![alt](src " =480x")` or `![alt](src "Caption =480x")`.
 */
export function serializeImageTitleMeta(meta: Partial<ParsedImageTitleMeta>): string | null {
  const titleParts: string[] = [];
  if (meta.source && meta.source.trim()) {
    titleParts.push(`source=${meta.source.trim()}`);
  }
  if (meta.layoutClass && meta.layoutClass.trim()) {
    titleParts.push(meta.layoutClass.trim());
  } else if (meta.title && meta.title.trim()) {
    titleParts.push(meta.title.trim());
  }

  const w =
    typeof meta.width === "number" && Number.isFinite(meta.width) && meta.width > 0
      ? Math.round(meta.width)
      : null;
  const h =
    typeof meta.height === "number" && Number.isFinite(meta.height) && meta.height > 0
      ? Math.round(meta.height)
      : null;

  const size = w || h ? ` =${w ?? ""}x${h ?? ""}` : "";
  if (titleParts.length === 0 && !size) return null;
  return `${titleParts.join(" ")}${size}`;
}

export function clampImageWidth(width: number, containerWidth?: number | null): number {
  const max =
    containerWidth && Number.isFinite(containerWidth) && containerWidth >= 160
      ? Math.min(MAX_IMAGE_WIDTH, Math.round(containerWidth))
      : MAX_IMAGE_WIDTH;
  return Math.max(MIN_IMAGE_WIDTH, Math.min(max, Math.round(width)));
}

export function computePresetWidth(
  presetId: ImageWidthPresetId,
  containerWidth?: number | null,
): number | null {
  const preset = IMAGE_WIDTH_PRESETS.find((p) => p.id === presetId);
  if (!preset || preset.ratio === null) return null;
  if (containerWidth && Number.isFinite(containerWidth) && containerWidth >= 240) {
    return clampImageWidth(containerWidth * preset.ratio, containerWidth);
  }
  return preset.fallbackPx;
}

export function detectActiveWidthPreset(
  width: number | null | undefined,
  containerWidth?: number | null,
): ImageWidthPresetId | "custom" {
  if (width === null || width === undefined || !Number.isFinite(width) || width <= 0) {
    return "full";
  }
  for (const preset of IMAGE_WIDTH_PRESETS) {
    if (preset.ratio === null) continue;
    const target = computePresetWidth(preset.id, containerWidth);
    if (target !== null && Math.abs(width - target) <= 22) {
      return preset.id;
    }
  }
  return "custom";
}

export function formatImageWidthBadge(
  width: number,
  containerWidth?: number | null,
): string {
  const px = Math.round(width);
  if (containerWidth && containerWidth >= 160) {
    const pct = Math.min(100, Math.max(10, Math.round((px / containerWidth) * 100)));
    return `${px}px · ${pct}%`;
  }
  return `${px}px`;
}

function parseHtmlDimension(el: HTMLElement, attr: "width" | "height"): number | null {
  const direct = el.getAttribute(attr);
  if (direct) {
    const n = Number.parseInt(direct, 10);
    if (Number.isFinite(n) && n >= 20 && n <= 6000) return n;
  }
  const styleVal = el.style?.[attr];
  if (styleVal && styleVal.endsWith("px")) {
    const n = Number.parseInt(styleVal, 10);
    if (Number.isFinite(n) && n >= 20 && n <= 6000) return n;
  }
  return null;
}

const OutNoteImageView: React.FC<ReactNodeViewProps> = ({
  node,
  selected,
  updateAttributes,
  getPos,
  editor,
  extension,
}) => {
  const options = extension.options as OutNoteImageOptions;
  const rawSrc = String(node.attrs.src || "");
  const previewSrc =
    typeof node.attrs.previewSrc === "string" && node.attrs.previewSrc
      ? node.attrs.previewSrc
      : null;
  const uploading = Boolean(node.attrs.uploading);
  const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
  const title = typeof node.attrs.title === "string" && node.attrs.title ? node.attrs.title : null;
  const storedWidth =
    typeof node.attrs.width === "number" && Number.isFinite(node.attrs.width) && node.attrs.width > 0
      ? Math.round(node.attrs.width)
      : null;

  const blockRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const wsId = options.getWorkspaceId();
  const wsKind = options.getWorkspaceKind();

  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    if (uploading && previewSrc) return previewSrc;
    if (!rawSrc || rawSrc.startsWith("data:") || rawSrc.startsWith("blob:")) return rawSrc;
    if (wsId) {
      const cached = getCachedAttachmentSrc(wsId, rawSrc);
      if (cached) return cached;
    }
    if ((rawSrc.startsWith("https://") || rawSrc.startsWith("http://")) && wsKind === "local_folder") {
      return rawSrc;
    }
    return rawSrc.startsWith("http://") || rawSrc.startsWith("https://") ? rawSrc : "";
  });
  const [resolving, setResolving] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<boolean>(false);
  const [retryTick, setRetryTick] = useState<number>(0);

  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [editorFocused, setEditorFocused] = useState<boolean>(() => editor.isFocused);

  const effectiveWidth = draftWidth ?? storedWidth;
  const isActivelySelected = selected && editorFocused;

  useEffect(() => {
    setEditorFocused(editor.isFocused);
    const onFocus = () => setEditorFocused(true);
    const onBlur = () => setEditorFocused(false);
    editor.on("focus", onFocus);
    editor.on("blur", onBlur);
    return () => {
      editor.off("focus", onFocus);
      editor.off("blur", onBlur);
    };
  }, [editor]);

  const measureContainerWidth = (): number => {
    const el = blockRef.current;
    if (!el) return 0;
    if (el.closest("td, th")) {
      const pm = el.closest(".ProseMirror") as HTMLElement | null;
      if (pm && pm.clientWidth > 0) return pm.clientWidth;
    }
    return el.clientWidth;
  };

  useEffect(() => {
    const el = blockRef.current;
    if (!el) return;
    const measure = () => {
      const w = measureContainerWidth();
      if (w > 0) setContainerWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);

    if (uploading && previewSrc) {
      setResolvedSrc(previewSrc);
      setResolving(false);
      return;
    }

    if (!rawSrc) {
      setResolvedSrc("");
      setResolving(false);
      return;
    }

    if (rawSrc.startsWith("data:") || rawSrc.startsWith("blob:")) {
      setResolvedSrc(rawSrc);
      setResolving(false);
      return;
    }

    if (!wsId || ((rawSrc.startsWith("https://") || rawSrc.startsWith("http://")) && wsKind === "local_folder")) {
      setResolvedSrc(rawSrc);
      setResolving(false);
      return;
    }

    const cached = getCachedAttachmentSrc(wsId, rawSrc);
    if (cached) {
      setResolvedSrc(cached);
      setResolving(false);
      return;
    }

    setResolving(true);
    void resolveAttachmentSrc(wsId, rawSrc)
      .then((next) => {
        if (cancelled) return;
        setResolvedSrc(next || rawSrc);
        setResolving(false);
      })
      .catch(() => {
        if (cancelled) return;
        setResolvedSrc(rawSrc);
        setResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [rawSrc, previewSrc, uploading, retryTick, wsId, wsKind]);

  const selectThisNode = () => {
    if (typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos === "number") {
      editor.chain().focus().setNodeSelection(pos).run();
    }
  };

  const applyPreset = (presetId: ImageWidthPresetId) => {
    const measuredContainer = measureContainerWidth() || containerWidth || null;
    const nextWidth = computePresetWidth(presetId, measuredContainer);
    updateAttributes({ width: nextWidth, height: null });
  };

  const handleResizeStart = (side: "left" | "right") => (e: React.MouseEvent) => {
    if (uploading) return;
    e.preventDefault();
    e.stopPropagation();
    selectThisNode();

    const measuredContainer = measureContainerWidth() || containerWidth || 720;
    const measuredImg =
      imgRef.current?.getBoundingClientRect().width ||
      imgRef.current?.clientWidth ||
      storedWidth ||
      Math.min(measuredContainer, 480);
    const startX = e.clientX;
    const startWidth = measuredImg > 0 ? measuredImg : 480;
    let latestWidth = startWidth;
    let moved = false;

    setIsResizing(true);
    setDraftWidth(Math.round(startWidth));

    const onMove = (ev: MouseEvent) => {
      const dx = side === "right" ? ev.clientX - startX : startX - ev.clientX;
      if (Math.abs(dx) >= 3) moved = true;
      latestWidth = clampImageWidth(startWidth + dx, measuredContainer);
      setDraftWidth(latestWidth);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setIsResizing(false);
      setDraftWidth(null);
      if (moved) {
        updateAttributes({ width: latestWidth, height: null });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleOpenPreview = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (uploading || !resolvedSrc || loadError) return;
    options.onPreviewImage?.({
      src: resolvedSrc,
      rawSrc,
      alt: alt || title || "Image",
      title,
    });
  };

  const handleRetry = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const wsId = options.getWorkspaceId();
    if (wsId) clearAttachmentCache(wsId);
    setLoadError(false);
    setRetryTick((t) => t + 1);
  };

  const activePreset = detectActiveWidthPreset(effectiveWidth, containerWidth);
  const posValue = typeof getPos === "function" ? getPos() : undefined;

  return (
    <NodeViewWrapper
      ref={blockRef}
      className="outnote-image-block"
      data-selected={isActivelySelected ? "true" : "false"}
      data-uploading={uploading ? "true" : "false"}
      data-resizing={isResizing ? "true" : "false"}
      data-image-pos={typeof posValue === "number" ? String(posValue) : undefined}
      contentEditable={false}
    >
      <figure
        className="outnote-image-frame"
        style={{
          width: effectiveWidth ? `${effectiveWidth}px` : undefined,
          maxWidth: "100%",
        }}
        onClick={(e) => {
          e.stopPropagation();
          selectThisNode();
        }}
        onDoubleClick={handleOpenPreview}
      >
        {loadError ? (
          <div className="outnote-image-error" role="status">
            <ImageOff size={18} strokeWidth={1.7} />
            <span className="truncate text-[12.5px] font-medium">
              {alt || "Image could not be loaded"}
            </span>
            <button
              type="button"
              onClick={handleRetry}
              className="outnote-image-retry-btn"
            >
              <RotateCcw size={12} />
              <span>Retry</span>
            </button>
          </div>
        ) : resolvedSrc ? (
          <img
            ref={imgRef}
            src={resolvedSrc}
            alt={alt}
            title={title ?? undefined}
            draggable={false}
            data-outnote-src={rawSrc}
            onError={() => {
              if (!uploading) setLoadError(true);
            }}
            className="outnote-image-el"
          />
        ) : (
          <div
            className="outnote-image-skeleton"
            aria-label={resolving ? "Loading image" : "Image placeholder"}
          >
            <Loader2 size={16} className="animate-spin opacity-55" />
          </div>
        )}

        {/* Calm upload preview veil (only while optimistic upload is in flight) */}
        {uploading && (
          <div className="outnote-image-upload-veil" role="status" aria-live="polite">
            <span className="outnote-image-upload-pill">
              <Loader2 size={11.5} className="animate-spin" />
              <span>Uploading…</span>
            </span>
          </div>
        )}

        {/* Quiet edge resize handles (invisible at rest; visible on hover/select/drag) */}
        {!uploading && !loadError && (
          <>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Resize image from left edge"
              title="Drag to resize · Double-click for full width"
              className="outnote-image-handle outnote-image-handle-left"
              onMouseDown={handleResizeStart("left")}
              onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                updateAttributes({ width: null, height: null });
              }}
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label="Resize image from right edge"
              title="Drag to resize · Double-click for full width"
              className="outnote-image-handle outnote-image-handle-right"
              onMouseDown={handleResizeStart("right")}
              onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                updateAttributes({ width: null, height: null });
              }}
            />
          </>
        )}

        {/* Quiet hover-only preview trigger when image is not selected */}
        {!isActivelySelected && !uploading && !loadError && resolvedSrc && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Preview image"
            title="Preview image"
            className="outnote-image-hover-preview"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleOpenPreview}
          >
            <Maximize2 size={12.5} strokeWidth={1.9} />
          </button>
        )}

        {/* Selected-only floating inline width control pill (Bear minimalist aesthetic) */}
        {isActivelySelected && !uploading && !isResizing && !loadError && (
          <div
            role="toolbar"
            aria-label="Image width controls"
            className="outnote-image-controls"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
          >
            {IMAGE_WIDTH_PRESETS.map((preset) => {
              const active = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-label={preset.title}
                  aria-pressed={active}
                  title={preset.title}
                  data-active={active ? "true" : "false"}
                  className="outnote-image-ctrl-btn"
                  onClick={() => applyPreset(preset.id)}
                >
                  {preset.label}
                </button>
              );
            })}
            {activePreset === "custom" && effectiveWidth && (
              <span
                className="outnote-image-ctrl-readout"
                title="Custom image width"
              >
                {effectiveWidth}px
              </span>
            )}
            <span className="outnote-image-ctrl-sep" aria-hidden="true" />
            <button
              type="button"
              aria-label="Preview image"
              title="Preview image"
              className="outnote-image-ctrl-btn outnote-image-ctrl-icon"
              onClick={handleOpenPreview}
            >
              <Maximize2 size={12} strokeWidth={1.9} />
            </button>
          </div>
        )}

        {/* Live dimension readout pill (shown ONLY while actively dragging a handle) */}
        {isResizing && effectiveWidth && (
          <div className="outnote-image-size-badge" aria-live="polite">
            {formatImageWidthBadge(effectiveWidth, containerWidth)}
          </div>
        )}

        {/* Quiet caption only when explicitly set via title */}
        {title && !uploading && (
          <figcaption className="outnote-image-caption">{title}</figcaption>
        )}
      </figure>
    </NodeViewWrapper>
  );
};

/**
 * OutNote's Bear-inspired Image extension with:
 * - Lossless Outline-compatible Markdown width persistence (`![alt](src " =480x")`)
 * - Optimistic paste/drop preview state (`uploading`, `uploadId`, `previewSrc`)
 * - Inline drag handles + selected-only quiet width presets (`S / M / L / Full`)
 * - Integrated workspace attachment resolution & click-to-preview lightbox hook
 */
export const OutNoteImage = Image.extend<OutNoteImageOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      inline: false,
      allowBase64: true,
      HTMLAttributes: {},
      resize: false as const,
      getWorkspaceId: () => null,
      getWorkspaceKind: () => null,
      onPreviewImage: undefined,
      onOpenImage: undefined,
      onNotify: undefined,
    };
  },

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      width: {
        default: null,
        parseHTML: (el) => parseHtmlDimension(el, "width"),
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
      height: {
        default: null,
        parseHTML: (el) => parseHtmlDimension(el, "height"),
        renderHTML: (attrs) => (attrs.height ? { height: attrs.height } : {}),
      },
      layoutClass: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-layout-class") || null,
        renderHTML: (attrs) =>
          attrs.layoutClass ? { "data-layout-class": attrs.layoutClass } : {},
      },
      source: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-image-source") || null,
        renderHTML: (attrs) =>
          attrs.source ? { "data-image-source": attrs.source } : {},
      },
      // Transient optimistic upload attributes — never serialized to HTML or Markdown
      uploadId: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
      uploading: {
        default: false,
        parseHTML: () => false,
        renderHTML: () => ({}),
      },
      previewSrc: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    };
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)];
  },

  parseMarkdown(token, helpers) {
    const meta = parseImageTitleMeta(
      typeof token.title === "string" ? token.title : null,
    );
    return helpers.createNode("image", {
      src: token.href ?? "",
      alt: token.text || null,
      title: meta.title,
      width: meta.width,
      height: meta.height,
      layoutClass: meta.layoutClass,
      source: meta.source,
    });
  },

  renderMarkdown(node) {
    const attrs = (node.attrs ?? {}) as Record<string, unknown>;
    // Never leak transient optimistic blob/uploading placeholders into persisted Markdown
    if (attrs.uploading) {
      return "";
    }
    const src = typeof attrs.src === "string" ? attrs.src : "";
    const alt = (typeof attrs.alt === "string" ? attrs.alt : "")
      .replace(/\[/g, "\\[")
      .replace(/\]/g, "\\]");
    const serializedTitle = serializeImageTitleMeta({
      title: typeof attrs.title === "string" ? attrs.title : null,
      width: typeof attrs.width === "number" ? attrs.width : null,
      height: typeof attrs.height === "number" ? attrs.height : null,
      layoutClass: typeof attrs.layoutClass === "string" ? attrs.layoutClass : null,
      source: typeof attrs.source === "string" ? attrs.source : null,
    });
    if (serializedTitle) {
      const escaped = serializedTitle.replace(/["\\]/g, "\\$&");
      return `![${alt}](${src} "${escaped}")`;
    }
    return `![${alt}](${src})`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(OutNoteImageView);
  },
});
