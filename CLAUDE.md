# asher · 知识空间

Astro + TypeScript 的工作台，加一个 Go 服务（`auth/`）。公开博客 `/blog/` 由 Go 服务直接渲染。文章只在服务器上，仓库里没有。

## 改界面之前

- 两边用同一套设计，先读 [DESIGN.md](DESIGN.md)。公开博客：颜色、字号、间距用 `auth/public/css/base.css` 里的变量。
- 登录后的工作台：再读 [docs/design-system.md](docs/design-system.md)，变量在 `src/styles/tokens.css`。
- 两边共用 `src/reader-kit/` 和 `auth/catalog/`。改公开站时工作台不能变，`auth/catalog/golden_test.go` 会逐字节核对。

## 必须守住

- 公开页的安全策略不允许内联样式、内联脚本和外部资源。没有 JavaScript 也要能读、能导航、能搜索。
- 仅成员可见的文章和草稿不能出现在任何公开页面。
- 文章正文的字和顺序不能改，批注靠它定位。
- 文章地址不变。公开页面不显示文章日期。
- 不编造经历、数字和测试结果。公开内容里不写公司名、内部地址和人名。

## 检查

```bash
npm run build
npm run check
npm run test:coverage
cd auth && go vet ./... && go test ./...
```

浏览器测试会自己启动临时的 Go 服务，三种设备分开跑，端口不要重复：

```bash
BLOG_INCLUDE_EXAMPLES=1 npm run build
BLOG_INCLUDE_EXAMPLES=1 BLOG_TEST_LOCAL_AUTH=1 BLOG_TEST_LOCAL_PORT=4661 npx playwright test --project=desktop
```
