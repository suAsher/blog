import katex from "katex";

/** The server emits TeX as text. MathML needs no fonts or stylesheet, and any
 * formula KaTeX rejects stays readable as its source. */
export function renderMath(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>(".math:not([data-math])").forEach((node) => {
    const tex = node.textContent || "";
    if (!tex || tex.length > 4000) return;
    try {
      const html = katex.renderToString(tex, {
        displayMode: node.classList.contains("math-display"),
        output: "mathml",
        throwOnError: true,
        strict: "ignore",
        trust: false,
        maxExpand: 200,
        maxSize: 20,
      });
      node.innerHTML = html;
      node.dataset.math = "ready";
    } catch {
      node.dataset.math = "source";
    }
  });
}
