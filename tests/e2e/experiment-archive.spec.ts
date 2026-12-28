import { test, expect, openAccountMenu } from "./fixtures";
import { ContentHarness, unwrap, uniqueName } from "./content-helpers";
import { experimentDraft } from "../../src/lib/experiment";
import type { DocumentDetail } from "../../src/lib/documents";
import { readFile } from "node:fs/promises";

test("archive compares versioned records, exports data and saves an independent draft", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "Only use isolated test documents",
  );
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const marker = uniqueName("推理队列");
    const a = await content.create(
      experimentDraft(
        marker + " · 并发 8",
        "吞吐量,tok/s,900,80,120\n首字延迟,ms,50,30,20",
        "2026-12-01",
        "相同输入，固定队列",
      ),
    );
    const b = await content.action(
      await content.create(
        experimentDraft(
          marker + " · 并发 16",
          "吞吐量,tok/s,200,100,150\n首字延迟,s,1,0.4,0.3",
          "2026-12-02",
          "并发加倍",
        ),
      ),
      "publish",
    );
    const bad = await content.create({
      ...experimentDraft("已手工改写", "次数,组,1,1", "2026-12-03", ""),
      source: "正文",
    });
    await page.goto("/lab/#archive");
    // An invalid document should be rejected and immediately unchecked.
    const invalid = page.getByRole("checkbox", { name: bad.title });
    await invalid.click();
    await expect(page.locator("#archive-error")).toContainText("测量表");
    await expect(invalid).not.toBeChecked();
    await expect(page.locator("#archive-size")).toHaveText("0 / 6");
    await page.getByRole("searchbox", { name: "搜索实验" }).fill(marker);
    await page.getByRole("button", { name: "查询", exact: true }).click();
    await expect(page.locator("#archive-list input")).toHaveCount(2);
    await page.getByRole("checkbox", { name: a.title }).check();
    await expect(page.locator("#archive-size")).toHaveText("1 / 6");
    await expect(page.locator("#archive-save")).toBeDisabled();
    await page.getByRole("checkbox", { name: b.title }).check();
    const results = page.locator("#archive-results");
    await expect(results).toContainText("+25.00%");
    await expect(results.locator("figure")).toHaveCount(3);
    await expect(results).toContainText("参照缺项");
    await page.locator("#archive-selected summary").first().click();
    await expect(page.getByText("相同输入，固定队列")).toBeVisible();
    await page.locator("#archive-method").selectOption("median");
    await expect(results).toContainText("125");
    await page.locator("#archive-reference").selectOption(b.id);
    await expect(results).toContainText("−20.00%");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    if (process.env.LOCAL_VISUAL_QA)
      await page.locator("#archive").screenshot({
        path:
          process.env.LOCAL_VISUAL_QA +
          "/" +
          test.info().project.name +
          "-archive.png",
      });
    for (const kind of ["csv", "json"]) {
      const file = page.waitForEvent("download");
      await page.locator("#archive-" + kind).click();
      const download = await file;
      const body = await readFile(await download.path(), "utf8");
      if (kind === "csv") expect(body).toContain("−20.00%");
      else {
        const exported = JSON.parse(body);
        expect(exported.records[0].metrics[0].values).toEqual([900, 80, 120]);
        expect(exported.reference).toBe(b.id);
      }
    }
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/documents") && r.request().method() === "POST",
    );
    await page.locator("#archive-save").click();
    const draft = await unwrap<DocumentDetail>(await response);
    content.track(draft);
    expect(draft.status).toBe("draft");
    expect(draft.related).toEqual([a.id, b.id]);
    expect(draft.source).toContain("−20.00%");
    await expect(page.locator("#archive-status a")).toHaveAttribute(
      "href",
      "/manage/?id=" + draft.id,
    );
    await expect(page.locator("#archive-save")).toBeDisabled();
    expect((await content.get(b.id, true)).source).toBe(b.source);
    await page.getByRole("button", { name: "复用 " + a.title }).click();
    await expect(page.locator("#run-data")).toHaveValue(
      "吞吐量\ttok/s\t900\t80\t120\n首字延迟\tms\t50\t30\t20",
    );
    await expect(page.locator("#run-context")).toHaveValue(
      "相同输入，固定队列",
    );
    await content.save(a, { description: "别的窗口修改了摘要" });
    await page.locator("#archive-filter button").click();
    await expect(page.locator("#archive-list")).toContainText("对比使用 v1");
    await page.locator("#archive-clear").click();
    await expect(results).not.toBeVisible();
  } finally {
    await content.cleanup();
  }
});

test("correcting the table offers to update its chart", async ({ page, context, baseURL }) => {
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const draft = await content.create(experimentDraft(uniqueName("更正"), "合格吞吐,req/s,1.6,2", "2026-12-25", "并发 4"));
    await page.goto(`/manage/?id=${draft.id}`);
    const source = page.locator("#document-source");
    const checks = page.locator("#editor-checks");
    await expect(source).toHaveValue(/1\.6 \| 2 \|/);
    await expect(checks).toBeHidden();
    await source.fill((await source.inputValue()).replace("| 1.6 | 2 | +25.00% |", "| 1.6 | 2.4 | +50.00% |"));
    await expect(checks).toContainText("测量表与图表不一致。合格吞吐 · req/s（复测 1）：表中是 2.4，图中是 2");
    await checks.getByRole("button", { name: "按测量表更新" }).click();
    await expect(checks).toBeHidden();
    await expect(source).toHaveValue(/"values":\[1\.6,2\.4\]/);
    await expect(page.locator("#save-status")).toHaveText("所有修改已保存");
    await page.getByRole("button", { name: "预览", exact: true }).click();
    await expect(page.locator("#document-preview .chart-point").last()).toHaveAttribute("aria-label", /2\.4$/);
  } finally {
    await content.cleanup();
  }
});

test("declining logout keeps unsaved measurements", async ({ page }) => {
  test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Use local auth only");
  await page.goto("/lab/#compare");
  await page.locator("#run-data").fill("延迟,ms,6,5");
  await openAccountMenu(page);
  const dialog = page.waitForEvent("dialog");
  const click = page
    .getByRole("button", { name: "退出登录", exact: true })
    .click();
  const prompt = await dialog;
  const message = prompt.message();
  await prompt.dismiss();
  await click;
  expect(message).toContain("尚未保存");
  await expect(page.locator("#run-data")).toHaveValue("延迟,ms,6,5");
});
