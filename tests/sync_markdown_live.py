"""Called only by tests/sync-markdown-live.mjs, with one ephemeral Go fixture on stdin."""
import importlib.util
import json
import os
from pathlib import Path
import re
import ssl
import sys
import tempfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("syncer", Path(__file__).resolve().parents[1] / "scripts/sync-markdown.py")
syncer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(syncer)


def exercise(client, directory, root):
    note = root / "实验记录.md"
    note.write_text("# 同步测试\n\n第一版。\n")
    preview = syncer.scan(client, directory)
    assert not preview[1] and len(preview[0]) == 1 and preview[0][0].action == "新建私有草稿"
    assert not syncer.catalog(client)
    # Simulate the connection failing after the server committed a create.
    request = client.call
    def lost(method, path, payload=None):
        response = request(method, path, payload)
        if path == "/api/import":
            raise syncer.Disconnected("simulated network interruption")
        return response
    try:
        with patch.object(client, "call", side_effect=lost):
            syncer.run_changes(client, directory, preview[0])
    except syncer.Disconnected:
        pass
    else:
        raise AssertionError("Expected an interrupted response")
    assert len(syncer.catalog(client)) == 1
    retry = syncer.scan(client, directory, include_all=True)
    assert len(retry[0]) == 1 and retry[0][0].action == "恢复新稿"
    syncer.run_changes(client, directory, retry[0])
    catalog = syncer.catalog(client)
    assert len(catalog) == 1 and note.read_bytes().startswith(b"---\n")
    uid = next(iter(catalog))
    assert catalog[uid]["title"] == "同步测试" and catalog[uid]["status"] == "draft"
    with patch("builtins.input", side_effect=["同步", "1"]):
        assert syncer.choose(client, True) == [uid]
    assert not syncer.scan(client, directory)[0]
    assert syncer.inspect(client, directory, uid)[0].action == "一致"
    # Local changes, two-observation automatic loop, and remote changes.
    note.write_bytes(note.read_bytes() + "第二版。\n".encode())
    local = syncer.scan(client, directory)
    assert local[0][0].action == "上传"
    try:
        with patch("builtins.input", return_value="AUTO"), patch.object(syncer.time, "sleep", side_effect=[None, KeyboardInterrupt]):
            syncer.watch(client, directory, [], False, 30, True, local)
    except KeyboardInterrupt:
        pass
    detail = client.call("GET", "/api/documents/" + uid)
    assert detail["source"].endswith("第二版。\n")
    def update(doc):
        fields = {k: doc[k] for k in syncer.FIELDS}
        return client.call("PUT", "/api/documents/" + uid,
                           dict(fields, version=doc["version"], source=doc["source"] + "站内修改。\n"))
    detail = update(detail)
    downloads = syncer.scan(client, directory)
    assert len(downloads[0]) == 1 and downloads[0][0].action == "下载"
    syncer.run_changes(client, directory, downloads[0])
    assert note.read_text().endswith("站内修改。\n")
    old = note.read_bytes()
    note.write_bytes(old + b"local")
    detail = update(detail)
    conflicts = syncer.scan(client, directory)
    assert conflicts[1] and not conflicts[0] and note.read_bytes() == old + b"local"
    note.unlink()
    assert syncer.scan(client, directory)[1]
    assert client.call("GET", "/api/documents/" + uid)["version"] == detail["version"]
    with tempfile.TemporaryDirectory() as other:
        fd = os.open(other, os.O_RDONLY | os.O_DIRECTORY)
        try:
            assert syncer.scan(client, fd) == ([], [], 1)
            selected = syncer.scan(client, fd, include_all=True)
            syncer.run_changes(client, fd, selected[0])
            assert (Path(other)/(uid + ".md")).read_text().endswith(detail["source"])
        finally:
            os.close(fd)
    client.logout()
    try:
        syncer.catalog(client)
    except syncer.Expired:
        pass
    else:
        raise AssertionError("Missing session should interrupt synchronization")


def main():
    fixture = json.load(sys.stdin)
    assert re.fullmatch(r"https://127\.0\.0\.1:\d+", fixture["origin"])
    client = syncer.Client(fixture["origin"])
    client.context = ssl.create_default_context(cadata=fixture["pem"])
    client.login(fixture["username"], fixture["password"])
    with tempfile.TemporaryDirectory() as folder:
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            exercise(client, fd, Path(folder))
        finally:
            os.close(fd)
            client.logout()
    print("PASS: local HTTPS + real Go draft creation, receipt recovery, selection, automatic push, pull, conflict, deletion guard, expiry.")


if __name__ == "__main__":
    main()
