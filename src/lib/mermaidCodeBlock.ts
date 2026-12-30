import React, { useEffect, useId, useState } from "react";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";

const MermaidCodeBlockView: React.FC<ReactNodeViewProps> = ({ node }) => {
  const language = String(node.attrs.language || "").toLowerCase();
  const isMermaid = language === "mermaid";
  const code = node.textContent || "";
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const [showCode, setShowCode] = useState(false);
  const [svg, setSvg] = useState<string | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    if (!isMermaid || !code.trim()) {
      setSvg(null);
      setRenderFailed(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        const theme =
          typeof document !== "undefined" &&
          document.documentElement.getAttribute("data-theme") === "dark-graphite"
            ? "dark"
            : "neutral";
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme,
          sequence: { mirrorActors: false },
        });
        const rendered = await mermaid.render(`outnote-mmd-${reactId}`, code);
        if (!cancelled) {
          setSvg(rendered.svg);
          setRenderFailed(false);
        }
      } catch {
        if (!cancelled) {
          setSvg(null);
          setRenderFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isMermaid, code, reactId]);

  if (!isMermaid) {
    return React.createElement(
      NodeViewWrapper,
      { className: "outnote-code-wrap" },
      React.createElement(
        "pre",
        null,
        React.createElement(NodeViewContent, { as: "code" }),
      ),
    );
  }

  const showingPreview = Boolean(svg && !showCode && !renderFailed && code.trim());

  return React.createElement(
    NodeViewWrapper,
    { className: "outnote-mermaid-card" },
    React.createElement(
      "div",
      { className: "outnote-mermaid-toolbar", contentEditable: false },
      React.createElement(
        "span",
        { className: "outnote-mermaid-label" },
        "mermaid",
      ),
      React.createElement(
        "button",
        {
          type: "button",
          className: "outnote-mermaid-toggle",
          onClick: () => setShowCode((v) => !v),
        },
        showingPreview ? "Code" : "Preview",
      ),
    ),
    showingPreview
      ? React.createElement("div", {
          className: "outnote-mermaid-svg",
          contentEditable: false,
          dangerouslySetInnerHTML: { __html: svg || "" },
        })
      : null,
    React.createElement(
      "pre",
      {
        className: showingPreview ? "hidden" : "outnote-mermaid-pre",
      },
      React.createElement(NodeViewContent, { as: "code" }),
    ),
  );
};

/**
 * CodeBlockLowlight wrapper that keeps non-Mermaid code blocks identical while
 * rendering ` ```mermaid ` fences as live, quiet SVG cards with a hover-only Code toggle.
 */
export const OutNoteCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MermaidCodeBlockView);
  },
});
