# 在服务器上校验并展开一个已上传的发布包，不影响正在运行的站点。
# 用法（在自己的电脑）：ssh 服务器 "bash -s 发布目录名" < prepare.sh
set -Eeuo pipefail
ID=${1:?发布目录名}; [[ $ID =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "发布目录名无效"; exit 1; }
ROOT=${ASHER_ROOT:-/srv/asher-knowledge}; cd "$ROOT/backups/$ID"
sha256sum -c SHA256SUMS; cat revision
if tar -tvzf site.tar.gz | awk '{print substr($1,1,1), $NF}' | grep -E '^[lh] |^. /|\.\.(/|$)'; then echo "归档含链接或越界路径"; exit 1; fi
test ! -e "$ROOT/releases/$ID"; test ! -e "$ROOT/gateway/releases/$ID"
umask 022; mkdir "$ROOT/releases/$ID" "$ROOT/gateway/releases/$ID"
tar --no-same-owner -xzf site.tar.gz -C "$ROOT/releases/$ID"
install -m 0644 revision "$ROOT/releases/$ID/REVISION"
install -m 0755 auth-service "$ROOT/gateway/releases/$ID/auth-service"
chmod -R a+rX "$ROOT/releases/$ID/dist" "$ROOT/releases/$ID/deploy"
OLD=$(readlink -f "$ROOT/current")
for f in compose.prebuilt.yaml deploy/nginx.conf; do
  diff "$OLD/$f" "$ROOT/releases/$ID/$f" && echo "$f 与旧版相同" || echo "!! $f 有变化，切换前先审阅"
done
echo "架构 $(uname -m)，程序 $(file -b "$ROOT/gateway/releases/$ID/auth-service" | cut -c1-60)"
( cd "$ROOT/releases/$ID"; docker compose --env-file "$ROOT/runtime.env" -f compose.prebuilt.yaml config --quiet </dev/null ); echo "静态站点配置有效"
df -h "$ROOT" | tail -1
