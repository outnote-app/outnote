import React, { useEffect, useState } from "react";
import { Download, FileCode2, FileText, Loader2, Printer, X } from "lucide-react";
import {
  defaultExportPageSize,
  type ExportFormat,
  type ExportPageSize,
} from "../lib/noteExport";
import type { ThemeId } from "../lib/types";

interface ExportModalProps {
  open: boolean;
  noteTitle: string;
  activeTheme: ThemeId;
  initialFormat?: ExportFormat;
  supportsDirectPdf: boolean;
  busy: boolean;
  onClose: () => void;
  onExport: (params: {
    format: ExportFormat;
    theme: ThemeId;
    pageSize: ExportPageSize;
    includeHeader: boolean;
    embedImages: boolean;
    forcePrintDialog?: boolean;
  }) => Promise<void>;
}

const FORMATS: Array<{
  id: ExportFormat;
  label: string;
  ext: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    id: "pdf",
    label: "PDF",
    ext: ".pdf",
    description:
      "Clean vector document with editorial typography, syntax highlighting, math & diagrams.",
    icon: <FileText size={14} />,
  },
  {
    id: "html",
    label: "Styled HTML",
    ext: ".html",
    description:
      "Self-contained styled web page with optional offline embedded images for easy sharing.",
    icon: <FileCode2 size={14} />,
  },
  {
    id: "markdown",
    label: "Markdown",
    ext: ".md",
    description:
      "Plain UTF-8 Markdown preserving checklists, links, tables, callouts & Outline syntax.",
    icon: <Download size={14} />,
  },
];

const THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: "paper-light", label: "Paper", bg: "#ffffff", accent: "#d44d49" },
  { id: "warm-sepia", label: "Sepia", bg: "#fcf8f1", accent: "#b94a38" },
  { id: "dark-graphite", label: "Graphite", bg: "#232325", accent: "#e86e68" },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  noteTitle,
  activeTheme,
  initialFormat = "pdf",
  supportsDirectPdf,
  busy,
  onClose,
  onExport,
}) => {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [theme, setTheme] = useState<ThemeId>(
    initialFormat === "pdf" ? "paper-light" : activeTheme,
  );
  const [pageSize, setPageSize] = useState<ExportPageSize>(() => defaultExportPageSize());
  const [includeHeader, setIncludeHeader] = useState(true);
  const [embedImages, setEmbedImages] = useState(true);
  const [themeManuallyPicked, setThemeManuallyPicked] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFormat(initialFormat);
    setTheme(initialFormat === "pdf" ? "paper-light" : activeTheme);
    setThemeManuallyPicked(false);
    setIncludeHeader(true);
    setEmbedImages(true);
  }, [open, initialFormat, activeTheme]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleSelectFormat = (next: ExportFormat) => {
    setFormat(next);
    if (!themeManuallyPicked) {
      setTheme(next === "pdf" ? "paper-light" : activeTheme);
    }
  };

  const activeFormatMeta = FORMATS.find((f) => f.id === format) ?? FORMATS[0];
  const primaryLabel =
    format === "pdf"
      ? supportsDirectPdf
        ? "Export PDF…"
        : "Save / Print PDF…"
      : format === "html"
        ? "Export HTML…"
        : "Export .md…";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.4)", backdropFilter: "blur(3px)" }}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Export Note"
        aria-modal="true"
        className="w-full max-w-[440px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 px-5 py-3.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div className="min-w-0">
            <h2 className="text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Export Note
            </h2>
            <p
              className="truncate text-[11.5px]"
              style={{ color: "var(--text-muted)" }}
              title={noteTitle || "Untitled"}
            >
              {noteTitle || "Untitled"}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={busy}
            aria-label="Close export dialog"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-4">
          {/* Format selector */}
          <div>
            <div
              className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Format
            </div>
            <div
              className="grid grid-cols-3 gap-1 rounded-xl p-1"
              style={{
                background: "var(--bg-sidebar)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {FORMATS.map((f) => {
                const selected = format === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectFormat(f.id)}
                    className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] font-medium transition-colors"
                    style={{
                      background: selected ? "var(--bg-elevated)" : "transparent",
                      color: selected ? "var(--text-primary)" : "var(--text-muted)",
                      boxShadow: selected ? "var(--shadow-card)" : "none",
                    }}
                  >
                    <span style={{ color: selected ? "var(--accent)" : "var(--text-muted)" }}>
                      {f.icon}
                    </span>
                    <span>{f.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              {activeFormatMeta.description}
            </p>
          </div>

          {/* Styled format options (PDF & HTML) */}
          {format !== "markdown" && (
            <>
              <div>
                <div
                  className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--text-muted)" }}
                >
                  Appearance
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {THEMES.map((t) => {
                    const selected = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setTheme(t.id);
                          setThemeManuallyPicked(true);
                        }}
                        className="flex items-center justify-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors"
                        style={{
                          background: selected ? "var(--bg-active)" : "var(--bg-sidebar)",
                          color: selected ? "var(--accent)" : "var(--text-secondary)",
                          border: selected
                            ? "1px solid var(--accent)"
                            : "1px solid var(--border-subtle)",
                        }}
                      >
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{
                            background: t.bg,
                            border: `1.5px solid ${t.accent}`,
                          }}
                        />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {format === "pdf" && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12.5px]" style={{ color: "var(--text-secondary)" }}>
                    Page size
                  </span>
                  <div
                    className="inline-flex rounded-lg p-0.5"
                    style={{
                      background: "var(--bg-sidebar)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    {(
                      [
                        { id: "letter", label: "Letter" },
                        { id: "a4", label: "A4" },
                      ] as const
                    ).map((size) => {
                      const active = pageSize === size.id;
                      return (
                        <button
                          key={size.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setPageSize(size.id)}
                          className="rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                          style={{
                            background: active ? "var(--bg-elevated)" : "transparent",
                            color: active ? "var(--text-primary)" : "var(--text-muted)",
                            boxShadow: active ? "var(--shadow-card)" : "none",
                          }}
                        >
                          {size.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div
                className="space-y-2 pt-2"
                style={{ borderTop: "1px solid var(--border-subtle)" }}
              >
                <label className="flex cursor-pointer items-center justify-between gap-3 text-[12.5px]">
                  <span style={{ color: "var(--text-secondary)" }}>
                    Include note title &amp; date header
                  </span>
                  <input
                    type="checkbox"
                    checked={includeHeader}
                    onChange={(e) => setIncludeHeader(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                </label>

                {format === "html" && (
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-[12.5px]">
                    <span style={{ color: "var(--text-secondary)" }}>
                      Embed images for offline viewing
                    </span>
                    <input
                      type="checkbox"
                      checked={embedImages}
                      onChange={(e) => setEmbedImages(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                  </label>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between gap-2 px-5 py-3"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            background: "var(--bg-chrome)",
          }}
        >
          <div>
            {format === "pdf" && supportsDirectPdf && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onExport({
                    format: "pdf",
                    theme,
                    pageSize,
                    includeHeader,
                    embedImages: true,
                    forcePrintDialog: true,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ color: "var(--text-secondary)" }}
              >
                <Printer size={13.5} />
                <span>Print…</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ color: "var(--text-secondary)" }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void onExport({
                  format,
                  theme,
                  pageSize,
                  includeHeader,
                  embedImages,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
              style={{
                background: "var(--accent)",
                color: "var(--accent-text)",
              }}
            >
              {busy ? <Loader2 size={13.5} className="animate-spin" /> : <Download size={13.5} />}
              <span>{busy ? "Preparing…" : primaryLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
