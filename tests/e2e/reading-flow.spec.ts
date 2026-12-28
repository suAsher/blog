import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName } from "./content-helpers";

test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Uses exclusively the temporary local service.");

test("a series links its articles in title order and filters the list", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  const series = uniqueName("整柜实测");
  try {
    const ids: string[] = [];
    for (const n of ["10", "02", "01"]) {
      const doc = await content.create({ ...sampleContent("系列"), title: `${series} ${n}`, series });
      ids.push((await content.action(doc, "publish")).id);
    }
    await page.goto(`/articles/${ids[1]}/`);
    const nav = page.locator("#learning-navigation");
    await expect(nav).toContainText("第 2 / 3 篇");
    await expect(nav.locator(".series-links a").first()).toHaveAttribute("href", `/articles/${ids[2]}/`);
    await expect(nav.locator(".series-links a").last()).toContainText(`${series} 10`);
    const own = await content.create({ ...sampleContent("手写导航", `正文\n\n---\n\n[上一篇 · 指定顺序](/articles/${ids[0]}/)`), series });
    await content.action(own, "publish");
    await page.goto(`/articles/${own.id}/`);
    await expect(page.locator("#backlinks-status")).not.toContainText("正在");
    await expect(nav).toBeHidden();
    await page.goto(`/articles/${ids[1]}/`);
    await nav.getByRole("link", { name: /查看整个系列/ }).click();
    await expect(page.locator("#result-count")).toContainText("共 4 篇文章");
    const titles = page.locator("#article-results h3");
    const chapters = [`${series} 01`, `${series} 02`, `${series} 10`];
    await expect(page.locator("#article-filter")).toContainText(series);
    await expect(page.locator("#article-sort")).toHaveValue("chapter");
    await expect(titles.filter({ hasText: series })).toHaveText(chapters);
    await page.locator("#article-sort").selectOption("目录倒序");
    await expect(page).toHaveURL(/sort=chapter-desc/);
    await expect(titles.filter({ hasText: series })).toHaveText([...chapters].reverse());
    await page.reload();
    await expect(page.locator("#article-sort")).toHaveValue("chapter-desc");
    await expect(titles.filter({ hasText: series })).toHaveText([...chapters].reverse());
    const filtered = page.url();
    await page.locator("#article-filter").click();
    await expect(page).not.toHaveURL(/series=|sort=/);
    await expect(page.locator("#article-sort")).toHaveValue("latest");
    await page.goto(filtered.replace(/&?sort=[^&]*/, ""));
    await expect(titles.filter({ hasText: series })).toHaveText(chapters);
    await page.locator("#article-query").fill(series);
    await expect(page.locator("#article-sort")).toHaveValue("");
    await expect(page.locator("#article-sort option:checked")).toHaveText("相关度");
    await page.locator("#article-sort").selectOption("chapter");
    await expect(titles.filter({ hasText: series })).toHaveText(chapters);
  } finally { await content.cleanup(); }
});

test("tags lead to their articles without filling the list", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const tag = uniqueName("标签末位").replaceAll(" ", "");
    const doc = await content.action(await content.create({ ...sampleContent("标签"), tags: [tag, "第二个", "第三个", "第四个"] }), "publish");
    await page.goto("/articles/");
    await expect(page.locator("#article-results")).toContainText(doc.title);
    await expect(page.locator("main").getByText(tag)).toHaveCount(0);
    await expect(page.locator("#result-count")).toHaveText("");
    await page.goto(`/articles/${doc.id}/`);
    await expect(page.locator("#live-tags a")).toHaveCount(3);
    await page.locator("#live-tags").getByRole("link", { name: tag }).click();
    await expect(page.locator("#result-count")).toContainText("共 1 篇文章");
    await page.getByRole("button", { name: `去掉标签：${tag}` }).click();
    await expect(page).toHaveURL(/\/articles\/$/);
  } finally { await content.cleanup(); }
});

test("formulas are typeset and in-page anchors reach their section", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const source = `[跳到结论](#end)\n\n预算 $M = 2 \\times L$，无效 \\(\\notacommand{\\)。\n\n\\[\n\\frac{a_1}{b_2}\n\\]\n\n${"占位段落。\n\n".repeat(60)}<a id="end"></a>\n\n## 结论\n\n完成。`;
    const doc = await content.action(await content.create(sampleContent("公式", source)), "publish");
    await page.goto(`/articles/${doc.id}/`);
    const body = page.locator("#article-body");
    await expect(body.locator('.math[data-math="ready"] math')).toHaveCount(2);
    await expect(body.locator(".math-display math mfrac")).toHaveCount(1);
    await expect(body.locator('.math[data-math="source"]')).toHaveText("\\notacommand{");
    await body.getByRole("link", { name: "跳到结论" }).click();
    await expect(page.getByRole("heading", { name: "结论" })).toBeInViewport();
    await page.goto(`/manage/?id=${doc.id}`);
    await page.locator('[data-mode="preview"]').click();
    await expect(page.locator('#document-preview .math[data-math="ready"] math')).toHaveCount(2);
  } finally { await content.cleanup(); }
});
