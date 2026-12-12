import { resolve } from "node:path";
import { test, expect } from "./fixtures";
import { ContentHarness, unwrap, uniqueName, sampleContent } from "./content-helpers";
import type { LearningPath } from "../../src/lib/learning-paths";
import type { SavedImportReport } from "../../src/lib/import-inbox";


test("new upload can be arranged into a route while all imported articles remain drafts", async ({page, context, baseURL}) => {
  const content = new ContentHarness(context.request, baseURL!);
  let route: LearningPath | undefined;
  try {
    await page.goto("/manage/?import=1");
    const title = uniqueName("编排导入");
    await page.locator("#import-files").setInputFiles([
      {name:"first.md",mimeType:"text/markdown",buffer:Buffer.from(`---\ntitle: "${title}"\n---\n\n真实导入正文`)},
      {name:"missing.md",mimeType:"text/markdown",buffer:Buffer.from(`---\ntitle: "${title} 缺图"\n---\n\n![missing](missing.png)`)},
    ]);
    await expect(page.locator("#import-preview")).toContainText(title);
    const imported = page.waitForResponse(response => new URL(response.url()).pathname === "/api/import" && response.request().method() === "POST");
    await page.locator("#confirm-import").click();
    const report = await unwrap<SavedImportReport>(await imported);
    report.imported.forEach(item => content.track(item));
    await page.getByRole("button", {name:"编排为学习路线",exact:true}).click();
    await expect(page.locator(".import-route")).toContainText("1 篇可编排文档");
    await expect(page.locator(".import-route-lesson")).toHaveCount(1);
    await page.getByLabel("新路线名称", {exact:true}).fill(`${title} 路线`);
    await page.getByLabel("章节 1 名称", {exact:true}).fill("导读与实践");
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/learning-paths" && response.request().method() === "POST");
    await page.getByRole("button", {name:"确认创建学习路线",exact:true}).click();
    route = await unwrap<LearningPath>(await saved);
    expect(route.chapters[0].title).toBe("导读与实践");
    expect(route.chapters[0].documentIds).toHaveLength(1);
    await expect(page.getByRole("link",{name:`打开路线：${title} 路线 →`})).toBeVisible();
    for (const item of report.imported) expect((await content.get(item.id)).status).toBe("draft");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    if (route) await context.request.delete(`/api/learning-paths/${route.id}`, {headers:{Origin:content.origin},data:{version:route.version}});
    await content.cleanup();
  }
});

test("directory report keeps edited ordering and safely recovers a lost route response", async ({page, context, baseURL}) => {
  const content = new ContentHarness(context.request, baseURL!);
  let route: LearningPath | undefined;
  let reportId = "";
  try {
    const title = uniqueName("目录编排");
    const imported = await content.import([
      {path:`${title}/01 基础/a.md`,buffer:Buffer.from(`---\ntitle: "${title} A"\n---\n\nA 正文`)},
      {path:`${title}/02 实践/b.md`,buffer:Buffer.from(`---\ntitle: "${title} B"\n---\n\nB 正文`)},
      {path:`${title}/02 实践/c.md`,buffer:Buffer.from(`---\ntitle: "${title} C"\n---\n\nC 正文`)},
    ]);
    reportId = (imported as SavedImportReport).id;
    await page.goto("/manage/?import=1");
    await page.getByRole("button",{name:"查看最近导入报告"}).click();
    await page.locator(`[data-import-report="${reportId}"]`).click();
    await page.getByRole("button",{name:"编排为学习路线",exact:true}).click();
    await expect(page.getByLabel("新路线名称",{exact:true})).toHaveValue(title);
    const firstChapter = await page.getByLabel(`章节归属：${title}/01 基础/a.md`).inputValue();
    await page.getByLabel(`章节归属：${title}/02 实践/b.md`).selectOption(firstChapter);
    await page.getByRole("button",{name:`${title} B 上移`,exact:true}).click();
    await page.getByRole("button",{name:"章节 2 上移",exact:true}).click();
    await page.getByLabel("章节 1 名称",{exact:true}).fill("先看实践");
    let posted = 0;
    await page.route("**/api/learning-paths", async interception => {
      if (interception.request().method() !== "POST") { await interception.continue(); return; }
      posted++;
      const response = await interception.fetch();
      route = await unwrap<LearningPath>(response);
      await interception.abort("failed");
    });
    await page.getByRole("button",{name:"确认创建学习路线",exact:true}).click();
    await expect(page.locator(".import-route [role=status]")).toContainText("当前编排仍保留");
    expect(route!.chapters[0].title).toBe("先看实践");
    const byTitle = new Map(imported.imported.map(item => [item.title,item.id]));
    expect(route!.chapters[1].documentIds).toEqual([byTitle.get(`${title} B`),byTitle.get(`${title} A`)]);
    await page.getByRole("button",{name:"确认创建学习路线",exact:true}).click();
    await expect(page.getByRole("link",{name:`打开路线：${title} →`})).toBeVisible();
    expect(posted).toBe(1);
    await page.reload();
    await expect(page.locator("#import-dialog")).toBeVisible();
    await page.getByRole("button",{name:"查看最近导入报告"}).click();
    await page.locator(`[data-import-report="${reportId}"]`).click();
    await page.getByRole("button",{name:"编排为学习路线",exact:true}).click();
    await expect(page.getByRole("link",{name:`打开路线：${title} →`})).toHaveAttribute("href",`/learn/?id=${route!.id}`);
    const all = await unwrap<{paths:(LearningPath & {creationKey?:string})[]}>(await context.request.get("/api/learning-paths"));
    expect(all.paths.filter(item => item.creationKey === `import-${reportId}`)).toHaveLength(1);
  } finally {
    await page.unroute("**/api/learning-paths");
    if (route) await context.request.delete(`/api/learning-paths/${route.id}`,{headers:{Origin:content.origin},data:{version:route.version}});
    await content.cleanup();
  }
});

test("a local course manifest maps only accepted documents and an explicitly linked guide", async ({page,context,baseURL}) => {
  const content = new ContentHarness(context.request,baseURL!);
  let route: LearningPath | undefined;
  try {
    const title = uniqueName("课程清单");
    const guide = await content.action(await content.create(sampleContent("序章")), "publish");
    const manifest = {
      title, objectives:["形成可复查的记录"], prerequisites:["基础知识"], accent:"violet",
      chapters:[
        {id:"intro",title:"序章",existingGuide:"inference",exercise:"画时间线"},
        {id:"memory",title:"资源预算",file:"kv.md",goal:"理解预留",exercise:"改变一个参数"},
        {id:"missing",title:"缺失",file:"missing.md"},
      ],
    };
    await page.goto("/manage/?import=1");
    await page.locator("#import-files").setInputFiles([
      {name:"index.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(manifest))},
      {name:"kv.md",mimeType:"text/markdown",buffer:Buffer.from(`---\ntitle: "${title} KV"\n---\n\n${title} 内容`)},
      {name:"README.md",mimeType:"text/markdown",buffer:Buffer.from(`# ${title} 说明`)},
    ]);
    await expect(page.locator("#import-preview")).toContainText("已识别课程");
    await expect(page.getByLabel("导入操作：README.md")).toHaveValue("skip");
    const upload = page.waitForResponse(r=>r.url().endsWith("/api/import") && r.request().method()==="POST");
    await page.locator("#confirm-import").click();
    const reply = await upload;
    const report = await unwrap<SavedImportReport & {outcomes: {path:string}[]}>(reply);
    report.imported.forEach(item=>content.track(item));
    expect(report.imported).toHaveLength(1);
    expect(report.outcomes.map(item=>item.path).sort()).toEqual(["README.md","kv.md"]);
    await page.getByRole("button",{name:"编排为学习路线",exact:true}).click();
    await expect(page.locator(".course-preview")).toContainText("missing.md");
    await expect(page.locator(".import-route-form")).toContainText("将创建 1 章，包含 1 项实践");
    await page.getByRole("combobox",{name:"关联已发布的导读"}).selectOption(guide.id);
    await expect(page.locator(".import-route-form")).toContainText("将创建 2 章，包含 2 项实践");
    await page.getByRole("button",{name:"按文件夹编排"}).click();
    await page.getByRole("button",{name:"按课程清单编排"}).click();
    await expect(page.getByRole("combobox",{name:"关联已发布的导读"})).toHaveValue(guide.id);
    const saved = page.waitForResponse(r=>r.url().endsWith("/api/learning-paths") && r.request().method()==="POST");
    await page.getByRole("button",{name:"确认创建学习路线"}).click();
    route = await unwrap<LearningPath>(await saved);
    expect(route.chapters.map(item=>item.documentIds)).toEqual([[guide.id],[report.imported[0].id]]);
    expect(route.chapters[1].exercise).toBe("改变一个参数");
    expect(route.objectives).toEqual(manifest.objectives);
    expect(route.prerequisites).toEqual(manifest.prerequisites);
    expect((await content.get(report.imported[0].id)).status).toBe("draft");
  } finally {
    if (route) await context.request.delete(`/api/learning-paths/${route.id}`, {headers:{Origin:content.origin},data:{version:route.version}});
    await content.cleanup();
  }
});


test("the bundled AI folder previews six tasks and restores its metadata from a reopened receipt", async ({page,context,baseURL},info) => {
  test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1" || info.project.name !== "desktop","Use only the isolated local service.");
  const content = new ContentHarness(context.request,baseURL!);
  try {
    await page.goto("/manage/?import=1");
    await expect(page.locator("#import-dialog")).toBeVisible();
    const folder = resolve("examples/ai-infrastructure");
    await page.locator("#import-folder").setInputFiles(folder);
    await expect(page.locator("#import-preview")).toContainText("7 章，6 篇");
    await expect(page.getByLabel("导入操作：ai-infrastructure/README.md")).toHaveValue("skip");
    const upload = page.waitForResponse(r=>r.url().endsWith("/api/import") && r.request().method()==="POST");
    await page.locator("#confirm-import").click();
    const report = await unwrap<SavedImportReport>(await upload);
    report.imported.forEach(item=>content.track(item));
    expect(report.imported).toHaveLength(6);
    await page.getByRole("button",{name:"编排为学习路线",exact:true}).click();
    await expect(page.locator(".import-route-form")).toContainText("将创建 6 章，包含 6 项实践");
    await expect(page.locator(".import-route-form")).toContainText("画出假设表和逐请求预算表");
    // The importer opens the first working copy and replaces the current URL.
    await page.goto("/manage/?import=1");
    await page.getByRole("button",{name:"查看最近导入报告"}).click();
    await page.locator(`[data-import-report="${report.id}"]`).click();
    await page.locator(".course-selection input").setInputFiles(resolve(folder,"index.json"));
    await expect(page.locator(".import-route")).toContainText("清单仅在本机读取");
    await page.getByRole("button",{name:"编排为学习路线",exact:true}).click();
    await expect(page.locator(".import-route-form")).toContainText("将创建 6 章，包含 6 项实践");
  } finally {
    await content.cleanup();
  }
});
