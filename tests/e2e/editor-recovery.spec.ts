import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName } from "./content-helpers";

test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Uses exclusively the temporary local service.");

test("draft scope finds a quick note without exposing it to published searches", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  const marker = uniqueName("夜航复测").replaceAll(" ", "");
  try {
    const note = await content.create({...sampleContent("随手记", marker), kind:"note"});
    await page.goto("/articles/");
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.locator("#search-dialog");
    await dialog.getByRole("searchbox").fill(marker);
    await expect(dialog).toContainText("已发布文章中没有匹配项");
    await expect(dialog).not.toContainText(note.title);
    await dialog.getByRole("button", { name: "草稿与随手记" }).click();
    await expect(dialog.locator(".search-result")).toContainText(note.title);
    await expect(dialog.locator("mark")).toHaveText(marker);
    await dialog.getByRole("link", { name: /在写作空间查看/ }).click();
    await expect(page.locator("#manage-search")).toHaveValue(marker);
    await expect(page.locator('[data-status="draft"]')).toHaveAttribute("aria-pressed","true");
    await expect(page.locator("#document-list .document-list-hit mark")).toHaveText(marker);

    await content.action(note,"publish");
    await page.goto("/articles/?q="+encodeURIComponent(marker));
    await expect(page.locator("#article-sort option:checked")).toHaveText("相关度");
    await expect(page.locator("#article-results p mark")).toHaveText(marker);
  } finally { await content.cleanup(); }
});

test("public visibility gets a first-publish review and milestones survive subsequent edits", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const doc = await content.create(sampleContent("空间受众","first draft"));
    await page.goto("/manage/?id="+doc.id);
    await expect(page.locator("#publish-document")).toContainText("发布到空间");
    await page.locator(".editor-more > summary").click();
    await page.locator("#milestone-document").click();
    await expect(page.locator("#workspace-notice")).toContainText("已保留当前工作稿");
    await page.locator("#document-source").fill("changed draft");
    await page.locator(".metadata-details > summary").click();
    await page.locator("#document-visibility").selectOption("public");
    await expect(page.locator("#publish-document")).toContainText("公开发布");
    await page.locator("#publish-document").click();
    await expect(page.locator("#publish-audience")).toContainText("免登录");
    await page.locator("#cancel-publish-review").click();
    expect((await content.get(doc.id)).status).toBe("draft");
    await page.locator(".editor-more > summary").click();
    await page.locator("#open-document-history").click();
    await page.locator("#revision-list button").filter({hasText:"里程碑"}).click();
    await expect(page.locator("#revision-comparison")).toContainText("发布范围");
    await page.locator("#restore-revision").click();
    await expect(page.locator("#document-source")).toHaveValue("first draft");
    await expect(page.locator("#publish-document")).toContainText("发布到空间");
  } finally { await content.cleanup(); }
});

test("copied Wiki citation links back to the original published block", async ({page,context,baseURL}) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const marker = uniqueName("分块定位").replaceAll(" ", "");
    const target = await content.action(await content.create(sampleContent("引用来源", "## 第一节\n\n" + marker)), "publish");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/search/?q="+encodeURIComponent(marker));
    await page.getByRole("button",{name:"复制段落引用"}).click();
    await expect(page.locator(".passage-copy")).toContainText("已复制");
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("[["+target.id+"#passage-");
    expect(text).not.toContain(marker);
    const citing = await content.action(await content.create(sampleContent("引用者",text)),"publish");
    await page.goto("/articles/"+citing.id+"/");
    await page.locator("#article-body .wiki-link").click();
    await expect(page.locator("#article-body .passage-target")).toHaveText(marker);
  } finally { await content.cleanup(); }
});

test("automatic summary stays plain and follows later edits until it is handwritten", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const doc = await content.create({ ...sampleContent("自动摘要", "## 背景\n\n见 [[内部标题|别名]]，**初稿**。"), description: "" });
    expect(doc.description).toBe("见 别名，初稿。");
    await page.goto("/manage/?id=" + doc.id);
    const source = page.locator("#document-source");
    const summary = page.locator("#document-description");
    await expect(summary).toHaveValue("见 别名，初稿。");
    for (const text of ["第一次修改", "第二次修改"]) {
      await source.fill("## 背景\n\n" + text);
      await expect(summary).toHaveValue(text);
      await expect.poll(async () => (await content.get(doc.id)).description).toBe(text);
    }
    await page.locator(".metadata-details > summary").click();
    await summary.fill("手写摘要");
    await source.fill("第三次修改");
    await expect.poll(async () => (await content.get(doc.id)).source).toBe("第三次修改");
    expect((await content.get(doc.id)).description).toBe("手写摘要");
  } finally { await content.cleanup(); }
});
