const TAG_TRIGGER_RE = /(?:^|[\s(\[{"',;:])#([a-zA-Z][\w\-/]*)$/;

/**
 * Detects an active `#tag` typing trigger immediately before the cursor.
 * Deliberately requires at least one leading letter (`#a..z`) so ATX Markdown headings
 * (`# `, `## `) and numeric references (`#123`) never open the tag autocomplete menu.
 */
export function detectTagTrigger(
  textBeforeCursor: string,
): { query: string; charCount: number } | null {
  const m = TAG_TRIGGER_RE.exec(textBeforeCursor);
  if (!m) return null;
  const query = m[1];
  return { query, charCount: query.length + 1 };
}

export function normalizeTagNameClient(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^#+/, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  if (!cleaned || cleaned.includes("//")) return null;
  if (!/^[a-zA-Z][\w\-/]*$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Mirrors Rust `rename_tag_in_markdown`: renames `#old` and nested `#old/...`
 * tags across prose while preserving headings, code blocks, inline code, and URLs.
 */
export function renameTagInMarkdownClient(
  md: string,
  oldTag: string,
  newTag: string,
): string {
  const oldNorm = normalizeTagNameClient(oldTag);
  const newNorm = normalizeTagNameClient(newTag);
  if (!oldNorm || !newNorm || oldNorm === newNorm) return md;

  const oldPrefix = `${oldNorm}/`;
  const lines = md.split(/(\r?\n)/);
  let fence: string | null = null;

  for (let idx = 0; idx < lines.length; idx += 2) {
    const line = lines[idx];
    const trimmed = line.trimStart();
    if (fence) {
      if (trimmed.startsWith(fence) && trimmed.slice(fence.length).trim() === "") {
        fence = null;
      }
      continue;
    }
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      fence = trimmed.slice(0, 3);
      continue;
    }
    if (line.startsWith("    ") || line.startsWith("\t")) continue;
    if (/^#{1,6}\s/.test(trimmed)) continue;

    lines[idx] = renameTagsInLine(line, oldNorm, oldPrefix, newNorm);
  }

  return lines.join("");
}

function renameTagsInLine(
  line: string,
  oldNorm: string,
  oldPrefix: string,
  newNorm: string,
): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      const start = i;
      while (i < line.length && line[i] === "`") i++;
      const tickLen = i - start;
      let closeEnd = -1;
      let j = i;
      while (j < line.length) {
        if (line[j] === "`") {
          const cs = j;
          while (j < line.length && line[j] === "`") j++;
          if (j - cs === tickLen) {
            closeEnd = j;
            break;
          }
        } else {
          j++;
        }
      }
      if (closeEnd >= 0) {
        out += line.slice(start, closeEnd);
        i = closeEnd;
      } else {
        out += line.slice(start, i);
      }
      continue;
    }

    if (line[i] === "]" && line[i + 1] === "(") {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < line.length && depth > 0) {
        if (line[i] === "(") depth++;
        else if (line[i] === ")") depth--;
        i++;
      }
      out += line.slice(start, i);
      continue;
    }

    if (line[i] === "#") {
      const prevOk = i === 0 || /[\s(\[{"',;:]/.test(line[i - 1]);
      if (prevOk && i + 1 < line.length && /[a-zA-Z]/.test(line[i + 1])) {
        const start = i + 1;
        let end = start;
        while (end < line.length && /[\w\-/]/.test(line[end])) end++;
        const raw = line.slice(start, end);
        const trimmed = raw.replace(/\/+$/, "");
        const trailing = raw.slice(trimmed.length);
        const lower = trimmed.toLowerCase();
        if (lower === oldNorm) {
          out += `#${newNorm}${trailing}`;
          i = end;
          continue;
        }
        if (lower.startsWith(oldPrefix)) {
          const suffix = trimmed.slice(oldPrefix.length);
          out += `#${newNorm}/${suffix}${trailing}`;
          i = end;
          continue;
        }
      }
    }

    out += line[i];
    i++;
  }
  return out;
}
