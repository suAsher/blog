import { test as authenticatedTest, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";
import { experimentDraft } from "../../src/lib/experiment";
import type { DocumentDetail } from "../../src/lib/documents";
import type { LearningPath } from "../../src/lib/learning-paths";
import type { Workspace, WorkspaceInput } from "../../src/lib/workspaces";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try { await use(content); } finally { await content.cleanup(); }
  },
});

test("the archive line follows the corrected table, not a stored summary", async ({ page, content }) => {
  const name = uniqueName("首字延迟复盘");
  let draft = await content.create({ ...experimentDraft(name, "P95,ms,145,115", "2026-12-26", "x"), description: "P95 145 → 115 ms" });
  draft = await content.save(draft, { source: draft.source.replace("| 145 | 115 | −20.69% |", "| 145 | 174 | +20.00% |").replace("[145,115]", "[145,174]") });
  await page.goto("/lab/#archive");
  await page.getByRole("searchbox", { name: "搜索实验" }).fill(name);
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect(page.locator(".archive-item")).toHaveCount(1);
  await expect(page.locator(".archive-summary")).toHaveText("P95 145 → 174 ms · 1 项指标 · 1 轮复测");
  await expect(page.locator("#archive-list")).not.toContainText("115");
});

test("edits to different parts of a topic are combined; the same part is asked about", async ({ page, context, content }) => {
  const input: WorkspaceInput = { title: uniqueName("周会日志"), description: "", documentIds: [], questions: [{ id: "q1", text: "第一问", done: false }], positions: [] };
  const headers = { Origin: content.origin };
  let topic = await unwrap<Workspace>(await context.request.post("/api/workspaces", { headers, data: input }));
  const elsewhere = async (change: Partial<WorkspaceInput>) => {
    const now = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${topic.id}`));
    topic = await unwrap<Workspace>(await context.request.put(`/api/workspaces/${topic.id}`, { headers, data: { title: now.title, description: now.description, documentIds: now.documentIds, questions: now.questions, positions: now.positions, ...change, version: now.version } }));
  };
  const status = page.locator("#ws-status"), save = page.getByRole("button", { name: "保存主题", exact: true });
  await page.goto(`/workspaces/?id=${topic.id}`);
  await expect(page.locator("#ws-title")).toHaveValue(input.title);
  await elsewhere({ questions: [...input.questions, { id: "q2", text: "如何定位首次请求", done: false }] });
  await page.locator("#ws-description").fill("只补一句说明");
  // The combined version is on screen even when the save right after it fails.
  let puts = 0;
  const api = `**/api/workspaces/${topic.id}`;
  await page.route(api, (route) => route.request().method() === "PUT" && ++puts === 2 ? route.abort() : route.continue());
  await save.click();
  await expect(status).toContainText("连接暂时不可用");
  await expect(page.locator("#ws-questions li")).toHaveCount(2);
  await page.unroute(api);
  await save.click();
  await expect(status).toContainText("已保存");
  await page.locator("#ws-description").fill("说明定稿");
  await elsewhere({ questions: [...topic.questions, { id: "q3", text: "第三问", done: false }] });
  await save.click();
  await expect(status).toContainText("同时保留了另一处的修改：新增了问题「第三问」");
  topic = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${topic.id}`));
  expect(topic.description).toBe("说明定稿");
  expect(topic.questions.map((question) => question.text)).toEqual(["第一问", "如何定位首次请求", "第三问"]);

  await elsewhere({ description: "另一处的说明" });
  await page.locator("#ws-description").fill("这里的说明");
  await save.click();
  await expect(page.locator("#ws-conflict-list")).toHaveText("说明：这里写的是「这里的说明」，另一处写的是「另一处的说明」");
  await page.getByRole("button", { name: "合并，这几处用我的" }).click();
  await expect(status).toContainText("已保存");

  // Deleted elsewhere: the page keeps a copy and never claims to have read it again.
  topic = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${topic.id}`));
  await context.request.delete(`/api/workspaces/${topic.id}`, { headers, data: { version: topic.version } });
  await page.locator("#ws-description").fill("删除之后继续写");
  await save.click();
  const gone = page.locator("#ws-gone");
  await expect(gone).toContainText("这个主题已在另一处删除");
  await expect(save).toBeHidden();
  await expect(page.locator("#ws-discard")).toBeHidden();
  await expect(page.locator(".ws-topic", { hasText: input.title })).toHaveCount(0);
  await gone.getByRole("button", { name: "另存为新主题" }).click();
  await expect(status).toContainText("已保存");
  await expect(gone).toBeHidden();
  const copy = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${new URL(page.url()).searchParams.get("id")}`));
  expect(copy.id).not.toBe(topic.id);
  expect(copy.description).toBe("删除之后继续写");
  expect(copy.questions).toHaveLength(3);

  await context.request.delete(`/api/workspaces/${copy.id}`, { headers, data: { version: copy.version } });
  await page.waitForTimeout(2100);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(gone).toBeVisible();
  await gone.getByRole("button", { name: "关闭副本" }).click();
  await expect(page.locator("#ws-editor")).toBeHidden();
});

test("a document deleted for good leaves only its copy and the ways to keep it", async ({ page, context, content }) => {
  let draft = await content.create(sampleContent("晚间交接", "要留下的正文"));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/manage/?id=${draft.id}`);
  await expect(page.locator("#document-source")).toHaveValue("要留下的正文");
  await page.evaluate(() => document.getElementById("milestone-document")!.click());
  await expect(page.locator("#workspace-notice")).toContainText("已保留");
  draft = await unwrap<DocumentDetail>(await context.request.get(`/api/documents/${draft.id}`));
  draft = await content.action(draft, "trash");
  await page.waitForTimeout(2100);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#metadata-summary")).toContainText("在垃圾箱里，仅编辑和管理员可见");
  await context.request.delete(`/api/documents/${draft.id}`, { headers: { Origin: content.origin }, data: { version: draft.version } });
  await page.waitForTimeout(2100);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#editor-problem-text")).toContainText("永久删除");
  await expect(page.locator("#workspace-notice")).toBeHidden();
  await expect(page.locator("#reload-document")).toBeHidden();
  await expect(page.locator("#document-status")).toHaveText("本页副本");
  await expect(page.locator("#publish-document")).toBeHidden();
  await expect(page.locator(`[data-document-id="${draft.id}"]`)).toHaveCount(0);
  const created = page.waitForResponse((value) => value.url().endsWith("/api/documents") && value.request().method() === "POST");
  await page.getByRole("button", { name: "另存为新草稿" }).click();
  const copy = await unwrap<DocumentDetail>(await created);
  content.track(copy);
  expect(copy.source).toBe("要留下的正文");
  expect(copy.status).toBe("draft");
  await expect(page).toHaveURL(new RegExp(`id=${copy.id}`));
  await expect(page.locator("#editor-problem")).toBeHidden();
  await expect(page.locator("#publish-document")).toBeVisible();
});

test("the inbox points at selected items that are gone and drops only those", async ({ page, content }) => {
  const marker = uniqueName("失效");
  const gone = await content.create({ ...sampleContent("x"), title: `复盘纪要 ${marker}`, kind: "note" });
  const kept = await content.create({ ...sampleContent("x"), title: `保留资料 ${marker}`, kind: "note" });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/inbox/?view=all&q=${encodeURIComponent(marker)}`);
  for (const doc of [gone, kept]) await page.getByRole("checkbox", { name: `选择：${doc.title}` }).check();
  await content.action(gone, "trash");
  await page.locator("#inbox-apply").click();
  const problem = page.locator("#inbox-unavailable");
  await expect(problem).toContainText(`《${gone.title}》在垃圾箱里，要整理请先恢复`);
  await expect(problem).toBeInViewport();
  await expect(page.locator("#inbox-apply")).toBeDisabled();
  await page.getByRole("button", { name: "取消选择这 1 篇，保留其余" }).click();
  await expect(problem).toBeHidden();
  await expect(page.locator("#inbox-selected-count")).toContainText("已选择 1 篇");
  await page.locator("#inbox-apply").click();
  await expect(page.locator("#inbox-status")).toContainText("整理进度已保存：1 篇");
});

test("an idle home page catches up without touching the note being written", async ({ page, content }) => {
  await page.goto("/");
  const pending = page.locator("#desk-pending"), draftCount = page.locator(".today-stat-grid strong").first();
  await expect(pending).toHaveText(/\d/);
  await expect(draftCount).toHaveText(/\d/);
  const before = [Number((await pending.textContent())!.match(/\d+/)![0]), Number(await draftCount.textContent())];
  await page.locator("#today-note").fill("写到一半");
  const other = await content.create({ ...sampleContent("另一页的笔记"), kind: "note" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(pending).toHaveText(`待整理 · ${before[0] + 1}`);
  await expect(draftCount).toHaveText(String(before[1] + 1));
  await expect(page.locator("#continue-writing")).toContainText(other.title);
  await expect(page.locator("#today-note")).toHaveValue("写到一半");
  await page.locator("#today-note").fill("");
});

test("lists and passages return to where the reader was", async ({ page, content }) => {
  test.slow();
  const word = `资料${uniqueName("n").replace(/\W/g, "")}`;
  const total = 52;
  for (let start = 0; start < total; start += 4)
    await Promise.all(Array.from({ length: Math.min(4, total - start) }, async (_, index) =>
      content.action(await content.create(sampleContent(`条目 ${start + index}`, `## 一\n\n${word} 的第一段。`)), "publish")));
  const cards = page.locator("#article-results article");
  await page.goto(`/articles/?q=${encodeURIComponent(word)}`);
  await expect(cards).toHaveCount(24);
  for (const count of [48, 52]) {
    await page.locator("#article-load-more").click();
    await expect(cards).toHaveCount(count);
  }
  const target = cards.nth(44);
  const title = await target.locator("h3").textContent();
  await target.evaluate((card) => scrollTo({ top: card.getBoundingClientRect().top + scrollY - 200, behavior: "instant" }));
  await page.goto("/offline/");
  await page.goBack();
  await expect(cards).toHaveCount(52);
  await expect(page.locator("#article-results h3", { hasText: title! })).toBeInViewport();
  await page.reload();
  await expect(cards).toHaveCount(52);
  await expect(page.locator("#article-results h3", { hasText: title! })).toBeInViewport();
  await page.goto("/");
  await page.goto(`/articles/?q=${encodeURIComponent(word)}`);
  await expect(cards).toHaveCount(24);

  await page.goto(`/search/?q=${encodeURIComponent(word)}`);
  for (const range of ["13–24", "25–36"]) {
    await page.locator("#passage-next").scrollIntoViewIfNeeded();
    await page.locator("#passage-next").click();
    await expect(page.locator("#passage-status")).toContainText(range);
    await expect(page.locator("#passage-results-heading")).toBeFocused();
    await expect(page.locator(".passage-result").first().locator("h3")).toBeInViewport();
  }
  const tenth = page.locator(".passage-result").nth(9);
  const opened = await tenth.locator("h3").textContent();
  await tenth.locator(".passage-result-link").click();
  await expect(page.locator("#article-body")).toContainText(word);
  await page.goBack();
  await expect(page.locator("#passage-status")).toContainText("25–36");
  await expect(page.locator(".passage-result", { hasText: opened! }).first()).toBeInViewport();
});

test("the practice count stays readable at every width", async ({ page, context, content }) => {
  const route = await unwrap<LearningPath>(await context.request.post("/api/learning-paths", { headers: { Origin: content.origin }, data: {
    title: "推理服务 · 从首字延迟到 NVIDIA Dynamo 的很长名字", description: "", accent: "blue",
    chapters: Array.from({ length: 6 }, (_, index) => ({ id: `c${index}`, title: `第 ${index + 1} 章`, description: "", documentIds: [], exercise: "做一遍" })),
  } }));
  try {
    await page.goto("/");
    const count = page.locator("#continue-practice .desk-count");
    await expect(count).toHaveText("已完成 0/6");
    for (const width of [320, 500, 768, 1122, 1249]) {
      await page.setViewportSize({ width, height: 900 });
      // The card is drawn again after a sync, so look it up fresh each time.
      expect(await page.evaluate(() => {
        const element = document.querySelector("#continue-practice .desk-count")!;
        const box = element.getBoundingClientRect(), card = element.closest(".desk-track")!.getBoundingClientRect();
        return element.scrollWidth <= element.clientWidth + 1 && box.right <= card.right && box.left >= card.left;
      }), String(width)).toBe(true);
    }
  } finally {
    await context.request.delete(`/api/learning-paths/${route.id}`, { headers: { Origin: content.origin }, data: { version: route.version } });
  }
});

test("the sign-in page scales with the reader's type, names its destination and keeps the field in view", async ({ page, context }) => {
  await context.clearCookies();
  for (const [path, purpose] of [["/articles/", "返回文章列表"], ["/learn/?id=x", "返回学习路线"], [`/articles/${"a".repeat(32)}/`, "继续阅读文章"], ["/", "继续阅读和写作"]]) {
    await page.goto(`/login/?next=${encodeURIComponent(path)}`);
    await expect(page.locator("#login-purpose")).toContainText(purpose);
  }
  await expect(page).toHaveTitle(/登录/);
  const inside = () => page.evaluate(() => {
    const cover = document.querySelector(".login-cover")!.getBoundingClientRect();
    return [".login-header .brand", ".cover-title"].map((selector) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(selector)!);
      return [...range.getClientRects()].every((box) => box.top >= cover.top - 1 && box.bottom <= cover.bottom + 1 && box.right <= cover.right + 1);
    });
  });
  for (const size of ["16px", "24px", "32px"]) {
    await page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
    const scale = parseInt(size) / 16;
    await expect(page.locator('label[for="username"]')).toHaveCSS("font-size", `${14 * scale}px`);
    await expect(page.locator("#username")).toHaveCSS("font-size", `${16 * scale}px`);
    for (const [width, height] of [[320, 640], [344, 700], [375, 667], [768, 1024]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(60);
      expect.soft({ size, width, inside: await inside() }).toEqual({ size, width, inside: [true, true] });
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator("#password").focus();
  await page.setViewportSize({ width: 375, height: 390 });
  await expect.poll(async () => {
    const box = (await page.locator("#password").boundingBox())!;
    return box.y >= 0 && box.y + box.height <= 390;
  }).toBe(true);
});
