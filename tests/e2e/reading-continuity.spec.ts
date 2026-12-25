import { test as authenticatedTest, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";
import type { Annotation } from "../../src/lib/annotations";
import type { DocumentDetail } from "../../src/lib/documents";
import type { LearningPath } from "../../src/lib/learning-paths";
import type { Workspace } from "../../src/lib/workspaces";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try { await use(content); } finally { await content.cleanup(); }
  },
});
const long = (sections = 10) => Array.from({ length: sections }, (_, index) => `## 第 ${index + 1} 节\n\n${"连续阅读的示例正文。".repeat(50)}`).join("\n\n");

test("a note taken at the end keeps its source, and finishing is confirmed there", async ({ page, content }) => {
  const article = await content.action(await content.create(sampleContent("读后笔记", long())), "publish");
  await page.goto(`/articles/${article.id}/`);
  await page.locator("#end-read").scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "写一条读后笔记" }).click();
  const dialog = page.getByRole("dialog", { name: "新建随手记" });
  await expect(dialog.getByRole("checkbox", { name: /附上出处/ })).toBeChecked();
  await dialog.getByLabel("随手记内容").fill("第一条想法");
  const response = page.waitForResponse((value) => value.url().endsWith("/api/documents") && value.request().method() === "POST");
  await dialog.getByRole("button", { name: "保存随手记" }).click();
  const note = await unwrap<DocumentDetail>(await response);
  content.track(note);
  expect(note.source).toContain(`第一条想法\n\n> 出处：[[${article.id}|`);
  expect(note.related).toEqual([article.id]);
  await dialog.getByRole("button", { name: "关闭随手记" }).click();
  await page.locator("#end-read").click();
  await expect(page.locator("#end-read")).toHaveText("✓ 已读完 · 撤销");
  await expect(page.locator("#mark-read")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/library/");
  await page.getByRole("button", { name: "已经读过" }).click();
  await expect(page.locator("#library-results")).toContainText(article.title);
  await expect(page.locator("#library-results")).toContainText("发布于 2026.10.25");
});

test("a deleted note says so, and deleting one mentions the cards that keep its text", async ({ page, context, content }) => {
  const article = await content.action(await content.create(sampleContent("失效批注", long(3))), "publish");
  const annotation = await unwrap<Annotation>(await context.request.post("/api/annotations", {
    headers: { Origin: content.origin },
    data: { documentId: article.id, quote: { exact: "第 2 节", prefix: "", suffix: "" }, body: "想法", color: "mint" },
  }));
  const link = `/articles/${article.id}/#annotation-${annotation.id}`;
  await content.create({ ...sampleContent("卡片", `\`\`\`recall\n${JSON.stringify({ question: "问", answer: "答", source: link })}\n\`\`\`\n`), kind: "note" });
  await page.goto(link);
  const row = page.locator(`#annotation-${annotation.id}`);
  await row.getByRole("button", { name: "删除批注" }).click();
  await expect(page.locator("#annotation-status")).toContainText("已有 1 张问题卡保留着");
  await row.getByRole("button", { name: "确认删除批注" }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/articles/");
  await page.goto(link);
  await expect(page.locator("#annotation-status")).toHaveText(/链接指向的批注已经删除/);
  await expect(page.locator("#annotation-status")).toBeInViewport();
});

test("switching to passage search keeps the keywords and tag", async ({ page, content }) => {
  const article = await content.action(await content.create({ ...sampleContent("切换检索", "## 一\n\n独特关键词在这里。"), tags: ["切换标签"] }), "publish");
  await page.goto("/articles/?q=独特关键词&tag=切换标签");
  await expect(page.locator("#article-results")).toContainText(article.title);
  await page.getByRole("link", { name: "按段落检索" }).click();
  await expect(page.locator("#passage-query")).toHaveValue("独特关键词");
  await expect(page.locator("#passage-tag")).toHaveValue("切换标签");
  await expect(page.locator("#passage-results")).toContainText(article.title);
});

test("a route resumes the open article, is found by its articles and shows the task it links to", async ({ page, context, content }) => {
  const marker = uniqueName("1P1D");
  const first = await content.action(await content.create(sampleContent("开篇", long())), "publish");
  const second = await content.action(await content.create({ ...sampleContent("x", long()), title: `部署实验 ${marker} 与路由` }), "publish");
  const loose = await content.create({ ...sampleContent("x", "草稿"), title: `没关联的 ${marker} 草稿` });
  const input = (title: string, documentIds: string[]) => ({ title, description: "说明", accent: "blue", chapters: [
    { id: "one", title: "第一章名", description: "同一句话", goal: "同一句话", documentIds: documentIds.slice(0, 1), exercise: "第一章的练习" },
    { id: "two", title: "第二章名", description: "第二句", goal: "目标二", documentIds: documentIds.slice(1), exercise: "第二章的练习" },
  ] });
  const post = async (data: object) => unwrap<LearningPath>(await context.request.post("/api/learning-paths", { headers: { Origin: content.origin }, data }));
  const route = await post(input(uniqueName("续读路线"), [first.id, second.id]));
  const other = await post(input(uniqueName("别的路线"), []));
  try {
    await page.goto(`/articles/${second.id}/?path=${route.id}`);
    await expect(page.locator("#article-body h2").first()).toBeVisible();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight / 3));
    await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("asher-reading-v1") || "{}")[id]?.progress ?? 0, second.id)).toBeGreaterThan(5);
    await page.goto(`/learn/?id=${route.id}`);
    const detail = page.locator("#learn-detail");
    await expect(detail.locator(".learn-reading-now")).toContainText(`第 2 章 · ${second.title} · 已读至`);
    await expect(detail.getByRole("link", { name: "继续上次阅读 →" })).toHaveAttribute("href", `/articles/${second.id}/?path=${route.id}&resume=1`);
    await expect(detail.getByRole("link", { name: "开始第一篇 →" })).toBeVisible();
    await expect(detail.getByText("同一句话", { exact: true })).toHaveCount(1);

    const search = page.getByLabel(/我的技术方向/);
    await page.goto(`/learn/?id=${other.id}`);
    await expect(detail.getByRole("heading", { name: other.title })).toBeVisible();
    await search.fill(marker.toLowerCase());
    const card = page.locator(".learn-path-card");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(`第 2 章 · ${second.title}`);
    await expect(detail).toBeHidden();
    await card.click();
    await expect(detail.getByRole("heading", { name: route.title })).toBeVisible();
    await expect(page.locator("#chapter-two")).toBeInViewport();
    await search.fill("哪条路线都没有这个词");
    await expect(page.locator(".learn-empty-filter")).toBeVisible();
    await expect(detail).toBeHidden();
    await search.fill("");
    await expect(detail).toBeVisible();

    await page.goto("/"); // The home page links to the task; arriving there loads the route.
    await page.goto(`/learn/?id=${route.id}#practice-one`);
    const task = page.locator("#chapter-one .learn-practice-panel");
    await expect(task).toContainText("实践任务 · 01 / 第一章名");
    await expect(task).toBeInViewport();
    await page.locator("#chapter-one").getByRole("button", { name: "关联已有文档" }).click();
    const dialog = page.getByRole("dialog", { name: "记录这次实践" });
    await dialog.getByLabel("按标题筛选").fill(`${marker} 草稿`);
    await expect(dialog.getByText("1 篇匹配")).toBeVisible();
    await expect(dialog.getByLabel("选择已有文档")).toHaveValue(loose.id);
    await expect(dialog.locator("optgroup")).toHaveCount(1);
  } finally {
    for (const { id } of [route, other]) {
      const current = await unwrap<LearningPath>(await context.request.get(`/api/learning-paths/${id}`));
      await context.request.delete(`/api/learning-paths/${id}`, { headers: { Origin: content.origin }, data: { version: current.version } });
    }
  }
});

test("a topic keeps its questions at hand, widens two columns and never buries a card", async ({ page, context, content }) => {
  const ids: string[] = [];
  for (const name of ["甲", "乙", "丙"]) ids.push((await content.action(await content.create(sampleContent(name, long(4))), "publish")).id);
  let workspace = await unwrap<Workspace>(await context.request.post("/api/workspaces", { headers: { Origin: content.origin }, data: {
    title: "三张卡", description: "说明", documentIds: ids,
    questions: [{ id: "q1", text: "并发固定了吗", done: false }],
    positions: ids.map((id) => ({ id, x: 100, y: 100 })),
  } }));
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`/workspaces/?id=${workspace.id}`);
    const peek = page.locator("#ws-question-peek");
    await expect(page.locator("#ws-reading-path li")).toHaveCount(3);
    await expect(peek).toBeHidden();
    await page.getByRole("tab", { name: "文章对照" }).click();
    const panel = page.locator(".ws-compare-article").first();
    await expect(page.locator(".ws-compare-body")).toHaveCount(2);
    const before = (await panel.boundingBox())!.width;
    await page.getByRole("button", { name: "展开两栏" }).click();
    expect((await panel.boundingBox())!.width).toBeGreaterThan(before * 1.4);
    await expect(page.locator(".ws-sidebar")).toBeHidden();
    await peek.locator("summary").click();
    await peek.getByRole("checkbox", { name: "并发固定了吗" }).check();
    await expect(peek.getByRole("checkbox")).toBeFocused();
    await expect(page.locator("#ws-peek-count")).toHaveText("1 / 1");

    await page.getByRole("tab", { name: "连接画布" }).click();
    await expect(page.locator(".ws-sidebar")).toBeVisible();
    const nodes = page.locator(".ws-canvas-node");
    const places = async () => new Set(await nodes.evaluateAll((items) => items.map((item) => (item as HTMLElement).style.transform)));
    expect((await places()).size).toBe(3);
    await nodes.nth(1).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("#ws-status")).toContainText("叠在一起了");
    await page.getByRole("button", { name: "整理布局" }).click();
    await expect(page.locator("#ws-status")).toContainText("已按阅读顺序排好");
    await page.getByRole("button", { name: "保存主题", exact: true }).click();
    await expect(page.locator("#ws-status")).toContainText("已保存");
    workspace = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${workspace.id}`));
    expect(workspace.positions).toEqual([]);
    expect(workspace.questions[0].done).toBe(true);
  } finally {
    workspace = await unwrap<Workspace>(await context.request.get(`/api/workspaces/${workspace.id}`));
    await context.request.delete(`/api/workspaces/${workspace.id}`, { headers: { Origin: content.origin }, data: { version: workspace.version } });
  }
});

test("the writing space tells a first visit, an unopened document and an empty search apart", async ({ page, content }) => {
  const draft = await content.create(sampleContent("最近编辑"));
  await page.goto("/manage/");
  const empty = page.locator("#editor-empty");
  await expect(empty.getByRole("heading")).toHaveText("从左侧选一篇，接着写。");
  await expect(empty.getByRole("button", { name: "写第一篇文档" })).toHaveCount(0);
  await page.locator("#manage-search").fill("不会有结果的词");
  await expect(empty.getByRole("heading")).toHaveText("没有找到匹配的文档。");
  await empty.getByRole("button", { name: "清除搜索" }).click();
  await expect(page.locator("#manage-search")).toBeFocused();
  await empty.getByRole("button", { name: "继续上次编辑" }).click();
  await expect(page.locator("#document-title")).toHaveValue(draft.title);
});

test("the login mark keeps the article a visitor was heading for", async ({ page, context }) => {
  await context.clearCookies();
  const next = `/articles/${"a".repeat(32)}/?resume=1`;
  await page.goto(`/login/?next=${encodeURIComponent(next)}`);
  await page.getByRole("link", { name: "asher · 知识空间登录页" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("next") === next);
});
