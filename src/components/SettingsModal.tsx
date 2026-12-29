import React from "react";
import { X } from "lucide-react";
import type { AppSettings, EditorWidthId, FontFamilyId, ThemeId } from "../lib/types";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdate: (next: AppSettings) => void;
}

const THEMES: Array<{ id: ThemeId; label: string; swatch: string; accent: string }> = [
  { id: "paper-light", label: "Paper Light", swatch: "#ffffff", accent: "#d9534f" },
  { id: "warm-sepia", label: "Warm Sepia", swatch: "#fbf7f0", accent: "#bc4b3a" },
  { id: "dark-graphite", label: "Dark Graphite", swatch: "#242426", accent: "#e86c66" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  onUpdate,
}) => {
  if (!open) return null;

  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onUpdate({ ...settings, [key]: value });
  };

  const pill = (active: boolean): React.CSSProperties => ({
    background: active ? "var(--bg-sidebar-active)" : "var(--bg-sidebar)",
    color: active ? "var(--accent)" : "var(--text-secondary)",
    border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
    fontWeight: active ? 600 : 450,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.45)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] rounded-2xl p-6"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-[17px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Appearance & Sync
          </h2>
          <button onClick={onClose} style={{ color: "var(--text-muted)" }}>
            <X size={18} />
          </button>
        </div>

        {/* Theme */}
        <div className="mb-5">
          <div className="text-[12px] font-medium mb-2" style={{ color: "var(--text-secondary)" }}>
            Theme
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {THEMES.map((t) => {
              const active = settings.theme === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => set("theme", t.id)}
                  className="flex flex-col items-start rounded-xl p-2.5 transition-all"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: `2px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  }}
                >
                  <div
                    className="flex h-10 w-full items-center gap-1.5 rounded-lg px-2 mb-2"
                    style={{ background: t.swatch, border: "1px solid rgba(128,128,128,0.2)" }}
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.accent }} />
                    <span className="h-1.5 flex-1 rounded bg-current opacity-20" />
                  </div>
                  <span className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Typography */}
        <div className="mb-5">
          <div className="text-[12px] font-medium mb-2" style={{ color: "var(--text-secondary)" }}>
            Editor Font
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["sans", "Sans"],
                ["serif", "Serif"],
                ["mono", "Mono"],
              ] as Array<[FontFamilyId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => set("fontFamily", id)}
                className="rounded-lg py-2 text-[13px] transition-all"
                style={{
                  ...pill(settings.fontFamily === id),
                  fontFamily:
                    id === "serif"
                      ? "var(--font-serif)"
                      : id === "mono"
                        ? "var(--font-mono)"
                        : "var(--font-sans)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Reading width */}
        <div className="mb-5">
          <div className="text-[12px] font-medium mb-2" style={{ color: "var(--text-secondary)" }}>
            Line Width
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["narrow", "Narrow"],
                ["comfortable", "Comfortable"],
                ["wide", "Wide"],
              ] as Array<[EditorWidthId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => set("editorWidth", id)}
                className="rounded-lg py-2 text-[13px] transition-all"
                style={pill(settings.editorWidth === id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Toggles */}
        <div
          className="space-y-3 pt-4"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <label className="flex items-center justify-between text-[13px]" style={{ color: "var(--text-primary)" }}>
            <span>Background auto-sync</span>
            <input
              type="checkbox"
              checked={settings.autoSync}
              onChange={(e) => set("autoSync", e.target.checked)}
              className="h-4 w-4 accent-[#d9534f]"
            />
          </label>
          <label className="flex items-center justify-between text-[13px]" style={{ color: "var(--text-primary)" }}>
            <span>Spellcheck</span>
            <input
              type="checkbox"
              checked={settings.spellcheck}
              onChange={(e) => set("spellcheck", e.target.checked)}
              className="h-4 w-4 accent-[#d9534f]"
            />
          </label>
        </div>

        <div className="mt-6 flex items-center justify-between text-[11.5px]" style={{ color: "var(--text-muted)" }}>
          <span>OutNote v0.1.0 · MIT License</span>
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-1.5 text-[13px] font-semibold"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
