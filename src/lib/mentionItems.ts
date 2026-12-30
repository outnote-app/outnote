import type {
  Collection,
  MentionType,
  NoteSummary,
  Workspace,
  WorkspaceGroup,
  WorkspaceUser,
} from "./types";

export interface MentionOption {
  key: string;
  mentionType: MentionType;
  modelId: string;
  label: string;
  subtitle?: string;
  icon?: string | null;
  color?: string | null;
  isSelf?: boolean;
}

export interface MentionGroup {
  id: "people" | "documents" | "groups" | "collections" | "dates";
  title: string;
  items: MentionOption[];
}

export function formatMentionDate(date: Date): { iso: string; label: string } {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const iso = `${yyyy}-${mm}-${dd}`;
  const label = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return { iso, label };
}

export function detectMentionTrigger(
  textBeforeCursor: string,
): { query: string; charCount: number } | null {
  const match = /(?:^|[\s(\[{—–-])@([^\n@]{0,32})$/.exec(textBeforeCursor);
  if (!match) return null;
  const query = match[1];
  // Avoid triggering on `@ foo` or long prose sentences after `@`
  if (query.startsWith(" ")) return null;
  const spaceCount = (query.match(/ /g) || []).length;
  if (spaceCount > 2) return null;
  return { query, charCount: query.length + 1 };
}

export function buildMentionGroups(args: {
  query: string;
  workspace: Workspace | null;
  users: WorkspaceUser[];
  groups: WorkspaceGroup[];
  notes: NoteSummary[];
  collections: Collection[];
  now?: Date;
}): MentionGroup[] {
  const { query, workspace, users, groups, notes, collections } = args;
  const q = query.trim().toLowerCase();
  const isOutline = workspace?.kind === "outline";
  const result: MentionGroup[] = [];

  if (isOutline && users.length > 0) {
    const matchedUsers = users
      .filter(
        (u) =>
          !q ||
          u.name.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 6)
      .map<MentionOption>((u) => ({
        key: `user-${u.remoteId}`,
        mentionType: "user",
        modelId: u.remoteId,
        label: u.name,
        subtitle:
          workspace?.remoteUserId && u.remoteId === workspace.remoteUserId
            ? "You"
            : u.email ?? undefined,
        color: u.color,
        isSelf: Boolean(
          workspace?.remoteUserId && u.remoteId === workspace.remoteUserId,
        ),
      }));
    if (matchedUsers.length > 0) {
      result.push({ id: "people", title: "People", items: matchedUsers });
    }
  }

  const colNameById = new Map(collections.map((c) => [c.id, c.name]));
  const wsNotes = workspace
    ? notes.filter((n) => n.workspaceId === workspace.id)
    : notes;
  const matchedDocs = wsNotes
    .filter((n) => !q || n.title.toLowerCase().includes(q))
    .slice(0, 6)
    .map<MentionOption>((n) => ({
      key: `doc-${n.id}`,
      mentionType: "document",
      modelId: n.remoteId ?? n.id,
      label: n.title || "Untitled",
      icon: n.icon ?? null,
      subtitle: n.collectionId ? colNameById.get(n.collectionId) : undefined,
    }));
  if (matchedDocs.length > 0) {
    result.push({ id: "documents", title: "Documents", items: matchedDocs });
  }

  if (isOutline && groups.length > 0) {
    const matchedGroups = groups
      .filter((g) => !q || g.name.toLowerCase().includes(q))
      .slice(0, 4)
      .map<MentionOption>((g) => ({
        key: `group-${g.remoteId}`,
        mentionType: "group",
        modelId: g.remoteId,
        label: g.name,
        subtitle: `${g.memberCount} member${g.memberCount === 1 ? "" : "s"}`,
      }));
    if (matchedGroups.length > 0) {
      result.push({ id: "groups", title: "Groups", items: matchedGroups });
    }
  }

  const wsCols = workspace
    ? collections.filter((c) => c.workspaceId === workspace.id)
    : collections;
  if (wsCols.length > 0 && (q.length > 0 || wsCols.length <= 3)) {
    const matchedCols = wsCols
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .slice(0, 4)
      .map<MentionOption>((c) => ({
        key: `col-${c.id}`,
        mentionType: "collection",
        modelId: c.remoteId ?? c.id,
        label: c.name,
        icon: c.icon ?? null,
        color: c.color,
      }));
    if (matchedCols.length > 0) {
      result.push({
        id: "collections",
        title: "Collections",
        items: matchedCols,
      });
    }
  }

  const base = args.now ? new Date(args.now.getTime()) : new Date();
  const tomorrow = new Date(base.getTime());
  tomorrow.setDate(base.getDate() + 1);
  const nextWeek = new Date(base.getTime());
  nextWeek.setDate(base.getDate() + 7);

  const dateCandidates: Array<{ keyword: string; title: string; date: Date }> = [
    { keyword: "today", title: "Today", date: base },
    { keyword: "tomorrow", title: "Tomorrow", date: tomorrow },
    { keyword: "next week", title: "Next week", date: nextWeek },
  ];

  const dateItems: MentionOption[] = [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(q)) {
    const [y, m, d] = q.split("-").map(Number);
    const parsed = new Date(y, m - 1, d);
    if (!Number.isNaN(parsed.getTime())) {
      const fmt = formatMentionDate(parsed);
      dateItems.push({
        key: `date-${fmt.iso}`,
        mentionType: "date",
        modelId: fmt.iso,
        label: fmt.label,
        subtitle: fmt.iso,
      });
    }
  }

  for (const cand of dateCandidates) {
    const fmt = formatMentionDate(cand.date);
    if (
      !q ||
      cand.keyword.includes(q) ||
      fmt.label.toLowerCase().includes(q) ||
      fmt.iso.includes(q) ||
      "date".startsWith(q)
    ) {
      dateItems.push({
        key: `date-${cand.keyword}`,
        mentionType: "date",
        modelId: fmt.iso,
        label: fmt.label,
        subtitle: cand.title,
      });
    }
  }

  if (dateItems.length > 0) {
    result.push({ id: "dates", title: "Dates", items: dateItems });
  }

  return result;
}
