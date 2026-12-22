---
name: asher-blog
description: 维护 suAsher/blog 的 asher 知识空间。用于核对本机与 GitHub、开发 Astro 和 Go、构建与回归测试、文章发布、版本打包、Git 标签及已获授权的部署和回滚。仅适用于这个项目。
---

# asher 博客开发与发版

先用 `git rev-parse --show-toplevel` 定位 Git 根目录。若工作区包含 `repo/` 子目录，先进入该代码仓库。核对 `package.json` 的 `asher-knowledge-space`、`auth/go.mod` 和 Git 来源。遵循当前用户授权、AGENTS.md 和现有改动。

## 入口

从仓库根目录运行以下命令，克隆后即可使用。若从其他目录调用，设置 `BLOG_SKILL` 为技能目录的绝对路径，并在子命令前加 `--repo /path/to/repo`。

```bash
BLOG_SKILL="${BLOG_SKILL:-$PWD/skills/asher-blog}"
python3 "$BLOG_SKILL/scripts/blog.py" status
```

| 当前任务 | 选择的入口 |
| --- | --- |
| 与 GitHub 一致吗 | 用 `status --remote` 查实际远端，按[分支核对](references/release.md#核对分支和标签)分别解释工作区、主线与标签 |
| 加功能、修故障、启动本地环境 | [开发与构建](references/develop.md)，先定位负责该行为的代码和对应测试 |
| 测试、验收、定位失败 | [本地回归](references/test.md)，可先用 `check full --plan` 查看实际命令 |
| 发文章、生成包、发版本、推送 | [内容与版本发布](references/release.md)，按请求执行对应部分 |
| 更新已有服务器、验收、回滚 | [生产发布手册](references/deploy.md)，先核对目标与授权 |

## 常用提法

- 「用 $asher-blog 查本机和 GitHub 的差异。」查实时引用、提交和工作区，报告差异，不调整分支。
- 「用 $asher-blog 修复并验证实验档案。」先复现，修改后跑对应测试及 smoke。若用户仅要求开发，停在本地验证。
- 「用 $asher-blog 准备下一版，只出包。」核对候选提交、测试证据、目标架构和示例策略，交付包与校验结果。给出下一步发布说明，不推送、不切流量。

## 执行边界

- 问流程或查状态时只做相应核对。只有 `status --remote` 请求 GitHub 引用。`check` 使用本机隔离数据，`pack` 仅生成本机产物。工具链首次获取依赖可能联网。
- 分清发布文章、推代码、创建 Git 标签、创建 GitHub Release、切换生产版本。上次部署、服务器地址、扩展安装和自动同步授权都不能作为本次生产操作的依据。没有明确要求时不连接服务器，不改线上内容，不运行指向正式站点的测试。AI 接入继续搁置，除非用户重新提出。
- 复杂变更先列范围、验证与恢复计划。发现偏差时记录证据、假设、如何复现和结论。只提交本次相关文件，保护用户未提交内容。部署和发版前以当前仓库为准，核对官方命令、项目实际版本及本机支持的参数。
- 汇报时写明检查对象、提交号、实际通过/失败/跳过结果与未覆盖项。明确区分已生成本地包、已推 GitHub、已上线和已验收。不要输出凭据、会话、个人数据或真实文章内容。
