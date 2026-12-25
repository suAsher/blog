import { test, expect } from "./fixtures";
import { ContentHarness, unwrap, uniqueName } from "./content-helpers";
import type { DocumentDetail } from "../../src/lib/documents";

test("compare measurements privately, resume the draft and retain the values", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  const content = new ContentHarness(context.request, baseURL || "");
  try {
    await page.goto("/lab/#compare");
    const title = uniqueName("复测");
    await page.locator("#run-title").fill(title);
    // Commas that may group digits are confirmed first, never read silently.
    await page.locator("#run-data").fill("吞吐量,tok/s,1,200,1,440");
    await expect(page.getByRole("button", { name: "保存实验草稿" })).toBeDisabled();
    await expect(page.locator("#run-preview")).not.toContainText("%");
    await page.getByRole("button", { name: "2 个值：1200、1440" }).click();
    await expect(page.locator("#run-data")).toHaveValue("吞吐量, tok/s, 1200, 1440");
    await expect(page.locator("#run-preview")).toContainText("+20.00%");
    await page
      .locator("#run-data")
      .fill("吞吐量\tGB/s\t100\t105\t112\n延迟,ms,10,8,7");
    await expect(page.locator("#run-preview")).toContainText("+12.00%");
    await expect(page.locator("#run-preview")).toContainText("−30.00%");
    await expect(page.locator(".run-bar")).toHaveCount(6);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const created = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/documents" &&
        r.request().method() === "POST",
    );
    const save = page.getByRole("button", { name: "保存实验草稿" });
    await save.click();
    const doc = await unwrap<DocumentDetail>(await created);
    content.track(doc);
    expect(doc.status).toBe("draft");
    expect(doc.source).toContain("−30.00%");
    expect(doc.source).toContain("```chart");
    await expect(save).toBeDisabled();
    await expect(page.locator("#run-status a")).toHaveAttribute(
      "href",
      "/manage/?id=" + doc.id,
    );
    if (process.env.LOCAL_VISUAL_QA)
      await page.screenshot({
        path:
          process.env.LOCAL_VISUAL_QA +
          "/" +
          test.info().project.name +
          "-lab.png",
      });
    await page.goto("/");
    await expect(page.locator("#continue-writing a")).toHaveAttribute(
      "href",
      "/manage/?id=" + doc.id,
    );
    await expect(page.locator("#continue-writing")).toContainText(title);
    await expect(page.locator("#continue-reading a")).toBeVisible();
    await expect(page.locator(".desk-active")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    if (process.env.LOCAL_VISUAL_QA)
      await page.screenshot({
        path:
          process.env.LOCAL_VISUAL_QA +
          "/" +
          test.info().project.name +
          "-home.png",
      });
    await page.locator("#continue-writing a").click();
    await expect(page).toHaveURL(new RegExp(doc.id));
  } finally {
    await content.cleanup();
  }
});

test("look up a published source beside the working text and insert a live citation", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  const content = new ContentHarness(context.request, baseURL || "");
  try {
    const { sampleContent } = await import("./content-helpers");
    const source = await content.action(
      await content.create(sampleContent("参考数据", "这是一次松木队列样本。")),
      "publish",
    );
    const draft = await content.create(
      sampleContent("实验说明", "保留原有内容"),
    );
    await page.goto("/manage/?id=" + draft.id);
    const input = page.locator("#document-source");
    await expect(input).toHaveValue(draft.source);
    await input.focus();
    await input.press("End");
    await page.getByRole("button", { name: "查阅", exact: true }).click();
    await page.locator("#ref-query").fill("松木队列");
    await page.locator("#ref-query").press("Enter");
    await expect(page.locator("#ref-results mark")).toHaveText("松木队列");
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        new URL(r.url()).pathname.endsWith("/" + draft.id),
    );
    await page
      .getByRole("button", { name: "插入段落引用", exact: true })
      .click();
    await expect(input).toHaveValue(
      new RegExp("保留原有内容.*" + source.id + "#passage-"),
    );
    await saved;
    expect((await content.get(draft.id)).source).toContain(
      source.id + "#passage-",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await page.goto("/articles/");
    await page.locator("details.nav-more summary").click();
    await page.locator("#compact-view").click();
    await expect(
      page.locator(".article-card .card-cover").first(),
    ).toBeHidden();
    await expect(
      page.getByRole("link", { name: source.title, exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page.locator("#compact-view")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    await content.cleanup();
  }
});

test("keyword fallback works without a model and ungrounded answers stay hidden", async ({
  page,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  await page.goto("/ask/");
  await expect(page.getByRole("radio", { name: "关键词" })).toBeChecked();
  await page.locator("#ask-input").fill("网络超时");
  await page.getByRole("button", { name: "查找原文" }).click();
  await expect(page).toHaveURL(/\/search\/\?q=/);
  await page.route("**/api/ai/status", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: { enabled: true, chat: true, documents: 1, chunks: 1 },
      },
    }),
  );
  await page.route("**/api/ai/ask", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: { sources: [], answer: "没有事实支持的回答 [3]" },
      },
    }),
  );
  await page.goto("/ask/");
  await expect(page.getByRole("radio", { name: "提问" })).toBeChecked();
  await page.locator("#ask-input").fill("排队时间");
  await page.locator("#ask-submit").click();
  await expect(page.locator("#ask-answer")).toBeHidden();
  await expect(page.locator("#ask-status")).toContainText(
    "没有可核对的有效引用",
  );
});
