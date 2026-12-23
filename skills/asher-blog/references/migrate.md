# 换服务器与换域名

迁移涉及两台服务器和用户的域名。用户要求“分析”或“看看”时只读，不建目录、不上传。明确要求迁移后才执行，旧站在切换前一直照常使用。

## 1. 先查清两边

| 查什么 | 为什么 |
| --- | --- |
| 新机器的架构、内存、硬盘、Docker 与 Compose 版本 | `compose.proxied.yaml` 和健康等待依赖较新的 Compose；二进制要匹配架构 |
| 现有服务的内存**峰值**，不只是当前值 | 读容器 cgroup 的 `memory.peak`、交换用量和 OOM 计数。平时空闲的服务可能一用就占满内存 |
| 80、443、8080、18080 被谁占用 | 决定用独立网关还是共用服务器的结构 |
| 现有网站的配置由谁生成、证书怎么续期 | 只新增自己的站点文件，不改对方文件；确认对方更新时不会清掉它 |
| 机器所在地与域名备案 | 中国内地服务器用域名对外服务前需要 ICP 备案，由用户到云控制台确认 |
| 旧机器到期日、同机的其他项目 | 到期会一起消失，提醒用户决定去留 |

博客平时约占 45 MB 内存，三个容器的上限合计 352 MB。

读 `sar -r` 时确认表头：`kbmemfree` 不是可用内存，要看 `kbavail`。12 小时制会让列号错位。

## 2. 选择入口

- **机器上没有其他网站**：按 `docs/deployment.md` 使用独立网关。
- **已有网站占用 80/443**：使用 `deploy/compose.proxied.yaml`（复制为 `gateway/compose.yaml`，不放 `compose.http.yaml`）、`deploy/Caddyfile.proxied.example` 和 `deploy/nginx-domain-site.example`。给博客单独的子域名，不要放在别人域名的子路径下：登录、接口和页面都从根路径开始，会互相冲突。

外层 Nginx 必须用 `$remote_addr` **覆盖** `X-Forwarded-For`。追加或漏传都会让登录限流失效，或让所有访客共用一个限额。

## 3. 用数据副本试运行

1. 在新机器建立同样的 `/srv/asher-knowledge` 结构，从旧机器用 `tar --numeric-owner` 经 SSH 管道直接传过去，不在自己的电脑落盘。需要：当前版本目录、同版本的 `gateway/releases/`、`current` 与 `gateway/auth-service` 链接、`gateway/compose.session.yaml`、`gateway/private/session.json`、`runtime.env`、`secrets/`、`data/content/`，以及 `content-packs/`、`showcases/`、`backup-keys/` 和 `backups/`。
2. 不要复制 `gateway/runtime.env`、`gateway/config/` 和 `gateway/data/`，它们属于旧地址和旧证书。
3. 核对权限：`data/content` 为 101:101、`0700`；`gateway/` 与 `gateway/config` 为 root:1000、`0750`；`gateway/data` 为 1000:1000、`0700`；`session.json` 为 root:101、`0440`。
4. 把 `session.json` 的 `origin` 改为 `https://新域名`，其他字段不变，账号密码就不变。写请求的来源校验和公开页的链接都取自它。删除新机器上的 `accounts/sessions.json`，旧域名的登录在新域名下无效。
5. 启动 blog、auth、gateway，再从本机带 `Host` 头检查：私有页 302、接口 401、公开页 200 且 `canonical` 是新域名、其他主机名 404、旧来源的写请求 403。连续输错密码应只限制该访客地址。

旧机器使用镜像方式时，`images.env` 和根目录 `compose.yaml` 一并复制，新机器从镜像仓库拉取程序。当前版本的 `releases/` 目录仍要带上，用来核对版本。

试运行期间旧站仍在写入。副本只用于验证，正式切换时会重新同步。

## 4. 域名与证书

请用户在域名服务商处添加 `A` 记录，不代替用户登录。自己的电脑开了代理时，普通查询可能得到 `198.18.x.x` 的假地址，用 DNS over HTTPS 核对真实结果。

签发前先在验证目录放一个临时文件，从外部用 `http://新域名/.well-known/acme-challenge/` 读到它，再申请证书，避免反复失败触发限制。沿用服务器已有的证书工具，签发后做一次续期演练（certbot 用 `renew --dry-run --cert-name`）。随后放入站点文件，配置检查通过后平滑重载。立刻确认原有网站正常；失败就移走新文件并重载。证书签发需要域名已解析到这台机器，且 80 端口的验证路径可达。

## 5. 停写切换

新域名接通后，新旧两边都能登录写作，应立即切换。顺序固定，任一步失败都停止新 `auth` 并重新启动旧 `auth`：

1. 提醒用户保存草稿。在旧机器停止 `auth`，确认已停止。
2. 停止新机器的 `auth`，把试运行副本改名移开，再从旧机器完整传一份 `data/content`，不要在副本上叠加，否则旧机器已删除的文件会留下来。再次删除 `sessions.json`。
3. 两边分别对全部文件计算 SHA-256 并比较，只允许 `accounts/sessions.json` 不同。
4. 启动新机器的 `auth`，从外部用正常 TLS 验收。
5. 旧网关改为跳转到新域名的同一路径。先用 302，稳定后再改 301：301 会被浏览器长期记住，不便退回。保留证书验证路径，旧地址的 HTTPS 才能继续工作。旧 `auth` 保持停止。

新站开始写入后，退回旧站会丢失新的改动。需要退回时先停新站，再反向同步。

## 6. 收尾

- 更新本机同步启动脚本里的 `ASHER_ORIGIN`。提醒用户在剪藏工具里改地址、重新登录、重装桌面应用、重新保存离线文章。浏览器里未保存的内容不会跟到新域名。
- 检查指向旧地址的定时任务。
- 确认新站的证书会自动续期，并有这台机器之外的备份。
- 旧机器的数据保留到期，删除前另行确认。
