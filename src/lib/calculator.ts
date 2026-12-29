import { all, create } from "mathjs";

const math = create(all);

export interface CalcLineInput {
  id: string;
  text: string;
  isHeading?: boolean;
  isCode?: boolean;
}

export interface CalcLineResult {
  id: string;
  display: string;
  rawValue: number | null;
  isError?: boolean;
}

const CURRENCY_SYMBOLS = ["$", "€", "£", "¥"] as const;
const CURRENCY_RE = /([$€£¥])/;
const DATE_PREFIX_RE = /^\s*(?:\d{2,4}[-/]\d{1,2}[-/]\d{1,4}|\d{1,2}:\d{2}(?::\d{2})?)\b/;
const SEMVER_RE = /^\s*v?\d+\.\d+\.\d+(?:[-+][\w.]+)?\s*$/i;
const PHONE_RE = /^\s*\+?\d[\d\s\-().]{6,}\d\s*$/;
const URL_RE = /\bhttps?:\/\/\S+/i;
const VAR_ASSIGN_RE = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/;
const LABELED_LINE_RE = /^([A-Za-z][A-Za-z0-9 _\-/&()]{0,48}):\s+(.+)$/;
const ALREADY_EVALUATED_RE = /^(.+?)\s+=\s+[$€£¥]?[-+]?[\d,]+(?:\.\d+)?(?:\s+[a-zA-Z°^/]+)?\s*$/;
const PURE_NUMBER_OR_CURRENCY_RE = /^[$€£¥]?\s*[-+]?\d[\d,]*(?:\.\d+)?(?:\s*[kKmMbB%]|\b)\s*$/;
const UNIT_CONVERSION_RE = /^(.+?)\s+(?:to|in)\s+([a-zA-Z][a-zA-Z0-9/^*\s°]*)$/i;
const MATH_OP_RE = /[+\-*/^%()]/;
const MATH_FUNCS = new Set([
  "sqrt",
  "cbrt",
  "abs",
  "round",
  "ceil",
  "floor",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "log",
  "log10",
  "log2",
  "exp",
  "pow",
  "min",
  "max",
  "mean",
  "median",
  "sum",
  "std",
  "pi",
  "e",
  "tau",
]);

const KNOWN_UNITS = new Set([
  "mm", "cm", "m", "km", "in", "inch", "inches", "ft", "foot", "feet", "yd", "yard", "yards",
  "mi", "mile", "miles", "nmi",
  "mg", "g", "kg", "lb", "lbs", "oz", "ton", "tons", "tonne",
  "ml", "l", "liter", "liters", "cup", "cups", "pint", "pints", "qt", "gal", "gallon", "gallons",
  "s", "sec", "secs", "second", "seconds", "min", "mins", "minute", "minutes", "hr", "hrs",
  "hour", "hours", "day", "days", "week", "weeks",
  "b", "kb", "mb", "gb", "tb", "pb", "kib", "mib", "gib", "tib",
  "deg", "rad", "degc", "degf", "k", "celsius", "fahrenheit", "kelvin",
  "mph", "kph", "mps", "hz", "khz", "mhz", "ghz", "w", "kw", "mw", "j", "kj", "cal", "kcal",
  "sqft", "sqm", "acre", "acres", "hectare", "hectares",
  "to",
]);

function normalizeOperators(raw: string): string {
  return raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/\u00a0/g, " ")
    .trim();
}

function formatNumberClean(val: number, maxDecimals = 4): string {
  const fixed = Number(val.toPrecision(12));
  if (!Number.isFinite(fixed)) return "";
  const normalized = Object.is(fixed, -0) ? 0 : fixed;
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(normalized);
}

function formatCurrency(val: number, symbol: string): string {
  const fixed = Number(val.toPrecision(12));
  if (!Number.isFinite(fixed)) return "";
  const normalized = Object.is(fixed, -0) ? 0 : fixed;
  const neg = normalized < 0;
  const abs = Math.abs(normalized);
  const isWhole = Math.abs(abs - Math.round(abs)) < 1e-9;
  const maxFrac = isWhole ? 0 : abs < 0.01 && abs !== 0 ? 4 : 2;
  const minFrac = isWhole ? 0 : 2;
  const body = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: Math.max(minFrac, maxFrac),
  }).format(abs);
  return `${neg ? "-" : ""}${symbol}${body}`;
}

function isMathJsUnit(val: unknown): val is {
  toNumber: (unit?: string) => number;
  formatUnits: () => string;
  units?: unknown[];
} {
  return (
    typeof val === "object" &&
    val !== null &&
    "toNumber" in val &&
    "formatUnits" in val &&
    typeof (val as { toNumber: unknown }).toNumber === "function" &&
    typeof (val as { formatUnits: unknown }).formatUnits === "function"
  );
}

function hasLikelyCurrency(expr: string): string | null {
  const m = CURRENCY_RE.exec(expr);
  return m ? m[1] : null;
}

function stripLeadingListPrefix(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]\s+)?\[[ xX]?\]\s+/, "")
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/^\s*\d+\.\s+/, "")
    .trim();
}

function isPhoneNumberLike(expr: string): boolean {
  if (!PHONE_RE.test(expr)) return false;
  // Require at least 2 separators or leading '+' so expressions like "1234567 - 1" aren't skipped
  const trimmed = expr.trim();
  if (trimmed.startsWith("+")) return true;
  const groups = trimmed.match(/\d+/g) ?? [];
  return groups.length >= 3 && trimmed.includes("-") && !/[+*/^%]/.test(trimmed);
}

function preprocessExpr(
  rawExpr: string,
  scope: Record<string, number>,
  varCurrency: Record<string, string>,
  sectionValues: number[],
  sectionCurrency: string | null,
  prevValue: number | null,
  prevCurrency: string | null,
): {
  expr: string;
  currency: string | null;
  usesSectionKeyword: boolean;
  hasKeyword: boolean;
  isUnitConversion: boolean;
} | null {
  let expr = normalizeOperators(rawExpr);
  if (!expr) return null;

  let currency = hasLikelyCurrency(expr);
  let usesSectionKeyword = false;
  let hasKeyword = false;
  let isUnitConversion = false;

  // Replace section/running keywords (do not collide with `sum(...)` function call)
  if (/\b(sum|total)\b(?!\s*\()/i.test(expr)) {
    if (sectionValues.length === 0) return null;
    const total = sectionValues.reduce((acc, v) => acc + v, 0);
    expr = expr.replace(/\b(sum|total)\b(?!\s*\()/gi, `(${total})`);
    usesSectionKeyword = true;
    hasKeyword = true;
    if (!currency && sectionCurrency) currency = sectionCurrency;
  }

  if (/\b(avg|average)\b(?!\s*\()/i.test(expr)) {
    if (sectionValues.length === 0) return null;
    const avg = sectionValues.reduce((acc, v) => acc + v, 0) / sectionValues.length;
    expr = expr.replace(/\b(avg|average)\b(?!\s*\()/gi, `(${avg})`);
    usesSectionKeyword = true;
    hasKeyword = true;
    if (!currency && sectionCurrency) currency = sectionCurrency;
  }

  if (/\b(prev|ans)\b/i.test(expr)) {
    if (prevValue === null) return null;
    expr = expr.replace(/\b(prev|ans)\b/gi, `(${prevValue})`);
    hasKeyword = true;
    if (!currency && prevCurrency) currency = prevCurrency;
  }

  // Inherit currency from referenced variables if none explicit on this line
  if (!currency) {
    const idents = expr.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) ?? [];
    for (const id of idents) {
      if (id in varCurrency) {
        currency = varCurrency[id];
        break;
      }
    }
  }

  // Expand comma-separated numbers (`1,250.50` -> `1250.50`)
  expr = expr.replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1");

  // Natural percentage phrases (before stripping currency/bare `%`)
  const pctOfMatch = /^(\d+(?:\.\d+)?)\s*%\s+of\s+(.+)$/i.exec(expr);
  if (pctOfMatch) {
    expr = `((${pctOfMatch[1]} / 100) * (${pctOfMatch[2]}))`;
    hasKeyword = true;
  } else {
    const pctOffMatch = /^(\d+(?:\.\d+)?)\s*%\s+off\s+(.+)$/i.exec(expr);
    if (pctOffMatch) {
      expr = `((${pctOffMatch[2]}) * (1 - ${pctOffMatch[1]} / 100))`;
      hasKeyword = true;
    } else {
      const addPctMatch = /^(.+?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*%$/.exec(expr);
      if (addPctMatch) {
        expr = `((${addPctMatch[1]}) * (1 ${addPctMatch[2]} (${addPctMatch[3]} / 100)))`;
        hasKeyword = true;
      }
    }
  }

  // Expand shorthand suffixes attached to numbers (`$100k` -> `(100 * 1000)`), NOT `km`/`kg`/`kb`
  expr = expr.replace(/(\d+(?:\.\d+)?)([kK])\b/g, "($1 * 1000)");
  expr = expr.replace(/(\d+(?:\.\d+)?)M\b/g, "($1 * 1000000)");
  expr = expr.replace(/(\d+(?:\.\d+)?)B\b/g, "($1 * 1000000000)");

  // Remaining bare percentages (`25%` -> `(25 / 100)`)
  expr = expr.replace(/(\d+(?:\.\d+)?)\s*%/g, "($1 / 100)");

  // Strip currency symbols so mathjs sees pure numbers
  for (const sym of CURRENCY_SYMBOLS) {
    expr = expr.split(sym).join("");
  }

  // Normalize unit conversions: `10 miles in km` -> `10 miles to km`
  const unitMatch = UNIT_CONVERSION_RE.exec(expr);
  if (unitMatch) {
    const lhsWords = unitMatch[1].match(/[a-zA-Z]+/g) ?? [];
    const rhsWords = unitMatch[2].match(/[a-zA-Z]+/g) ?? [];
    const lhsIsUnitOrMath =
      /\d/.test(unitMatch[1]) &&
      lhsWords.every((w) => KNOWN_UNITS.has(w.toLowerCase()) || MATH_FUNCS.has(w.toLowerCase()) || w in scope);
    const rhsIsUnit = rhsWords.length > 0 && rhsWords.every((w) => KNOWN_UNITS.has(w.toLowerCase()));
    if (lhsIsUnitOrMath && rhsIsUnit) {
      expr = `${unitMatch[1].trim()} to ${unitMatch[2].trim()}`;
      isUnitConversion = true;
    }
  }

  // Reject any expression containing unknown prose words
  const words = expr.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) ?? [];
  for (const word of words) {
    const lower = word.toLowerCase();
    const isKnown =
      word in scope ||
      lower in scope ||
      MATH_FUNCS.has(lower) ||
      (isUnitConversion && KNOWN_UNITS.has(lower));
    if (!isKnown) {
      return null;
    }
  }

  return { expr: expr.trim(), currency, usesSectionKeyword, hasKeyword, isUnitConversion };
}

function formatResultValue(val: unknown, currency: string | null): { display: string; rawValue: number | null } | null {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return null;
    const display = currency ? formatCurrency(val, currency) : formatNumberClean(val);
    return display ? { display, rawValue: Number(val.toPrecision(12)) } : null;
  }
  if (isMathJsUnit(val)) {
    const unitStr = val.formatUnits();
    const num = val.toNumber();
    if (!Number.isFinite(num)) return null;
    const formatted = formatNumberClean(num, Math.abs(num) >= 100 ? 2 : 4);
    if (!formatted) return null;
    return { display: unitStr ? `${formatted} ${unitStr}` : formatted, rawValue: null };
  }
  return null;
}

/**
 * Evaluates Markdown/note lines sequentially like Parsify / Soulver without mutating the note.
 * Keeps strict false-positive guards so dates, times, versions, URLs, and normal prose stay blank.
 */
export function evaluateNoteLines(lines: CalcLineInput[]): Map<string, CalcLineResult> {
  const results = new Map<string, CalcLineResult>();
  const scope: Record<string, number> = {};
  const varCurrency: Record<string, string> = {};
  let sectionValues: number[] = [];
  let sectionCurrency: string | null = null;
  let prevValue: number | null = null;
  let prevCurrency: string | null = null;

  for (const line of lines) {
    if (line.isHeading) {
      sectionValues = [];
      sectionCurrency = null;
      continue;
    }
    if (line.isCode) continue;

    const cleaned = normalizeOperators(stripLeadingListPrefix(line.text));
    if (!cleaned) continue;
    if (DATE_PREFIX_RE.test(cleaned) || SEMVER_RE.test(cleaned) || URL_RE.test(cleaned)) continue;
    if (isPhoneNumberLike(cleaned)) continue;

    // 1. Variable assignment (`leads = 40`, `avg_deal = $12k`)
    let targetVar: string | null = null;
    let candidate = cleaned;
    let allowBareNumber = false;

    const varMatch = VAR_ASSIGN_RE.exec(cleaned);
    if (varMatch && !MATH_FUNCS.has(varMatch[1].toLowerCase())) {
      targetVar = varMatch[1];
      candidate = varMatch[2].trim();
      allowBareNumber = true;
    } else {
      // 2. Previously appended `expr = result` (evaluate LHS cleanly)
      const evaledMatch = ALREADY_EVALUATED_RE.exec(cleaned);
      if (evaledMatch && !VAR_ASSIGN_RE.test(cleaned)) {
        candidate = evaledMatch[1].trim();
      } else {
        // 3. Labeled line (`Rent: $2,400`, `Server costs: 450 + 180`)
        const labelMatch = LABELED_LINE_RE.exec(cleaned);
        if (labelMatch) {
          candidate = labelMatch[2].trim();
          if (PURE_NUMBER_OR_CURRENCY_RE.test(candidate)) {
            allowBareNumber = true;
          }
        }
      }
    }

    // Re-check strict guards on extracted RHS
    if (DATE_PREFIX_RE.test(candidate) || SEMVER_RE.test(candidate) || URL_RE.test(candidate)) continue;
    if (isPhoneNumberLike(candidate)) continue;

    // Bare standalone number (not labeled, not variable assignment, no suffix/operator) should stay blank
    const isBareNumber = /^\s*[$€£¥]?\s*[-+]?\d[\d,]*(?:\.\d+)?\s*$/.test(candidate);
    if (isBareNumber && !allowBareNumber) continue;

    const pre = preprocessExpr(
      candidate,
      scope,
      varCurrency,
      sectionValues,
      sectionCurrency,
      prevValue,
      prevCurrency,
    );
    if (!pre) continue;

    // Require an actual math signal unless labeled or variable assignment
    const hasMathSignal =
      allowBareNumber ||
      pre.hasKeyword ||
      pre.isUnitConversion ||
      MATH_OP_RE.test(pre.expr) ||
      /\b[a-zA-Z_][a-zA-Z0-9_]*\s*\(/.test(pre.expr) ||
      Object.keys(scope).some((k) => new RegExp(`\\b${k}\\b`).test(pre.expr));
    if (!hasMathSignal) continue;

    // Ignore plain hyphenated labels like `a - b` already filtered by unknown words,
    // and avoid evaluating a single plain negative number like `-42` with no operator
    if (/^\s*-\d+(?:\.\d+)?\s*$/.test(pre.expr) && !allowBareNumber) continue;

    try {
      const evaluated = math.evaluate(pre.expr, { ...scope });
      const formatted = formatResultValue(evaluated, pre.currency);
      if (!formatted) continue;

      if (targetVar && formatted.rawValue !== null) {
        scope[targetVar] = formatted.rawValue;
        if (pre.currency) {
          varCurrency[targetVar] = pre.currency;
        } else {
          delete varCurrency[targetVar];
        }
      }

      if (formatted.rawValue !== null) {
        prevValue = formatted.rawValue;
        prevCurrency = pre.currency;
        if (!pre.usesSectionKeyword) {
          sectionValues.push(formatted.rawValue);
          if (pre.currency && !sectionCurrency) {
            sectionCurrency = pre.currency;
          }
        }
      }

      results.set(line.id, {
        id: line.id,
        display: formatted.display,
        rawValue: formatted.rawValue,
      });
    } catch {
      // Quietly ignore incomplete/invalid expressions while the user is typing
    }
  }

  return results;
}
