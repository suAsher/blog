import { test as authenticatedTest, expect, type Page } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";
import { experimentDraft } from "../../src/lib/experiment";
import type { LearningPath } from "../../src/lib/learning-paths";
import type { Workspace } from "../../src/lib/workspaces";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try { await use(content); } finally { await content.cleanup(); }
  },
});
/** Coming back to a tab, more than the two seconds after its last check. */
const comeBack = async (page: Page) => {
  await page.waitForTimeout(2100);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
};

test("a document that is gone does not make its topic look deleted", async ({ page, context, content }) => {
  const headers = { Origin: content.origin };
  const late = await content.create(sampleContent("临时实验稿", "x"));
  const topic = await unwrap<Workspace>(await context.request.post("/api/workspaces", { headers, data: { title: uniqueName("周会"), description: "原说明", documentIds: [], questions: [{ id: "q1", text: "第一问", done: false }], positions: [] } }));
  await page.goto(`/workspaces/?id=${topic.id}`);
  await expect(page.locator("#ws-title")).toHaveValue(topic.title);
  await page.locator("#ws-document-search").fill(late.title);
  await page.getByRole("button", { name: new RegExp(late.title) }).first().click();
  await expect(page.locator(".ws-path-item")).toHaveCount(1);
  await page.locator("#ws-description").fill("还没保存的说明");
  await content.action(late, "trash");
  await page.locator("#ws-save").click();
  const alert = page.locator("#ws-unavailable");
  await expect(alert).toContainText(`《${late.title}》在垃圾箱里`);
  await expect(alert).toContainText("主题本身还在");
  await expect(page.locator("#ws-gone")).toBeHidden();
  await expect(page.locator(".ws-topic", { hasText: topic.title })).toHaveCount(1);
  await page.getByRole("button", { name: "移除这 1 篇并保存" }).click();
  await expect(page.locator("#ws-status")).toContainText("主题已保存");
  await expect(alert).toBeHidden();
  const saved = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${topic.id}`));
  expect(saved).toMatchObject({ description: "还没保存的说明", documentIds: [], questions: topic.questions });
  // A topic that really is gone still says so.
  await context.request.delete(`/api/workspaces/${topic.id}`, { headers, data: { version: saved.version } });
  await page.locator("#ws-description").fill("再改");
  await page.locator("#ws-save").click();
  await expect(page.locator("#ws-gone")).toBeVisible();
  await expect(alert).toBeHidden();
});

test("a route names the document that kept it from being saved", async ({ page, context, content }) => {
  const headers = { Origin: content.origin };
  const late = await content.create(sampleContent("路线稿", "x"));
  const route = await unwrap<LearningPath>(await context.request.post("/api/learning-paths", { headers, data: { title: uniqueName("路线"), description: "", accent: "mint", chapters: [{ id: "c1", title: "一", description: "", documentIds: [] }] } }));
  try {
    await page.goto(`/learn/?id=${route.id}`);
    await page.getByRole("button", { name: "整理章节", exact: true }).click();
    await page.route(`**/api/learning-paths/${route.id}`, async (request) => {
      if (request.request().method() !== "PUT") return request.continue();
      const data = request.request().postDataJSON();
      data.chapters[0].documentIds = [late.id];
      await request.continue({ postData: JSON.stringify(data) });
    });
    await content.action(late, "trash");
    await page.locator("#learn-save").click();
    await expect(page.locator("#learn-save-status")).toContainText(`《${late.title}》在垃圾箱里，路线还没有保存`);
  } finally {
    await context.request.delete(`/api/learning-paths/${route.id}`, { headers, data: { version: route.version } });
  }
});

test("the inbox follows what happened to ticked items before and after a batch", async ({ page, content }) => {
  let note = await content.create({ ...sampleContent("x"), title: uniqueName("交接"), kind: "note" });
  await page.goto(`/inbox/?view=all&q=${encodeURIComponent(note.title)}`);
  await page.getByRole("checkbox", { name: `选择：${note.title}` }).check();
  await page.locator("#inbox-stage").selectOption("verified");
  const renamed = uniqueName("复盘纪要");
  note = await content.save(note, { title: renamed });
  await comeBack(page);
  await expect(page.locator("#inbox-hidden-list")).toContainText(renamed);
  note = await content.action(note, "trash");
  await page.locator("#inbox-search").fill("正在输入");
  await comeBack(page);
  const problem = page.locator("#inbox-unavailable");
  await expect(problem).toContainText(`现在不能更新：《${renamed}》在垃圾箱里`);
  await expect(page.locator("#inbox-apply")).toBeDisabled();
  await expect(page.locator("#inbox-search")).toHaveValue("正在输入");
  note = await content.action(note, "restore");
  await comeBack(page);
  await expect(problem).toBeHidden();
  await expect(page.locator("#inbox-apply")).toBeEnabled();
  await expect(page.locator("#inbox-stage")).toHaveValue("verified");
  // Gone again, with no sign of it on this page: noticed before anything is sent.
  await content.action(note, "trash");
  let batches = 0;
  page.on("request", (request) => { if (request.url().endsWith("/api/inbox/batch")) batches++; });
  await page.locator("#inbox-apply").click();
  await expect(problem).toBeVisible();
  await expect(page.locator("#inbox-status")).toContainText("没有提交");
  expect(batches).toBe(0);
});

test("a selected experiment says when a newer version exists, even outside the list", async ({ page, content }) => {
  const name = uniqueName("首字延迟");
  let draft = await content.create(experimentDraft(name, "P95,ms,145,174", "2026-12-26", "x"));
  await page.goto("/lab/#archive");
  const search = async (term: string) => {
    await page.getByRole("searchbox", { name: "搜索实验" }).fill(term);
    await page.getByRole("button", { name: "查询", exact: true }).click();
  };
  await search(name);
  await page.getByRole("checkbox", { name }).check();
  await expect(page.locator("#archive-results")).toContainText("174");
  draft = await content.save(draft, { source: draft.source.replaceAll("174", "87") });
  await search(uniqueName("不存在"));
  await expect(page.locator("#archive-count")).toContainText("没有匹配的实验");
  const note = page.locator(".archive-update");
  await expect(note).toContainText(`正在用 v${draft.version - 1}，已有 v${draft.version}：P95 145 → 87 ms`);
  await expect(page.locator("#archive-results")).toContainText("174");
  await page.getByRole("button", { name: `把 ${name} 换成 v${draft.version}` }).click();
  await expect(note).toHaveCount(0);
  await expect(page.locator("#archive-results")).toContainText("87");
  await expect(page.locator("#archive-results")).not.toContainText("174");
  await content.action(draft, "trash");
  await search(uniqueName("也不存在"));
  await expect(note).toContainText("原记录已在垃圾箱里或永久删除");
});

test("the shelf and passage results return to where the reader was", async ({ page, content }) => {
  const word = uniqueName("定位词").replace(/[^\p{L}\p{N}]/gu, "");
  for (let index = 0; index < 3; index++)
    await content.action(await content.create(sampleContent(`检索 ${index}`, Array.from({ length: 14 }, (_, at) => `第 ${at} 段提到 ${word}，${"用来撑开高度的说明。".repeat(8)}`).join("\n\n"))), "publish");
  await page.goto("/library/");
  await expect(page.locator("#library-empty")).toContainText("还没有收藏文章");
  await page.getByRole("button", { name: "继续阅读", exact: true }).click();
  await expect(page).toHaveURL(/\?tab=continue$/);
  const pressed = page.locator('[data-library-tab][aria-pressed="true"]');
  await page.reload();
  await expect(pressed).toHaveText("继续阅读");
  await page.getByRole("button", { name: "已经读过", exact: true }).click();
  await page.goto("/offline/");
  await page.goBack();
  await expect(pressed).toHaveText("已经读过");

  // The answer takes longer than the browser waits before it gives up on scrolling.
  await page.route("**/api/search/passages**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  const rows = page.locator(".passage-result"), status = page.locator("#passage-status");
  await page.goto(`/search/?q=${word}&offset=12`);
  await expect(rows).toHaveCount(12);
  await rows.nth(7).evaluate((row) => row.scrollIntoView({ block: "center", behavior: "instant" }));
  const top = () => rows.nth(7).evaluate((row) => Math.round(row.getBoundingClientRect().top));
  const before = await top();
  await page.reload();
  await expect(rows).toHaveCount(12);
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThan(4);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const end = await page.evaluate(() => scrollY);
  await page.goto("/offline/");
  await page.goBack();
  await expect(rows).toHaveCount(12);
  await expect.poll(() => page.evaluate((y) => Math.abs(scrollY - y), end)).toBeLessThan(4);
  // Turning the page is a different intention: it starts at the first result.
  await page.locator("#passage-next").click();
  await expect(status).toContainText("25–36");
  await expect(rows.first().locator("h3")).toBeInViewport();
  // So does arriving by a link.
  await page.goto(`/search/?q=${word}&offset=12&limit=12`);
  await expect(rows).toHaveCount(12);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("the sign-in page keeps the section through a reload, and its menu follows the reader's type", async ({ page, context }) => {
  await context.clearCookies();
  for (const [path, section] of [[`/articles/${"a".repeat(32)}/?resume=1`, "#heading-1"], ["/learn/?id=x", "#chapter-dynamo-split"]]) {
    await page.goto(path + section);
    await page.getByRole("link", { name: "跳到登录表单" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#login-title$/);
    await page.reload();
    const mark = page.getByRole("link", { name: "asher · 知识空间登录页" });
    await expect(mark).toHaveAttribute("href", new RegExp(`${section}$`));
    await mark.click();
    let sent = "";
    await page.route("**/auth/login", async (route) => {
      sent = route.request().postDataJSON().next;
      await route.fulfill({ json: { ok: true, redirect: sent } });
    });
    await page.route((url) => url.pathname === path.split("?")[0], (route) => route.fulfill({ contentType: "text/html", body: "arrived" }));
    await page.getByLabel("账号", { exact: true }).fill("someone");
    await page.locator("#password").fill("not-checked-here");
    await page.locator("#login-submit").click();
    await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === path + section);
    expect(sent).toBe(path);
    await page.unrouteAll();
  }
  await page.goto("/login/");
  await page.setViewportSize({ width: 320, height: 640 });
  for (const size of [16, 24]) {
    await page.evaluate((value) => { document.documentElement.style.fontSize = `${value}px`; }, size);
    if (!(await page.locator(".theme-panel").isVisible())) await page.locator(".theme-menu summary").click();
    const option = page.locator(".theme-panel > button").last();
    await expect(option).toHaveCSS("font-size", `${14 * size / 16}px`);
    const box = (await page.locator(".theme-panel").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(await option.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
  }
});
