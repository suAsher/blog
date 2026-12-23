# 自托管参考

首次部署完整站点请先读[部署指南](deployment.md)，按顺序执行即可。本文是补充参考，收录小磁盘服务器、SSH 隧道、公网 IP 与域名两种 HTTPS 方案、入站规则，以及更新、回滚和备份。命令默认在项目根目录执行。

## 腾讯云 / 华为云部署

支持腾讯云轻量应用服务器 Lighthouse、CVM，以及华为云 ECS 等可运行 Docker 的 Linux 主机。以下以 Ubuntu 24.04 LTS 为例；基础 `compose.yaml` 只启动回环绑定的静态 Nginx，不是一键完整私有服务。正式写作、同步和离线版本校验还需按[部署指南](deployment.md)运行 Caddy 与 Go 服务。

1. 根据 [Docker 官方 Ubuntu 安装文档](https://docs.docker.com/engine/install/ubuntu/)安装 Docker Engine 与 Compose 插件，并确认 `docker version`、`docker compose version` 可用。使用维护中的 Docker 版本；本机端口绑定在 Docker 28 以前存在同二层网络访问的历史限制，详见 [Docker 端口发布文档](https://docs.docker.com/engine/network/port-publishing/)。
2. 把本项目源文件上传到服务器，例如 `/srv/asher-knowledge`。保留 `package-lock.json`，不上传 `node_modules/`、本机密钥或环境文件。
3. 进入项目目录并启动：

```bash
cd /srv/asher-knowledge
docker compose config
docker compose up -d --build
docker compose ps
curl -I http://127.0.0.1:8080/
```

容器应显示 `healthy`，首页应返回 HTTP 200。默认端口映射为 `127.0.0.1:8080:8080`，外部无法通过普通公网端口映射直接访问。应用容器以非 root 身份运行，根文件系统只读，仅 `/tmp` 使用临时内存文件系统；日志限制大小并自动轮转。

```bash
docker compose logs --tail=100 blog
docker compose exec blog nginx -t
curl -I http://127.0.0.1:8080/this-page-does-not-exist/
```

最后一个请求应返回 HTTP 404，并可在浏览器看到友好的不存在页面。

### 小磁盘服务器：本地构建后上传

当服务器磁盘或内存紧张时，使用独立的 `compose.prebuilt.yaml`，无需在服务器安装 Node.js 或构建依赖：

```bash
# 在开发电脑上
npm ci
npm run check
npm run build
# 上传 dist/、deploy/nginx.conf 和 compose.prebuilt.yaml 到同一服务器目录

# 在服务器的该目录中
docker compose -f compose.prebuilt.yaml config
docker compose -f compose.prebuilt.yaml pull
docker compose -f compose.prebuilt.yaml up -d --no-build --wait
```

此配置使用官方 Nginx 精简镜像，以 UID 101 读取只读挂载的静态文件；限制内存 96 MB、CPU 0.5 核、进程 64 个，日志最多约 6 MB。内容目录需允许容器用户读取（目录 `0755`、文件 `0644`）。可以通过 `BLOG_RUNTIME_IMAGE` 指定审核过的镜像摘要，实现精确回滚；`--env-file` 也可加载仅包含镜像摘要的配置文件。

更新时先上传到新的版本目录，再从该目录使用相同 Compose 项目名 `-p asher-knowledge` 启动，并检查健康状态。保留前一个版本目录，回滚时从前一个目录执行相同命令并加 `--force-recreate`。不要同时启动两套 Compose 配置；它们使用相同项目名和本机端口。若用 `current` 符号链接切换版本，也需重建容器以重新绑定内容目录。

### 独立镜像

`deploy/images/` 把已校验的发布包做成两个镜像：`web.Dockerfile` 含网页和 Nginx 配置，`auth.Dockerfile` 含文档与会话服务。镜像不含文章、账号和配置，运行 auth 镜像时仍需挂载 `/run/auth/config.json` 和 `/data/content`。构建、试运行和推送见项目 skill 的 `scripts/server/images.sh`。

直接用镜像运行时，将 [compose.web-image.yaml](../deploy/compose.web-image.yaml) 复制为 `/srv/asher-knowledge/compose.yaml`，[compose.session-image.yaml](../deploy/compose.session-image.yaml) 复制为 `gateway/compose.session.yaml`，在根目录的 `images.env` 写明两个镜像的完整标签，并在每条 Compose 命令中加上 `--env-file /srv/asher-knowledge/images.env`。已有站点可用 `scripts/server/use-images.sh` 转换，版本不变。

### 静态页面诊断：SSH 隧道

隧道直连 Nginx 可检查页面外壳和静态示例，不提供完整的登录、写作或内容 API。完整私有博客仍需下方 HTTPS 网关。在自己的电脑运行，替换示例中的服务器登录名和地址：

```bash
ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 your-user@your-server
```

保持 SSH 连接，打开 `http://127.0.0.1:8080/` 检查静态资源。传输经过 SSH 加密；正式文档功能通过 Caddy 路由访问。

### 公网 IP 访问：HTTPS + 认证

不配置域名也可使用 `https://服务器公网IP/`。默认方案为正式 IP 证书、自定义登录页和服务端 Cookie 会话；未登录访问文章会跳转至 `/login/`，登录成功后回到原路径。通用目录、初始化和运维步骤见 [部署指南](deployment.md)。首次部署时由空间所有者设置账号和密码；升级已有实例时保留原凭据。访问记录由服务器上的 root 私有文件保存，可在自己的终端查看：

```bash
ssh YOUR_SERVER 'cat /srv/asher-knowledge/secrets/access.json'
```

不要把该文件放入代码仓库或普通源码归档。若 HTTP 80 端口已有其他网站，保留其服务，只增加证书验证专用路由。访问博客请明确使用 **HTTPS**。

独立 IP 网关使用 [基础 Compose](../deploy/compose.ip-https.yaml)、[会话服务叠加配置](../deploy/compose.session.yaml)和 [会话版 Caddy 配置](../deploy/Caddyfile.session.example)，加入博客的 `asher-knowledge_default` 网络，只公开 TCP `443:8443`。会话服务的 `9090` 端口仅供 Docker 网络内的网关访问，不发布到宿主机。显式配置 Let's Encrypt `shortlived` profile，为公网 IP 申请约 160 小时的证书；Caddy 持续运行并持久化 `/data` 以自动续期。首次签发、外部信任校验和跨周期续期需在目标环境验证。相关机制见 [Let's Encrypt IP 证书说明](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)与 [Caddy TLS 配置](https://caddyserver.com/docs/caddyfile/directives/tls#issuers)。

准备网关时，将基础 Compose 复制为 `/srv/asher-knowledge/gateway/compose.yaml`，会话配置复制为 `compose.session.yaml`，会话版 Caddy 配置复制为 `config/Caddyfile`。`runtime.env` 设置 `BLOG_IP`、固定摘要的 `BLOG_GATEWAY_IMAGE` 与 `BLOG_RUNTIME_IMAGE`。Go 程序在开发电脑编译，服务器复用现有精简运行镜像；在服务器就地运行 `auth/provision.py`，将既有密码转换为 `gateway/private/session.json` 中的 PBKDF2-SHA256 验证器，文件为 root:101、`0440`。程序只挂载验证器，不读取明文凭据文件；还需创建 UID/GID `101:101`、`0700` 的 `/srv/asher-knowledge/data/content/`，以可写持久卷挂载到 `/data/content`。具体步骤见 [文档与会话服务部署](../auth/README.md)。Caddy 配置目录使用 root:1000、`0750`；`data/` 归 UID/GID `1000:1000`、权限 `0700`，普通 Caddyfile 可用 `0644`。

会话 Cookie 使用 `Secure`、`HttpOnly`、`SameSite=Lax` 和 `__Host-` 前缀。普通会话在浏览器关闭后结束，服务端最长 12 小时；选择保持登录时最长 7 天。退出会先锁定并清理本机加密离线库和同步协议元数据，再确认服务端令牌撤销；书架 v1 记录和主题保留。认证服务重启或更新后登录仍有效；服务端只保存令牌的 SHA-256，令牌本身不写入 localStorage 或服务器文件。

会话版 Caddy 配置使用 HTTP-01。80 端口空闲时使用 [直连 80 端口叠加配置](../deploy/compose.http-direct.yaml)（含 Docker DNS 问题说明）；已有 80 端口反向代理时，搭配 [HTTP 端口叠加配置](../deploy/compose.ip-http.yaml)和 [Nginx 验证路径片段](../deploy/nginx-acme-location.example)。先备份现有 Nginx 配置，只在 80 端口站点中增加 `/.well-known/acme-challenge/` 路由，并在 `nginx -t` 成功后平滑重载。`BLOG_CHALLENGE_BIND` 必须填写该 Nginx 容器所在 Docker 网络的私有网桥地址，**不得使用 `0.0.0.0` 或公网地址**。网关 HTTP 端口只处理证书验证，其他路径跳转到 HTTPS。

实际 HTTP-01 网关运行命令：

```bash
cd /srv/asher-knowledge/gateway
docker compose --env-file runtime.env -f compose.yaml -f compose.http.yaml -f compose.session.yaml config --quiet
docker compose --env-file runtime.env -f compose.yaml -f compose.http.yaml -f compose.session.yaml up -d --no-build --wait auth
docker compose --env-file runtime.env -f compose.yaml -f compose.http.yaml -f compose.session.yaml exec gateway caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose --env-file runtime.env -f compose.yaml -f compose.http.yaml -f compose.session.yaml restart gateway
docker compose --env-file runtime.env -f compose.yaml -f compose.http.yaml -f compose.session.yaml logs --tail=100 gateway auth
```

HTTP-01 续期依赖公网 TCP 80 可达与 Caddy 持续可用；代理方案还依赖现有 Nginx 的验证路由与 Docker 私有网桥地址。宿主机自动升级 Docker 会重启守护进程，升级后应确认网关容器在运行、证书仍在续期。旧网站升级或网络重建时需保留并复查该路由；不要把整个旧网站改成博客的 HTTP 跳转。公网不开放 `8080` 或 `18080`。独立网关配置与域名宿主机 Caddy 方案不可同时争用 443。

### 与其他网站共用服务器：子域名 + 登录页

服务器上已有 Nginx 占用 80/443 时，让它负责域名和证书，博客网关只在本机监听：

1. 将 [compose.proxied.yaml](../deploy/compose.proxied.yaml) 复制为 `gateway/compose.yaml`，[会话配置](../deploy/compose.session.yaml)复制为 `gateway/compose.session.yaml`，[Caddyfile.proxied.example](../deploy/Caddyfile.proxied.example) 复制为 `gateway/config/Caddyfile`。不使用 `compose.http.yaml`。
2. `gateway/runtime.env` 设置 `BLOG_DOMAIN`、`BLOG_GATEWAY_IMAGE` 和 `BLOG_RUNTIME_IMAGE`，验证器中的 `origin` 为 `https://你的子域名`。
3. 为子域名申请证书后，按 [nginx-domain-site.example](../deploy/nginx-domain-site.example) 在现有 Nginx 中新增一个站点，`nginx -t` 通过后平滑重载。

外层 Nginx 必须用 `$remote_addr` 覆盖 `X-Forwarded-For`，登录限流依赖它区分访客。命令中只加载 `compose.yaml` 和 `compose.session.yaml` 两份文件。

### 兼容方案：域名 + HTTPS + Basic Auth

以下保留原生 Basic Auth 方案供兼容和回滚，会出现浏览器认证弹窗。自定义登录页使用上方会话方案；迁移为域名时还需同步修改会话验证器中的 HTTPS origin。

项目提供 `deploy/Caddyfile.example`、`deploy/caddy.env.example` 和 systemd 配置示例。**Caddy 安装在宿主机**，将 HTTPS 请求转发到本机 `127.0.0.1:8080`。基本认证覆盖整站，包括文章、搜索索引和静态资源；仅在前端隐藏内容无法保护私有文章。

1. 准备自己控制的域名，将 A 记录指向服务器公网地址；只在服务器实际配置 IPv6 时添加 AAAA 记录。按照 [Caddy 官方安装文档](https://caddyserver.com/docs/install)安装带 systemd 服务的 Caddy。
2. 生成密码哈希。下列命令会交互式询问密码，不把明文写入命令行：

```bash
caddy hash-password
```

3. 在服务器项目目录复制示例，并编辑 `/etc/caddy/blog.env`：将 `BLOG_DOMAIN` 改为真实域名、`BLOG_USER` 改为登录名、`BLOG_PASSWORD_HASH` 改为上一步的完整哈希。保留哈希外层单引号。示例值无法直接用于登录。

```bash
sudo install -m 600 deploy/caddy.env.example /etc/caddy/blog.env
sudoedit /etc/caddy/blog.env
```

4. 若服务器尚无其他 Caddy 网站，将示例复制为主配置；已有网站时，将示例中的站点块合并到现有文件，避免覆盖其他站点。

```bash
sudo install -m 644 deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo mkdir -p /etc/systemd/system/caddy.service.d
sudo install -m 644 deploy/caddy.service.override.conf /etc/systemd/system/caddy.service.d/blog.conf
```

5. 加载同一份环境变量验证配置，再启动服务。以下验证命令只加载你刚填写的服务端环境文件：

```bash
sudo bash -c 'set -a; source /etc/caddy/blog.env; set +a; caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile'
sudo systemctl daemon-reload
sudo systemctl enable caddy
sudo systemctl restart caddy
sudo systemctl status caddy --no-pager
```

Caddy 使用域名自动申请、更新 TLS 证书，并将 HTTP 重定向到 HTTPS；常规配置需要外部能访问 TCP 80/443，以及服务器能访问证书签发服务。详见 [自动 HTTPS](https://caddyserver.com/docs/automatic-https)。认证只应通过 HTTPS 使用，配置里放密码哈希而非明文，详见 [basic_auth](https://caddyserver.com/docs/caddyfile/directives/basic_auth)。

验证真实域名时，未认证请求必须得到 401，包含搜索索引在内：

```bash
curl -I https://knowledge.example.com/
curl -I https://knowledge.example.com/search-index.json
curl -u asher -I https://knowledge.example.com/
```

把 `knowledge.example.com` 和 `asher` 替换为配置值。最后一条会提示输入密码，成功后返回 200。更新普通 Caddyfile 配置后运行 `sudo systemctl reload caddy`；修改环境文件后运行 `sudo systemctl restart caddy`，让服务读取新变量。排查证书或认证问题可用 `sudo journalctl -u caddy --no-pager -n 100`。

### 云控制台入站规则

| 端口 | SSH 隧道访问 | 域名 HTTPS 访问 | 公网 IP HTTPS 访问 |
| --- | --- | --- | --- |
| TCP 22（或实际 SSH 端口） | 仅允许自己的来源 IP | 仅允许自己的来源 IP | 仅允许自己的来源 IP |
| TCP 80 | 不需要开放 | 给宿主机 Caddy 开放 | HTTP-01 需要开放（直连网关或现有代理） |
| TCP 443 | 不需要开放 | 给宿主机 Caddy 开放 | 给独立 Caddy 网关开放 |
| TCP 8080 / 9090 / 18080 | 不开放 | 不开放 | 不开放 |

腾讯云 Lighthouse 在实例「防火墙」管理入站规则；CVM 使用安全组。华为云 ECS 在关联安全组中配置入方向。已有默认规则也要检查，不能只添加新规则而保留“全部放通”。具体入口参考 [腾讯云轻量防火墙](https://cloud.tencent.com/document/product/1207/44577)、[腾讯云 CVM 安全组](https://cloud.tencent.com/document/product/213/112614/)、[华为云 ECS 安全组](https://support.huaweicloud.com/usermanual-ecs/zh-cn_topic_0030878383.html)。操作系统防火墙同样需要匹配；Docker 的端口发布行为不能只依赖 UFW 规则约束。

如果选择中国大陆地域并通过域名对外提供网站访问，应在启用域名访问前确认云厂商的 ICP 备案 / 接入要求，不能把登录认证视为备案替代。地域和接入细节以 [腾讯云备案说明](https://cloud.tencent.com/document/product/243/73180)及 [华为云备案说明](https://support.huaweicloud.com/icp_faq/icp_05_0145.html)为准。

## 程序更新、回滚与备份

上传修改后的源文件，然后在服务器项目目录运行：

```bash
docker image tag asher-knowledge:local asher-knowledge:previous
docker compose build --pull
docker compose up -d --no-build
docker compose ps
```

第一次部署无需执行旧镜像标记命令；有旧镜像时先打标签，便于更新失败后回滚。构建使用锁文件确定 npm 依赖版本；基础镜像使用维护中的版本标签，正式运维可固定审核过的镜像 digest，再定期升级验证。

回滚到保留的镜像：

```bash
docker image tag asher-knowledge:previous asher-knowledge:local
docker compose up -d --no-build --force-recreate
```

备份分四部分：

1. **程序源代码**：备份项目源码、`public/`、部署配置、`package-lock.json`、`auth/go.mod` 与 `auth/go.sum`。`src/content/articles/` 是静态示例，正式内容不在这里；依赖、`dist/`、缓存和报告可重建。普通源码归档排除 `data/`、网关私有配置和凭据。
2. **服务端正式内容与状态**：单独加密备份整个 `/srv/asher-knowledge/data/content/`，包含文档 JSON、Markdown 原文/发布快照、配图、活动和 `state/reading.json`。程序回滚时保持此目录，不要用旧数据覆盖新文章。应在短暂停止唯一写入进程的维护窗口创建一致备份，方法见 [内容备份指南](content-guide.md#备份与恢复)。
3. **浏览器记录**：定期在「我的书架」导出 JSON，保留尚未同步或仅本机的记录。服务器备份不包含主题、未保存编辑和加密离线副本；恢复时可通过「导入记录」合并。
4. **部署私有配置**：单独加密备份，不放入代码仓库或普通源码归档。此次 IP 网关需备份 `/srv/asher-knowledge/gateway/`（含配置、`private/session.json` 验证器、认证程序版本、`data/` 内的证书与 ACME 账户）以及 `/srv/asher-knowledge/secrets/`；恢复后保持原有所有者和权限，并复查现有 Nginx 的 ACME 路由。从备份恢复时，启动前删除 `accounts/sessions.json`，让所有人重新登录。域名宿主机兼容方案备份 `/etc/caddy/` 与证书数据目录；官方 systemd 服务通常使用 `/var/lib/caddy/.local/share/caddy`，详见 [Caddy 服务运行说明](https://caddyserver.com/docs/running)。

例如在项目目录外创建源码归档：

```bash
tar --exclude=node_modules --exclude=dist --exclude=.astro --exclude=coverage --exclude=playwright-report --exclude=test-results --exclude=.playwright-cli --exclude=.git --exclude=.aws --exclude=.agents --exclude=.codex --exclude=.codegraph --exclude=docs/deployments --exclude=docs/plans --exclude=auth/auth-service --exclude='.env*' --exclude=runtime.env --exclude=gateway --exclude=secrets --exclude=data -czf asher-knowledge-source.tar.gz -C /srv asher-knowledge
```

归档目标不要放进正在归档的项目目录。恢复程序时按部署记录恢复 Nginx、文档服务和网关，再挂载单独恢复的正式内容；`docker compose up -d --build` 只恢复静态容器，不等于恢复完整博客。服务端没有会话数据库，但 `data/content/` 必须保留。
