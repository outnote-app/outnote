import React, { useEffect, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { ExternalLink, Eye, EyeOff, FileArchive, FileSpreadsheet, FileText, Paperclip } from "lucide-react";
import { resolveAttachmentSrc } from "./attachments";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fileAttachment: {
      insertFileAttachment: (attrs: {
        title: string;
        href: string;
        size?: number | null;
      }) => ReturnType;
    };
  }
}

export interface FileAttachmentOptions {
  getWorkspaceId: () => string | null;
  onOpenAttachment: (href: string, title: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(?:[?#]|$)/i;
const FILE_EXT_RE =
  /\.(pdf|docx?|xlsx?|pptx?|csv|zip|tar|gz|tgz|7z|rar|txt|json|xml|mp3|wav|m4a|mp4|mov|webm|epub|key|pages|numbers)(?:[?#]|$)/i;
const ATTACHMENT_LINE_RE = /^[ \t]*\[([^\]\n]+)\]\(([^)\s]+)\)[ \t]*(?:\r?\n|$)/;

/**
 * Parses Outline's attachment link text `[Quarterly-Report.pdf 245760]` into
 * `{ title, size }`, while also supporting plain `[Quarterly-Report.pdf]`.
 */
export function parseAttachmentLabel(rawLabel: string): {
  title: string;
  size: number | null;
} {
  const trimmed = rawLabel.trim();
  const m = /^(.+?)\s+(\d{1,12})$/.exec(trimmed);
  if (m) {
    const parsedSize = Number(m[2]);
    if (Number.isFinite(parsedSize) && parsedSize >= 0) {
      return { title: m[1].trim(), size: parsedSize };
    }
  }
  return { title: trimmed || "Attachment", size: null };
}

/**
 * Detects whether a standalone Markdown link `[label](href)` represents a file or PDF
 * attachment rather than a standard webpage, `/doc/` link, mention, or Todoist pill.
 */
export function isAttachmentHref(href: string, rawLabel = ""): boolean {
  const target = href.trim();
  if (!target) return false;
  if (
    target.startsWith("/doc/") ||
    target.startsWith("/collection/") ||
    target.startsWith("todoist://") ||
    target.startsWith("mention://") ||
    target.startsWith("mailto:") ||
    target.startsWith("#")
  ) {
    return false;
  }
  if (IMAGE_EXT_RE.test(target) || target.startsWith("data:image/")) {
    return false;
  }
  if (
    target.startsWith("/api/attachments.redirect") ||
    target.includes("/api/attachments.redirect") ||
    target.startsWith("_assets/") ||
    target.startsWith("data:application/") ||
    target.startsWith("data:text/csv") ||
    target.startsWith("data:text/plain")
  ) {
    return true;
  }
  if (FILE_EXT_RE.test(target)) {
    return true;
  }
  const { title } = parseAttachmentLabel(rawLabel);
  if (target.startsWith("blob:") && FILE_EXT_RE.test(title)) {
    return true;
  }
  return false;
}

export function formatFileSize(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface AttachmentClassification {
  kind: "pdf" | "doc" | "sheet" | "slides" | "archive" | "file";
  badge: string;
  isPdf: boolean;
}

export function classifyAttachmentKind(
  title: string,
  href: string,
): AttachmentClassification {
  const probe = `${title} ${href}`.toLowerCase();
  if (/\.pdf(?:[\s?#]|$)|data:application\/pdf/.test(probe)) {
    return { kind: "pdf", badge: "PDF", isPdf: true };
  }
  if (/\.(xlsx?|csv|numbers)(?:[\s?#]|$)/.test(probe)) {
    return { kind: "sheet", badge: "SHEET", isPdf: false };
  }
  if (/\.(docx?|pages|txt|rtf|epub)(?:[\s?#]|$)/.test(probe)) {
    return { kind: "doc", badge: "DOC", isPdf: false };
  }
  if (/\.(pptx?|key)(?:[\s?#]|$)/.test(probe)) {
    return { kind: "slides", badge: "DECK", isPdf: false };
  }
  if (/\.(zip|tar|gz|tgz|7z|rar)(?:[\s?#]|$)/.test(probe)) {
    return { kind: "archive", badge: "ZIP", isPdf: false };
  }
  return { kind: "file", badge: "FILE", isPdf: false };
}

function dataUrlToObjectUrl(dataUrl: string): { url: string; shouldRevoke: boolean } {
  if (
    !dataUrl.startsWith("data:") ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof atob !== "function"
  ) {
    return { url: dataUrl, shouldRevoke: false };
  }
  try {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return { url: dataUrl, shouldRevoke: false };
    const header = dataUrl.slice(5, commaIdx);
    const mime = header.split(";")[0] || "application/octet-stream";
    const isBase64 = header.includes(";base64");
    const raw = isBase64
      ? atob(dataUrl.slice(commaIdx + 1))
      : decodeURIComponent(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return { url: URL.createObjectURL(blob), shouldRevoke: true };
  } catch {
    return { url: dataUrl, shouldRevoke: false };
  }
}

const FileAttachmentView: React.FC<ReactNodeViewProps> = ({ node, extension }) => {
  const title = String(node.attrs.title || "Attachment");
  const href = String(node.attrs.href || "");
  const size = typeof node.attrs.size === "number" ? node.attrs.size : null;
  const options = extension.options as FileAttachmentOptions;

  const info = classifyAttachmentKind(title, href);
  const sizeLabel = formatFileSize(size);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!previewOpen || !info.isPdf) return;
    let cancelled = false;
    let revokeUrl: string | null = null;
    setLoadingPreview(true);
    setPreviewError(null);

    void (async () => {
      try {
        const wsId = options.getWorkspaceId();
        const resolved = wsId ? await resolveAttachmentSrc(wsId, href) : href;
        if (cancelled) return;
        const converted = dataUrlToObjectUrl(resolved);
        if (converted.shouldRevoke) revokeUrl = converted.url;
        setPreviewSrc(converted.url);
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : "Could not load PDF preview");
        }
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    })();

    return () => {
      cancelled = true;
      if (revokeUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(revokeUrl);
      }
    };
  }, [previewOpen, info.isPdf, href, options]);

  const handleOpen = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (opening) return;
    setOpening(true);
    try {
      await options.onOpenAttachment(href, title);
    } catch (err) {
      options.onNotify?.(
        err instanceof Error ? err.message : `Could not open ${title}`,
      );
    } finally {
      setOpening(false);
    }
  };

  const IconComp =
    info.kind === "sheet"
      ? FileSpreadsheet
      : info.kind === "archive"
        ? FileArchive
        : info.kind === "pdf" || info.kind === "doc"
          ? FileText
          : Paperclip;

  return (
    <NodeViewWrapper
      className="outnote-attachment-card"
      data-attachment-kind={info.kind}
      contentEditable={false}
    >
      <div className="outnote-attachment-row">
        <span className="outnote-attachment-badge" data-kind={info.kind}>
          <IconComp size={13.5} strokeWidth={1.85} />
          <span>{info.badge}</span>
        </span>

        <div className="min-w-0 flex-1">
          <div
            className="truncate text-[13.2px] font-medium"
            style={{ color: "var(--text-primary)" }}
            title={title}
          >
            {title}
          </div>
          <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {sizeLabel ? `${info.badge} · ${sizeLabel}` : `${info.badge} attachment`}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {info.isPdf && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setPreviewOpen((v) => !v);
              }}
              aria-label={previewOpen ? "Hide PDF preview" : "Preview PDF"}
              className="outnote-attachment-btn"
              data-active={previewOpen}
            >
              {previewOpen ? <EyeOff size={12.5} /> : <Eye size={12.5} />}
              <span>{previewOpen ? "Hide" : "Preview"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => void handleOpen(e)}
            disabled={opening}
            aria-label={`Open ${title}`}
            className="outnote-attachment-btn"
          >
            <ExternalLink size={12.5} />
            <span>{opening ? "Opening…" : "Open"}</span>
          </button>
        </div>
      </div>

      {previewOpen && info.isPdf && (
        <div className="outnote-pdf-preview-wrap">
          {loadingPreview ? (
            <div className="py-10 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              Loading PDF preview…
            </div>
          ) : previewError ? (
            <div className="py-8 text-center text-[12px]" style={{ color: "var(--danger-text)" }}>
              {previewError}
            </div>
          ) : previewSrc ? (
            <iframe
              src={previewSrc}
              title={`PDF preview: ${title}`}
              className="outnote-pdf-frame"
            />
          ) : null}
        </div>
      )}
    </NodeViewWrapper>
  );
};

/**
 * Lossless Outline-compatible PDF & file attachment card node.
 * Parses & serializes standalone `[Filename.pdf 245760](/api/attachments.redirect?id=...)`
 * and local `[Spec.pdf](_assets/...)` Markdown links without interfering with prose links.
 */
export const OutNoteAttachment = Node.create<FileAttachmentOptions>({
  name: "fileAttachment",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      getWorkspaceId: () => null,
      onOpenAttachment: async () => {},
      onNotify: undefined,
    };
  },

  addAttributes() {
    return {
      title: {
        default: "Attachment",
        parseHTML: (el) => el.getAttribute("data-attachment-title") || "Attachment",
      },
      href: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-attachment-href") || "",
      },
      size: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute("data-attachment-size");
          if (!raw) return null;
          const n = Number(raw);
          return Number.isFinite(n) ? n : null;
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-file-attachment]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const sizeAttr =
      typeof node.attrs.size === "number" && node.attrs.size > 0
        ? { "data-attachment-size": String(node.attrs.size) }
        : {};
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "outnote-attachment-card",
        "data-file-attachment": "",
        "data-attachment-title": node.attrs.title || "Attachment",
        "data-attachment-href": node.attrs.href || "",
        ...sizeAttr,
      }),
      node.attrs.title || "Attachment",
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FileAttachmentView);
  },

  addCommands() {
    return {
      insertFileAttachment:
        (attrs) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: {
              title: attrs.title,
              href: attrs.href,
              size: attrs.size ?? null,
            },
          });
        },
    };
  },

  markdownTokenName: "fileAttachment",

  markdownTokenizer: {
    name: "fileAttachment",
    level: "block" as const,
    start(src: string) {
      const scanRe = /(?:^|\r?\n)([ \t]*\[([^\]\n]+)\]\(([^)\s]+)\)[ \t]*(?:\r?\n|$))/g;
      let match: RegExpExecArray | null;
      while ((match = scanRe.exec(src)) !== null) {
        const lineStart = match[0].startsWith("\r\n")
          ? match.index + 2
          : match[0].startsWith("\n")
            ? match.index + 1
            : match.index;
        if (isAttachmentHref(match[3], match[2])) {
          return lineStart;
        }
      }
      return -1;
    },
    tokenize(src: string) {
      const m = ATTACHMENT_LINE_RE.exec(src);
      if (!m) return undefined;
      const rawLabel = m[1];
      const href = m[2];
      if (!isAttachmentHref(href, rawLabel)) return undefined;
      const { title, size } = parseAttachmentLabel(rawLabel);
      return {
        type: "fileAttachment",
        raw: m[0],
        title,
        href,
        size,
      };
    },
  },

  parseMarkdown(token, h) {
    const t = token as { title?: string; href?: string; size?: number | null };
    return h.createNode("fileAttachment", {
      title: String(t.title ?? "Attachment"),
      href: String(t.href ?? ""),
      size: typeof t.size === "number" ? t.size : null,
    });
  },

  renderMarkdown(node) {
    const title = String(node.attrs?.title ?? "Attachment").replace(/\[/g, "(").replace(/\]/g, ")");
    const href = String(node.attrs?.href ?? "");
    const size = typeof node.attrs?.size === "number" && node.attrs.size > 0 ? node.attrs.size : null;
    return size ? `[${title} ${size}](${href})` : `[${title}](${href})`;
  },
});
