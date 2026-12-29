import { describe, expect, it } from "vitest";
import { evaluateNoteLines, type CalcLineInput } from "../lib/calculator";

function evalLines(texts: Array<string | { text: string; isHeading?: boolean; isCode?: boolean }>) {
  const inputs: CalcLineInput[] = texts.map((item, idx) =>
    typeof item === "string" ? { id: String(idx), text: item } : { id: String(idx), ...item },
  );
  return evaluateNoteLines(inputs);
}

describe("OutNote live calculator engine", () => {
  it("evaluates basic, complex, and floating-point arithmetic cleanly", () => {
    const res = evalLines([
      "5+5",
      "10+80",
      "(1250 * 12) / 4",
      "2^10",
      "sqrt(144)",
      "0.1 + 0.2",
      "6 × 7",
    ]);
    expect(res.get("0")?.display).toBe("10");
    expect(res.get("1")?.display).toBe("90");
    expect(res.get("2")?.display).toBe("3,750");
    expect(res.get("3")?.display).toBe("1,024");
    expect(res.get("4")?.display).toBe("12");
    expect(res.get("5")?.display).toBe("0.3");
    expect(res.get("6")?.display).toBe("42");
  });

  it("handles currency, shorthand suffixes, and natural percentage phrases", () => {
    const res = evalLines([
      "$100k * 12",
      "$1.5M / 12",
      "€500 * 1.2",
      "15% of $4,200",
      "$500 + 8.5%",
      "20% off $1,200",
    ]);
    expect(res.get("0")?.display).toBe("$1,200,000");
    expect(res.get("1")?.display).toBe("$125,000");
    expect(res.get("2")?.display).toBe("€600");
    expect(res.get("3")?.display).toBe("$630");
    expect(res.get("4")?.display).toBe("$542.50");
    expect(res.get("5")?.display).toBe("$960");
  });

  it("supports labeled Markdown rows, section sum/avg resetting on headings, and prev", () => {
    const res = evalLines([
      { text: "Q1 Expenses", isHeading: true },
      "- Rent: $2,400",
      "- Server costs: 450 + 180",
      "sum",
      "avg",
      "prev * 2",
      { text: "Q2", isHeading: true },
      "100 + 200",
      "total",
    ]);
    expect(res.get("1")?.display).toBe("$2,400");
    expect(res.get("2")?.display).toBe("630");
    expect(res.get("3")?.display).toBe("$3,030");
    expect(res.get("4")?.display).toBe("$1,515");
    expect(res.get("5")?.display).toBe("$3,030");
    expect(res.get("7")?.display).toBe("300");
    expect(res.get("8")?.display).toBe("300");
  });

  it("supports variables across lines", () => {
    const res = evalLines([
      "leads = 40",
      "close_rate = 25%",
      "avg_deal = $12k",
      "monthly = leads * close_rate * avg_deal",
    ]);
    expect(res.get("0")?.display).toBe("40");
    expect(res.get("1")?.display).toBe("0.25");
    expect(res.get("2")?.display).toBe("$12,000");
    expect(res.get("3")?.display).toBe("$120,000");
  });

  it("supports unit conversions", () => {
    const res = evalLines(["10 miles in km", "72 degF to degC", "2.5 GB to MB"]);
    expect(res.get("0")?.display).toMatch(/16\.09\d*\s+km/);
    expect(res.get("1")?.display).toMatch(/22\.22\d*\s+degC/);
    expect(res.get("2")?.display).toMatch(/2,500\s+MB/);
  });

  it("rejects dates, prose, semver, URLs, phones, headings, and code blocks", () => {
    const res = evalLines([
      "26-12-17 Board Meeting",
      "2026-12-29",
      "12/29/2026",
      "5 Hours per Week on Strategy",
      "Target: $100K+ per Month",
      "v1.0.4",
      "https://example.com/a-b",
      "+1 (555) 123-4567",
      "555-123-4567",
      "42",
      { text: "5 + 5", isHeading: true },
      { text: "5 + 5", isCode: true },
    ]);
    expect(res.size).toBe(0);
  });
});
