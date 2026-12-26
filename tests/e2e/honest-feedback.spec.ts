import { test as authenticatedTest, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";
import { experimentDraft } from "../../src/lib/experiment";
import type { DocumentDetail } from "../../src/lib/documents";
import type { InboxData } from "../../src/lib/inbox";
import type { Workspace } from "../../src/lib/workspaces";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try { await use(content); } finally { await content.cleanup(); }
  },
});
const long = Array.from({ length: 12 }, (_, index) => `## part-${index + 1}\n\n${"对照阅读的示例正文。".repeat(50)}`).join("\n\n");

test("a typed question is saved with its own topic, and reading places survive leaving", async ({ page, context, content }) => {
  const ids: string[] = [];
  for (const name of ["左", "右"]) ids.push((await content.action(await content.create(sampleContent(name, long)), "publish")).id);
  const topics: Workspace[] = [];
  const titles = [uniqueName("甲题"), uniqueName("乙题")];
  for (const title of titles) topics.push(await unwrap(await context.request.post("/api/workspaces", { headers: { Origin: content.origin }, data: { title, description: "", documentIds: ids, questions: [], positions: [] } })));
  const read = async (id: string) => unwrap<Workspace>(await context.request.get(`/api/workspaces/${id}`));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/workspaces/?id=${topics[0].id}`);
    const input = page.getByLabel("新问题");
    await expect(page.locator("#ws-title")).toHaveValue(titles[0]);
    await input.fill("还没点添加的问题");
    await page.locator(".ws-topic", { hasText: titles[1] }).click();
    await expect(input).toHaveValue("");
    await page.locator(".ws-topic", { hasText: titles[0] }).click();
    await expect(input).toHaveValue("还没点添加的问题");
    await page.getByRole("button", { name: "保存主题", exact: true }).click();
    await expect(page.locator("#ws-status")).toContainText("输入框里的问题也加进了清单");
    await expect(input).toHaveValue("");
    expect((await read(topics[0].id)).questions.map((question) => question.text)).toEqual(["还没点添加的问题"]);
    expect((await read(topics[1].id)).questions).toEqual([]);

    await page.getByRole("tab", { name: "文章对照" }).click();
    const panels = page.locator(".ws-compare-article");
    await expect(page.locator(".ws-compare-body")).toHaveCount(2);
    const shares = () => panels.evaluateAll((items) => items.map((item) => Math.round(item.scrollTop / (item.scrollHeight - item.clientHeight) * 100)));
    await panels.evaluateAll((items) => items.forEach((item, index) => { item.scrollTop = (item.scrollHeight - item.clientHeight) * (index ? 0.78 : 0.51); }));
    await expect.poll(() => page.evaluate(() => localStorage.getItem("asher-compare-places-v1") || "")).toMatch(/0\.5[01]\d*.*0\.7[78]/);
    await page.goto("/");
    await page.goto(`/workspaces/?id=${topics[0].id}`);
    await page.getByRole("tab", { name: "文章对照" }).click();
    await expect(page.locator(".ws-compare-body")).toHaveCount(2);
    await expect.poll(shares).toEqual([51, 78]);
  } finally {
    for (const { id } of topics) await context.request.delete(`/api/workspaces/${id}`, { headers: { Origin: content.origin }, data: { version: (await read(id)).version } });
  }
});

test("a batch names what is outside the list before changing it", async ({ page, context, content }) => {
  const marker = uniqueName("批量");
  const notes: DocumentDetail[] = [];
  for (const name of ["分享准备", "追问"]) notes.push(await content.create({ ...sampleContent("x"), title: `${name} ${marker}`, kind: "note" }));
  const stages = async () => {
    const data = await unwrap<InboxData>(await context.request.get(`/api/inbox?${new URLSearchParams({ view: "all", q: marker, tag: "", routeId: "", offset: "0", limit: "50" })}`));
    return notes.map((note) => data.documents.find((doc) => doc.id === note.id)?.stage);
  };
  await page.goto(`/inbox/?view=all&q=${encodeURIComponent(marker)}`);
  for (const note of notes) await page.getByRole("checkbox", { name: `选择：${note.title}` }).check();
  await expect(page.locator("#inbox-selected-count")).toHaveText("已选择 2 篇");
  await page.locator("#inbox-search").fill(notes[1].title);
  await page.keyboard.press("Enter");
  await expect(page.locator("#inbox-count")).toHaveText("1 篇资料");
  await expect(page.locator("#inbox-selected-count")).toHaveText("已选择 2 篇：当前列表里 1 篇，不在列表里 1 篇");
  await page.locator("#inbox-hidden-summary").click();
  await expect(page.locator("#inbox-hidden-list")).toContainText(notes[0].title);
  let asked = "";
  page.once("dialog", (dialog) => { asked = dialog.message(); void dialog.dismiss(); });
  await page.getByRole("button", { name: "更新全部 2 篇…" }).click();
  await expect.poll(() => asked).toContain(notes[0].title);
  expect(await stages()).toEqual(["pending", "pending"]);
  await page.getByRole("button", { name: "只更新列表里的 1 篇" }).click();
  await expect(page.locator("#inbox-status")).toContainText("整理进度已保存：1 篇改为「待验证」");
  expect(await stages()).toEqual(["pending", "organized"]);
  await page.locator("#inbox-search").fill("没有这样的资料");
  await page.keyboard.press("Enter");
  await expect(page.locator("#inbox-empty")).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "更新全部 1 篇…" }).click();
  await expect(page.locator("#inbox-status")).toContainText("1 篇改为");
  expect(await stages()).toEqual(["organized", "organized"]);
});

test("saved-note messages belong to the saved note, and the counter follows", async ({ page, content }) => {
  await page.goto("/");
  const pending = page.locator("#desk-pending");
  await expect(pending).toHaveText(/\d/);
  const before = Number((await pending.textContent())!.match(/\d+/)![0]);
  const save = async (press: () => Promise<void>) => {
    const response = page.waitForResponse((value) => value.url().endsWith("/api/documents") && value.request().method() === "POST");
    await press();
    content.track(await unwrap(await response));
  };
  const status = page.locator("#today-capture-status");
  await page.locator("#today-note").fill("第一条笔记");
  await save(() => page.locator("#today-capture button").click());
  await expect(status).toContainText("《第一条笔记》已保存为草稿");
  await expect(pending).toHaveText(`待整理 · ${before + 1}`);
  await page.locator("#today-note").fill("第二条");
  await expect(status).toContainText("这一条还没有保存。上一条《第一条笔记》已保存");
  await page.locator("#today-note").fill("");
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("quick-capture:open")));
  const dialog = page.getByRole("dialog", { name: "新建随手记" });
  await dialog.getByLabel("随手记内容").fill("弹框里的一条");
  await save(() => dialog.getByRole("button", { name: "保存随手记" }).click());
  await expect(page.locator("#capture-status")).toContainText("《弹框里的一条》已保存");
  await dialog.getByLabel("随手记内容").fill("再写一条");
  await expect(page.locator("#capture-status")).toContainText("这一条还没有保存");
  await expect(pending).toHaveText(`待整理 · ${before + 2}`);
  await dialog.getByLabel("随手记内容").fill("");
});

test("an idle tab notices a newer version, and messages stay with their document", async ({ page, content }) => {
  let first = await content.create(sampleContent("讲稿", "第一版"));
  const second = await content.create(sampleContent("追问"));
  const wake = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const source = page.locator("#document-source"), notice = page.locator("#workspace-notice");
  await page.goto(`/manage/?id=${first.id}`);
  await expect(source).toHaveValue("第一版");
  first = await content.save(first, { source: "第一版，另一页的补充" });
  await wake();
  await expect(source).toHaveValue("第一版，另一页的补充");
  await expect(notice).toContainText(`《${first.title}》在其他窗口有更新`);

  // With unsaved words here, nothing is replaced: the usual conflict is shown at once.
  const api = `**/api/documents/${first.id}`;
  await page.route(api, (route) => route.request().method() === "PUT" ? route.abort() : route.continue());
  await source.fill("第一版，本页还没存上的话");
  await expect(page.locator("#save-status")).toContainText("保存失败");
  first = await content.save(first, { source: "第三版" });
  await page.waitForTimeout(2100); // Checks are at most one every two seconds.
  await wake();
  await expect(page.locator("#save-status")).toHaveText("版本冲突 · 原文已保留");
  await expect(source).toHaveValue("第一版，本页还没存上的话");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "重新加载服务器版本" }).click();
  await expect(source).toHaveValue("第三版");
  await page.unroute(api);

  await page.evaluate(() => document.getElementById("milestone-document")!.click());
  await expect(notice).toHaveText(`《${first.title}》已保留当前工作稿，可在「历史版本」中找回里程碑。`);
  await page.locator(`[data-document-id="${second.id}"]`).click();
  await expect(page.locator("#document-title")).toHaveValue(second.title);
  await expect(notice).toBeHidden();
});

test("a related document says whether it is in the trash or gone for good", async ({ page, context, content }) => {
  let related = await content.create(sampleContent("被关联"));
  const host = await content.create({ ...sampleContent("讲稿"), related: [related.id] });
  const chip = page.getByRole("button", { name: /^移除相关文档/ });
  related = await content.action(related, "trash");
  await page.goto(`/manage/?id=${host.id}`);
  await page.locator(".metadata-details summary").click();
  await expect(chip).toHaveAttribute("aria-label", `移除相关文档：${related.title}（在垃圾箱里，恢复后可用）`);
  await context.request.delete(`/api/documents/${related.id}`, { headers: { Origin: content.origin }, data: { version: related.version } });
  await page.reload();
  await page.locator(".metadata-details summary").click();
  await expect(chip).toHaveAttribute("aria-label", "移除相关文档：已永久删除的文档，可以移除");
});

test("signing in returns to the section of a shared link", async ({ page, context, content }) => {
  const article = await content.action(await content.create(sampleContent("分享小节", long)), "publish");
  const cookies = await context.cookies();
  await context.clearCookies();
  await page.goto(`/articles/${article.id}/?resume=1#part-9`);
  await expect(page).toHaveURL(/\/login\/\?next=.*#part-9$/);
  await expect(page.getByRole("link", { name: "asher · 知识空间登录页" })).toHaveAttribute("href", /#part-9$/);
  await page.getByRole("link", { name: "跳到登录表单" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#login-title$/);
  // A session that already exists takes the same way back as a fresh sign-in.
  await page.route("**/auth/login", async (route) => {
    await context.addCookies(cookies);
    await route.fulfill({ json: { ok: true, redirect: route.request().postDataJSON().next } });
  });
  await page.getByLabel("账号", { exact: true }).fill("someone");
  await page.locator("#password").fill("not-checked-here");
  await page.locator("#login-submit").click();
  await expect(page).toHaveURL(new RegExp(`/articles/${article.id}/\\?resume=1#part-9$`));
  await expect(page.locator("#part-9")).toBeInViewport();
});

test("leaving the appearance menu by keyboard closes it, and forced colours show the focus", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/login/");
  for (const [width, height] of [[568, 320], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.locator(".theme-menu summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".theme-menu")).toHaveAttribute("open", "");
    for (let step = 0; step < 4; step++) await page.keyboard.press("Tab");
    await expect(page.locator("#username")).toBeFocused();
    await expect(page.locator(".theme-menu")).not.toHaveAttribute("open", "");
  }
  await page.emulateMedia({ forcedColors: "active" });
  for (const field of ["#username", "#password"]) {
    await page.locator(field).focus();
    await expect(page.locator(field)).toHaveCSS("outline-style", "solid");
    await expect(page.locator(field)).toHaveCSS("outline-width", "2px");
  }
  await page.emulateMedia({ forcedColors: "none" });
});

test("the lab starts empty on request and tells equal names apart", async ({ page, content }) => {
  const name = uniqueName("重试前后延迟");
  for (const value of [380, 308]) await content.create(experimentDraft(name, `延迟,ms,200,${value}`, "2026-12-26", "开启重试"));
  await page.goto("/lab/#compare");
  await page.locator("#run-title").fill("上一轮");
  await page.locator("#run-context").fill("开启重试");
  await expect(page.getByRole("link", { name: "回到录入区 ↑" })).toHaveAttribute("href", "#compare");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page.getByRole("button", { name: "新建空白实验" }).click();
  await expect(page.locator("#run-context")).toHaveValue("开启重试");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "新建空白实验" }).click();
  await expect(page.locator("#run-context")).toHaveValue("");
  await expect(page.locator("#run-title")).toBeFocused();
  await page.getByRole("searchbox", { name: "搜索实验" }).fill(name);
  await page.getByRole("button", { name: "查询", exact: true }).click();
  const rows = page.locator(".archive-item");
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#archive-list")).toContainText("延迟 200 → 380 ms");
  await expect(page.locator("#archive-list")).toContainText("延迟 200 → 308 ms");
  for (const index of [0, 1]) await rows.nth(index).getByRole("checkbox").check();
  await expect(page.locator("#archive-reference option", { hasText: "末次 380 ms" })).toHaveCount(1);
  await expect(page.locator("#archive-reference option", { hasText: "末次 308 ms" })).toHaveCount(1);
});

test("quoted names can be searched bare, and the category follows into passages", async ({ page, content }) => {
  const word = `http.Client${uniqueName("q").replace(/\W/g, "")}`;
  const category = uniqueName("分类");
  await content.action(await content.create({ ...sampleContent("本分类", `## 一\n\n${word} 的超时。`), category }), "publish");
  await content.action(await content.create({ ...sampleContent("别的分类", `## 一\n\n${word} 的重试。`), category: `${category}乙` }), "publish");
  await page.goto(`/articles/?q=${encodeURIComponent(`“${word}”`)}&category=${encodeURIComponent(category)}`);
  await expect(page.locator("#article-empty")).toBeVisible();
  await expect(page.locator("#article-query")).toHaveValue(`“${word}”`);
  await page.getByRole("button", { name: `去掉引号，搜 ${word}` }).click();
  await expect(page.locator("#article-results article")).toHaveCount(1);
  await page.getByRole("link", { name: "按段落检索" }).click();
  await expect(page.locator("#passage-category")).toHaveValue(category);
  await expect(page.locator(".passage-result")).toHaveCount(1);
  await page.locator("#passage-query").fill(`"${word}"`);
  await page.getByRole("button", { name: `去掉引号，搜 ${word}` }).click();
  await expect(page.locator(".passage-result")).toHaveCount(1);
});
