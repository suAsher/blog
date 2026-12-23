# 把服务器上一个已展开的发布做成镜像，在隔离环境试运行，可选推送。不影响运行中的站点。
# 用法（在自己的电脑）：ssh 服务器 "bash -s 发布目录名 镜像仓库前缀 [push]" < images.sh
# 推送沿用服务器上已有的 docker login。同名标签已存在时停止，不覆盖。
set -Eeuo pipefail
ID=${1:?发布目录名}; PREFIX=${2:?镜像仓库前缀，例如 registry.example.com/name}; PUSH=${3:-}
[[ $ID =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "发布目录名无效"; exit 1; }
ROOT=${ASHER_ROOT:-/srv/asher-knowledge}; SITE=$ROOT/releases/$ID; BIN=$ROOT/gateway/releases/$ID/auth-service
REV=$(cat "$SITE/REVISION"); [[ $REV =~ ^[a-f0-9]{40}$ ]]; test -x "$BIN"
VERSION=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$SITE/package.json")
TAG=$VERSION-${REV:0:8}; WEB=$PREFIX/asher-blog-web:$TAG; AUTH=$PREFIX/asher-blog-auth:$TAG
BASE=$(sed -n 's/^BLOG_RUNTIME_IMAGE=//p' "$ROOT/runtime.env")
T=$(mktemp -d); W=asher-image-web-$$; A=asher-image-auth-$$
trap 'docker rm -f $W $A >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
# 只放入需要的文件，配置、密钥和文章不可能进入构建目录。
mkdir "$T/web" "$T/auth"; cp -R "$SITE/dist" "$T/web/dist"; cp "$SITE/deploy/nginx.conf" "$T/web/"; cp "$BIN" "$T/auth/auth-service"
chmod -R u=rwX,go=rX "$T/web"; chmod 755 "$T/auth/auth-service"
DOCKERFILES=${ASHER_DOCKERFILES:-$SITE/deploy/images}
for n in web auth; do
  ref=$PREFIX/asher-blog-$n:$TAG
  if [ "$PUSH" = push ] && docker manifest inspect "$ref" >/dev/null 2>&1; then echo "$ref 已存在，不覆盖"; exit 1; fi
  DOCKER_BUILDKIT=0 docker build -q -f "$DOCKERFILES/$n.Dockerfile" --build-arg "BASE=$BASE" --label "org.opencontainers.image.version=$VERSION" \
    --label "org.opencontainers.image.revision=$REV" --label "org.opencontainers.image.title=asher-blog-$n" -t "$ref" "$T/$n" 2>&1 | tail -1
done
# 试运行不联网、不接触真实数据，账号信息随机生成。
mkdir -m 700 "$T/data"; chown 101:101 "$T/data"
python3 -I - "$T/config.json" <<'P'
import base64,json,os,sys
b=lambda n: base64.b64encode(os.urandom(n)).decode()
json.dump({"origin":"https://image-check.invalid","username":"image-check","salt":b(32),"password_hash":b(32),"iterations":600000},open(sys.argv[1],"w"))
P
chown 0:101 "$T/config.json"; chmod 440 "$T/config.json"
SAFE="--network none --read-only --cap-drop ALL --security-opt no-new-privileges:true --memory 128m --pids-limit 64"
docker run -d --name $W $SAFE --tmpfs /tmp:size=8m,mode=1777 "$WEB" >/dev/null
docker run -d --name $A $SAFE -v "$T/config.json:/run/auth/config.json:ro" -v "$T/data:/data/content" "$AUTH" >/dev/null
ok() { for _ in $(seq 20); do docker exec "$1" wget -q -O /dev/null "$2" 2>/dev/null && return 0; sleep 0.5; done; docker logs "$1" 2>&1 | tail -5; return 1; }
ok $W http://127.0.0.1:8080/; docker exec $W wget -q -O - http://127.0.0.1:8080/ | cmp - "$SITE/dist/index.html"
ok $A http://127.0.0.1:9090/healthz; docker exec $A sha256sum /app/auth-service | cut -d' ' -f1 | grep -qx "$(sha256sum "$BIN" | cut -d' ' -f1)"
# wget 遇到 401 自身会以失败退出，只看响应内容。
REPLY401=$(docker exec $A wget -S -O /dev/null http://127.0.0.1:9090/api/documents 2>&1 || true); grep -q ' 401 ' <<<"$REPLY401"
echo "试运行通过：首页与程序和发布包逐字节一致，未登录接口返回 401"
[ "$PUSH" = push ] || { echo "未推送"; docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep "$TAG"; exit 0; }
for ref in "$WEB" "$AUTH"; do docker push -q "$ref"; docker image inspect "$ref" -f '{{range .RepoDigests}}{{println .}}{{end}}' | grep "^$PREFIX"; done
