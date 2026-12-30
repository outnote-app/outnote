import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { api, buildExcerpt, resetDemoStateForTests } from "../lib/api";
import { OutNoteDetails } from "../lib/markdownExtensions";
import {
  isLikelyCurrencyRange,
  OutNoteMathBlock,
  OutNoteMathInline,
} from "../lib/mathExtension";
import { OutlineMention } from "../lib/mentionExtension";
import { buildMentionGroups, detectMentionTrigger } from "../lib/mentionItems";
import App from "../App";

function createOutlineManager() {
  return new MarkdownManager({
    extensions: [
      StarterKit,
      OutlineMention,
      OutNoteDetails,
      DetailsSummary,
      DetailsContent,
      OutNoteMathInline,
      OutNoteMathBlock,
    ],
  });
}

describe("Outline Wave 1 features (v1.1.0)", () => {
  beforeEach(() => {
    resetDemoStateForTests();
  });

  it("round-trips Outline user, group, date, document, and collection mentions losslessly", () => {
    const mgr = createOutlineManager();

    const peopleAndGroups =
      "Assign to @[Alex Rivera](mention://11111111-1111-4111-8111-111111111111/user/u-alex) and @[Engineering](mention://22222222-2222-4222-8222-222222222222/group/g-eng) on @[Dec 29, 2026](mention://33333333-3333-4333-8333-333333333333/date/2026-12-29).";
    const parsedPG = mgr.parse(peopleAndGroups);
    const outPG = mgr.serialize(parsedPG).trim();
    expect(outPG).toBe(peopleAndGroups);

    const docAndCol =
      "See [Deployment Runbook](/doc/remote-runbook-1) in [Engineering](/collection/c-eng).";
    const parsedDC = mgr.parse(docAndCol);
    const outDC = mgr.serialize(parsedDC).trim();
    expect(outDC).toBe(docAndCol);
  });

  it("round-trips Outline +++ toggles and migrates legacy HTML <details>", () => {
    const mgr = createOutlineManager();

    const toggleMd = "+++\nRollout Notes\n\nCheck CI first.\n+++";
    const parsed = mgr.parse(toggleMd);
    expect(parsed.content?.[0]?.type).toBe("details");
    const serialized = mgr.serialize(parsed).trim();
    expect(serialized).toBe(toggleMd);

    const legacyHtml = "<details><summary>Legacy Section</summary>\n\nBody text\n</details>";
    const parsedLegacy = mgr.parse(legacyHtml);
    expect(parsedLegacy.content?.[0]?.type).toBe("details");
    expect(mgr.serialize(parsedLegacy).trim()).toBe("+++\nLegacy Section\n\nBody text\n+++");

    expect(buildExcerpt(toggleMd, "Other")).toBe("Rollout Notes Check CI first.");
  });

  it("parses LaTeX math while leaving currency ranges and prose untouched", () => {
    expect(isLikelyCurrencyRange("100k and ")).toBe(true);
    expect(isLikelyCurrencyRange("50 + ")).toBe(true);
    expect(isLikelyCurrencyRange("100K+ per Month")).toBe(true);
    expect(isLikelyCurrencyRange("E = mc^2")).toBe(false);
    expect(isLikelyCurrencyRange("\\frac{a}{b}")).toBe(false);

    const mgr = createOutlineManager();
    const mathInline = "Formula $E = mc^2$ holds everywhere.";
    const parsedInline = mgr.parse(mathInline);
    expect(
      parsedInline.content?.[0]?.content?.some((n) => n.type === "mathInline"),
    ).toBe(true);
    expect(mgr.serialize(parsedInline).trim()).toBe(mathInline);

    const currencyProse = "Budget is between $100k and $200k per quarter.";
    const parsedCurrency = mgr.parse(currencyProse);
    expect(
      parsedCurrency.content?.[0]?.content?.some((n) => n.type === "mathInline"),
    ).toBe(false);

    const mathBlock = "$$\n\\sum_{i=1}^{n} x_i\n$$";
    const parsedBlock = mgr.parse(mathBlock);
    expect(parsedBlock.content?.[0]?.type).toBe("mathBlock");
    expect(mgr.serialize(parsedBlock).trim()).toBe(mathBlock);
  });

  it("gates People and Groups in @mentions to Outline workspaces only", async () => {
    expect(detectMentionTrigger("Ask @")).toEqual({ query: "", charCount: 1 });
    expect(detectMentionTrigger("Ask @pri")).toEqual({ query: "pri", charCount: 4 });
    expect(detectMentionTrigger("email@example.com")).toBeNull();
    expect(detectMentionTrigger("hello @ space")).toBeNull();

    const workspaces = await api.listWorkspaces();
    const outlineWs = workspaces.find((w) => w.kind === "outline")!;
    const localWs = workspaces.find((w) => w.kind === "local_folder")!;
    const cols = await api.listAllCollections();
    const notes = await api.listNotes({});
    const users = await api.listWorkspaceUsers(outlineWs.id);
    const groups = await api.listWorkspaceGroups(outlineWs.id);

    const outlineMenu = buildMentionGroups({
      query: "",
      workspace: outlineWs,
      users,
      groups,
      notes,
      collections: cols,
      now: new Date(2026, 11, 29),
    });
    expect(outlineMenu.map((g) => g.id)).toContain("people");
    expect(outlineMenu.map((g) => g.id)).toContain("groups");
    expect(outlineMenu.map((g) => g.id)).toContain("documents");
    expect(outlineMenu.map((g) => g.id)).toContain("dates");
    expect(outlineMenu.find((g) => g.id === "people")?.items.map((i) => i.label)).toEqual([
      "Alex Rivera",
      "Priya Nair",
      "Sam Chen",
    ]);

    const localMenu = buildMentionGroups({
      query: "",
      workspace: localWs,
      users,
      groups,
      notes,
      collections: cols,
      now: new Date(2026, 11, 29),
    });
    expect(localMenu.map((g) => g.id)).not.toContain("people");
    expect(localMenu.map((g) => g.id)).not.toContain("groups");
    expect(localMenu.map((g) => g.id)).toContain("documents");
    expect(localMenu.map((g) => g.id)).toContain("dates");
  });

  it("shows Publish button on drafts and collapsible Backlinks on linked notes", async () => {
    const app = render(<App />);
    await waitFor(() => {
      expect(app.getByDisplayValue("Welcome to OutNote")).toBeTruthy();
    });

    // Open draft note "Morning Notes" -> shows Publish pill -> click publishes it
    fireEvent.click(app.getByRole("button", { name: /Journal/ }));
    const morningCard = await app.findByRole("button", { name: /Morning Notes/ });
    fireEvent.click(morningCard);
    await waitFor(() => {
      expect(app.getByDisplayValue("Morning Notes")).toBeTruthy();
    });
    const publishBtn = await app.findByRole("button", { name: "Publish" });
    fireEvent.click(publishBtn);
    await waitFor(() => {
      expect(app.queryByRole("button", { name: "Publish" })).toBeNull();
    });

    // Open "Deployment Runbook" -> shows quiet Backlinks footer (2 notes link to it)
    fireEvent.click(app.getByRole("button", { name: /Engineering/ }));
    const runbookCard = await app.findByRole("button", { name: /Deployment Runbook/ });
    fireEvent.click(runbookCard);
    await waitFor(() => {
      expect(app.getByDisplayValue("Deployment Runbook")).toBeTruthy();
    });
    const backlinkToggle = await app.findByRole("button", {
      name: /Linked by 2 notes/,
    });
    fireEvent.click(backlinkToggle);
    const backlinksSection = within(app.getByRole("region", { name: "Backlinks" }));
    expect(backlinksSection.getByText("Rollback Procedure")).toBeTruthy();
    expect(backlinksSection.getByText("Start Here")).toBeTruthy();
  });
});
