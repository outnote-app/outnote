import type { TaskCollaborator, TaskProject } from "./types";

export interface ParsedQuickAdd {
  title: string;
  dueString: string | null;
  dueDate: string | null;
  isRecurring: boolean;
  priority: 1 | 2 | 3 | 4;
  assignee: TaskCollaborator | null;
  labels: string[];
  project: TaskProject | null;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseTaskQuickAdd(
  raw: string,
  collaborators: TaskCollaborator[],
  projects: TaskProject[],
  now = new Date(),
): ParsedQuickAdd {
  let title = raw;
  let dueString: string | null = null;
  let dueDate: string | null = null;
  let isRecurring = false;
  let priority: 1 | 2 | 3 | 4 = 4;
  let assignee: TaskCollaborator | null = null;
  const labels: string[] = [];
  let project: TaskProject | null = null;

  // Priority: p1..p4
  const pMatch = /(?:^|\s)p([1-4])(?:\s|$)/i.exec(title);
  if (pMatch) {
    priority = Number(pMatch[1]) as 1 | 2 | 3 | 4;
    title = title.replace(pMatch[0], " ");
  }

  // Assignee: @Name or +Name
  const aMatch = /(?:^|\s)[@+]([a-zA-Z][a-zA-Z0-9._-]*)/.exec(title);
  if (aMatch) {
    const needle = aMatch[1].toLowerCase();
    const hit = collaborators.find(
      (c) =>
        c.name.toLowerCase().startsWith(needle) ||
        c.name.toLowerCase().includes(needle) ||
        (c.email?.toLowerCase().startsWith(needle) ?? false),
    );
    if (hit) {
      assignee = hit;
      title = title.replace(aMatch[0], " ");
    }
  }

  // Project or label: #token
  const hashMatches = Array.from(title.matchAll(/(?:^|\s)#([a-zA-Z0-9_\-/]+)/g));
  for (const m of hashMatches) {
    const token = m[1].toLowerCase();
    const matchedProj = projects.find(
      (p) =>
        p.name.toLowerCase().replace(/\s+/g, "-") === token ||
        p.name.toLowerCase().replace(/\s+/g, "") === token ||
        p.name.toLowerCase().startsWith(token),
    );
    if (!project && matchedProj) {
      project = matchedProj;
    } else {
      labels.push(token);
    }
    title = title.replace(m[0], " ");
  }

  // Recurring due phrase
  const recMatch =
    /\bevery\s+(?:day|weekday|week|month|year|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i.exec(
      title,
    );
  if (recMatch) {
    dueString = recMatch[0];
    isRecurring = true;
    title = title.replace(recMatch[0], " ");
  } else {
    const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(title);
    if (isoMatch) {
      dueDate = isoMatch[1];
      dueString = isoMatch[1];
      title = title.replace(isoMatch[0], " ");
    } else {
      const relMatch =
        /\b(today|tomorrow|next\s+week|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i.exec(
          title,
        );
      if (relMatch) {
        const kw = relMatch[1].toLowerCase();
        const target = new Date(now.getTime());
        if (kw === "today") {
          dueDate = toIsoDate(target);
          dueString = "today";
        } else if (kw === "tomorrow") {
          target.setDate(target.getDate() + 1);
          dueDate = toIsoDate(target);
          dueString = "tomorrow";
        } else if (kw.startsWith("next")) {
          target.setDate(target.getDate() + 7);
          dueDate = toIsoDate(target);
          dueString = "next week";
        } else {
          dueString = relMatch[1];
          const dayMap: Record<string, number> = {
            sun: 0,
            mon: 1,
            tue: 2,
            wed: 3,
            thu: 4,
            fri: 5,
            sat: 6,
          };
          const wanted = dayMap[kw.slice(0, 3)];
          if (wanted !== undefined) {
            let delta = (wanted - target.getDay() + 7) % 7;
            if (delta === 0) delta = 7;
            target.setDate(target.getDate() + delta);
            dueDate = toIsoDate(target);
          }
        }
        title = title.replace(relMatch[0], " ");
      }
    }
  }

  return {
    title: title.replace(/\s+/g, " ").trim(),
    dueString,
    dueDate,
    isRecurring,
    priority,
    assignee,
    labels,
    project,
  };
}
