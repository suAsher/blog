import { selectedPage, markdown, spaceOrigin } from "./clip.js";

const preview = document.querySelector("#preview");
const copy = document.querySelector("#copy");
const open = document.querySelector("#open");
const status = document.querySelector("#status");
const origin = document.querySelector("#origin");
const config = document.querySelector("#config-status");
const settings = document.querySelector("#settings");
let destination = "";
let copied = false;

function update() {
  copy.disabled = !preview.value.trim();
  open.disabled = !copied || !destination || destination !== origin.value.trim();
}

try {
  destination = spaceOrigin(localStorage.getItem("spaceOrigin") || "");
  origin.value = destination;
} catch {
  config.textContent = "站点设置暂时不可用，仍可复制 Markdown。";
}
origin.addEventListener("input", update);
document.querySelector("#save").addEventListener("click", () => {
  try {
    const value = spaceOrigin(origin.value);
    if (value) localStorage.setItem("spaceOrigin", value);
    else localStorage.removeItem("spaceOrigin");
    destination = value;
    origin.value = value;
    config.textContent = value ? "已保存，打开时仅访问 /?capture=1。" : "已移除站点地址。";
    config.dataset.error = "false";
  } catch {
    config.dataset.error = "true";
    config.textContent = "请检查本地存储权限，并只填写 HTTPS 根地址，不包含账号、路径和参数。";
  }
  update();
});

preview.addEventListener("input", () => {
  copied = false;
  status.textContent = "预览已修改，确认后请重新复制。";
  update();
});
copy.addEventListener("click", async () => {
  const value = preview.value;
  try {
    await navigator.clipboard.writeText(value);
    if (value !== preview.value) return;
    copied = true;
    status.textContent = destination ? "已复制。打开随手记后请手动粘贴。" : "已复制。可在下方设置知识空间地址。";
    if (!destination) settings.open = true;
  } catch {
    preview.select();
    status.textContent = "浏览器未允许复制，请按 ⌘C 或 Ctrl+C 手动复制。";
  }
  update();
});
open.addEventListener("click", async () => {
  if (open.disabled) return;
  try {
    await chrome.tabs.create({ url: destination + "/?capture=1" });
  } catch {
    status.textContent = "无法打开知识空间，请检查地址。";
  }
});

async function readSelection() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) throw new Error();
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: selectedPage,
    });
    if (!result) throw new Error();
    preview.value = markdown(result);
    preview.disabled = false;
    status.textContent = result.text.trim()
      ? "已移除来源网址的查询参数和锚点。"
      : "没有选中正文，已保留标题和来源。";
    update();
  } catch {
    status.textContent = "此页面无法剪藏。请在普通网页中选中文字，再点击扩展图标。";
  }
}
void readSelection();
