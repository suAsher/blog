import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";

test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Uses temporary local content only.");

test("search across annotations and versioned image references", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  const marker = uniqueName("附件检索").replaceAll(" ", "");
  const quote = "原文摘录" + marker;
  try {
    const image = await content.uploadImage();
    const doc = await content.action(await content.create(sampleContent("资料", `${quote}\n\n![发布${marker}.png](${image})`)), "publish");
    const annotation = await unwrap<{ id: string }>(await context.request.post("/api/annotations", {
      headers: { Origin: content.origin }, data: {
        documentId: doc.id, quote: { exact: quote, prefix: "", suffix: "" }, body: `批注${marker} <button>文本</button>`,
      },
    }));
    const changed = await content.save(doc, { source: `![待发布${marker}](${image})` });
    const draft = await content.create(sampleContent("草稿", `![草稿${marker}](${image})`));
    await page.goto("/articles/");
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.locator("#search-dialog");
    const query = dialog.getByRole("searchbox");
    await dialog.getByRole("button", { name: "批注", exact: true }).click();
    await expect(dialog).toContainText("原文摘录");
    await query.fill("批注" + marker);
    const result = dialog.locator(".search-result");
    await expect(result).toContainText(quote);
    await expect(result).toContainText("<button>文本</button>");
    await expect(result.locator("button")).toHaveCount(0);
    await query.fill(quote);
    await expect(result.locator("mark")).toHaveText(quote);
    await expect(result).toHaveAttribute("href", `/articles/${doc.id}/#annotation-${annotation.id}`);
    await result.click();
    await expect(page.locator("#annotation-" + annotation.id)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await dialog.getByRole("button", { name: "图片附件" }).click();
    await query.fill(marker);
    await expect(result).toHaveCount(3);
    await expect(result.filter({hasText: "正文配图 · PNG · 已发布"})).toHaveAttribute("href", `/articles/${doc.id}/`);
    await expect(result.filter({hasText: "正文配图 · PNG · 工作稿"})).toHaveAttribute("href", `/manage/?id=${changed.id}`);
    await expect(result.filter({hasText: "正文配图 · PNG · 草稿"})).toHaveAttribute("href", `/manage/?id=${draft.id}`);
    await expect(dialog.getByRole("link", { name: /查看原图/ }).first()).toHaveAttribute("href", image);
    await expect(page.locator("#quick-results")).toHaveJSProperty("scrollWidth", await page.locator("#quick-results").evaluate(el => el.clientWidth));
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(query).toHaveValue("");
    await expect(dialog.getByRole("button", { name: "已发布文章", exact: true })).toHaveAttribute("aria-pressed", "true");
    await query.fill("待发布" + marker);
    await expect(dialog).toContainText("已发布文章中没有匹配项");
  } finally {
    await content.cleanup();
  }
});

test("reader command menu never requests editing resources", async ({ page }) => {
  let requests = 0;
  page.on("request", req => { if (/\/api\/search\/(annotations|attachments)/.test(req.url())) requests++; });
  await page.route("**/auth/session", route => route.fulfill({ json: { authenticated: true, user: { username: "example", role: "reader" } } }));
  await page.goto("/articles/");
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("#quick-search").fill("批注");
  await expect(page.locator("#quick-search-status")).toContainText("篇匹配");
  await expect(page.locator("#quick-scopes")).toBeHidden();
  expect(requests).toBe(0);
});
