# 内容与版本发布

## 核对分支和标签

从仓库根目录执行。`status` 只读本地。用户询问当前 GitHub 状态时使用 `--remote` 查询实时引用。项目实际使用 `origin` 指向 `suAsher/blog`。

```bash
BLOG_SKILL="${BLOG_SKILL:-$PWD/skills/asher-blog}"
python3 "$BLOG_SKILL/scripts/blog.py" status --remote
```

脚本退出码 0 表示本地 main、HEAD、远端 main 相同且没有待提交或未跟踪改动。1 表示以上条件未全部满足，2 表示未能验证。历史分支、标签差异单列，需另外核对。标签可能对应旧版，HEAD 可能在其他分支。不要根据本地 `origin/main` 缓存直接认定 GitHub 一致。

```bash
git status --short --branch --untracked-files=all
git rev-parse HEAD refs/heads/main
git ls-remote --symref origin HEAD 'refs/heads/*' 'refs/tags/*'
git for-each-ref --format='%(objectname) %(refname) %(*objectname)' refs/heads refs/tags
```

有注释的标签看 `^{}` 对应的提交，另核对标签对象本身。[Git 远端引用说明](https://git-scm.com/docs/git-ls-remote)解释了两行输出。分支名不同可用 `git merge-base --is-ancestor <实际提交> main` 判断是否已合入。缺少对象时可从 GitHub 比较两个提交，或在允许更新远端跟踪引用时执行 `git fetch --no-tags origin`，再用 `git rev-list --left-right --count main...origin/main`。左侧为本地独有提交数，右侧为远端独有提交数。不要为回答核对问题而合并、清理分支、删除改动或写入远端。

## 发布一篇文章

文章操作会影响真实内容，先核实具体文章、授权范围与目标读者。日常发布不需要打版本标签或重建服务。

1. 在写作空间打开目标工作稿，检查正文、链接和附件。等待「所有修改已保存」，有冲突先导出本地版本再合并。必要时通过「更多操作 → 保留里程碑」保留当前工作稿。
2. 核对「文档信息 → 公开范围」。空间分享选择「空间成员可见（含读者）」及「发布到空间」。只有明确要求公开时才选「所有人可见（博客与 RSS）」及「公开发布」。导入文件也可能已带 `visibility: public`，不能默认其范围合适。
3. 检查发布差异和最终范围。只有发布快照决定读者能看到的内容。修改工作稿甚至仅更改可见性后都要重新发布才生效。验证登录阅读页、搜索、匿名 `/blog/{id}/` 和图片边界。公开文章另核对博客列表和 RSS，列表可能短暂缓存。
4. 需要撤下且获准时，用「更多操作 → 撤回发布」，核验原地址不再返回正文，保留草稿。只需改回旧内容时，用「更多操作 → 历史版本 → 恢复此版本到工作副本」，复核后按授权重新发布。恢复工作副本不会立即改变已发布快照。参考 `docs/content-guide.md` 和 `docs/public-and-ai.md`。

## 准备软件版本

1. 对照最新已发版本与本次差异确定版本号。可兼容修复、兼容新增功能、不兼容变更分别优先考虑补丁、次版本、主版本。遇到用户指定版本以指定值为准，确认目标标签未占用。例 `1.4.1` 只作说明，不代表下一个版本已确定。
2. 新版本同步修改 `package.json`、`package-lock.json` 顶层及 `packages[""]` 项目版本，保留依赖锁定。更新受影响的文档和发布说明，列用户可见变化、升级条件、数据兼容、已验证项和已知限制。
3. 审阅 `git diff`，检查凭据、站点地址、工作稿、私有配置、构建目录与截图。用 `git add -- <本次文件>` 精确暂存。执行 `git diff --cached --check` 及 `git diff --cached --stat`，核对暂存内容。在候选代码上运行 [完整回归](test.md)，必要时记录日志。只在用户要求保存提交或发版时创建对应提交。后续源码变化要重新验证。
4. 记录完整提交号。需生成部署包时使用下面的命令。仅发布源码可跳过 Linux 打包。已存在的版本在重部署时从核验过的准确提交生成包，不重复打标签。

## 仅在本机打包

从干净的仓库根目录运行。确认当前锁文件已安装，服务器目标架构和示例开关已知。以下示范 Linux x86_64、包含示例。ARM64 对应 `arm64`，排除静态示例用 `--examples 0`。`OUT` 目录必须未存在，位于代码仓库之外。

```bash
BLOG_SKILL="${BLOG_SKILL:-$PWD/skills/asher-blog}"
OUT="$(mktemp -d)/release"
python3 "$BLOG_SKILL/scripts/blog.py" pack --arch amd64 --examples 1 --output "$OUT"
(cd "$OUT" && shasum -a 256 -c SHA256SUMS)
git rev-parse HEAD
cat "$OUT/revision"
go version -m "$OUT/auth-service"
```

`pack` 从提交导出源码，排除 `docs/qa/` 大型测试材料，临时复用已安装的 `node_modules` 构建静态页面。Go 从干净工作树交叉编译，要求二进制提交号一致且 `vcs.modified=false`。最终仅输出 `site.tar.gz`、`auth-service`、`revision`、`SHA256SUMS`。源码包包含 `dist/` 和所需部署配置。打包本身不运行测试，不上传。生产包应记录构建参数和工具版本，若使用代码目录之外的依赖覆盖，先核对其来源。保留通过检查的同一份包供上传。

## 已授权发布 Git 主线及标签

先核实 `origin` 的拉取和推送地址均为预期的 suAsher/blog，不把含令牌的 URL 写入日志。查看受保护分支、项目审查流程和当前授权。仅推送开发分支时按指定目标执行，保留已有的审查流程。以下只适用于明确授权将已通过测试的 main 与新的版本标签一起发到 GitHub。脚本片段需要预先把 `TESTED_SHA` 设成测试记录中的完整提交号，不能当场用新 HEAD 代填。

```bash
(
  set -eu
  : "${TESTED_SHA:?需要已通过测试的提交号}"
  test "$(git branch --show-current)" = main
  test "$(git rev-parse HEAD)" = "$TESTED_SHA"
  changes="$(git status --porcelain --untracked-files=all)"
  test -z "$changes"
  version="$(node -p "require('./package.json').version")"
  tag="v$version"
  existing="$(git ls-remote origin "refs/tags/$tag")"
  test -z "$existing"
  git tag -a "$tag" "$TESTED_SHA" -m "asher $version"
  git push --atomic origin "${TESTED_SHA}:refs/heads/main" "refs/tags/${tag}:refs/tags/${tag}"
  git ls-remote origin refs/heads/main "refs/tags/$tag" "refs/tags/$tag^{}"
)
```

变量名保留花括号。zsh 会把 `$TESTED_SHA:refs` 中的 `:r` 当作修饰符，推送因此失败。

回读主分支和标签指向的提交并与 `TESTED_SHA` 逐项比较，标签对象与本机同名标签对象核对。若推送失败或结果未知，先读远端确认实际状态，保留本地标签。仅在确认目标仍正确时重试同一推送。遇到分叉、已有不同标签或不支持原子更新时，不强推、不覆盖标签。参考 [Git 原子推送](https://git-scm.com/docs/git-push)。

## 推送容器镜像

用户要求把某个版本推到镜像仓库时执行。镜像取自服务器上已校验、已展开的发布目录，与线上逐字节一致，不重新构建网页或程序。推送镜像本身不改变线上版本；线上使用镜像方式时，切换由 `switch.sh` 完成，见[生产发布手册](deploy.md)。

```bash
ssh "$SERVER" "bash -s $ID $REGISTRY" < "$BLOG_SKILL/scripts/server/images.sh"        # 只构建和试运行
ssh "$SERVER" "bash -s $ID $REGISTRY push" < "$BLOG_SKILL/scripts/server/images.sh"   # 再推送
```

- `$REGISTRY` 是用户给出的仓库前缀，例如 `registry.example.com/name`。沿用服务器上已有的登录，不读取或输出凭据；没有登录时请用户自己登录。
- 产物为 `asher-blog-web` 和 `asher-blog-auth`，标签为 `版本-提交前 8 位`。同名标签已存在时脚本停止，不覆盖。
- 镜像不含文章、账号和配置。构建文件在 `deploy/images/`；早于它的发布目录没有这些文件，用环境变量 `ASHER_DOCKERFILES` 指向单独上传的目录。
- 首次推送前确认仓库是公开还是私有：有的命名空间会自动建成公开仓库。推送后从仓库重新拉取，核对镜像 ID，并在未登录状态下检查能否读取，结果告诉用户。

## 创建 GitHub Release

只在用户要求发布版本页时执行。先在 [Releases](https://github.com/suAsher/blog/releases) 核对版本是否已有发布页或草稿，避免重复创建。若已授权且连接器支持，可用等价操作。

1. 新建发布草稿，选择已验证的现有标签，避免从错误的分支重新生成标签。
2. 填入版本标题、用户能感知的变化、兼容与升级说明、验证结果与限制。预览差异，确认正式版或预发布状态。
3. 仅附加获准分发的产物与匹配的校验文件，不附服务器配置、备份、内部素材、个人启动器或凭据。未经授权不公开发布。
4. 按请求保存草稿或正式发布。回读页面地址、标签、可见状态和附件清单。若只推送了主线和标签，明确说明该范围。参见 [GitHub 版本管理](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)。

软件部署另按[生产发布手册](deploy.md)执行。
