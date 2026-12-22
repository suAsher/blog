# 开发与构建

下列路径相对代码仓库根目录。工作区打开在外层时先进入 `repo/`。用 `git rev-parse --show-toplevel` 确认，不在同级的「Markdown 工作稿」里初始化 Git。

## 首次准备

```bash
git status --short --branch
node --version
npm --version
go version
python3 --version
openssl version
node -p "require('./package.json').engines.node"
head -n 6 auth/go.mod
```

当前清单要求 Node.js ≥22.23.4、Go ≥1.26，同步工具要求 Python ≥3.9。完整测试还需要支持 `req -addext` 的 OpenSSL、本机 Chrome 或适配项目 Playwright 的 Chromium。优先核对 `package-lock.json`、`auth/go.sum`，再查对应版本官方资料。使用当前工作副本已有、与锁文件一致的依赖。首次安装或锁文件变更后执行以下命令，`npm ci` 会重建本地依赖目录。

```bash
npm ci
(cd auth && go mod download && go mod verify)
```

## 定位改动

| 用户看见的区域 | 优先核对 | 就近测试 |
| --- | --- | --- |
| 首页、书架、全局搜索 | `src/pages/`、`src/layouts/Layout.astro`、`src/scripts/app.ts`、`auth/content/` | `resource-search`、`workflow-navigation`、`passage-search` |
| 编辑、批注、大纲 | `src/pages/manage.astro`、`src/scripts/manage/`、`src/scripts/annotations.ts` | `outline`、`editor-recovery`、`annotations` |
| 实验室与复测 | `src/components/Experiment*.astro`、`src/lib/experiment*.ts`、`src/scripts/experiment*.ts` | `experiment-archive`、`workbench` |
| 登录、读者权限、公开博客 | `auth/server.go`、`auth/access.go`、`auth/api.go`、`auth/public/`、`deploy/` | `auth/` 下各包测试、`login`、`session-cleanup` |
| 离线与跨设备 | `src/build/pwa-integration.mjs`、`public/sw-template.txt`、`src/scripts/reading-sync.ts` | `offline-pwa`、`reading-sync` |
| 同步与剪藏 | `scripts/sync-markdown.py`、`tools/clipper/` | `tests/test_sync_markdown.py`、`tests/sync-markdown-live.mjs`、插件单测 |

先复现，再修改。涉及 Markdown、发布、权限和迁移时，用合成文档覆盖草稿、发布版、发布后的新修订、读者和匿名边界。不要把工作稿、私有图片或正文放进静态资源与公开索引。修改 Web 与 Go 共用字段时，先验证旧数据可读、旧客户端可用和回滚兼容性。

## 开发和构建

```bash
npm run dev
```

跟随终端打印的回环地址预览前端。停止后可检查静态构建。

```bash
npm run check
BLOG_INCLUDE_EXAMPLES=1 npm run build
npm run preview
```

常规开发和预览只运行 Astro，完整登录、写入和文档检索需要真实 Go API。用 [smoke 回归](test.md)启动临时 HTTPS 服务。测试服务在启动时复制 `dist/`，改动后需重新构建并重启测试。不要从正式站点拷贝账号或数据做本地预览。

- `BLOG_INCLUDE_EXAMPLES=1` 为当前默认。选择 `0` 时构建会移除示例路由与数据，需测试相应产物。这个开关不管理服务端正式文章。
- 查看 `dist/index.html`、`dist/login/index.html`、`dist/manage/index.html`、`dist/sw.js` 和引用资源。不要直接改 `dist/`。Go 在 `auth/` 内独立构建。发布时采用[独立打包](release.md)生成对应的 Linux 产物。
- 对照 `docs/workbench.md`、`docs/markdown-sync.md`、`docs/article-outline.md` 和 `docs/resource-search.md` 更新实际变化的使用说明。Chrome 扩展和本机同步启动器在站点外运行，部署网站不会替用户安装或重载扩展。
