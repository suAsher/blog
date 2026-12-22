"""Offline checks for the opt-in Markdown sync tool."""
import contextlib
import importlib.util
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("syncer", ROOT / "scripts" / "sync-markdown.py")
syncer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(syncer)
ID = "a" * 32
ORIGIN = "https://notes.example"


class FakeServer:
    origin = ORIGIN

    def __init__(self):
        self.doc = dict(id=ID, title="标题", description="摘要", source="正文", status="published", version=3,
                        date="2026-12-12", tags=["实验"], category="学习", cover="", kind="note", maturity="growing",
                        visibility="public", series="性能", related=["b" * 32])
        self.writes = []

    def call(self, method, path, payload=None):
        if path.startswith("/api/documents?"):
            assert method == "GET"
            docs = [] if self.doc["status"] == "trash" else [self.doc.copy()]
            return {"documents": docs, "total": len(docs)}
        if path.endswith("/export"):
            assert method == "GET"
            return ("---\ntitle: 标题\n---\n\n" + self.doc["source"]).encode()
        assert path == "/api/documents/" + ID
        if method == "PUT":
            self.writes.append(dict(payload))
            if payload["version"] != self.doc["version"]:
                raise syncer.SyncError("HTTP 409")
            self.doc.update(payload)
            self.doc["version"] += 1
        else:
            assert method == "GET"
        return self.doc.copy()


class SyncTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.file = self.root / (ID + ".md")
        self.state = self.root / ("." + ID + ".sync.json")
        self.fd = os.open(temp.name, os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, self.fd)
        self.server = FakeServer()

    def run_sync(self, apply=True, answer="SYNC"):
        with patch("builtins.input", return_value=answer), contextlib.redirect_stdout(io.StringIO()):
            syncer.sync(self.server, self.fd, [ID], apply)

    def test_upload_accepts_a_refreshed_automatic_summary(self):
        self.run_sync()
        call = self.server.call

        def refresh(method, path, payload=None):
            if method == "PUT":
                payload = dict(payload, description="新正文")
            return call(method, path, payload)

        self.file.write_bytes(self.file.read_bytes().replace("正文".encode(), "新正文".encode()))
        with patch.object(self.server, "call", side_effect=refresh):
            self.run_sync()
        self.assertEqual(self.server.doc["description"], "新正文")
        self.assertEqual(self.inspect().action, "一致")

    def inspect(self):
        return syncer.inspect(self.server, self.fd, ID)[0]

    def test_folder_scope_selection_and_last_second_remote_change(self):
        (self.root / "nested").mkdir()
        for name in ("nested/ignore.md", ".ignore.md", "picture.jpg", "新稿.md"):
            (self.root / name).write_text("内容")
        changes, issues, available = syncer.scan(self.server, self.fd)
        self.assertEqual(([x.name for x in changes], issues, available), (["新稿.md"], [], 1))
        with patch("builtins.input", side_effect=["标题", "1"]), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(syncer.choose(self.server, True), [ID])
        plan = syncer.scan(self.server, self.fd, include_all=True)[0][0]
        self.assertEqual(plan.action, "下载")
        self.server.doc["version"] += 1
        with self.assertRaises(syncer.SyncError):
            syncer.apply_plan(self.server, self.fd, plan)
        self.assertFalse(self.file.exists())

    def test_folder_does_not_propagate_deletions(self):
        self.run_sync()
        original = self.file.read_bytes()
        self.server.doc["status"] = "trash"
        self.assertEqual(tuple(map(len, syncer.scan(self.server, self.fd)[:2])), (0, 1))
        self.assertEqual(self.file.read_bytes(), original)
        self.server.doc["status"] = "draft"
        self.file.unlink()
        self.assertEqual(tuple(map(len, syncer.scan(self.server, self.fd)[:2])), (0, 1))
        self.assertFalse(self.server.writes)

    def test_rejects_invalid_and_changed_new_files(self):
        name = "report.md"
        path = self.root / name
        for data in (b"", b"\xff", b"\xef\xbb\xbftext", b"text\r\n", b"---\nvisibility: public\n---\nhello"):
            path.write_bytes(data)
            self.assertEqual(tuple(map(len, syncer.scan(self.server, self.fd)[:2])), (0, 1))
        path.write_bytes(b"valid")
        plan = syncer.new_plan(self.fd, ORIGIN, name)
        path.write_bytes(b"different")
        with self.assertRaises(syncer.SyncError):
            syncer.create_draft(self.server, self.fd, plan)
        self.assertEqual(list(self.root.iterdir()), [path])

    def test_watch_and_declined_auto_never_write(self):
        preview = syncer.scan(self.server, self.fd, [ID])
        with contextlib.redirect_stdout(io.StringIO()), patch.object(syncer.time, "sleep", side_effect=[None, KeyboardInterrupt]), self.assertRaises(KeyboardInterrupt):
            syncer.watch(self.server, self.fd, [ID], False, 30, False, preview)
        with contextlib.redirect_stdout(io.StringIO()), patch("builtins.input", return_value="no"), self.assertRaises(syncer.SyncError):
            syncer.watch(self.server, self.fd, [ID], False, 30, True, preview)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_auto_requires_stability_again_after_disconnect(self):
        preview = syncer.scan(self.server, self.fd, [ID])
        with patch.object(syncer, "scan", side_effect=[syncer.Disconnected("断线"), preview, preview]), \
                patch.object(syncer.time, "sleep", side_effect=[None, None, None, KeyboardInterrupt]) as wait, \
                patch.object(syncer, "run_changes") as writes, patch("builtins.input", return_value="AUTO"), \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaises(KeyboardInterrupt):
            syncer.watch(self.server, self.fd, [ID], False, 30, True, preview)
        self.assertEqual([call.args[0] for call in wait.call_args_list], [30, 60, 30, 30])
        self.assertEqual([call.args[2] for call in writes.call_args_list], [[], preview[0]])

    def test_auto_requires_reconfirmation_after_expiry(self):
        preview = syncer.scan(self.server, self.fd, [ID])
        with patch.object(syncer, "scan", side_effect=syncer.Expired()), patch.object(syncer.time, "sleep"), \
                patch.object(syncer, "sign_in") as login, patch("builtins.input", side_effect=["AUTO", "no"]), \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaises(syncer.SyncError):
            syncer.watch(self.server, self.fd, [ID], False, 30, True, preview)
        login.assert_called_once()
        self.assertFalse(self.file.exists())

    def test_read_only_preview_and_cancel_never_write(self):
        self.run_sync(apply=False)
        with self.assertRaises(syncer.SyncError):
            self.run_sync(answer="no")
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(self.server.writes)

    def test_push_preserves_all_fields_and_uses_working_version_only(self):
        self.run_sync()
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertEqual(set(json.loads(self.state.read_bytes())), {"origin", "id", "sha256", "version"})
        before = self.server.doc.copy()
        self.file.write_bytes(self.file.read_bytes() + b"\nnew body")
        self.run_sync()
        self.assertEqual(self.server.writes, [dict(
            {k: before[k] for k in syncer.FIELDS}, version=3, source="正文\nnew body")])
        self.assertEqual(self.inspect().action, "一致")

    def test_pull_makes_a_backup_and_missing_local_never_deletes_remote(self):
        self.run_sync()
        original = self.file.read_bytes()
        self.server.doc.update(version=4, source="new")
        self.run_sync()
        self.assertTrue(self.file.read_bytes().endswith(b"new"))
        self.assertEqual(next(self.root.glob("*.bak")).read_bytes(), original)
        self.file.rename(self.root / "independent.md")
        self.run_sync()
        self.assertTrue(self.file.read_bytes().endswith(b"new"))
        self.assertFalse(self.server.writes)

    def test_concurrent_edits_or_rollback_are_conflicts(self):
        self.run_sync()
        self.file.write_bytes(self.file.read_bytes() + b" local")
        before = self.file.read_bytes()
        for version in (4, 3, 2):
            self.server.doc.update(version=version, source="remote")
            with self.assertRaises(syncer.SyncError):
                self.inspect()
        self.assertEqual(before, self.file.read_bytes())
        self.assertFalse(self.server.writes)

    def test_changes_after_confirmation_and_cross_origin_state_are_rejected(self):
        self.run_sync()
        self.file.write_bytes(self.file.read_bytes() + b" first")
        plan = self.inspect()
        self.file.write_bytes(self.file.read_bytes() + b" second")
        with self.assertRaises(syncer.SyncError):
            syncer.apply_plan(self.server, self.fd, plan)
        self.server.origin = "https://another.example"
        with self.assertRaises(syncer.SyncError):
            self.inspect()
        self.assertFalse(self.server.writes)

    def test_untracked_or_unsafe_paths_are_never_overwritten(self):
        other = self.root / "other"
        other.write_bytes(b"local")
        self.file.symlink_to(other)
        with self.assertRaises(OSError):
            self.inspect()
        self.file.rename(self.root / "link")
        self.file.write_bytes(b"untracked")
        with self.assertRaises(syncer.SyncError):
            self.inspect()
        self.assertEqual(other.read_bytes(), b"local")

    def test_frontmatter_whitespace_only_and_incomplete_api_data_are_refused(self):
        self.run_sync()
        original = self.file.read_text()
        for edit in (original.replace("标题", "改名"), original.replace("正文", "   ")):
            self.file.write_text(edit)
            with self.assertRaises(syncer.SyncError):
                self.inspect()
        self.file.write_text(original)
        del self.server.doc["visibility"]
        with self.assertRaises(syncer.SyncError):
            self.inspect()

    def test_trash_never_becomes_a_sync_source(self):
        self.server.doc.update(status="trash")
        with self.assertRaises(syncer.SyncError):
            self.inspect()
        self.assertFalse(self.file.exists())

    def test_partial_preflight_never_applies_on_conflict(self):
        self.run_sync()
        self.file.write_bytes(self.file.read_bytes()+b" changed")
        good = syncer.inspect(self.server, self.fd, ID)
        with patch.object(syncer, "inspect", side_effect=[good, syncer.SyncError("conflict")]), \
                patch("builtins.input", return_value="SYNC") as confirm, \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(syncer.SyncError):
                syncer.sync(self.server, self.fd, [ID, "c"*32], True)
            confirm.assert_not_called()
        self.assertFalse(self.server.writes)

    def test_reader_session_cannot_sync(self):
        client = syncer.Client(ORIGIN)
        session = {"authenticated": True, "user": {"role": "reader"}}
        with patch.object(client, "call", side_effect=[None, session]):
            with self.assertRaises(syncer.SyncError):
                client.login("example", "placeholder")

    def test_origins_redirects_and_methods(self):
        for url in ("http://test", "https://user:pw@test", "https://test/path", "https://test?url=a",
                    "https://example.com#x", "https://a\\b", "https://test:0"):
            with self.assertRaises(syncer.SyncError):
                syncer.origin_of(url)
        client = syncer.Client(ORIGIN)
        with patch.object(syncer.http.client, "HTTPSConnection") as factory:
            factory.return_value.getresponse.return_value.status = 307
            with self.assertRaisesRegex(syncer.SyncError, "HTTP 307"):
                client.call("POST", "/auth/login", {})
            for method, path in [("POST", f"/api/documents/{ID}/publish"), ("DELETE", f"/api/documents/{ID}"),
                                 ("GET", "//other.example"), ("PUT", "/api/documents/../example")]:
                with self.assertRaises(syncer.SyncError):
                    client.call(method, path)
            self.assertEqual(factory.call_count, 1)


if __name__ == "__main__":
    unittest.main()
