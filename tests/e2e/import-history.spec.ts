import { test as authenticatedTest, expect } from "./fixtures";
import {
  ContentHarness,
  sampleContent,
  uniqueName,
  unwrap,
  importForm,
} from "./content-helpers";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { SavedImportReport } from "../../src/lib/import-inbox";
import type { DocumentDetail } from "../../src/lib/documents";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try {
      await use(content);
    } finally {
      await content.cleanup();
    }
  },
});

test("republishing an image-only import explains that the rendered images changed", async ({
  page,
  context,
  baseURL,
  content,
}) => {
  const title = uniqueName("配图发布对照");
  const source = `---\ntitle: "${title}"\n---\n\n## 配图验收\n\n![演示配图](picture.png)`;
  const first = await readFile(
    new URL(
      "../../examples/research/import-bundle/images/latency-budget.png",
      import.meta.url,
    ),
  );
  const second = await readFile(
    new URL(
      "../../examples/research/import-bundle/images/evidence-loop.png",
      import.meta.url,
    ),
  );
  const imported = await content.import([
    { path: "image-note.md", buffer: Buffer.from(source) },
    { path: "picture.png", buffer: first, mimeType: "image/png" },
  ]);
  const document = await content.action(
    await content.get(imported.imported[0].id),
    "publish",
  );
  const form = importForm([
    { path: "image-note.md", buffer: Buffer.from(source) },
    { path: "picture.png", buffer: second, mimeType: "image/png" },
  ]);
  form.append(
    "decisions",
    JSON.stringify({
      requestId: randomUUID().replaceAll("-", ""),
      paths: [
        {
          path: "image-note.md",
          action: "update",
          existingId: document.id,
          version: document.version,
        },
      ],
    }),
  );
  await unwrap(
    await context.request.post("/api/import", {
      headers: { Origin: baseURL! },
      multipart: form,
    }),
  );
  const working = await content.get(document.id);
  const published = await content.get(document.id, true);
  expect(working.source).toBe(published.source);
  expect(working.html).not.toBe(published.html);
  await page.goto(`/manage/?id=${document.id}`);
  await expect(page.locator("#publish-document")).toContainText("发布");
  await page.locator("#publish-document").click();
  await expect(page.locator("#publish-comparison")).toContainText("渲染内容");
  await expect(page.locator("#publish-comparison")).not.toContainText(
    "均无变化",
  );
  await page.locator("#cancel-publish-review").click();
});

test("import previews actual content and lets the owner update an existing path and reopen its report", async ({
  page,
  content,
}) => {
  const path = `qa-${uniqueName("import").replaceAll(" ", "-")}.md`;
  const title = uniqueName("导入检查");
  await page.goto("/manage/?import=1");
  await page.locator("#import-files").setInputFiles({
    name: path,
    mimeType: "text/markdown",
    buffer: Buffer.from(
      `---\ntitle: "${title}"\n---\n\nfirst body\n\n![missing](missing.png)`,
    ),
  });
  await expect(page.locator("#import-preview")).toContainText(title);
  await expect(page.locator("#import-preview")).toContainText("新文档");
  await expect(page.locator("#import-preview")).toContainText("missing.png");
  const imported = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/import" &&
      response.request().method() === "POST",
  );
  await page.locator("#confirm-import").click();
  const report = await unwrap<SavedImportReport>(await imported);
  report.imported.forEach((item) => content.track(item));
  await expect(page.locator("#import-report")).toContainText(
    "1 篇文档已导入为草稿",
  );
  await page.locator("#import-files").setInputFiles({
    name: path,
    mimeType: "text/markdown",
    buffer: Buffer.from(`---\ntitle: "${title}"\n---\n\nupdated body`),
  });
  await expect(page.locator("#import-preview")).toContainText("内容有变化");
  await page.getByLabel(`导入操作：${path}`).selectOption("update");
  const updated = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/import" &&
      response.request().method() === "POST",
  );
  await page.locator("#confirm-import").click();
  const updatedReport = await unwrap<SavedImportReport>(await updated);
  expect(updatedReport.updated[0].id).toBe(report.imported[0].id);
  expect((await content.get(report.imported[0].id)).source).toContain(
    "updated body",
  );
  await page.reload();
  await page.locator(".writing-heading .action-menu > summary").click();
  await page.locator("#open-import").click();
  await page.locator("#open-import-reports").click();
  await expect(page.locator("#import-report-history")).toContainText(
    "更新 1 篇",
  );
  await page.locator("#import-report-history button").first().click();
  await expect(page.locator("#import-report")).toContainText("更新 1 篇");
});

test("revision restore changes only the working copy and republish requires reviewing the live diff", async ({
  page,
  content,
}) => {
  let doc = await content.create(
    sampleContent("历史比较", "published original"),
  );
  doc = await content.action(doc, "publish");
  const originalTitle = doc.title;
  doc = await content.save(doc, {
    title: originalTitle + " updated",
    source: "working revision two",
  });
  await page.goto(`/manage/?id=${doc.id}`);
  await page.locator("#document-source").fill("working revision three");
  await page.locator(".editor-more > summary").click();
  await page.locator("#open-document-history").click();
  await expect(page.locator("#history-dialog")).toBeVisible();
  await expect(page.locator("#revision-list button")).not.toHaveCount(0);
  await page.locator("#revision-list button").last().click();
  await expect(page.locator("#revision-comparison")).toContainText(
    "published original",
  );
  await page.locator("#restore-revision").click();
  await expect(page.locator("#history-dialog")).not.toBeVisible();
  await expect(page.locator("#document-source")).toHaveValue(
    "published original",
  );
  expect((await content.get(doc.id, true)).source).toBe("published original");
  await page.locator("#document-source").fill("explicitly republished");
  await page.locator("#publish-document").click();
  await expect(page.locator("#publish-review-dialog")).toBeVisible();
  await expect(page.locator("#publish-comparison")).toContainText(
    "explicitly republished",
  );
  expect((await content.get(doc.id, true)).source).toBe("published original");
  const published = page.waitForResponse(
    (response) =>
      response.url().includes(`/${doc.id}/publish`) &&
      response.request().method() === "POST",
  );
  await page.locator("#confirm-publish").click();
  const result = await unwrap<DocumentDetail>(await published);
  expect(result.hasUnpublishedChanges).toBe(false);
  expect((await content.get(doc.id, true)).source).toBe(
    "explicitly republished",
  );
});

test("publish review lists distant changes in a long article", async ({ page, context, baseURL }) => {
  test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Uses exclusively the temporary local service.");
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const lines = Array.from({ length: 1500 }, (_, i) => `第 ${i + 1} 行，参考 [资料](https://example.test/old-${i + 1})`);
    const doc = await content.action(await content.create(sampleContent("长文差异", lines.join("\n"))), "publish");
    lines[99] = lines[99].replace("old-", "new-");
    lines[1299] = lines[1299].replace("old-", "new-");
    await content.save(doc, { source: lines.join("\n") });
    await page.goto(`/manage/?id=${doc.id}`);
    await page.locator("#publish-document").click();
    const comparison = page.locator("#publish-comparison");
    await expect(comparison).toContainText("正文共 2 处改动，新增 2 行，删除 2 行");
    await expect(comparison.locator(".diff-added mark")).toHaveText(["new", "new"]);
    await expect(comparison.locator(".diff-gap")).toHaveText([/^⋯ 96 行未改动，下面从第 97 行继续/, /^⋯ 1193 行未改动/, /^⋯ 197 行未改动$/]);
    await expect(comparison).not.toContainText("没有列出");
    if (process.env.LOCAL_VISUAL_QA)
      await page.locator("#publish-review-dialog").screenshot({ path: `${process.env.LOCAL_VISUAL_QA}/${test.info().project.name}-diff.png` });
    await page.locator("#confirm-publish").click();
    await expect(page.locator("#document-status")).toHaveText("已发布");
  } finally { await content.cleanup(); }
});

test("publish review mentions leaving the public blog only for public articles", async ({ page, context, baseURL }) => {
  test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Uses exclusively the temporary local service.");
  const content = new ContentHarness(context.request, baseURL!);
  try {
    for (const visibility of ["", "public"] as const) {
      const doc = await content.action(await content.create({ ...sampleContent("发布范围", "第一版"), visibility }), "publish");
      await content.save(doc, { source: "第二版", visibility: "" });
      await page.goto(`/manage/?id=${doc.id}`);
      await page.locator("#publish-document").click();
      await expect(page.locator("#publish-review-dialog")).toBeVisible();
      await expect(page.locator("#publish-audience")).toHaveText(
        "所有已登录的空间成员（包括读者）均可阅读。" + (visibility ? "公开博客和 RSS 将不再展示此文。" : ""),
      );
      await page.locator("#cancel-publish-review").click();
    }
  } finally { await content.cleanup(); }
});
