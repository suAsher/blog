#!/usr/bin/env python3
"""Version-checked Asher Markdown sync, POSIX/Python 3.9+, standard library only."""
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
import time
import urllib.parse
import warnings
from dataclasses import dataclass

DOCUMENT = re.compile(r"[a-f0-9]{32}")
COOKIE = "__Host-asher_session"
TEXT = ("title", "description", "date", "category", "cover", "kind", "maturity", "series", "visibility")
FIELDS = TEXT + ("tags", "related")
MAX_FILE = 3 << 20
STATUS = ".asher-status.json"
STATE = re.compile(r"\.([0-9a-f]{32})\.sync\.json")
PENDING = re.compile(r"\.asher-new-[0-9a-f]{64}\.json")


class SyncError(Exception):
    """Messages must never include server response bodies or credentials."""


class Disconnected(SyncError):
    """Transient server or connection error; a write may already have arrived."""


class Expired(SyncError):
    """Never retain a password to renew a session automatically."""


class StopSync(SyncError):
    """Permission or trust changed. Do not keep polling."""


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
        catalog = r"/api/documents\?status=all&limit=500&offset=[0-9]{1,5}"
        allowed = {"POST": r"/auth/(login|logout)|/api/import", "GET": rf"/auth/session|{endpoint}(/export)?|{catalog}", "PUT": endpoint}
        require(method in allowed and re.fullmatch(allowed[method], path), "拒绝非同步接口。")
        address = urllib.parse.urlsplit(self.origin)
        conn = http.client.HTTPSConnection(address.hostname, address.port, timeout=25, context=self.context)
        headers = {"Origin": self.origin, "Content-Type": "application/json"}
        if self.cookie:
            headers["Cookie"] = self.cookie
        try:
            if path == "/api/import":
                headers["Content-Type"], body = import_request(*payload)
            else:
                body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            if response.status == 401 and path.startswith("/api/"):
                self.cookie = ""
                raise Expired("会话已过期，写入已暂停。")
            if response.status == 429 or response.status in (500, 502, 503, 504):
                raise Disconnected(f"服务暂时不可用（HTTP {response.status}）。")
            if response.status == 403:
                raise StopSync("当前会话没有同步权限，请确认站点和账号。")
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
        except ssl.SSLCertVerificationError:
            raise StopSync("HTTPS 证书校验失败，已停止，请检查证书与站点地址。") from None
        except (OSError, http.client.HTTPException):
            raise Disconnected("HTTPS 连接中断，本地文件及重试记录已保留。") from None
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


def import_request(name, data, request_id):
    """One create-only upload with a stable receipt. Never send a directory or an attachment."""
    require(valid_name(name) and DOCUMENT.fullmatch(request_id), "新稿文件名或请求标识无效。")
    boundary = secrets.token_hex(24)
    decisions = dict(requestId=request_id, paths=[dict(path=name, action="create")])
    parts = [('name="paths"', json.dumps([name]).encode()),
             ('name="decisions"', json.dumps(decisions).encode()),
             ('name="files"; filename="note.md"', data)]
    body = b"".join(f"--{boundary}\r\nContent-Disposition: form-data; {field}\r\n\r\n".encode()
                    + value + b"\r\n" for field, value in parts)
    return "multipart/form-data; boundary=" + boundary, body + f"--{boundary}--\r\n".encode()


def valid_name(name):
    return (isinstance(name, str) and name.isprintable() and len(name.encode()) <= 210
            and not name.startswith(".") and not any(c in name for c in "/\\:")
            and name.lower().endswith(".md") and name[:-3].strip()
            and not DOCUMENT.fullmatch(name[:-3].lower()))


def metadata(raw, origin):
    try:
        state = json.loads(raw)
    except (TypeError, ValueError):
        raise SyncError("本地同步记录损坏，已停止。") from None
    require(isinstance(state, dict) and state.get("origin") == origin, "本目录属于其他站点，已停止。")
    return state


def baseline(directory, uid, origin):
    require(DOCUMENT.fullmatch(uid), "文档 ID 无效。")
    raw = read_file(directory, "." + uid + ".sync.json", 2048)
    base = metadata(raw, origin) if raw is not None else {}
    if raw is not None:
        require(base.get("id") == uid and type(base.get("version")) is int and base["version"] > 0
                and isinstance(base.get("sha256"), str) and re.fullmatch("[0-9a-f]{64}", base["sha256"])
                and ("name" not in base or valid_name(base["name"])), "基线无效，拒绝覆盖。")
    return raw, base, base.get("name", uid + ".md")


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
    name: str


def inspect(client, directory, uid):
    raw, base, name = baseline(directory, uid, client.origin)
    doc, header, remote = snapshot(client, uid)
    local = read_file(directory, name)
    version = doc["version"]
    if raw is None:
        require(local is None or local == remote, "存在未跟踪的同名文档，拒绝覆盖。")
        action = "下载" if local is None else "登记"
    else:
        require(base["version"] <= version, "远端版本回退，拒绝覆盖。")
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
    plan = Plan(uid, action, version, digest(remote), digest(local), digest(raw), name)
    return plan, doc, header, remote, local, raw


def apply_plan(client, directory, expected):
    uid = expected.uid
    plan, doc, header, remote, local, raw = inspect(client, directory, uid)
    # A first download can be previewed from the directory's version, without fetching
    # every article's full HTML twice. Revalidate its identity and absence locally.
    if expected.remote is None and expected.action == "下载":
        require(plan.action == "下载" and plan.name == expected.name and plan.version == expected.version
                and raw is None and local is None, "首次下载前本地或远端发生变化。")
    else:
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
                # An automatic summary follows the new body. The version check above still
                # rejects any other concurrent edit.
                and all(saved[k] == doc[k] or k == "description" for k in FIELDS),
                "提交后的工作稿未通过校验，请在线核对。")
        doc, _, remote = snapshot(client, uid)
        require(doc == saved, "提交后远端继续变化，请在线核对。")
    else:
        require(client.call("GET", path) == doc, "下载期间远端发生变化，请重新预览。")
    save_copy(client, directory, uid, plan.name, remote, doc["version"], local, raw)


def save_copy(client, directory, uid, name, remote, version, local, raw):
    require(read_file(directory, name) == local, "本地正文变化，未覆盖。")
    replace(directory, name, remote, local, backup=True)
    require(read_file(directory, name) == remote, "本地回读不一致。")
    state = dict(origin=client.origin, id=uid, version=version, sha256=digest(remote))
    if name != uid + ".md":
        state["name"] = name
    replace(directory, "." + uid + ".sync.json", json.dumps(state).encode(), raw)


def sync(client, directory, ids, apply):
    plans = []
    for uid in ids:
        try:
            plan = inspect(client, directory, uid)[0]
            print(f"{uid}  v{plan.version}  {plan.action}")
            plans.append(plan)
        except (StopSync, Expired, Disconnected):
            raise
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


def catalog(client):
    """Read metadata, not bodies. A changing or incomplete list cannot imply deletion."""
    result = {}
    for offset in range(0, 10000, 500):
        page = client.call("GET", f"/api/documents?status=all&limit=500&offset={offset}")
        require(isinstance(page, dict) and isinstance(page.get("documents"), list)
                and type(page.get("total")) is int, "目录响应无效，请重试。")
        for item in page["documents"]:
            require(isinstance(item, dict) and isinstance(item.get("id"), str)
                    and DOCUMENT.fullmatch(item["id"]) and item["id"] not in result
                    and isinstance(item.get("title"), str) and type(item.get("version")) is int
                    and item["version"] > 0 and item.get("status") in ("draft", "published"),
                    "文档清单在读取期间发生变化或格式无效，请重试。")
            result[item["id"]] = item
        if len(result) == page["total"]:
            return result
        require(len(page["documents"]) == 500, "目录在读取期间变化，请重试。")
    raise SyncError("文档清单超过一万篇，请使用 --id 指定文章。")


def choose(client, pick):
    items = list(catalog(client).values())
    if not items:
        print("空间内还没有工作稿。")
        return []
    if pick:
        needle = input("按标题筛选，直接回车显示全部：").strip().casefold()
        items = [doc for doc in items if needle in doc["title"].casefold()]
    for i, doc in enumerate(items, 1):
        label = "草稿" if doc["status"] == "draft" else "已发布"
        title = "".join(c if c.isprintable() else " " for c in doc["title"])
        print(f"{i:>4}  {label}  v{doc['version']}  {doc['id']}  {title}")
    if not pick or not items:
        return []
    answer = input("输入序号，多个用逗号分隔。回车跳过：").strip()
    if not answer:
        return []
    numbers = re.split(r"[,，\s]+", answer)
    require(all(x.isdecimal() and 1 <= int(x) <= len(items) for x in numbers), "请选择清单内的序号。")
    return list(dict.fromkeys(items[int(x) - 1]["id"] for x in numbers))


def pending_path(name):
    return ".asher-new-" + digest(name.encode()) + ".json"


def pending_record(directory, origin, name):
    raw = read_file(directory, pending_path(name), 2048)
    if raw is None:
        return None, {}
    value = metadata(raw, origin)
    require(value.get("name") == name and isinstance(value.get("requestId"), str)
            and DOCUMENT.fullmatch(value["requestId"]) and isinstance(value.get("sha256"), str)
            and re.fullmatch("[a-f0-9]{64}", value["sha256"])
            and ("id" not in value or isinstance(value["id"], str) and DOCUMENT.fullmatch(value["id"])),
            "新稿恢复记录异常，已停止。")
    return raw, value


def new_plan(directory, origin, name):
    require(valid_name(name), "请使用不含特殊字符的短文件名，32 位 ID 文件名留给已选文档。")
    raw, pending = pending_record(directory, origin, name)
    data = read_file(directory, name, MAX_FILE if "id" in pending else 2 << 20)
    require(data is not None, "新稿已移动或删除，不做远端操作。")
    checksum = digest(data)
    if pending.get("rejected"):
        require(checksum != pending["sha256"], "服务器拒绝此 Markdown，请调整正文后重试。")
        pending = {}
    if not pending or checksum == pending["sha256"]:
        body = data.decode("utf-8")
        require(body.strip() and "\0" not in body and "\r" not in body and not body.startswith("\ufeff"),
                "新稿需为非空 UTF-8 正文，使用 LF 换行，不含 BOM。")
        require(not body.startswith("---\n"), "未登记的文件含 YAML，请用网页导入或恢复原文件名。")
    else:
        require("id" in pending, "创建结果待核对且原文已改，请先核对网站，再恢复原稿重试。")
    return Plan("", "恢复新稿" if pending else "新建私有草稿", 0, None, checksum, digest(raw), name)


def create_draft(client, directory, expected):
    """Persist a nonce before sending. Reuse the server's import receipt after lost responses."""
    name = expected.name
    require(new_plan(directory, client.origin, name) == expected, "新稿在预览后已改变。")
    raw, pending = pending_record(directory, client.origin, name)
    data = read_file(directory, name, MAX_FILE if "id" in pending else 2 << 20)
    require(digest(data) == expected.local and digest(raw) == expected.baseline, "新稿或恢复记录改变。")
    journal = pending_path(name)
    if not pending or pending.get("rejected"):
        pending = dict(origin=client.origin, name=name, sha256=expected.local, requestId=secrets.token_hex(16))
        # Keep the exact bytes needed to replay the same receipt, even if the editor saves again.
        write_new(directory, "." + name + "." + pending["requestId"] + ".bak", data)
        new_raw = json.dumps(pending).encode()
        replace(directory, journal, new_raw, raw)
        raw = new_raw
    if "id" not in pending:
        require(read_file(directory, name) == data, "新稿正在修改，已暂停。")
        report = client.call("POST", "/api/import", (name, data, pending["requestId"]))
        require(isinstance(report, dict) and report.get("id") == pending["requestId"]
                and isinstance(report.get("outcomes"), list) and len(report["outcomes"]) == 1,
                "创建结果不确定，已保存重试标识。")
        item = report["outcomes"][0]
        require(isinstance(item, dict) and item.get("path") == name, "新稿回执路径不一致。")
        if item.get("status") == "invalid":
            # The server explicitly confirmed that nothing was created. Wait for a real edit.
            pending["rejected"] = True
            replace(directory, journal, json.dumps(pending).encode(), raw)
            raise SyncError("服务器拒绝此 Markdown，请调整正文或改用网页导入。")
        require(item.get("status") == "create" and isinstance(item.get("id"), str)
                and DOCUMENT.fullmatch(item["id"]), "服务器未确认新建，已保留恢复记录。")
        pending["id"] = item["id"]
        new_raw = json.dumps(pending).encode()
        replace(directory, journal, new_raw, raw)
        raw = new_raw
    uid = pending["id"]
    doc, _, remote = snapshot(client, uid)
    require(doc["status"] == "draft" and not doc["visibility"] and
            digest(doc["source"].encode()) == pending["sha256"], "远端新稿内容已变化，请在线核对。")
    require(data == remote or digest(data) == pending["sha256"], "本地新稿已改变，请先核对网页中的工作稿。")
    state, _, tracked = baseline(directory, uid, client.origin)
    require(state is None or tracked == name, "此工作稿已关联其他文件。")
    require(read_file(directory, name) == data and read_file(directory, journal) == raw, "新稿正在修改，已暂停。")
    replace(directory, name, remote, data)  # Original was backed up before the first POST.
    save_copy(client, directory, uid, name, remote, doc["version"], remote, state)
    os.unlink(journal, dir_fd=directory)
    os.fsync(directory)
    return uid


def scan(client, directory, selected=(), include_all=False):
    """Only top-level .md files in this explicitly selected directory are in scope."""
    names = sorted(os.listdir(directory))
    info = os.fstat(directory)
    if info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink == 0:
        raise StopSync("目录权限已经变化或目录已删除，请检查后重新启动。")
    tracked, pending, pending_ids = {}, set(), set()
    uncertain = False
    for filename in names:
        match = STATE.fullmatch(filename)
        if match:
            uid = match[1]
            _, base, name = baseline(directory, uid, client.origin)
            require(base and name not in tracked, "跟踪记录重复或正在修改。")
            tracked[name] = (uid, base)
        elif PENDING.fullmatch(filename):
            note = metadata(read_file(directory, filename, 2048), client.origin)
            name = note.get("name")
            require(valid_name(name) and filename == pending_path(name), "新稿恢复文件名异常。")
            pending.add(name)
            _, receipt = pending_record(directory, client.origin, name)
            if "id" in receipt:
                pending_ids.add(receipt["id"])
            elif not receipt.get("rejected"):
                uncertain = True
    docs = catalog(client)
    ids = set(selected) | {uid for uid, _ in tracked.values()}
    # First recover uncertain creates, otherwise an --all pass could download a second copy.
    if include_all and not uncertain:
        ids.update(docs)
    ids -= pending_ids
    changes, issues = [], []
    by_id = {uid: (name, base) for name, (uid, base) in tracked.items()}
    for uid in sorted(ids):
        name, base = by_id.get(uid, (uid + ".md", None))
        if name in pending:
            continue
        try:
            require(uid in docs, "远端已删除、在垃圾箱中或不可见，保留本地文件。")
            if base:
                local = read_file(directory, name)
                require(local is not None, "本地文件缺失，不传播删除。可用 --id 手动恢复。")
                if base["version"] == docs[uid]["version"] and base["sha256"] == digest(local):
                    continue
            elif read_file(directory, name) is None:
                changes.append(Plan(uid, "下载", docs[uid]["version"], None, None, None, name))
                continue
            plan = inspect(client, directory, uid)[0]
            if plan.action != "一致":
                changes.append(plan)
        except (Expired, Disconnected, StopSync):
            raise
        except (SyncError, OSError, UnicodeError) as exc:
            issues.append((name, str(exc) if isinstance(exc, SyncError) else "无法安全读取文件或正文编码错误。"))
    candidates = {name for name in names if not name.startswith(".") and name.lower().endswith(".md")}
    candidates -= set(tracked) | {uid + ".md" for uid in ids}
    for name in sorted(candidates | pending):
        try:
            changes.append(new_plan(directory, client.origin, name))
        except (SyncError, OSError, UnicodeError) as exc:
            issues.append((name, str(exc) if isinstance(exc, SyncError) else "仅支持自有普通 UTF-8 文件。"))
    return changes, issues, len(set(docs) - ids)


def show_plan(changes, issues, available):
    for plan in changes:
        print(f"  {plan.action}  {plan.name!r}" + (f"  v{plan.version}" if plan.uid else ""))
    for name, message in issues:
        print(f"  暂停  {name!r}  {message}")
    print(f"{len(changes)} 项待处理，{len(issues)} 项暂停，{available} 篇站内文档未选择。", flush=True)


def run_changes(client, directory, plans):
    for plan in plans:
        if plan.uid:
            apply_plan(client, directory, plan)
            uid = plan.uid
        else:
            uid = create_draft(client, directory, plan)
        print(f"  已核对  {plan.name!r}  {uid}", flush=True)


def mark(client, directory, phase, changes, issues):
    raw = read_file(directory, STATUS, 2048)
    if raw is not None:
        metadata(raw, client.origin)
    state = dict(origin=client.origin, checked=time.strftime("%Y-%m-%d %H:%M:%S %z"),
                 phase=phase, changes=changes, issues=issues)
    replace(directory, STATUS, json.dumps(state).encode(), raw)


def sign_in(client):
    # No passwords in argv, environment, status files or retry state.
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        client.login(input("账号：").strip(), getpass.getpass("密码："))


def watch(client, directory, ids, include_all, interval, automatic, preview):
    previous = set(preview[0])
    last = preview
    delay = interval
    if automatic:
        print("将自动同步所选工作稿，并将目录顶层现有和未来的无 YAML .md 新建为私有草稿。")
        if include_all:
            print("已选整个空间，后续新增站内工作稿也会下载。")
        require(input("仅本次运行有效。输入 AUTO 开启自动同步：") == "AUTO", "未开启，未写入。")
        mark(client, directory, "等待复核", len(previous), len(preview[1]))
    print(f"{'自动同步' if automatic else '只读监测'}，每 {interval} 秒复查。按 Ctrl+C 停止。", flush=True)
    try:
        while True:
            time.sleep(delay)
            try:
                current = scan(client, directory, ids, include_all)
                plans, issues, _ = current
                if current != last:
                    print(time.strftime("%H:%M:%S"))
                    show_plan(*current)
                    last = current
                # Require two identical scans, plus a final recheck immediately before writing.
                ready = [plan for plan in plans if plan in previous][:20] if automatic else []
                previous = set(plans)
                if automatic:
                    run_changes(client, directory, ready)
                    mark(client, directory, "自动同步", len(plans) - len(ready), len(issues))
                delay = interval
            except StopSync:
                raise
            except Expired:
                previous.clear()
                print("会话过期，自动操作暂停。请重新登录或按 Ctrl+C 退出。", flush=True)
                if automatic:
                    mark(client, directory, "等待登录", None, None)
                sign_in(client)
                if automatic:
                    require(input("重新检查后恢复自动同步，输入 AUTO 确认：") == "AUTO", "已停止。")
            except Disconnected as exc:
                previous.clear()
                delay = min(300, max(60, delay * 2))
                print(f"{exc} {delay} 秒后重新检查。", flush=True)
                if automatic:
                    mark(client, directory, "等待网络", None, None)
            except SyncError as exc:
                # A conflict immediately before writing must never be retried from a stale plan.
                previous.clear()
                print("已暂停本轮，下一轮重新检查。", exc, flush=True)
                if automatic:
                    mark(client, directory, "需要核对", None, None)
    finally:
        if automatic:
            mark(client, directory, "已停止", None, None)


def local_status(directory):
    try:
        fcntl.flock(directory, fcntl.LOCK_SH | fcntl.LOCK_NB)
        print("目录当前未被同步进程锁定。")
    except BlockingIOError:
        print("目录正在使用中。")
    entries = os.listdir(directory)
    print("跟踪文档", sum(bool(STATE.fullmatch(n)) for n in entries),
          "待核对的新稿", sum(bool(PENDING.fullmatch(n)) for n in entries))
    raw = read_file(directory, STATUS, 2048)
    if raw is not None:
        state = json.loads(raw)
        require(isinstance(state, dict), "状态文件无效。")
        print("最近写入状态", repr(state.get("phase")), repr(state.get("checked")),
              "待处理", repr(state.get("changes")), "暂停", repr(state.get("issues")))


def setup(args):
    args.directory = args.directory or input("独立私人目录 [~/AsherNotes]：").strip() or "~/AsherNotes"
    args.directory = os.path.expanduser(args.directory)
    print("仅处理该目录顶层的 .md 工作稿。不要将共享资料或其他私人文件放入此目录。")
    print("目录", os.path.realpath(args.directory))
    choice = input("1 单次预览，2 确认后同步一次，3 只读监测，4 自动同步，5 查看本地状态 [1]：").strip() or "1"
    require(choice in ("1", "2", "3", "4", "5"), "无效的选择。")
    args.status = choice == "5"
    if args.status:
        return
    args.origin = args.origin or input("站点 HTTPS 地址：").strip()
    args.folder = True
    args.apply, args.watch, args.auto = choice == "2", choice == "3", choice == "4"
    if not os.path.exists(args.directory):
        require(input("目录不存在。输入 YES 新建私人目录：") == "YES", "未创建。")
        os.mkdir(args.directory, 0o700)
    selected = input("选择站内文档：1 按标题挑选，2 仅跟踪已有记录，3 全部（含后续新增）[1]：").strip() or "1"
    require(selected in ("1", "2", "3"), "无效的选择。")
    args.pick, args.all = selected == "1", selected == "3"


def main():
    parser = argparse.ArgumentParser(description="双向同步 Markdown 工作稿。仅在终端显式确认后写入。")
    parser.add_argument("--origin", default=os.getenv("ASHER_ORIGIN"), help="HTTPS 站点地址")
    parser.add_argument("--directory", default=os.getenv("ASHER_NOTES_DIR"), help="独立的 0700 私人目录")
    parser.add_argument("--id", action="append", default=[], help="文档 ID，可重复指定")
    parser.add_argument("--setup", action="store_true", help="交互式引导，支持新建私人目录")
    parser.add_argument("--folder", action="store_true", help="检查当前目录中的已跟踪文件和新稿")
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--list", action="store_true", help="仅显示远端文档 ID 和标题")
    scope.add_argument("--pick", action="store_true", help="交互筛选并选择远端文档")
    scope.add_argument("--all", action="store_true", help="目录模式同时包含全部站内工作稿及后续新增")
    scope.add_argument("--status", action="store_true", help="离线查看本机状态，无需账号")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="预览后输入 SYNC 执行一次")
    mode.add_argument("--watch", action="store_true", help="持续只读监测目录与网站")
    mode.add_argument("--auto", action="store_true", help="输入 AUTO 后持续双向同步目录与站内工作稿")
    parser.add_argument("--interval", type=int, default=30, help="轮询间隔秒数，10–300，默认 30")
    args = parser.parse_args()
    require(10 <= args.interval <= 300, "间隔需要在 10–300 秒之间。")
    if args.setup or len(sys.argv) == 1:
        setup(args)
    folder = args.folder or args.watch or args.auto or args.all
    ids = list(dict.fromkeys(args.id))
    require(len(ids) <= 10 and all(DOCUMENT.fullmatch(uid) for uid in ids), "请指定最多 10 个 32 位文档 ID。")
    require(args.list or args.status or ids or args.pick or folder, "请指定 --id、--pick 或 --folder。")
    directory = None
    client = None
    try:
        if not args.list:
            require(args.directory, "请指定 --directory 或 ASHER_NOTES_DIR。")
            path = os.path.abspath(os.path.expanduser(args.directory))
            directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            info = os.fstat(directory)
            require(info.st_uid == os.getuid() and not info.st_mode & 0o077,
                    "请使用仅当前用户可访问的独立目录（0700）。")
            print("本地目录", os.path.realpath(path))
            if args.status:
                local_status(directory)
                return
            fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(args.origin, "请指定 --origin 或 ASHER_ORIGIN。")
        client = Client(args.origin)
        require(sys.stdin.isatty(), "请在交互式终端中执行。")
        print("站点", client.origin)
        if directory is not None:
            raw = read_file(directory, STATUS, 2048)
            if raw is not None:
                metadata(raw, client.origin)
        sign_in(client)
        if args.list:
            choose(client, False)
            return
        if args.pick:
            ids = list(dict.fromkeys(ids + choose(client, True)))
        if not folder:
            require(0 < len(ids) <= 10, "手动模式请选择 1–10 篇文档。")
            sync(client, directory, ids, args.apply)
            return
        print("目录模式 · 本地新增和已经关联的 Markdown 工作稿，附件与子目录除外。")
        if args.all:
            print("远端范围 · 所有草稿及已发布文章的工作稿，包含后续新增。")
        preview = scan(client, directory, ids, args.all)
        show_plan(*preview)
        if args.watch or args.auto:
            watch(client, directory, ids, args.all, args.interval, args.auto, preview)
        elif args.apply and preview[0]:
            require(not preview[1], "存在冲突，本批未执行。请先解决冲突或用 --id 单独处理。")
            require(input("输入 SYNC 确认本次同步：") == "SYNC", "已取消。")
            mark(client, directory, "单次同步", len(preview[0]), 0)
            run_changes(client, directory, preview[0])
            mark(client, directory, "本次完成", 0, 0)
        else:
            print("未写入。")
    except BlockingIOError:
        raise SyncError("目录正在同步中，请先停止另一个进程。") from None
    finally:
        if directory is not None:
            os.close(directory)
        if client is not None:
            try:
                client.logout()
            except (SyncError, OSError, ValueError, http.client.HTTPException, http.cookies.CookieError):
                print("未能确认服务端注销。本机没有保存会话，服务端会话将按期限失效。", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except SyncError as error:
        sys.exit(str(error))
    except (KeyboardInterrupt, EOFError, getpass.GetPassWarning):
        sys.exit("操作已中断。下次运行会重新检查双端状态。")
    except (OSError, ValueError, http.client.HTTPException, http.cookies.CookieError):
        sys.exit("文件、HTTPS 连接或响应校验失败。请检查环境并重新预览，已完成的写入不会回滚。")
