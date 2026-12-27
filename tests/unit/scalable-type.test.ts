import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { scalableType, scaleFontSize } from "../../src/build/scalable-type.mjs";

describe("type that follows the browser's font size", () => {
  it("keeps the default size and enlarges with the root", () => {
    expect(scaleFontSize("19px")).toBe("max(12px, 1.1875rem)");
    expect(scaleFontSize("14px")).toBe("max(12px, 0.875rem)");
    expect(scaleFontSize("12px")).toBe("max(12px, 0.75rem)");
    expect(scaleFontSize("clamp(30px, 3.7vw, 48px)")).toBe("clamp(max(12px, 1.875rem), 3.7vw, max(12px, 3rem))");
    expect(scaleFontSize("500 12px/1.9 var(--mono)")).toBe("500 max(12px, 0.75rem)/1.9 var(--mono)");
  });
  it("changes only type and settles after one pass", () => {
    const css = "a{font-size:14px;width:14px;line-height:20px;font:inherit}";
    const once = postcss([scalableType()]).process(css, { from: undefined }).css;
    expect(once).toBe("a{font-size:max(12px, 0.875rem);width:14px;line-height:20px;font:inherit}");
    expect(postcss([scalableType()]).process(once, { from: undefined }).css).toBe(once);
  });
});
