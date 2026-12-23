# 停写、备份、切换到已准备好的发布包。任一步失败都会恢复旧版本。
# 用法（在自己的电脑）：ssh 服务器 "bash -s 发布目录名 旧版完整提交号" < switch.sh
set -Eeuo pipefail
ID=${1:?发布目录名}; EXPECT=${2:?旧版提交号}; ROOT=${ASHER_ROOT:-/srv/asher-knowledge}; B=$ROOT/backups/$ID
[[ $ID =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "发布目录名无效"; exit 1; }
test -d "$ROOT/releases/$ID/dist"; test -x "$ROOT/gateway/releases/$ID/auth-service"
exec 9>"$ROOT/.release.lock"; flock -n 9 || { echo "另一个发布正在进行"; exit 1; }
[ "$(cat "$ROOT/current/REVISION")" = "$EXPECT" ] || { echo "线上旧版本与预期不符"; exit 1; }
OLDSITE=$(readlink -f "$ROOT/current"); OLDBIN=$(readlink -f "$ROOT/gateway/auth-service")
echo "$OLDSITE" > "$B/previous-site"; echo "$OLDBIN" > "$B/previous-binary"; sha256sum "$OLDBIN" > "$B/previous-binary.sha256"
# compose.http.yaml 只在网关自己占用 80 端口时存在。
GATEWAY="-f compose.yaml"; [ ! -e "$ROOT/gateway/compose.http.yaml" ] || GATEWAY="$GATEWAY -f compose.http.yaml"
GATEWAY="$GATEWAY -f compose.session.yaml"
gw() ( cd "$ROOT/gateway"; docker compose --env-file runtime.env $GATEWAY "$@" </dev/null )
site() ( cd "$1"; shift; docker compose --env-file "$ROOT/runtime.env" -f compose.prebuilt.yaml "$@" </dev/null )
link() { ln -s "$2" "$1.new-$ID"; mv -Tf "$1.new-$ID" "$1"; }
UP="up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 70"
STAGE=none
rollback() {
  trap - ERR; set +e; echo "!! 失败于 $STAGE，恢复旧版本"
  rm -f "$ROOT/gateway/auth-service.new-$ID" "$ROOT/current.new-$ID"
  link "$ROOT/gateway/auth-service" "$OLDBIN"; link "$ROOT/current" "$OLDSITE"; gw $UP auth
  if [ "$STAGE" = site ] || [ "$STAGE" = verify ]; then site "$OLDSITE" $UP blog; fi
  docker ps --format '{{.Names}} {{.Status}}' | grep asher; exit 1
}
gw config --quiet
trap rollback ERR
STAGE=stop; T=$(date +%s); gw stop -t 20 auth 2>&1 | tail -1
[ "$(docker inspect -f '{{.State.Running}}' asher-knowledge-gateway-auth-1)" = false ]
STAGE=backup
( umask 077; tar -C "$ROOT" -czf "$B/content.tar.gz" data/content; tar -C "$ROOT" -dzf "$B/content.tar.gz"
  sha256sum "$B/content.tar.gz" > "$B/content.sha256"; cd "$ROOT/data/content/documents"; sha256sum *.json > "$B/documents.sha256" )
STAGE=auth; link "$ROOT/gateway/auth-service" "$ROOT/gateway/releases/$ID/auth-service"; gw $UP auth 2>&1 | tail -1
echo "停写 $(( $(date +%s)-T )) 秒"
STAGE=site; site "$ROOT/releases/$ID" $UP blog 2>&1 | tail -1; site "$ROOT/releases/$ID" exec -T blog nginx -t 2>&1 | tail -1
STAGE=verify; curl -fsS http://127.0.0.1:8080/ | cmp - "$ROOT/releases/$ID/dist/index.html"
link "$ROOT/current" "$ROOT/releases/$ID"
trap - ERR
readlink -f "$ROOT/current" "$ROOT/gateway/auth-service"; cat "$ROOT/current/REVISION"
# 恢复写入后，正常编辑也会造成差异；逐篇看清再判断。
( cd "$ROOT/data/content/documents"; sha256sum -c --quiet "$B/documents.sha256" && echo "文档逐篇一致 $(wc -l < "$B/documents.sha256")" ) || echo "!! 有文档与切换前不同，请核对"
docker ps --format '{{.Names}} {{.Status}}' | grep asher
