// This function is serialized by chrome.scripting. Keep its dependencies local.
// Return only the fields shown to the user, never form values or a full URL.
export function selectedPage() {
  if (!["https:", "http:"].includes(location.protocol)) return null;
  const selection = window.getSelection();
  const editable = document.activeElement?.matches("input, textarea, [contenteditable]");
  return {
    title: document.title,
    url: location.origin + location.pathname,
    text: editable ? "" : selection?.toString() || "",
  };
}

export function markdown({ title, url, text }) {
  const source = new URL(url);
  if (!["https:", "http:"].includes(source.protocol)) throw new Error("需要普通网页");
  const heading = title.replace(/\s+/gu, " ").trim() || source.hostname;
  const quote = text.trim().split(/\r\n?|\n/).map(line => "> " + line).join("\n");
  return [
    "# " + heading,
    text.trim() ? quote : "",
    "来源 · <" + source.origin + source.pathname + ">",
  ].filter(Boolean).join("\n\n");
}

export function spaceOrigin(raw) {
  if (!raw.trim()) return "";
  const url = new URL(raw.trim());
  if (!/^https:\/\/[^/?#\\\s@]+\/?$/i.test(raw.trim()) || url.protocol !== "https:" ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("请填写不含账号、路径、参数或锚点的 HTTPS 站点根地址。");
  }
  return url.origin;
}
