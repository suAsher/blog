import { highlightSegments } from "../lib/commands";

/** Keep query and Markdown text literal, including angle brackets. */
export function displayMatches(parent: HTMLElement, value: string, term: string) {
  parent.replaceChildren();
  for (const segment of highlightSegments(value, term)) {
    if (!segment.match) parent.append(segment.text);
    else {
      const mark = document.createElement("mark");
      mark.textContent = segment.text;
      parent.append(mark);
    }
  }
}
