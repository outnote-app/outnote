import type { JSONContent } from "@tiptap/core";
import { DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { TableKit } from "@tiptap/extension-table";
import TaskList from "@tiptap/extension-task-list";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import katex from "katex";
import { all, createLowlight } from "lowlight";
import {
  api,
  isHexColorToken,
  isTauri,
  pickSaveHtmlPath,
  pickSavePdfPath,
  slugifyFilename,
} from "./api";
import {
  classifyAttachmentKind,
  formatFileSize,
  OutNoteAttachment,
} from "./attachmentExtension";
import { resolveAttachmentSrc } from "./attachments";
import { Callout } from "./calloutExtension";
import { extractDisplayEmoji } from "./emojiIcons";
import { OutNoteImage } from "./imageExtension";
import {
  OutNoteDetails,
  OutNoteHighlight,
  OutNoteItalic,
  OutNoteSubscript,
  OutNoteSuperscript,
  OutNoteTaskItem,
} from "./markdownExtensions";
import { OutNoteMathBlock, OutNoteMathInline } from "./mathExtension";
import { OutlineMention } from "./mentionExtension";
import { TodoistTaskLink } from "./todoistLinkExtension";
import type { FontFamilyId, Note, ThemeId, Workspace } from "./types";

export type ExportFormat = "pdf" | "html" | "markdown";
export type ExportPageSize = "letter" | "a4";

export interface NoteExportOptions {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  fontSize?: number;
  lineHeight?: number;
  includeHeader?: boolean;
  embedImages?: boolean;
  expandToggles?: boolean;
  pageSize?: ExportPageSize;
  forPrint?: boolean;
}

export interface NoteExportContext {
  note: Note;
  workspace?: Workspace | null;
  collectionName?: string | null;
  resolveImageSrc?: (rawSrc: string) => Promise<string>;
  renderMermaidSvg?: (code: string, theme: ThemeId) => Promise<string | null>;
}

export interface BuiltExportDocument {
  title: string;
  suggestedHtmlName: string;
  suggestedPdfName: string;
  css: string;
  bodyHtml: string;
  html: string;
}

export interface ExportOutcome {
  cancelled?: boolean;
  filename: string;
  mode: "file" | "print";
}

const lowlight = createLowlight(all);

let cachedManager: MarkdownManager | null = null;

function getExportMarkdownManager(): MarkdownManager {
  if (cachedManager) return cachedManager;
  cachedManager = new MarkdownManager({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        italic: false,
        link: {
          openOnClick: false,
          autolink: true,
        },
      }),
      OutNoteItalic,
      Callout,
      OutlineMention,
      TodoistTaskLink,
      OutNoteMathInline,
      OutNoteMathBlock,
      OutNoteHighlight,
      OutNoteSubscript,
      OutNoteSuperscript,
      TaskList,
      OutNoteTaskItem.configure({ nested: true }),
      OutNoteDetails,
      DetailsSummary,
      DetailsContent,
      TableKit,
      OutNoteImage,
      OutNoteAttachment,
      CodeBlockLowlight.configure({ lowlight }),
    ],
  });
  return cachedManager;
}

export function defaultExportPageSize(): ExportPageSize {
  if (typeof navigator === "undefined") return "letter";
  const lang = (navigator.language || "en-US").toLowerCase();
  if (
    lang.endsWith("-us") ||
    lang.endsWith("-ca") ||
    lang.endsWith("-mx") ||
    lang === "en"
  ) {
    return "letter";
  }
  return "a4";
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strictly sanitizes URLs emitted into exported HTML `href` or `src` attributes.
 * Blocks `javascript:`, `vbscript:`, `data:text/html`, and other active schemes.
 */
export function sanitizeExportUrl(
  rawUrl: string | null | undefined,
  opts?: { allowDataImage?: boolean },
): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return trimmed;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:")
  ) {
    return trimmed;
  }
  if (
    opts?.allowDataImage &&
    /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml|bmp|avif|x-icon);base64,/i.test(trimmed)
  ) {
    return trimmed;
  }
  // Allow plain relative asset paths only when they contain no scheme prefix
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return null;
}

function slugifyHeadingId(text: string, seen: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section";
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

function extractPlainText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractPlainText).join("");
}

function normalizeTitleForComparison(raw: string): string {
  return raw
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "")
    .trim()
    .toLowerCase();
}

interface HastNode {
  type?: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] | string };
  children?: HastNode[];
}

function hastToHtml(node: HastNode): string {
  if (node.type === "text") {
    return escapeHtml(node.value || "");
  }
  if (node.type === "element" && node.tagName) {
    const tag = node.tagName.replace(/[^a-zA-Z0-9-]/g, "");
    const rawCls = node.properties?.className;
    const classes = Array.isArray(rawCls)
      ? rawCls.join(" ")
      : typeof rawCls === "string"
        ? rawCls
        : "";
    const clsAttr = classes ? ` class="${escapeHtml(classes)}"` : "";
    const inner = (node.children || []).map(hastToHtml).join("");
    return `<${tag}${clsAttr}>${inner}</${tag}>`;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(hastToHtml).join("");
  }
  return "";
}

function highlightCodeToHtml(code: string, language?: string | null): string {
  const lang = (language || "").trim().toLowerCase();
  try {
    const tree =
      lang && lowlight.registered(lang)
        ? lowlight.highlight(lang, code)
        : lang
          ? lowlight.highlightAuto(code)
          : null;
    if (tree) {
      return hastToHtml(tree as unknown as HastNode);
    }
  } catch {
    // Fall back cleanly to plain escaped code
  }
  return escapeHtml(code);
}

function renderLatexForExport(
  latex: string,
  displayMode: boolean,
  forPrint: boolean,
): string {
  const trimmed = latex.trim();
  if (!trimmed) return "";
  try {
    return katex.renderToString(trimmed, {
      throwOnError: false,
      displayMode,
      strict: "ignore",
      output: forPrint ? "htmlAndMathml" : "mathml",
    });
  } catch {
    return `<code>${escapeHtml(trimmed)}</code>`;
  }
}

let mermaidExportCounter = 0;

async function defaultRenderMermaidSvg(
  code: string,
  theme: ThemeId,
): Promise<string | null> {
  if (!code.trim() || typeof document === "undefined") return null;
  try {
    const mod = await import("mermaid");
    const mermaid = mod.default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme === "dark-graphite" ? "dark" : "neutral",
      sequence: { mirrorActors: false },
    });
    const renderId = `outnote-export-mmd-${Date.now()}-${++mermaidExportCounter}`;
    const rendered = await mermaid.render(renderId, code);
    const svg = (rendered?.svg || "").trim();
    if (!svg || !svg.includes("<svg")) return null;
    // Belt-and-suspenders guard against active tags
    if (/<script\b/i.test(svg)) return null;
    return svg;
  } catch {
    return null;
  }
}

const INLINE_TAG_RE = /(?:^|[\s(\[{"',;:])(#[a-zA-Z][\w\-/]*)/g;
const WIKI_LINK_RE = /\[\[([^\]\n]+)\]\]/g;
const BARE_URL_RE = /(?:https?:\/\/|mailto:)[^\s)\]>"]+/gi;

/**
 * Decorates plain prose text with Bear-style `#tag` pills and `[[Wiki Link]]` spans,
 * mirroring `src/lib/tagDecoration.ts` while safely escaping all surrounding text.
 */
function renderDecoratedPlainText(text: string, allowTags: boolean): string {
  if (!text) return "";

  interface SpanMatch {
    start: number;
    end: number;
    html: string;
  }

  const spans: SpanMatch[] = [];

  WIKI_LINK_RE.lastIndex = 0;
  let wikiMatch: RegExpExecArray | null;
  while ((wikiMatch = WIKI_LINK_RE.exec(text)) !== null) {
    const target = wikiMatch[1].trim();
    if (!target) continue;
    spans.push({
      start: wikiMatch.index,
      end: wikiMatch.index + wikiMatch[0].length,
      html: `<span class="outnote-wiki-link">${escapeHtml(wikiMatch[0])}</span>`,
    });
  }

  if (allowTags) {
    const urlRanges: Array<[number, number]> = [];
    BARE_URL_RE.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = BARE_URL_RE.exec(text)) !== null) {
      urlRanges.push([urlMatch.index, urlMatch.index + urlMatch[0].length]);
    }

    INLINE_TAG_RE.lastIndex = 0;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = INLINE_TAG_RE.exec(text)) !== null) {
      const token = tagMatch[1];
      const offsetInMatch = tagMatch[0].indexOf(token);
      const localStart = tagMatch.index + offsetInMatch;
      if (localStart > 0 && text[localStart - 1] === "\\") continue;
      if (urlRanges.some(([u0, u1]) => localStart >= u0 && localStart < u1)) continue;
      const cleaned = token.slice(1).replace(/^\/+|\/+$/g, "").toLowerCase();
      if (!cleaned || cleaned.includes("//") || isHexColorToken(cleaned)) continue;
      const localEnd = localStart + token.length;
      if (spans.some((s) => localStart < s.end && localEnd > s.start)) continue;
      spans.push({
        start: localStart,
        end: localEnd,
        html: `<span class="outnote-inline-tag">${escapeHtml(token)}</span>`,
      });
    }
  }

  if (spans.length === 0) return escapeHtml(text);

  spans.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const s of spans) {
    if (s.start < cursor) continue;
    if (s.start > cursor) {
      out += escapeHtml(text.slice(cursor, s.start));
    }
    out += s.html;
    cursor = s.end;
  }
  if (cursor < text.length) {
    out += escapeHtml(text.slice(cursor));
  }
  return out;
}

const CHECKBOX_UNCHECKED_SVG =
  '<svg class="outnote-task-svg" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" stroke="currentColor" stroke-width="1.5"/></svg>';
const CHECKBOX_CHECKED_SVG =
  '<svg class="outnote-task-svg outnote-task-svg-checked" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="3.5" fill="currentColor"/><path d="M4.5 8.2L6.9 10.6L11.6 5.6" stroke="var(--accent-text)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function formatExportDate(iso: string | undefined | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return null;
  }
}

function collectAssets(
  node: JSONContent,
  imageUrls: Set<string>,
  mermaidSources: Set<string>,
) {
  if (node.type === "image") {
    const src = typeof node.attrs?.src === "string" ? node.attrs.src.trim() : "";
    if (src) imageUrls.add(src);
  } else if (node.type === "codeBlock") {
    const lang = String(node.attrs?.language || "").toLowerCase();
    if (lang === "mermaid") {
      const code = extractPlainText(node).trim();
      if (code) mermaidSources.add(code);
    }
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectAssets(child, imageUrls, mermaidSources);
    }
  }
}

interface RenderEnv {
  workspace: Workspace | null;
  options: Required<
    Pick<
      NoteExportOptions,
      "theme" | "fontFamily" | "fontSize" | "lineHeight" | "includeHeader" | "embedImages" | "expandToggles" | "pageSize" | "forPrint"
    >
  >;
  resolvedImages: Map<string, string>;
  mermaidSvgs: Map<string, string>;
  headingIds: Map<string, number>;
}

function renderInlineNode(
  node: JSONContent,
  env: RenderEnv,
  inHeading: boolean,
): string {
  if (node.type === "text") {
    const rawText = node.text || "";
    const marks = Array.isArray(node.marks) ? node.marks : [];
    const hasCodeOrLink = marks.some(
      (m) => m.type === "code" || m.type === "link",
    );
    let html = hasCodeOrLink
      ? escapeHtml(rawText)
      : renderDecoratedPlainText(rawText, !inHeading);

    for (const mark of marks) {
      switch (mark.type) {
        case "bold":
          html = `<strong>${html}</strong>`;
          break;
        case "italic":
          html = `<em>${html}</em>`;
          break;
        case "underline":
          html = `<u>${html}</u>`;
          break;
        case "strike":
          html = `<s>${html}</s>`;
          break;
        case "highlight":
          html = `<mark>${html}</mark>`;
          break;
        case "subscript":
          html = `<sub>${html}</sub>`;
          break;
        case "superscript":
          html = `<sup>${html}</sup>`;
          break;
        case "code":
          html = `<code>${html}</code>`;
          break;
        case "link": {
          const href = sanitizeExportUrl(
            typeof mark.attrs?.href === "string" ? mark.attrs.href : "",
          );
          if (href) {
            html = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
          }
          break;
        }
        default:
          break;
      }
    }
    return html;
  }

  if (node.type === "hardBreak") {
    return "<br />";
  }

  if (node.type === "mathInline") {
    const latex = String(node.attrs?.latex ?? "");
    const rendered = renderLatexForExport(latex, false, env.options.forPrint);
    return `<span class="outnote-math-inline">${rendered}</span>`;
  }

  if (node.type === "outlineMention") {
    const mType = String(node.attrs?.mentionType || "user");
    const label = String(node.attrs?.label || "");
    const display =
      mType === "user" || mType === "group" ? `@${label}` : label;
    const rawHref =
      typeof node.attrs?.href === "string"
        ? node.attrs.href
        : mType === "document" && node.attrs?.modelId
          ? `/doc/${node.attrs.modelId}`
          : mType === "collection" && node.attrs?.modelId
            ? `/collection/${node.attrs.modelId}`
            : null;
    if (
      (mType === "document" || mType === "collection") &&
      rawHref &&
      env.workspace?.kind === "outline" &&
      env.workspace.baseUrl
    ) {
      const fullUrl = sanitizeExportUrl(
        `${env.workspace.baseUrl.replace(/\/$/, "")}${rawHref}`,
      );
      if (fullUrl) {
        return `<a class="outnote-mention" data-mention-type="${escapeHtml(mType)}" href="${escapeHtml(fullUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>`;
      }
    }
    return `<span class="outnote-mention" data-mention-type="${escapeHtml(mType)}">${escapeHtml(display)}</span>`;
  }

  if (node.type === "todoistTaskLink") {
    const label = String(node.attrs?.label || "Todoist");
    return `<span class="outnote-todoist-pill">${escapeHtml(label)}</span>`;
  }

  if (node.type === "image") {
    return renderImageNode(node, env);
  }

  if (Array.isArray(node.content)) {
    return node.content
      .map((child) => renderInlineNode(child, env, inHeading))
      .join("");
  }
  return "";
}

function renderImageNode(node: JSONContent, env: RenderEnv): string {
  const rawSrc = typeof node.attrs?.src === "string" ? node.attrs.src.trim() : "";
  const resolved = env.resolvedImages.get(rawSrc) ?? rawSrc;
  const safeSrc = sanitizeExportUrl(resolved, { allowDataImage: true });
  if (!safeSrc) return "";

  const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
  const title =
    typeof node.attrs?.title === "string" && node.attrs.title.trim()
      ? node.attrs.title.trim()
      : null;
  const width =
    typeof node.attrs?.width === "number" &&
    Number.isFinite(node.attrs.width) &&
    node.attrs.width > 0
      ? Math.round(node.attrs.width)
      : null;

  const figureStyle = width
    ? ` style="width: ${width}px; max-width: 100%;"`
    : "";
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  const caption = title
    ? `<figcaption class="outnote-image-caption">${escapeHtml(title)}</figcaption>`
    : "";

  return `<figure class="outnote-image-block"${figureStyle}><img class="outnote-image-el" src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}"${titleAttr} />${caption}</figure>`;
}

function renderTableNode(node: JSONContent, env: RenderEnv): string {
  const rows = Array.isArray(node.content) ? node.content : [];
  if (rows.length === 0) return "";

  const renderRow = (row: JSONContent): string => {
    const cells = Array.isArray(row.content) ? row.content : [];
    const cellHtml = cells
      .map((cell) => {
        const tag = cell.type === "tableHeader" ? "th" : "td";
        const colspan =
          typeof cell.attrs?.colspan === "number" && cell.attrs.colspan > 1
            ? ` colspan="${cell.attrs.colspan}"`
            : "";
        const rowspan =
          typeof cell.attrs?.rowspan === "number" && cell.attrs.rowspan > 1
            ? ` rowspan="${cell.attrs.rowspan}"`
            : "";
        const inner = (cell.content || [])
          .map((child) => renderBlockNode(child, env))
          .join("");
        return `<${tag}${colspan}${rowspan}>${inner}</${tag}>`;
      })
      .join("");
    return `<tr>${cellHtml}</tr>`;
  };

  const headRows: JSONContent[] = [];
  const bodyRows: JSONContent[] = [];
  let inHead = true;
  for (const row of rows) {
    const cells = Array.isArray(row.content) ? row.content : [];
    const isHeaderRow =
      cells.length > 0 && cells.every((c) => c.type === "tableHeader");
    if (inHead && isHeaderRow) {
      headRows.push(row);
    } else {
      inHead = false;
      bodyRows.push(row);
    }
  }

  const thead =
    headRows.length > 0
      ? `<thead>${headRows.map(renderRow).join("")}</thead>`
      : "";
  const tbody =
    bodyRows.length > 0
      ? `<tbody>${bodyRows.map(renderRow).join("")}</tbody>`
      : "";
  return `<div class="outnote-table-wrap"><table>${thead}${tbody}</table></div>`;
}

function renderBlockNode(node: JSONContent, env: RenderEnv): string {
  const children = Array.isArray(node.content) ? node.content : [];

  switch (node.type) {
    case "heading": {
      const level = Math.max(
        1,
        Math.min(6, Number(node.attrs?.level) || 1),
      );
      const plain = extractPlainText(node).trim();
      const id = slugifyHeadingId(plain, env.headingIds);
      const inner = children
        .map((c) => renderInlineNode(c, env, true))
        .join("");
      return `<h${level} id="${escapeHtml(id)}">${inner}</h${level}>`;
    }

    case "paragraph": {
      // Unwrap standalone image-only paragraphs so <figure> isn't nested inside <p>
      if (children.length === 1 && children[0].type === "image") {
        return renderImageNode(children[0], env);
      }
      const inner = children
        .map((c) => renderInlineNode(c, env, false))
        .join("");
      if (!inner) {
        return '<p class="outnote-empty-line">&nbsp;</p>';
      }
      return `<p>${inner}</p>`;
    }

    case "blockquote": {
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<blockquote>${inner}</blockquote>`;
    }

    case "bulletList": {
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<ul>${inner}</ul>`;
    }

    case "orderedList": {
      const start =
        typeof node.attrs?.start === "number" && node.attrs.start !== 1
          ? ` start="${node.attrs.start}"`
          : "";
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<ol${start}>${inner}</ol>`;
    }

    case "listItem": {
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<li>${inner}</li>`;
    }

    case "taskList": {
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<ul class="outnote-task-list">${inner}</ul>`;
    }

    case "taskItem": {
      const checked = Boolean(node.attrs?.checked);
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<li class="outnote-task-item" data-checked="${checked ? "true" : "false"}"><span class="outnote-task-box" aria-hidden="true">${checked ? CHECKBOX_CHECKED_SVG : CHECKBOX_UNCHECKED_SVG}</span><div class="outnote-task-content">${inner}</div></li>`;
    }

    case "codeBlock": {
      const lang = String(node.attrs?.language || "").trim();
      const code = extractPlainText(node);
      if (lang.toLowerCase() === "mermaid") {
        const svg = env.mermaidSvgs.get(code.trim());
        if (svg) {
          return `<figure class="outnote-mermaid-card"><div class="outnote-mermaid-svg">${svg}</div></figure>`;
        }
      }
      const highlighted = highlightCodeToHtml(code, lang);
      const langClass = lang ? ` language-${escapeHtml(lang)}` : "";
      const langLabel = lang
        ? `<div class="outnote-code-lang">${escapeHtml(lang)}</div>`
        : "";
      return `<pre class="outnote-code-block">${langLabel}<code class="hljs${langClass}">${highlighted}</code></pre>`;
    }

    case "callout": {
      const rawTone = String(node.attrs?.tone || "info");
      const tone = ["info", "tip", "warning", "success"].includes(rawTone)
        ? rawTone
        : "info";
      const inner = children.map((c) => renderBlockNode(c, env)).join("");
      return `<div class="outnote-callout" data-callout-tone="${tone}">${inner}</div>`;
    }

    case "details": {
      const summaryNode = children.find((c) => c.type === "detailsSummary");
      const contentNode = children.find((c) => c.type === "detailsContent");
      const summaryHtml = summaryNode
        ? (summaryNode.content || [])
            .map((c) => renderInlineNode(c, env, false))
            .join("")
        : "Details";
      const bodyHtml = contentNode
        ? (contentNode.content || [])
            .map((c) => renderBlockNode(c, env))
            .join("")
        : "";
      const openAttr = env.options.expandToggles ? " open" : "";
      return `<details class="outnote-details"${openAttr}><summary>${summaryHtml || "Details"}</summary><div class="outnote-details-body">${bodyHtml}</div></details>`;
    }

    case "table":
      return renderTableNode(node, env);

    case "horizontalRule":
      return "<hr />";

    case "image":
      return renderImageNode(node, env);

    case "mathBlock": {
      const latex = String(node.attrs?.latex ?? "");
      const rendered = renderLatexForExport(latex, true, env.options.forPrint);
      return `<div class="outnote-math-block">${rendered}</div>`;
    }

    case "fileAttachment": {
      const title = String(node.attrs?.title || "Attachment");
      const href = String(node.attrs?.href || "");
      const size = typeof node.attrs?.size === "number" ? node.attrs.size : null;
      const info = classifyAttachmentKind(title, href);
      const sizeLabel = formatFileSize(size);
      const meta = sizeLabel
        ? `${info.badge} · ${sizeLabel}`
        : `${info.badge} attachment`;

      let resolvedHref: string | null = null;
      if (href.startsWith("http://") || href.startsWith("https://")) {
        resolvedHref = sanitizeExportUrl(href);
      } else if (
        href.startsWith("/api/attachments.redirect") &&
        env.workspace?.kind === "outline" &&
        env.workspace.baseUrl
      ) {
        resolvedHref = sanitizeExportUrl(
          `${env.workspace.baseUrl.replace(/\/$/, "")}${href}`,
        );
      }

      const titleMarkup = resolvedHref
        ? `<a class="outnote-attachment-title" href="${escapeHtml(resolvedHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>`
        : `<span class="outnote-attachment-title">${escapeHtml(title)}</span>`;

      return `<div class="outnote-attachment-card"><span class="outnote-attachment-badge" data-kind="${escapeHtml(info.kind)}">${escapeHtml(info.badge)}</span><div class="outnote-attachment-info">${titleMarkup}<span class="outnote-attachment-meta">${escapeHtml(meta)}</span></div></div>`;
    }

    default:
      if (children.length > 0) {
        return children.map((c) => renderBlockNode(c, env)).join("");
      }
      return "";
  }
}

const THEME_TOKENS: Record<
  ThemeId,
  {
    bg: string;
    surface: string;
    codeBg: string;
    tagBg: string;
    borderSubtle: string;
    borderStrong: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    accent: string;
    accentText: string;
    highlightBg: string;
    highlightText: string;
    calloutInfoBg: string;
    calloutInfoBorder: string;
    calloutTipBg: string;
    calloutTipBorder: string;
    calloutWarnBg: string;
    calloutWarnBorder: string;
    calloutSuccessBg: string;
    calloutSuccessBorder: string;
    mentionUserBg: string;
    mentionUserText: string;
    mentionGroupBg: string;
    mentionGroupText: string;
    mentionDateBg: string;
    mentionDateText: string;
    mentionLinkBg: string;
    todoistBg: string;
    todoistText: string;
    hljsKeyword: string;
    hljsString: string;
    hljsTitle: string;
    hljsNumber: string;
    hljsComment: string;
    colorScheme: "light" | "dark";
  }
> = {
  "paper-light": {
    bg: "#ffffff",
    surface: "#f7f6f4",
    codeBg: "#f5f3ef",
    tagBg: "rgba(217, 83, 79, 0.1)",
    borderSubtle: "rgba(34, 30, 26, 0.09)",
    borderStrong: "rgba(34, 30, 26, 0.22)",
    textPrimary: "#24201c",
    textSecondary: "#5c544b",
    textMuted: "#8a8076",
    accent: "#d44d49",
    accentText: "#ffffff",
    highlightBg: "rgba(250, 214, 92, 0.44)",
    highlightText: "inherit",
    calloutInfoBg: "#f3f6fb",
    calloutInfoBorder: "#6c90c2",
    calloutTipBg: "#f2f8f5",
    calloutTipBorder: "#559472",
    calloutWarnBg: "#fbf6eb",
    calloutWarnBorder: "#c9973e",
    calloutSuccessBg: "#f1f7f2",
    calloutSuccessBorder: "#4e8c5b",
    mentionUserBg: "rgba(212, 77, 73, 0.1)",
    mentionUserText: "#a53430",
    mentionGroupBg: "rgba(78, 122, 181, 0.12)",
    mentionGroupText: "#355f98",
    mentionDateBg: "rgba(34, 30, 26, 0.065)",
    mentionDateText: "#5c544b",
    mentionLinkBg: "rgba(34, 30, 26, 0.045)",
    todoistBg: "#f2f8f5",
    todoistText: "#2d7a56",
    hljsKeyword: "#c74a46",
    hljsString: "#3a7d56",
    hljsTitle: "#3567a6",
    hljsNumber: "#a66224",
    hljsComment: "#8b8177",
    colorScheme: "light",
  },
  "warm-sepia": {
    bg: "#fcf8f1",
    surface: "#f3ede2",
    codeBg: "#efe8da",
    tagBg: "rgba(188, 75, 58, 0.12)",
    borderSubtle: "rgba(74, 58, 40, 0.11)",
    borderStrong: "rgba(74, 58, 40, 0.24)",
    textPrimary: "#2e241b",
    textSecondary: "#62503e",
    textMuted: "#8c7863",
    accent: "#b94a38",
    accentText: "#ffffff",
    highlightBg: "rgba(238, 198, 72, 0.38)",
    highlightText: "inherit",
    calloutInfoBg: "#eeeef2",
    calloutInfoBorder: "#63799a",
    calloutTipBg: "#e9efe9",
    calloutTipBorder: "#537e62",
    calloutWarnBg: "#f6ecd6",
    calloutWarnBorder: "#bd8b34",
    calloutSuccessBg: "#e9efe9",
    calloutSuccessBorder: "#4f7e58",
    mentionUserBg: "rgba(185, 74, 56, 0.12)",
    mentionUserText: "#8c3123",
    mentionGroupBg: "rgba(78, 108, 148, 0.13)",
    mentionGroupText: "#3c597e",
    mentionDateBg: "rgba(74, 58, 40, 0.08)",
    mentionDateText: "#62503e",
    mentionLinkBg: "rgba(74, 58, 40, 0.055)",
    todoistBg: "#e9efe9",
    todoistText: "#3b7350",
    hljsKeyword: "#b94a38",
    hljsString: "#3b7350",
    hljsTitle: "#3c597e",
    hljsNumber: "#9c5c20",
    hljsComment: "#8e7a65",
    colorScheme: "light",
  },
  "dark-graphite": {
    bg: "#232325",
    surface: "#1c1c1e",
    codeBg: "#18181a",
    tagBg: "rgba(232, 110, 104, 0.16)",
    borderSubtle: "rgba(255, 255, 255, 0.09)",
    borderStrong: "rgba(255, 255, 255, 0.2)",
    textPrimary: "#ece9e3",
    textSecondary: "#bbb4ab",
    textMuted: "#8b847d",
    accent: "#e86e68",
    accentText: "#18181a",
    highlightBg: "rgba(235, 192, 74, 0.28)",
    highlightText: "#fbf4dd",
    calloutInfoBg: "rgba(108, 148, 204, 0.13)",
    calloutInfoBorder: "#76a1dc",
    calloutTipBg: "rgba(94, 168, 128, 0.13)",
    calloutTipBorder: "#78c49b",
    calloutWarnBg: "rgba(214, 168, 78, 0.13)",
    calloutWarnBorder: "#deb464",
    calloutSuccessBg: "rgba(94, 168, 114, 0.13)",
    calloutSuccessBorder: "#78c48d",
    mentionUserBg: "rgba(232, 110, 104, 0.16)",
    mentionUserText: "#f3a19d",
    mentionGroupBg: "rgba(124, 166, 224, 0.16)",
    mentionGroupText: "#9ec0f0",
    mentionDateBg: "rgba(255, 255, 255, 0.08)",
    mentionDateText: "#c9c3ba",
    mentionLinkBg: "rgba(255, 255, 255, 0.06)",
    todoistBg: "rgba(94, 168, 128, 0.13)",
    todoistText: "#74c69d",
    hljsKeyword: "#f08a84",
    hljsString: "#8ad1a6",
    hljsTitle: "#8ab8f0",
    hljsNumber: "#e6b37d",
    hljsComment: "#8b847d",
    colorScheme: "dark",
  },
};

const FONT_STACKS: Record<FontFamilyId, string> = {
  sans: '"Inter", "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
  serif: '"Charter", "Georgia", "Iowan Old Style", "Palatino Linotype", serif',
  mono: '"JetBrains Mono", "Cascadia Code", "Consolas", ui-monospace, monospace',
};

/**
 * Generates self-contained Bear-inspired editorial CSS scoped cleanly under `.outnote-export-doc`
 * so the exact same stylesheet works both in standalone `.html` files AND inside `#outnote-print-root`
 * without leaking into the live OutNote app shell.
 */
export function buildNoteExportStyles(options: {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  fontSize?: number;
  lineHeight?: number;
  pageSize?: ExportPageSize;
  standalone?: boolean;
}): string {
  const t = THEME_TOKENS[options.theme] ?? THEME_TOKENS["paper-light"];
  const bodyFont = FONT_STACKS[options.fontFamily] ?? FONT_STACKS.sans;
  const fontSize = Math.max(12, Math.min(20, options.fontSize ?? 15));
  const lineHeight = Math.max(1.35, Math.min(2.1, options.lineHeight ?? 1.65));
  const pageSizeCss = options.pageSize === "a4" ? "A4 portrait" : "letter portrait";

  const standaloneReset = options.standalone
    ? `
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: ${t.bg};
  color: ${t.textPrimary};
  color-scheme: ${t.colorScheme};
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
`
    : "";

  return `${standaloneReset}
@page {
  size: ${pageSizeCss};
  margin: 16mm 18mm;
}

.outnote-export-doc {
  --bg: ${t.bg};
  --surface: ${t.surface};
  --code-bg: ${t.codeBg};
  --tag-bg: ${t.tagBg};
  --border-subtle: ${t.borderSubtle};
  --border-strong: ${t.borderStrong};
  --text-primary: ${t.textPrimary};
  --text-secondary: ${t.textSecondary};
  --text-muted: ${t.textMuted};
  --accent: ${t.accent};
  --accent-text: ${t.accentText};
  --highlight-bg: ${t.highlightBg};
  --highlight-text: ${t.highlightText};
  --callout-info-bg: ${t.calloutInfoBg};
  --callout-info-border: ${t.calloutInfoBorder};
  --callout-tip-bg: ${t.calloutTipBg};
  --callout-tip-border: ${t.calloutTipBorder};
  --callout-warn-bg: ${t.calloutWarnBg};
  --callout-warn-border: ${t.calloutWarnBorder};
  --callout-success-bg: ${t.calloutSuccessBg};
  --callout-success-border: ${t.calloutSuccessBorder};
  --mention-user-bg: ${t.mentionUserBg};
  --mention-user-text: ${t.mentionUserText};
  --mention-group-bg: ${t.mentionGroupBg};
  --mention-group-text: ${t.mentionGroupText};
  --mention-date-bg: ${t.mentionDateBg};
  --mention-date-text: ${t.mentionDateText};
  --mention-link-bg: ${t.mentionLinkBg};
  --todoist-bg: ${t.todoistBg};
  --todoist-text: ${t.todoistText};
  --font-sans: ${FONT_STACKS.sans};
  --font-mono: ${FONT_STACKS.mono};
  --body-font: ${bodyFont};
  --body-size: ${fontSize}px;
  --body-line-height: ${lineHeight};
  background: var(--bg);
  color: var(--text-primary);
  font-family: var(--body-font);
  font-size: var(--body-size);
  line-height: var(--body-line-height);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

.outnote-export-doc .outnote-export-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 52px 28px 72px;
}

.outnote-export-doc .outnote-export-header {
  margin-bottom: 1.55em;
  padding-bottom: 1.05em;
  border-bottom: 1px solid var(--border-subtle);
}

.outnote-export-doc .outnote-export-title-row {
  display: flex;
  align-items: baseline;
  gap: 0.36em;
}

.outnote-export-doc .outnote-export-icon {
  font-size: 1.5em;
  line-height: 1.15;
  flex-shrink: 0;
}

.outnote-export-doc .outnote-export-title {
  margin: 0;
  font-size: 1.9em;
  font-weight: 700;
  letter-spacing: -0.028em;
  line-height: 1.2;
  color: var(--text-primary);
}

.outnote-export-doc .outnote-export-meta {
  margin-top: 0.55em;
  font-family: var(--font-sans);
  font-size: 0.8em;
  color: var(--text-muted);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45em;
}

.outnote-export-doc .outnote-export-body > *:first-child {
  margin-top: 0;
}

.outnote-export-doc .outnote-export-body p {
  margin: 0.56em 0;
  orphans: 3;
  widows: 3;
}

.outnote-export-doc .outnote-export-body p.outnote-empty-line {
  margin: 0.25em 0;
  line-height: 1;
}

.outnote-export-doc .outnote-export-body h1,
.outnote-export-doc .outnote-export-body h2,
.outnote-export-doc .outnote-export-body h3,
.outnote-export-doc .outnote-export-body h4,
.outnote-export-doc .outnote-export-body h5,
.outnote-export-doc .outnote-export-body h6 {
  font-weight: 700;
  letter-spacing: -0.022em;
  line-height: 1.28;
  color: var(--text-primary);
  break-after: avoid;
  page-break-after: avoid;
}

.outnote-export-doc .outnote-export-body h1 { font-size: 1.5em; margin: 1.4em 0 0.35em; }
.outnote-export-doc .outnote-export-body h2 { font-size: 1.26em; margin: 1.3em 0 0.3em; }
.outnote-export-doc .outnote-export-body h3 { font-size: 1.09em; margin: 1.15em 0 0.25em; }
.outnote-export-doc .outnote-export-body h4 { font-size: 0.99em; margin: 1em 0 0.2em; color: var(--text-secondary); }
.outnote-export-doc .outnote-export-body h5,
.outnote-export-doc .outnote-export-body h6 { font-size: 0.92em; margin: 0.9em 0 0.2em; color: var(--text-secondary); }

.outnote-export-doc .outnote-export-body a:not(.outnote-mention):not(.outnote-attachment-title) {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
}

.outnote-export-doc .outnote-export-body strong { font-weight: 650; }
.outnote-export-doc .outnote-export-body mark {
  background: var(--highlight-bg);
  color: var(--highlight-text);
  border-radius: 3px;
  padding: 0.03em 0.18em;
}
.outnote-export-doc .outnote-export-body u {
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1.25px;
}
.outnote-export-doc .outnote-export-body sub,
.outnote-export-doc .outnote-export-body sup {
  font-size: 0.75em;
  line-height: 0;
}

.outnote-export-doc .outnote-inline-tag {
  color: var(--accent);
  background: var(--tag-bg);
  border-radius: 5px;
  padding: 0.03em 0.34em;
  font-size: 0.91em;
  font-weight: 500;
}

.outnote-export-doc .outnote-wiki-link {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 3px;
}

.outnote-export-doc .outnote-export-body blockquote {
  margin: 0.85em 0;
  padding: 0.2em 0 0.2em 1.05em;
  border-left: 3px solid var(--accent);
  color: var(--text-secondary);
}
.outnote-export-doc .outnote-export-body blockquote > *:first-child { margin-top: 0; }
.outnote-export-doc .outnote-export-body blockquote > *:last-child { margin-bottom: 0; }

.outnote-export-doc .outnote-export-body ul,
.outnote-export-doc .outnote-export-body ol {
  margin: 0.4em 0 0.6em;
  padding-left: 1.45em;
}
.outnote-export-doc .outnote-export-body ul { list-style: disc; }
.outnote-export-doc .outnote-export-body ol { list-style: decimal; }
.outnote-export-doc .outnote-export-body li { margin: 0.2em 0; }
.outnote-export-doc .outnote-export-body li > p { margin: 0.1em 0; }
.outnote-export-doc .outnote-export-body li > p:first-child { margin-top: 0; }
.outnote-export-doc .outnote-export-body li > p:last-child { margin-bottom: 0; }

.outnote-export-doc .outnote-export-body ul.outnote-task-list {
  list-style: none;
  padding-left: 0.1em;
  margin: 0.45em 0 0.65em;
}
.outnote-export-doc .outnote-export-body ul.outnote-task-list ul.outnote-task-list {
  padding-left: 1.55em;
  margin: 0.2em 0 0.1em;
}
.outnote-export-doc .outnote-task-item {
  display: flex;
  align-items: flex-start;
  gap: 0.56em;
  margin: 0.26em 0;
}
.outnote-export-doc .outnote-task-box {
  height: calc(var(--body-line-height) * 1em);
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--border-strong);
}
.outnote-export-doc .outnote-task-item[data-checked="true"] > .outnote-task-box {
  color: var(--accent);
}
.outnote-export-doc .outnote-task-item[data-checked="true"] > .outnote-task-content {
  color: var(--text-muted);
  text-decoration: line-through;
  text-decoration-color: var(--border-strong);
}
.outnote-export-doc .outnote-task-content {
  flex: 1;
  min-width: 0;
}
.outnote-export-doc .outnote-task-content > p {
  margin: 0.1em 0;
}
.outnote-export-doc .outnote-task-content > p:first-child { margin-top: 0; }
.outnote-export-doc .outnote-task-content > p:last-child { margin-bottom: 0; }

.outnote-export-doc .outnote-export-body code {
  font-family: var(--font-mono);
  font-size: 0.85em;
  background: var(--code-bg);
  border: 1px solid var(--border-subtle);
  padding: 0.08em 0.34em;
  border-radius: 5px;
  color: var(--text-primary);
}
.outnote-export-doc pre.outnote-code-block {
  position: relative;
  margin: 0.9em 0;
  padding: 0.9em 1.05em;
  border-radius: 10px;
  background: var(--code-bg);
  border: 1px solid var(--border-subtle);
  overflow-x: auto;
  line-height: 1.54;
  white-space: pre-wrap;
  word-break: break-word;
}
.outnote-export-doc pre.outnote-code-block code {
  background: transparent;
  border: none;
  padding: 0;
  border-radius: 0;
  font-size: 0.84em;
}
.outnote-export-doc .outnote-code-lang {
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  margin-bottom: 0.45em;
}

.outnote-export-doc .hljs-comment,
.outnote-export-doc .hljs-quote { color: ${t.hljsComment}; font-style: italic; }
.outnote-export-doc .hljs-keyword,
.outnote-export-doc .hljs-selector-tag,
.outnote-export-doc .hljs-subst { color: ${t.hljsKeyword}; }
.outnote-export-doc .hljs-string,
.outnote-export-doc .hljs-doctag,
.outnote-export-doc .hljs-regexp { color: ${t.hljsString}; }
.outnote-export-doc .hljs-title,
.outnote-export-doc .hljs-section,
.outnote-export-doc .hljs-function { color: ${t.hljsTitle}; }
.outnote-export-doc .hljs-number,
.outnote-export-doc .hljs-literal,
.outnote-export-doc .hljs-variable,
.outnote-export-doc .hljs-template-variable { color: ${t.hljsNumber}; }

.outnote-export-doc .outnote-callout {
  margin: 0.9em 0;
  padding: 0.78em 1.05em;
  border-radius: 10px;
  border-left: 3px solid var(--callout-info-border);
  background: var(--callout-info-bg);
  font-size: 0.95em;
  break-inside: avoid;
  page-break-inside: avoid;
}
.outnote-export-doc .outnote-callout[data-callout-tone="tip"] {
  border-left-color: var(--callout-tip-border);
  background: var(--callout-tip-bg);
}
.outnote-export-doc .outnote-callout[data-callout-tone="warning"] {
  border-left-color: var(--callout-warn-border);
  background: var(--callout-warn-bg);
}
.outnote-export-doc .outnote-callout[data-callout-tone="success"] {
  border-left-color: var(--callout-success-border);
  background: var(--callout-success-bg);
}
.outnote-export-doc .outnote-callout > *:first-child { margin-top: 0; }
.outnote-export-doc .outnote-callout > *:last-child { margin-bottom: 0; }

.outnote-export-doc details.outnote-details {
  display: block;
  margin: 0.85em 0;
  padding: 0.65em 0.95em;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--code-bg);
}
.outnote-export-doc details.outnote-details > summary {
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}
.outnote-export-doc .outnote-details-body {
  margin-top: 0.45em;
}
.outnote-export-doc .outnote-details-body > *:first-child { margin-top: 0; }
.outnote-export-doc .outnote-details-body > *:last-child { margin-bottom: 0; }

.outnote-export-doc .outnote-table-wrap {
  margin: 0.95em 0;
  overflow-x: auto;
}
.outnote-export-doc table {
  border-collapse: collapse;
  width: 100%;
  font-size: 0.91em;
  border: 1px solid var(--border-subtle);
}
.outnote-export-doc thead { display: table-header-group; }
.outnote-export-doc tr { break-inside: avoid; page-break-inside: avoid; }
.outnote-export-doc th,
.outnote-export-doc td {
  border: 1px solid var(--border-subtle);
  padding: 0.48em 0.78em;
  text-align: left;
  vertical-align: top;
}
.outnote-export-doc th {
  background: var(--code-bg);
  font-weight: 600;
  color: var(--text-primary);
}
.outnote-export-doc th > p,
.outnote-export-doc td > p { margin: 0; }

.outnote-export-doc hr {
  border: none;
  border-top: 1px solid var(--border-subtle);
  margin: 1.45em 0;
}

.outnote-export-doc figure.outnote-image-block {
  margin: 1em 0;
  max-width: 100%;
  break-inside: avoid;
  page-break-inside: avoid;
}
.outnote-export-doc img.outnote-image-el {
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
}
.outnote-export-doc .outnote-image-caption {
  margin-top: 0.45em;
  font-family: var(--font-sans);
  font-size: 0.8em;
  color: var(--text-muted);
  text-align: center;
}

.outnote-export-doc .outnote-math-inline {
  display: inline-block;
  padding: 0 0.14em;
}
.outnote-export-doc .outnote-math-block {
  margin: 0.95em 0;
  padding: 0.8em 1em;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--code-bg);
  text-align: center;
  overflow-x: auto;
  break-inside: avoid;
  page-break-inside: avoid;
}

.outnote-export-doc figure.outnote-mermaid-card {
  margin: 0.95em 0;
  padding: 1em;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--code-bg);
  break-inside: avoid;
  page-break-inside: avoid;
}
.outnote-export-doc .outnote-mermaid-svg {
  display: flex;
  justify-content: center;
  overflow-x: auto;
}
.outnote-export-doc .outnote-mermaid-svg svg {
  max-width: 100%;
  height: auto;
}

.outnote-export-doc .outnote-mention {
  display: inline-flex;
  align-items: center;
  padding: 0.03em 0.36em;
  margin: 0 0.06em;
  border-radius: 5px;
  font-size: 0.92em;
  font-weight: 500;
  text-decoration: none;
}
.outnote-export-doc .outnote-mention[data-mention-type="user"] {
  background: var(--mention-user-bg);
  color: var(--mention-user-text);
}
.outnote-export-doc .outnote-mention[data-mention-type="group"] {
  background: var(--mention-group-bg);
  color: var(--mention-group-text);
}
.outnote-export-doc .outnote-mention[data-mention-type="date"] {
  background: var(--mention-date-bg);
  color: var(--mention-date-text);
}
.outnote-export-doc .outnote-mention[data-mention-type="document"],
.outnote-export-doc .outnote-mention[data-mention-type="collection"] {
  background: var(--mention-link-bg);
  color: var(--text-primary);
  text-decoration: underline;
  text-decoration-color: var(--border-strong);
  text-underline-offset: 2px;
}

.outnote-export-doc .outnote-todoist-pill {
  display: inline-flex;
  align-items: center;
  margin-left: 0.35em;
  padding: 0.04em 0.44em;
  border-radius: 999px;
  background: var(--todoist-bg);
  color: var(--todoist-text);
  font-family: var(--font-sans);
  font-size: 0.78em;
  font-weight: 550;
}

.outnote-export-doc .outnote-attachment-card {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0.8em 0;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--surface);
  font-family: var(--font-sans);
  break-inside: avoid;
  page-break-inside: avoid;
}
.outnote-export-doc .outnote-attachment-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
  border-radius: 7px;
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
  background: var(--code-bg);
  color: var(--text-secondary);
}
.outnote-export-doc .outnote-attachment-badge[data-kind="pdf"] {
  background: var(--tag-bg);
  color: var(--accent);
}
.outnote-export-doc .outnote-attachment-badge[data-kind="doc"] {
  background: var(--mention-group-bg);
  color: var(--mention-group-text);
}
.outnote-export-doc .outnote-attachment-badge[data-kind="sheet"] {
  background: var(--todoist-bg);
  color: var(--todoist-text);
}
.outnote-export-doc .outnote-attachment-badge[data-kind="archive"] {
  background: var(--callout-warn-bg);
  color: var(--callout-warn-border);
}
.outnote-export-doc .outnote-attachment-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.outnote-export-doc .outnote-export-body .outnote-attachment-title {
  font-size: 0.88em;
  font-weight: 550;
  color: var(--text-primary);
  text-decoration: none;
}
.outnote-export-doc .outnote-export-body a.outnote-attachment-title:hover {
  text-decoration: underline;
  color: var(--accent);
}
.outnote-export-doc .outnote-attachment-meta {
  font-size: 0.74em;
  color: var(--text-muted);
}

@media print {
  .outnote-export-doc .outnote-export-page {
    max-width: none;
    margin: 0;
    padding: 0;
  }
  .outnote-export-doc details.outnote-details {
    break-inside: avoid;
  }
}
`;
}

export async function buildNoteExportDocument(
  ctx: NoteExportContext,
  options: NoteExportOptions,
): Promise<BuiltExportDocument> {
  const { note, workspace = null, collectionName = null } = ctx;
  const resolvedOpts = {
    theme: options.theme,
    fontFamily: options.fontFamily,
    fontSize: options.fontSize ?? 15,
    lineHeight: options.lineHeight ?? 1.65,
    includeHeader: options.includeHeader ?? true,
    embedImages: options.embedImages ?? true,
    expandToggles: options.expandToggles ?? Boolean(options.forPrint),
    pageSize: options.pageSize ?? defaultExportPageSize(),
    forPrint: Boolean(options.forPrint),
  };

  const title = (note.title || "Untitled").trim() || "Untitled";
  const manager = getExportMarkdownManager();
  const parsed = manager.parse(note.contentMd || "") as JSONContent;

  const imageUrls = new Set<string>();
  const mermaidSources = new Set<string>();
  collectAssets(parsed, imageUrls, mermaidSources);

  // Resolve images in parallel (embedding local/Outline attachments as data URLs when requested)
  const resolvedImages = new Map<string, string>();
  const imageResolver =
    ctx.resolveImageSrc ??
    (async (rawSrc: string): Promise<string> => {
      if (!resolvedOpts.embedImages) return rawSrc;
      if (rawSrc.startsWith("data:") || rawSrc.startsWith("blob:")) return rawSrc;
      if (
        (rawSrc.startsWith("https://") || rawSrc.startsWith("http://")) &&
        workspace?.kind !== "outline"
      ) {
        return rawSrc;
      }
      if (!workspace?.id) return rawSrc;
      return resolveAttachmentSrc(workspace.id, rawSrc);
    });

  await Promise.all(
    Array.from(imageUrls).map(async (rawSrc) => {
      try {
        const resolved = await imageResolver(rawSrc);
        resolvedImages.set(rawSrc, resolved || rawSrc);
      } catch {
        resolvedImages.set(rawSrc, rawSrc);
      }
    }),
  );

  // Render Mermaid diagrams to inline SVG in parallel
  const mermaidSvgs = new Map<string, string>();
  const mermaidRenderer = ctx.renderMermaidSvg ?? defaultRenderMermaidSvg;
  await Promise.all(
    Array.from(mermaidSources).map(async (code) => {
      try {
        const svg = await mermaidRenderer(code, resolvedOpts.theme);
        if (svg) mermaidSvgs.set(code, svg);
      } catch {
        // Fallback to code block automatically
      }
    }),
  );

  const env: RenderEnv = {
    workspace,
    options: resolvedOpts,
    resolvedImages,
    mermaidSvgs,
    headingIds: new Map(),
  };

  let blocks = Array.isArray(parsed.content) ? [...parsed.content] : [];

  // Avoid duplicating the note H1 when includeHeader is enabled and the body starts with `# <Title>`
  if (resolvedOpts.includeHeader && blocks.length > 0) {
    const first = blocks[0];
    if (first.type === "heading" && Number(first.attrs?.level) === 1) {
      const headingNorm = normalizeTitleForComparison(extractPlainText(first));
      const titleNorm = normalizeTitleForComparison(title);
      if (headingNorm && headingNorm === titleNorm) {
        blocks = blocks.slice(1);
      }
    }
  }

  let headerHtml = "";
  if (resolvedOpts.includeHeader) {
    const icon = extractDisplayEmoji(note.icon);
    const metaParts: string[] = [];
    if (collectionName && collectionName.trim()) {
      metaParts.push(escapeHtml(collectionName.trim()));
    }
    const formattedDate = formatExportDate(note.updatedAt);
    if (formattedDate) {
      metaParts.push(`Updated ${escapeHtml(formattedDate)}`);
    }
    const metaRow =
      metaParts.length > 0
        ? `<div class="outnote-export-meta">${metaParts.join('<span aria-hidden="true"> · </span>')}</div>`
        : "";
    const iconMarkup = icon
      ? `<span class="outnote-export-icon" aria-hidden="true">${escapeHtml(icon)}</span>`
      : "";
    headerHtml = `<header class="outnote-export-header"><div class="outnote-export-title-row">${iconMarkup}<h1 class="outnote-export-title">${escapeHtml(title)}</h1></div>${metaRow}</header>`;
  }

  const contentHtml = blocks.map((b) => renderBlockNode(b, env)).join("\n");
  const bodyHtml = `${headerHtml}<div class="outnote-export-body">${contentHtml}</div>`;

  const standaloneCss = buildNoteExportStyles({
    ...resolvedOpts,
    standalone: true,
  });
  const scopedCss = buildNoteExportStyles({
    ...resolvedOpts,
    standalone: false,
  });

  const html = `<!DOCTYPE html>
<html lang="en" data-theme="${escapeHtml(resolvedOpts.theme)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="generator" content="OutNote" />
  <title>${escapeHtml(title)}</title>
  <style>${standaloneCss}</style>
</head>
<body class="outnote-export-doc" data-theme="${escapeHtml(resolvedOpts.theme)}">
  <article class="outnote-export-page">
    ${bodyHtml}
  </article>
</body>
</html>
`;

  return {
    title,
    suggestedHtmlName: slugifyFilename(title, "html"),
    suggestedPdfName: slugifyFilename(title, "pdf"),
    css: scopedCss,
    bodyHtml,
    html,
  };
}

async function waitForPrintReadiness(root: HTMLElement): Promise<void> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Ignore font readiness issues
    }
  }

  const imgs = Array.from(root.querySelectorAll("img"));
  if (imgs.length > 0) {
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) {
          return typeof img.decode === "function"
            ? img.decode().catch(() => {})
            : Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 3500);
          const done = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        });
      }),
    );
  }

  if (typeof requestAnimationFrame === "function") {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }
}

function mountPrintRoot(doc: BuiltExportDocument, theme: ThemeId): HTMLDivElement {
  const existing = document.getElementById("outnote-print-root");
  if (existing) existing.remove();

  const t = THEME_TOKENS[theme] ?? THEME_TOKENS["paper-light"];
  document.documentElement.style.setProperty("--outnote-print-bg", t.bg);

  const container = document.createElement("div");
  container.id = "outnote-print-root";
  container.className = "outnote-export-doc";
  container.setAttribute("data-theme", theme);
  container.innerHTML = `<style data-outnote-print-style="true">${doc.css}</style><article class="outnote-export-page">${doc.bodyHtml}</article>`;
  document.body.appendChild(container);
  document.body.classList.add("outnote-printing");
  return container;
}

function unmountPrintRoot(container: HTMLElement | null) {
  document.body.classList.remove("outnote-printing");
  document.documentElement.style.removeProperty("--outnote-print-bg");
  if (container && container.parentNode) {
    container.parentNode.removeChild(container);
  } else {
    document.getElementById("outnote-print-root")?.remove();
  }
}

export async function exportNoteAsHtml(
  ctx: NoteExportContext,
  options: NoteExportOptions,
): Promise<ExportOutcome> {
  const suggested = slugifyFilename(ctx.note.title || "Untitled", "html");
  let dest: string | null = null;
  if (isTauri) {
    dest = await pickSaveHtmlPath(suggested);
    if (!dest) {
      return { cancelled: true, filename: suggested, mode: "file" };
    }
  }
  const built = await buildNoteExportDocument(ctx, {
    ...options,
    forPrint: false,
  });
  await api.exportNoteHtml(dest, built.suggestedHtmlName, built.html);
  return { filename: built.suggestedHtmlName, mode: "file" };
}

export async function exportNoteAsPdf(
  ctx: NoteExportContext,
  options: NoteExportOptions,
  behavior?: { forcePrintDialog?: boolean },
): Promise<ExportOutcome> {
  const pageSize = options.pageSize ?? defaultExportPageSize();
  const suggested = slugifyFilename(ctx.note.title || "Untitled", "pdf");
  const canDirectPdf =
    !behavior?.forcePrintDialog && (await api.supportsDirectPdfExport());

  if (canDirectPdf) {
    const dest = await pickSavePdfPath(suggested);
    if (!dest) {
      return { cancelled: true, filename: suggested, mode: "file" };
    }
    const built = await buildNoteExportDocument(ctx, {
      ...options,
      embedImages: true,
      expandToggles: true,
      pageSize,
      forPrint: true,
    });
    const printRoot = mountPrintRoot(built, options.theme);
    try {
      await waitForPrintReadiness(printRoot);
      await api.exportCurrentViewPdf(dest, pageSize, false);
      return { filename: built.suggestedPdfName, mode: "file" };
    } finally {
      unmountPrintRoot(printRoot);
    }
  }

  // Native Print / Save-as-PDF sheet (macOS WKWebView, Linux WebKitGTK, Browser, or Ctrl+P Print)
  const built = await buildNoteExportDocument(ctx, {
    ...options,
    embedImages: true,
    expandToggles: true,
    pageSize,
    forPrint: true,
  });

  const printRoot = mountPrintRoot(built, options.theme);
  const prevTitle = document.title;
  const pdfBaseTitle = built.suggestedPdfName.replace(/\.pdf$/i, "");
  document.title = pdfBaseTitle;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.title = prevTitle;
    unmountPrintRoot(printRoot);
    window.removeEventListener("afterprint", cleanup);
  };

  window.addEventListener("afterprint", cleanup, { once: true });

  try {
    await waitForPrintReadiness(printRoot);
    if (typeof window.print === "function") {
      window.print();
    }
  } finally {
    // Fallback cleanup in environments where `afterprint` does not fire synchronously (e.g. jsdom)
    window.setTimeout(cleanup, 600);
  }

  return { filename: built.suggestedPdfName, mode: "print" };
}
