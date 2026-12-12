#!/usr/bin/env python3
"""Explicit, version-checked sync of selected Asher working copies (Python 3.9+, POSIX)."""
import argparse
import fcntl
import getpass
import hashlib
import http.client
import http.cookies
import json
import os
import re
import secrets
import ssl
import stat
import sys
import urllib.parse
import warnings
from dataclasses import dataclass

DOCUMENT = re.compile(r"[a-f0-9]{32}")
COOKIE = "__Host-asher_session"
TEXT = ("title", "description", "date", "category", "cover", "kind", "maturity", "series", "visibility")
FIELDS = TEXT + ("tags", "related")
MAX_FILE = 3 << 20


class SyncError(Exception):
    """Messages must never include server response bodies or credentials."""


def require(test, message):
    if not test:
        raise SyncError(message)


def origin_of(value):
    require(re.fullmatch(r"https://[A-Za-z0-9.\-\[\]:]+/?", value), "请指定无路径、无凭据的 HTTPS 站点。")
    try:
        parsed = urllib.parse.urlsplit(value)
        require(parsed.hostname and parsed.port != 0, "站点地址无效。")
        host = f"[{parsed.hostname}]" if ":" in parsed.hostname else parsed.hostname
        expected = host + (f":{parsed.port}" if parsed.port is not None else "")
        require(parsed.netloc.lower() == expected, "站点地址无效。")
    except ValueError:
        raise SyncError("站点地址无效。") from None
    return "https://" + parsed.netloc.lower()


class Client:
    """Use HTTPSConnection directly. Never redirect, use proxies or persist sessions."""

    def __init__(self, origin):
        self.origin = origin_of(origin)
        self.cookie = ""
        self.context = ssl.create_default_context()

    def call(self, method, path, payload=None):
        endpoint = r"/api/documents/[0-9a-f]{32}"
        allowed = {"POST": r"/auth/(login|logout)", "GET": rf"/auth/session|{endpoint}(/export)?", "PUT": endpoint}
        require(method in allowed and re.fullmatch(allowed[method], path), "拒绝非同步接口。")
        address = urllib.parse.urlsplit(self.origin)
        conn = http.client.HTTPSConnection(address.hostname, address.port, timeout=25, context=self.context)
        headers = {"Origin": self.origin, "Content-Type": "application/json"}
        if self.cookie:
            headers["Cookie"] = self.cookie
        try:
            body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            require(response.status == 200, f"服务器返回 HTTP {response.status}，未跟随重定向。请检查账号、权限及版本。")
            raw = response.read((32 << 20) + 1)
            require(len(raw) <= 32 << 20, "服务器响应过大。")
            if path.endswith("/export"):
                require(response.headers.get_content_type() == "text/markdown", "导出格式不匹配。")
                return raw
            result = json.loads(raw)
            require(isinstance(result, dict), "服务器响应格式不匹配。")
            if path == "/auth/session":
                return result
            require(result.get("ok") is True, "服务器拒绝操作。")
            if path == "/auth/login":
                cookies = http.cookies.SimpleCookie(response.getheader("Set-Cookie", ""))
                token = cookies.get(COOKIE)
                require(token and token["secure"] and not token["domain"] and token["path"] == "/"
                        and re.fullmatch(r"[A-Za-z0-9_-]+", token.value), "缺少有效的安全会话。")
                self.cookie = COOKIE + "=" + token.value
            return result.get("data")
        finally:
            conn.close()

    def login(self, username, password):
        self.call("POST", "/auth/login", {"username": username, "password": password, "remember": False})
        session = self.call("GET", "/auth/session")
        require(session.get("authenticated") is True and isinstance(session.get("user"), dict)
                and session["user"].get("role") in ("admin", "editor"),
                "同步工作稿需要管理员或编辑账号。")

    def logout(self):
        if self.cookie:
            try:
                self.call("POST", "/auth/logout", {})
            finally:
                self.cookie = ""


def digest(data):
    return hashlib.sha256(data).hexdigest() if data is not None else None


def read_file(directory, name, limit=MAX_FILE):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid(),
                "本地文件不是独立的自有普通文件。")
        data = stream.read(limit + 1)
        require(len(data) <= limit, "本地文件过大。")
        return data


def write_new(directory, name, data):
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    with os.fdopen(fd, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def replace(directory, name, data, previous, backup=False):
    if previous == data:
        return
    if previous is None:
        write_new(directory, name, data)
    else:
        token = secrets.token_hex(8)
        if backup:
            write_new(directory, f".{name}.{token}.bak", previous)
        temporary = f".{name}.{token}.part"
        write_new(directory, temporary, data)
        require(read_file(directory, name) == previous, "写入前本地文件发生变化，已中止。")
        os.replace(temporary, name, src_dir_fd=directory, dst_dir_fd=directory)
    os.fsync(directory)


def validate(doc, uid):
    require(isinstance(doc, dict) and doc.get("id") == uid and doc.get("status") in ("draft", "published")
            and type(doc.get("version")) is int and doc["version"] >= 1
            and all(isinstance(doc.get(key), str) for key in TEXT + ("source",))
            and all(isinstance(doc.get(key), list) and all(isinstance(v, str) for v in doc[key])
                    for key in ("tags", "related")), "工作稿不可用，或接口缺少完整字段。")


def snapshot(client, uid):
    require(DOCUMENT.fullmatch(uid), "文档 ID 无效。")
    path = "/api/documents/" + uid
    doc = client.call("GET", path)
    validate(doc, uid)
    data = client.call("GET", path + "/export")
    body = doc["source"].encode()
    header = data[:len(data)-len(body)]
    require(len(data) <= MAX_FILE and data.endswith(body) and header.startswith(b"---\n")
            and header.endswith(b"\n---\n\n"), "导出与工作稿不一致，请重试。")
    return doc, header, data


@dataclass(frozen=True)
class Plan:
    uid: str
    action: str
    version: int
    remote: str
    local: str
    baseline: str


def inspect(client, directory, uid):
    doc, header, remote = snapshot(client, uid)
    local = read_file(directory, uid + ".md")
    raw = read_file(directory, "." + uid + ".sync.json", 2048)
    version = doc["version"]
    if raw is None:
        require(local is None or local == remote, "存在未跟踪的同名文档，拒绝覆盖。")
        action = "下载" if local is None else "登记"
    else:
        try:
            base = json.loads(raw)
        except ValueError:
            raise SyncError("基线损坏，拒绝覆盖。") from None
        require(isinstance(base, dict) and base.get("origin") == client.origin and base.get("id") == uid
                and type(base.get("version")) is int and 0 < base["version"] <= version
                and isinstance(base.get("sha256"), str) and re.fullmatch("[0-9a-f]{64}", base["sha256"]),
                "基线无效、站点不匹配或远端版本回退。")
        changed = base["sha256"] != digest(remote) or version != base["version"]
        if local == remote:
            action = "登记" if changed else "一致"
        elif local is None or digest(local) == base["sha256"]:
            action = "下载"
        else:
            require(not changed, "工作稿和本地文件均已变化，请手动合并。")
            require(local.startswith(header), "只同步正文，不能修改 YAML 或分隔空行。")
            body = local[len(header):]
            require(0 < len(body) <= 2 << 20 and body.decode("utf-8").strip(), "拒绝上传空白正文或超过 2 MiB 的正文。")
            action = "上传"
    plan = Plan(uid, action, version, digest(remote), digest(local), digest(raw))
    return plan, doc, header, remote, local, raw


def apply_plan(client, directory, expected):
    uid = expected.uid
    plan, doc, header, remote, local, raw = inspect(client, directory, uid)
    require(plan == expected, "预览后发生变化，请重新预览。")
    if plan.action == "一致":
        return
    path = "/api/documents/" + uid
    if plan.action == "上传":
        payload = {key: doc[key] for key in FIELDS}
        payload.update(version=doc["version"], source=local[len(header):].decode("utf-8"))
        saved = client.call("PUT", path, payload)
        validate(saved, uid)
        require(saved["version"] == plan.version + 1 and saved["source"] == payload["source"]
                and saved["status"] == doc["status"]
                and all(saved[k] == doc[k] or (k == "description" and not doc[k]) for k in FIELDS),
                "提交后的工作稿未通过校验，请在线核对。")
        doc, _, remote = snapshot(client, uid)
        require(doc == saved, "提交后远端继续变化，请在线核对。")
    else:
        require(client.call("GET", path) == doc, "下载期间远端发生变化，请重新预览。")
    name = uid + ".md"
    require(read_file(directory, name) == local, "本地正文变化，未覆盖。")
    replace(directory, name, remote, local, backup=True)
    require(read_file(directory, name) == remote, "本地回读不一致。")
    state = dict(origin=client.origin, id=uid, version=doc["version"], sha256=digest(remote))
    replace(directory, "." + uid + ".sync.json", json.dumps(state).encode(), raw)


def sync(client, directory, ids, apply):
    plans = []
    for uid in ids:
        try:
            plan = inspect(client, directory, uid)[0]
            print(f"{uid}  v{plan.version}  {plan.action}")
            plans.append(plan)
        except SyncError as error:
            print(f"{uid}  冲突或不可用  {error}", file=sys.stderr)
    require(len(plans) == len(ids), "存在冲突，整批未执行。")
    changed = [plan for plan in plans if plan.action != "一致"]
    if not apply or not changed:
        print("未写入。确认预览后可加 --apply 执行。" if changed else "全部一致。")
        return
    require(input("按上方计划同步工作稿。输入 SYNC 确认：") == "SYNC", "已取消。")
    for plan in changed:
        apply_plan(client, directory, plan)
        print(plan.uid, "已核对并完成")


def main():
    parser = argparse.ArgumentParser(description="同步选定文档的 Markdown 工作稿，默认仅预览。")
    parser.add_argument("--origin", required=True)
    parser.add_argument("--directory", required=True, help="现有 0700 私人目录")
    parser.add_argument("--id", required=True, action="append", help="文档 ID，可重复指定")
    parser.add_argument("--apply", action="store_true", help="预览后交互确认写入")
    args = parser.parse_args()
    ids = list(dict.fromkeys(args.id))
    require(len(ids) <= 10 and all(DOCUMENT.fullmatch(uid) for uid in ids), "请指定 1–10 个 32 位小写十六进制文档 ID。")
    client = Client(args.origin)
    require(sys.stdin.isatty(), "请在交互式终端中执行。")
    directory = os.open(os.path.abspath(args.directory), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(directory)
        require(info.st_uid == os.getuid() and not info.st_mode & 0o077, "请使用仅当前用户可访问的独立目录（0700）。")
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print("站点", client.origin, "本地目录", os.path.realpath(args.directory))
        # Never fall back to an echoed password if the controlling TTY is lost.
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            client.login(input("账号：").strip(), getpass.getpass("密码："))
        sync(client, directory, ids, args.apply)
    finally:
        os.close(directory)
        client.logout()


if __name__ == "__main__":
    try:
        main()
    except SyncError as error:
        sys.exit(str(error))
    except (KeyboardInterrupt, EOFError, getpass.GetPassWarning):
        sys.exit("操作已中断，请重新预览。")
    except (OSError, ValueError, http.client.HTTPException, http.cookies.CookieError):
        sys.exit("文件、HTTPS 连接或响应校验失败。请检查环境并重新预览，已完成的写入不会回滚。")
