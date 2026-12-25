import type { DocumentContent } from "./documents";
import {
  validateLearningPath,
  type LearningInput,
  type LearningPath,
} from "./learning-paths";

/** Evidence is separate from ordered reading and the explicit practice check. */
export function practiceRecordUpdate(
  path: LearningPath,
  chapterId: string,
  documentId: string,
  action: "attach" | "remove",
): LearningInput & { version: number } {
  if (!/^[a-f0-9]{32}$/.test(documentId)) throw new Error("实践记录标识无效。");
  if (!path.chapters.some((chapter) => chapter.id === chapterId))
    throw new Error("这一章已被移除。文档仍保留在写作空间，可关联到其他章节。");
  const value = {
    title: path.title,
    description: path.description,
    accent: path.accent,
    objectives: path.objectives,
    prerequisites: path.prerequisites,
    version: path.version,
    chapters: path.chapters.map((chapter) => {
      if (chapter.id !== chapterId) return { ...chapter };
      const existing = chapter.practiceDocumentIds || [];
      const practiceDocumentIds =
        action === "remove"
          ? existing.filter((id) => id !== documentId)
          : [...new Set([...existing, documentId])];
      return { ...chapter, practiceDocumentIds };
    }),
  };
  const error = validateLearningPath(value);
  if (error) throw new Error(error);
  return value;
}

function markdownText(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+.!|<>~-]/gu, "\\$&");
}

export const practiceTemplates = {
  general: {
    title: "通用实践",
    hint: "记录步骤、预期和观察，保留可复现的命令与附件。",
    sections: [],
  },
  comparison: {
    title: "性能对照",
    hint: "在相同环境下复测，注明改动的参数、采样窗口和指标单位。",
    sections: [
      "## 对照设计\n\n- 要验证的假设和判定条件待填写。\n- 固定环境、版本、并发、输入规模、预热方式和重复次数。\n- 本次只改变一个条件，写清调整前后的值。",
      "## 基线与复测\n\n| 指标 | 单位 | 越高或越低越好 | 基线 | 复测 | 变化 | 原始记录 |\n| --- | --- | --- | --- | --- | --- | --- |\n| 待填写 | 待确认 | 待确认 | 待测 | 待测 | 待计算 | 待附 |",
      "在[实验室对比数据](/lab/#compare)，将生成的 Markdown 表格粘贴到这里。注明样本量、失败次数和统计口径。基线为零时报告绝对差值。",
      "## 结论与复测条件\n\n结果是否超过正常波动？哪些条件改变后需要重新测量？列出未控制的变量和可能推翻结论的证据。",
    ],
  },
  incident: {
    title: "故障复盘",
    hint: "按时间线还原现象、排查与恢复，区分观察、推测和已验证原因。",
    sections: [
      "## 影响范围与时间线\n\n| 时间与时区 | 受影响范围 | 观察到的现象 | 证据位置 |\n| --- | --- | --- | --- |\n| 待补 | 待确认 | 待补 | 待附 |",
      "## 假设与排除过程\n\n| 假设 | 如何验证 | 支持或反驳的证据 | 当前判断 |\n| --- | --- | --- | --- |\n| 待填写 | 待填写 | 待附 | 未确认 |",
      "## 恢复验证与预防\n\n- 记录恢复动作和回退条件。\n- 使用相同检查复测，注明恢复时间、观察窗口和残留异常。\n- 列出后续预防措施及验证方式。",
    ],
  },
} as const;
/** Carries the chapter along, so the lab can lead back to the same task. */
export const labHref = (pathId: string, chapterId: string) =>
  `/lab/?${new URLSearchParams({ path: pathId, chapter: chapterId })}#compare`;
export type PracticeTemplate = keyof typeof practiceTemplates;

export function practiceRecordDraft(
  path: LearningPath,
  chapterId: string,
  title: string,
  now = new Date(),
  template: PracticeTemplate = "general",
): DocumentContent {
  const chapter = path.chapters.find((item) => item.id === chapterId);
  if (!chapter) throw new Error("章节不存在，请读取最新路线。");
  if (
    !title.trim() ||
    [...title.trim()].length > 160 ||
    /[\u0000-\u001f\u007f]/u.test(title)
  )
    throw new Error("记录标题需要 1–160 字，且不能换行。");
  const exercise = (chapter.exercise || "记录本章的一次操作、观察与结论。")
    .split(/\r?\n/u)
    .map((line) => `> ${markdownText(line)}`)
    .join("\n");
  const source = [
    "> **实践草稿 · 尚未完成验证**。以下是记录骨架，请替换为实际操作与观察；未验证的内容应明确标注。",
    `所属路线：[${markdownText(path.title)} / ${markdownText(chapter.title)}](/learn/?id=${encodeURIComponent(path.id)}#chapter-${encodeURIComponent(chapter.id)})`,
    `## 实践目标\n\n${exercise}`,
    "## 环境与输入\n\n待填写：系统、版本、依赖、输入及适用范围。不要记录密码或密钥。",
    ...practiceTemplates[template].sections.map((text) =>
      text.replace("(/lab/#compare)", `(${labHref(path.id, chapter.id)})`),
    ),
    "## 操作步骤\n\n1. 待填写：先做什么，为什么。\n2. 待填写：如何复现关键现象。",
    "## 代码与命令\n\n待填写：最小可复现代码或命令，并注明语言与版本。\n\n```text\n在这里粘贴代码或命令\n```",
    "## 预期与实际结果\n\n| 观察项 | 预期 | 实际 | 验证状态 |\n| --- | --- | --- | --- |\n| 待填写 | 待填写 | 待测量 | 尚未验证 |",
    "## 截图与附件\n\n在写作空间上传配套图片，再把图片插入这里；说明截图展示的环境、输入和现象。",
    "## 失败原因\n\n待填写：失败输入、原始输出、可能原因，以及验证或排除原因的过程。没有发生过的故障不要补造。",
    "## 复盘与下一步\n\n- 我现在能够解释：待填写。\n- 仍然不确定：待填写。\n- 下一次验证：待填写。",
  ].join("\n\n");
  return {
    title: title.trim(),
    description: "记录本章实践的环境、步骤、结果与复盘，尚待验证。",
    date: now.toISOString().slice(0, 10),
    tags: template === "general" ? [] : [practiceTemplates[template].title],
    category: "",
    cover: "",
    kind: "note",
    maturity: "growing",
    source: `${source}\n`,
  };
}
