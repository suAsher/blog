# 已有站点的生产发布与回滚

本手册说明操作顺序。阅读、开发、构建、打版本标签或过去有过 SSH 权限，均不触发生产连接。用户授权指向明确站点的部署后才执行。仅授权查看时不做上传、写入、停服或重建。本地助手没有生产命令。首次安装、证书、端口、身份配置变化另读仓库 `docs/deployment.md` 和 `auth/README.md`。

## 先确认版本、目标和停服范围

1. 取得本次授权目标、HTTPS 根地址、预期旧版提交和新提交。沿用已授权的 SSH 配置，保留主机密钥验证。不要把地址、私钥、登录记录或 Token 写入仓库或技能。确认 GitHub、候选包 `revision`、测试记录对应同一新提交。
2. 在获准目标只读检查系统架构、磁盘、服务名、旧版路径和网关结构。下面是已使用过的结构，现场不匹配时先核实变动。确认 `data/content` 是独立持久卷，只有一个可写 auth 服务。后端重建会中断写入约 10 秒，提前告知影响。1.5.3 起登录会保留；从更早的版本升级需重新登录一次。
3. 检查当前数据能否读回旧程序。若涉及不可逆迁移、回退会丢字段或需更新网关和密钥，单独规划兼容顺序、维护窗口与恢复，避免套用下面的普通版本切换。

```bash
cd /srv/asher-knowledge
uname -m
df -h .
readlink -f current
readlink -f gateway/auth-service
cat current/REVISION
docker compose version
docker ps --filter name=asher --format '{{.Names}} {{.Status}}'
```

## 上传和预检

- 为本次发布生成新的 `UTC时间-v版本-短提交号` 目录名，只允许字母数字、点、连字符和下划线，禁止路径分隔符。服务器先新建权限 0700 的 `backups/$ID`。不复用旧目录。只用安全复制上传[本机打包](release.md)的四个文件到这个目录，保留本机校验清单用于独立比对。
- 从新目录核对 `sha256sum -c SHA256SUMS`、`revision` 和预期平台。检查归档内容，拒绝绝对路径、父目录跳转、链接、凭据和用户数据。将 `site.tar.gz` 解到新建的 `releases/$ID/`，用 `--no-same-owner`。确保静态文件对容器 UID 101 可读，目录可进入。将 `revision` 安装为 `releases/$ID/REVISION`（0644），将二进制安装为 `gateway/releases/$ID/auth-service`（0755）。确认目标目录为空且未被使用。
- 比较旧版和新版 `compose.prebuilt.yaml`、`deploy/nginx.conf`，核对镜像及网络。现有 `runtime.env`、`gateway/runtime.env`、验证器、证书、网关叠加配置和数据继续使用。避免打印渲染后的环境变量。未审核的差异先解释和验证。
- 上面两步由 [prepare.sh](../scripts/server/prepare.sh) 执行，它不影响运行中的站点。在自己的电脑上传四个文件后运行，`SERVER` 换成本次授权的目标：

```bash
ssh "$SERVER" "bash -s $ID" < "$BLOG_SKILL/scripts/server/prepare.sh"
```

- 网关有两种结构。**独立网关**自己占用 80/443，用三份 Compose。**共用服务器**由已有的 Nginx 负责域名、证书和 80/443，网关只监听 `127.0.0.1:18080`，没有 `compose.http.yaml`。以 `gateway/` 里实际存在的文件为准，漏掉或多加一份都会改变端口。
- 程序有两种运行方式，以根目录有没有 `images.env` 区分。**镜像方式**直接运行 `images.env` 写明的 `asher-blog-web` 和 `asher-blog-auth`，静态站点用根目录的 `compose.yaml`。**文件方式**用基础镜像挂载发布目录里的文件。两种方式都保留 `releases/`、`current` 和 `gateway/auth-service`，用来核对版本和制作镜像。
- 镜像方式在切换前多一步：`prepare.sh` 之后按[推送容器镜像](release.md#推送容器镜像)制作并推送本次镜像，`switch.sh` 会核对镜像标注的提交号，缺少时拒绝切换。`switch.sh` 不更新 Compose 文件；新版的 `deploy/compose.web-image.yaml` 或 `deploy/compose.session-image.yaml` 有变化时，先审阅，再单独更新根目录 `compose.yaml` 和 `gateway/compose.session.yaml`。
- 从文件方式改为镜像方式，每台服务器执行一次 [use-images.sh](../scripts/server/use-images.sh)。它不改变版本，停写十余秒，失败会恢复原方式：

```bash
ssh "$SERVER" "bash -s $REGISTRY" < "$BLOG_SKILL/scripts/server/use-images.sh"
```

- 下面是服务器 Bash 辅助函数，以上结构和运行方式通用。`site_compose` 的首个参数为本次明确选定的版本绝对路径。静态服务名为 `blog`。版本目录要用 `readlink -f` 得到的真实路径，从 `current` 链接进入再写相对路径会指错位置。保持同一项目名。重定向标准输入可防止 Compose 消耗通过 SSH 传递的后续脚本。

```bash
ROOT=/srv/asher-knowledge
images=()
[ ! -e "$ROOT/images.env" ] || images=(--env-file "$ROOT/images.env")
gateway_compose() (
  cd "$ROOT/gateway" || exit 1
  files=(-f compose.yaml)
  [ ! -e compose.http.yaml ] || files+=(-f compose.http.yaml)
  docker compose --env-file runtime.env "${images[@]}" "${files[@]}" -f compose.session.yaml "$@" </dev/null
)
site_compose() (
  file=compose.prebuilt.yaml
  if [ ${#images[@]} -gt 0 ]; then cd "$ROOT" || exit 1; file=compose.yaml; else cd "$1" || exit 1; fi
  shift
  docker compose --env-file "$ROOT/runtime.env" "${images[@]}" -f "$file" "$@" </dev/null
)
gateway_compose config --quiet
site_compose "$ROOT/releases/${ID:?需设置本次发布目录名}" config --quiet
```

参考 [Compose 配置校验](https://docs.docker.com/reference/cli/docker/compose/config/)和[服务重建与等待健康](https://docs.docker.com/reference/cli/docker/compose/up/)。以现场版本帮助为准。

## 切换顺序

优先使用 [switch.sh](../scripts/server/switch.sh)。它持有发布锁、核对旧提交、停写备份、切换、核验，任一步失败都恢复旧版本：

```bash
ssh "$SERVER" "bash -s $ID $OLD_REVISION" < "$BLOG_SKILL/scripts/server/switch.sh"
```

脚本不更新网关配置，也不做外部验收。结构与手册不符或需要分步处理时，按下面的顺序手动执行。

**在停写之前就准备好失败恢复**。用同一 Bash 会话持有发布锁，复核当前两个链接和旧提交未变化。记录旧站点目录、旧二进制路径和校验值。设置失败处理，逐步检查退出码，避免一次失败后继续切换。以下命令片段依赖已完成的预检、恢复处理和明确的目标变量。

1. 执行 `gateway_compose stop -t 20 auth` 并确认唯一写入者已停止。设置 `umask 077`，在根目录将整个 `data/content` 归档到本次私有备份目录。用 `tar -dzf` 对比停写时源文件，再生成并验证 SHA-256。备份失败时恢复旧服务并停止本次切换。配置和证书按现有加密备份策略单独保护。
2. 使用同目录临时符号链接和 Linux `mv -Tf` 原子替换 `gateway/auth-service`，指向通过校验的新程序。避免原地覆盖旧二进制。重建 auth，使容器重新绑定文件并等待健康。
3. 从**新版本实际目录**重建 blog，等待健康后检查 Nginx。固定镜像已就绪时使用下列参数。任一步失败立即按恢复方案处置。

```bash
gateway_compose up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 70 auth
site_compose "$ROOT/releases/$ID" up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 70 blog
site_compose "$ROOT/releases/$ID" exec -T blog nginx -t
```

4. 比较 `http://127.0.0.1:8080/` 与新目录 `dist/index.html` 的实际字节。核验 HTTPS 登录页、公开页面、私有页面和未登录 API。检查通过后才原子切换 `current`。单独回读两个链接、`current/REVISION` 和容器健康，不能只看发布命令退出码。

## 验收和恢复

| 检查项 | 预期 |
| --- | --- |
| 外部正常 TLS 校验 | 登录页 200，已启用的公开博客 200，匿名访问私有页面跳转登录，私有 API 返回 401。不要使用 `-k` |
| 许可范围内的登录验证 | 测试会话仅在授权机器内存中使用。比对首页、写作、实验室和 JS/CSS，查询文档及路线计数。用非空 `q` 查询批注与图片，最后注销测试会话 |
| 网关日志 | 切换的几秒内，已打开的页面可能留下一两条 `no such host` 或 502。确认之后不再新增 |
| 共用的网站 | 共用服务器时，同时检查另一个网站的首页、接口和健康检查 |
| 数据保留 | 用备份比对文档文件清单和哈希。若恢复写入后已有正常编辑，区分真实变更和迁移异常。不要用测试笔记污染线上 |
| 失败 | 记录失败步骤与服务状态。格式兼容时把后端链接恢复至记录的旧程序，强制重建 auth 和旧版本目录的 blog，恢复 current 后重复验收。若仅备份失败且尚未改程序，直接恢复原服务 |

遇到不兼容数据写入，保持受控停写并保存现状，再确定恢复方案。回滚程序保留现有内容卷，禁止自动用旧备份覆盖现有文章。不要运行清卷、清理旧版本或全量生产 E2E。需要数据恢复时，先确认明确授权、目标范围、恢复点及校验依据，再参考 `docs/content-guide.md`。
