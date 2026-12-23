# 把“挂载发布目录里的文件”改为“直接运行镜像”，版本不变。每台服务器只需执行一次，失败会恢复原方式。
# 先用 images.sh 做好当前版本的镜像。用法（在自己的电脑）：ssh 服务器 "bash -s 镜像仓库前缀" < use-images.sh
set -Eeuo pipefail
PREFIX=${1:?镜像仓库前缀}; ROOT=${ASHER_ROOT:-/srv/asher-knowledge}; SITE=$(readlink -f "$ROOT/current")
DEPLOY=${ASHER_DEPLOY:-$SITE/deploy}; G=$ROOT/gateway; REV=$(cat "$SITE/REVISION")
exec 9>"$ROOT/.release.lock"; flock -n 9 || { echo "另一个发布正在进行"; exit 1; }
[ ! -e "$ROOT/images.env" ] && [ ! -e "$ROOT/compose.yaml" ] || { echo "已经在使用镜像，或根目录已有 compose.yaml"; exit 1; }
VERSION=$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$SITE/package.json"); TAG=$VERSION-${REV:0:8}
for n in web auth; do
  [ "$(docker image inspect "$PREFIX/asher-blog-$n:$TAG" -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null)" = "$REV" ] ||
    { echo "缺少匹配的镜像 asher-blog-$n:$TAG，先运行 images.sh"; exit 1; }
done
B=$ROOT/backups/$(date -u +%Y%m%dT%H%M%SZ)-use-images; install -d -m 700 "$B"; cp -p "$G/compose.session.yaml" "$B/compose.session.yaml"
printf 'BLOG_WEB_IMAGE=%s\nBLOG_AUTH_IMAGE=%s\n' "$PREFIX/asher-blog-web:$TAG" "$PREFIX/asher-blog-auth:$TAG" > "$B/images.env"
HTTP=; [ ! -e "$G/compose.http.yaml" ] || HTTP="-f compose.http.yaml"
old_gw() ( cd "$G"; docker compose --env-file runtime.env -f compose.yaml $HTTP -f compose.session.yaml "$@" </dev/null )
new_gw() ( cd "$G"; docker compose --env-file runtime.env --env-file "$ROOT/images.env" -f compose.yaml $HTTP -f compose.session.yaml "$@" </dev/null )
old_site() ( cd "$SITE"; docker compose --env-file "$ROOT/runtime.env" -f compose.prebuilt.yaml "$@" </dev/null )
new_site() ( cd "$ROOT"; docker compose --env-file runtime.env --env-file images.env -f compose.yaml "$@" </dev/null )
UP="up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 70"; STAGE=none
rollback() {
  trap - ERR; set +e; echo "!! 失败于 $STAGE，恢复原运行方式"
  cp -p "$B/compose.session.yaml" "$G/compose.session.yaml"; rm -f "$ROOT/images.env" "$ROOT/compose.yaml"
  old_gw $UP auth; [ "$STAGE" != site ] || old_site $UP blog; docker ps --format '{{.Names}} {{.Status}}' | grep asher; exit 1
}
trap rollback ERR
STAGE=stop; T=$(date +%s); old_gw stop -t 20 auth 2>&1 | tail -1
STAGE=backup; ( umask 077; tar -C "$ROOT" -czf "$B/content.tar.gz" data/content; tar -C "$ROOT" -dzf "$B/content.tar.gz"
  cd "$ROOT/data/content/documents"; sha256sum *.json > "$B/documents.sha256" )
STAGE=auth; install -m 644 "$B/images.env" "$ROOT/images.env"; install -m 644 "$DEPLOY/compose.web-image.yaml" "$ROOT/compose.yaml"
install -m 644 "$DEPLOY/compose.session-image.yaml" "$G/compose.session.yaml"
new_gw config --quiet; new_site config --quiet; new_gw $UP auth 2>&1 | tail -1; echo "停写 $(( $(date +%s)-T )) 秒"
STAGE=site; new_site $UP blog 2>&1 | tail -1; new_site exec -T blog nginx -t 2>&1 | tail -1
curl -fsS http://127.0.0.1:8080/ | cmp - "$SITE/dist/index.html"
trap - ERR; cat "$ROOT/images.env"
( cd "$ROOT/data/content/documents"; sha256sum -c --quiet "$B/documents.sha256" && echo "文档逐篇一致 $(wc -l < "$B/documents.sha256")" ) || echo "!! 有文档与切换前不同，请核对"
docker ps --format '{{.Names}} {{.Image}} {{.Status}}' | grep asher; echo "原配置保存在 $B"
