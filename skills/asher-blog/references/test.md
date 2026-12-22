# 本地回归

在仓库根目录使用随项目提供的技能。所有测试使用临时账号和合成数据，先按[开发准备](develop.md)安装项目依赖。

```bash
BLOG_SKILL="${BLOG_SKILL:-$PWD/skills/asher-blog}"
runner="$BLOG_SKILL/scripts/blog.py"
python3 "$runner" check full --plan
```

| 目的 | 命令 | 判断依据 |
| --- | --- | --- |
| 快速验证当前修改 | `python3 "$runner" check quick` | Astro 类型、Vitest、Python、插件、Go vet 和常规测试、静态构建 |
| 验证工作流 | `python3 "$runner" check smoke` | 重新构建、真实本机 HTTPS 同步、桌面写作与实验、大纲、搜索 |
| 准备发版 | `python3 "$runner" check full` | 类型、覆盖率、Python、插件、Go vet 与竞态、构建、真实同步、三种视口全量、关闭示例的构建回归 |

`--plan` 只列步骤。测试模式在子进程清除外部站点、SSH 目标、旧夹具、静态测试、AI 等环境变量，强制本机认证模式，不读取生产凭据。命令失败立即停止，检查最先报错的步骤。保留脱敏日志和退出码，不要只看最后一步的输出。固定项目路径可用全局选项 `--repo`，放在 `check` 前。

## 针对单项复现

普通单测从仓库根目录运行，按改动范围选取。

```bash
npm test -- tests/unit/experiment-archive.test.ts
npm run test:coverage
python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tools/clipper/tests/clip.test.mjs
(cd auth && go vet ./... && go test -race -cover ./...)
```

需要复跑某个浏览器场景时，在没有生产变量的子 shell 操作。默认视口名为 `desktop`、`mobile`、`tablet`。

```bash
(
  set -eu
  unset BLOG_TEST_BASE_URL BLOG_TEST_SSH_TARGET BLOG_TEST_STATIC_ONLY BLOG_TEST_LOCAL_FIXTURE BLOG_TEST_LOCAL_DIST LOCAL_VISUAL_QA
  unset AI_BASE_URL AI_CHAT_MODEL AI_EMBED_MODEL AI_API_KEY AI_API_KEY_FILE AI_MAX_CHUNKS PUBLIC_SITE PUBLIC_SITE_AUTHOR PUBLIC_SITE_DESCRIPTION PUBLIC_SITE_TITLE
  export BLOG_TEST_LOCAL_AUTH=1 BLOG_TEST_LOCAL_PORT=4781 BLOG_INCLUDE_EXAMPLES=1
  npm run build
  npm run test:e2e -- --project=mobile tests/e2e/experiment-archive.spec.ts
)
```

## 如何判读

- `vitest.config.ts` 对选入的模块执行覆盖率检查，现有四项阈值为 80%。不要报告为整个仓库覆盖率。Go 的 `-race` 只能验证本次触发的并发路径。
- `playwright.config.ts` 采用真实 Go 进程和临时 HTTPS。手机和平板都使用 Chromium 模拟。每个服务一个 worker。并行使用独立端口、不同 `--output`，避免混用数据或同时重建 `dist`。`npm run test:examples` 会使用 4443、重建两次并恢复原示例开关，安排在最后独立运行。检查 `tests/e2e/import-route.spec.ts` 等测试声明的跳过条件，按视口单列通过、跳过、失败。
- 遇到本地服务构建失败时，`scripts/local-private-server.mjs` 会隐藏 Go 编译输出。先检查端口、Node、Go、OpenSSL、Chrome，再在 `auth/` 下用 `GOCACHE=/tmp/asher-go-build GOMODCACHE=/tmp/asher-go-mod go mod download` 核对专用缓存的依赖是否齐全。缓存空时需要获取依赖。不要删除其他测试的临时账号文件或停止无关进程。
- `tests/sync-markdown-live.mjs` 会实际写入临时服务，验证草稿创建、丢失响应恢复、双向更新、冲突、删除保护和过期。不要将本机同步工具改指向生产来复测。
- 对失败记录首次错误、复现命令、预期与实际、原因、修复和复跑结果。断言要验证用户看到的最终状态。修复后重新运行受影响场景，发布候选重新完成必要回归。静态测试、模拟视口和生产只读验收分别列明。
