export interface EmojiIconItem {
  emoji: string;
  name: string;
  keywords: string;
}

export interface EmojiIconGroup {
  id: string;
  label: string;
  items: EmojiIconItem[];
}

/**
 * Returns a clean display emoji when `icon` holds a real Unicode emoji character,
 * filtering out Outline's legacy ASCII icon slugs (e.g. "collection", "academic-cap")
 * so raw identifier text never appears beside document or collection titles.
 */
export function extractDisplayEmoji(icon?: string | null): string | null {
  const trimmed = (icon ?? "").trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_.\-/]+$/.test(trimmed)) return null;
  return trimmed;
}

export const EMOJI_ICON_GROUPS: EmojiIconGroup[] = [
  {
    id: "writing",
    label: "Notes & Docs",
    items: [
      { emoji: "📝", name: "Memo", keywords: "memo note write draft doc" },
      { emoji: "📋", name: "Clipboard", keywords: "clipboard checklist spec plan" },
      { emoji: "📖", name: "Open Book", keywords: "book guide handbook docs read" },
      { emoji: "🧭", name: "Compass", keywords: "compass start onboarding guide navigation" },
      { emoji: "🗂️", name: "Dividers", keywords: "folder index archive catalog organize" },
      { emoji: "📌", name: "Pushpin", keywords: "pin important sticky notice" },
      { emoji: "🏷️", name: "Label", keywords: "tag label category" },
      { emoji: "📅", name: "Calendar", keywords: "calendar daily schedule date meeting" },
    ],
  },
  {
    id: "shipping",
    label: "Shipping & Engineering",
    items: [
      { emoji: "🚀", name: "Rocket", keywords: "rocket launch release deploy ship" },
      { emoji: "⚙️", name: "Gear", keywords: "gear config settings ops infrastructure" },
      { emoji: "🔧", name: "Wrench", keywords: "wrench fix tool maintenance runbook" },
      { emoji: "🐛", name: "Bug", keywords: "bug issue incident debug triage" },
      { emoji: "🧪", name: "Test Tube", keywords: "test experiment lab qa" },
      { emoji: "🔒", name: "Lock", keywords: "lock security auth privacy key" },
      { emoji: "📡", name: "Antenna", keywords: "api sync network webhook telemetry" },
      { emoji: "📦", name: "Package", keywords: "package build release artifact bundle" },
    ],
  },
  {
    id: "ideas",
    label: "Ideas & Craft",
    items: [
      { emoji: "💡", name: "Light Bulb", keywords: "idea tip brainstorm insight" },
      { emoji: "✨", name: "Sparkles", keywords: "sparkles polish craft design magic" },
      { emoji: "🎨", name: "Palette", keywords: "design art theme ui palette" },
      { emoji: "🎯", name: "Target", keywords: "goal target roadmap okr milestone" },
      { emoji: "🧠", name: "Brain", keywords: "thinking architecture strategy knowledge" },
      { emoji: "🌱", name: "Seedling", keywords: "seedling growth journal personal garden" },
      { emoji: "☕", name: "Coffee", keywords: "coffee morning journal daily calm" },
      { emoji: "🔥", name: "Fire", keywords: "fire hot urgent priority streak" },
    ],
  },
  {
    id: "status",
    label: "Status & Signals",
    items: [
      { emoji: "✅", name: "Check", keywords: "done check complete verified" },
      { emoji: "⚠️", name: "Warning", keywords: "warning alert caution rollback" },
      { emoji: "⭐", name: "Star", keywords: "star favorite highlight featured" },
      { emoji: "💬", name: "Speech", keywords: "meeting sync discussion comment feedback" },
      { emoji: "📊", name: "Chart", keywords: "metrics analytics report finance kpi" },
      { emoji: "🗺️", name: "Map", keywords: "map roadmap architecture overview" },
      { emoji: "🤝", name: "Handshake", keywords: "team onboarding partner customer" },
      { emoji: "🏁", name: "Checkered Flag", keywords: "finish launch milestone retro" },
    ],
  },
];

export function filterEmojiIconGroups(query: string): EmojiIconGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return EMOJI_ICON_GROUPS;
  return EMOJI_ICON_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        item.emoji === q ||
        item.name.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    ),
  })).filter((group) => group.items.length > 0);
}
