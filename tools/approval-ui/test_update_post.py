import importlib.util
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("edit_engine", Path(__file__).with_name("server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class UpdatePostTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.post = self.root / "brand/bai-nhap/post.md"
        self.post.parent.mkdir(parents=True)
        self.body = "Caption cũ\n\n## Góp ý\n- Giữ nguyên ảnh\n\n## Ghi chú\nThông tin nội bộ"
        engine.write_post(self.post, {"title": "Tiêu đề cũ", "status": "Chờ khách duyệt",
            "images": ["anh.jpg"], "scheduled_at": "2027-01-01 14:00",
            "admin_approved_by": "old-admin", "admin_approved_at": "2026-12-01 10:00"}, self.body)
        self.db = self.root / "web.sqlite"
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("""CREATE TABLE users(id TEXT, username TEXT, role TEXT, is_active INTEGER);
                CREATE TABLE sessions(id TEXT, user_id TEXT, expires_at TEXT, pin_verified_until TEXT);
                CREATE TABLE customers(id TEXT, javis_client_slug TEXT);
                CREATE TABLE user_fanpage_access(user_id TEXT, customer_id TEXT);
                INSERT INTO users VALUES('u','editor','ADMIN',1);
                INSERT INTO customers VALUES('c','brand');""")
            db.execute("INSERT INTO sessions VALUES(?, 'u', '2099-01-01T00:00:00.000Z', '2098-01-01T00:00:00.000Z')",
                       (engine.hashlib.sha256(b'session').hexdigest(),))
        for p in [patch.object(engine, "FANPAGES_DIR", self.root),
                  patch.object(engine, "DATA_DIR", self.root / "data"),
                  patch.object(engine, "sync_pending_queue_file"), patch.object(engine, "audit"),
                  patch.dict(os.environ, {"PK_WEB_SESSION_TOKEN": "session", "PK_WEB_DB_PATH": str(self.db)})]:
            p.start()
            self.addCleanup(p.stop)
        self.payload = {"title": "Tiêu đề mới", "caption": "Nội dung mới\nDòng hai",
                        "expected": {"title": "Tiêu đề cũ", "caption": "Caption cũ", "status": "Chờ khách duyệt"}}

    def update(self, payload=None):
        return engine.update_post("brand/bai-nhap/post.md", payload or self.payload, "editor")

    def change_meta(self, **fields):
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        engine.write_post(self.post, {**meta, **fields}, body)

    def test_updates_canonical_caption_and_title_preserving_history_media_schedule_and_customer_review(self):
        self.assertTrue(self.update()["ok"])
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        self.assertEqual(meta["title"], "Tiêu đề mới")
        self.assertEqual(engine.split_post_body(body), ("Nội dung mới\nDòng hai", "- Giữ nguyên ảnh"))
        self.assertIn("## Ghi chú\nThông tin nội bộ", body)
        self.assertEqual(meta["images"], ["anh.jpg"])
        self.assertEqual(meta["scheduled_at"], "2027-01-01 14:00")
        self.assertEqual(meta["status"], "Chờ khách duyệt")
        self.assertEqual(meta["admin_approved_by"], "editor")
        self.assertEqual(meta["approval_digest"], engine.approval_digest(meta, body))
        self.assertFalse(meta.get("customer_approved_by"))

    def test_rejects_stale_title_caption_or_status_without_overwriting(self):
        for field, value in [("title", "Other edit"), ("caption", "Other caption"), ("status", "Chờ duyệt")]:
            with self.subTest(field=field):
                payload = {**self.payload, "expected": {**self.payload["expected"], field: value}}
                before = self.post.read_bytes()
                result = self.update(payload)
                self.assertFalse(result["ok"])
                self.assertTrue(result["conflict"])
                self.assertEqual(self.post.read_bytes(), before)

    def test_blocks_approved_scheduled_published_and_inflight_posts(self):
        for fields in [{"status": "Đã duyệt"}, {"status": "Chờ đăng"}, {"status": "Đã đăng"},
                       {"publish_job_id": "job"}, {"post_id": "123_456"},
                       {"publishing_started_at": "now"}, {"publish_uncertain": "true"}]:
            with self.subTest(fields=fields):
                original = self.post.read_bytes()
                self.change_meta(**fields)
                before = self.post.read_bytes()
                with self.assertRaises(PermissionError):
                    self.update()
                self.assertEqual(self.post.read_bytes(), before)
                self.post.write_bytes(original)

    def test_rejects_invalid_input_and_reserved_internal_sections(self):
        for values in [{"title": " "}, {"title": "x" * 301}, {"title": "a\nb"},
                       {"caption": " "}, {"caption": "x" * 50001}, {"caption": "Hi\n## Góp ý\nHidden"},
                       {"expected": {}}, {"caption": 42}]:
            before = self.post.read_bytes()
            with self.subTest(values=str(values)[:60]), self.assertRaises(ValueError):
                self.update({**self.payload, **values})
            self.assertEqual(self.post.read_bytes(), before)

    def test_requires_active_management_session_and_fanpage_assignment(self):
        for role, assigned, allowed in [("CUSTOMER", True, True), ("CUSTOMER", False, False), ("DIRECTOR", False, False),
                                       ("MODERATOR", False, False), ("DIRECTOR", True, True), ("MODERATOR", True, True)]:
            with closing(sqlite3.connect(self.db)) as db, db:
                db.execute("UPDATE users SET role=?", (role,))
                db.execute("DELETE FROM user_fanpage_access")
                if assigned:
                    db.execute("INSERT INTO user_fanpage_access VALUES('u','c')")
            before = self.post.read_bytes()
            with self.subTest(role=role, assigned=assigned):
                if allowed:
                    self.assertTrue(self.update()["ok"])
                    self.post.write_bytes(before)
                else:
                    with self.assertRaises(PermissionError):
                        self.update()
                    self.assertEqual(self.post.read_bytes(), before)

    def customer_session(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE users SET role='CUSTOMER'")
            db.execute("INSERT INTO user_fanpage_access VALUES('u','c')")

    def test_customer_save_preserves_internal_approver_and_requires_separate_approval(self):
        self.customer_session()
        self.assertTrue(self.update()["ok"])
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        self.assertEqual(meta["admin_approved_by"], "old-admin")
        self.assertEqual(meta["admin_approved_at"], "2026-12-01 10:00")
        self.assertEqual(meta["content_edited_by"], "editor")
        self.assertEqual(meta["status"], "Chờ khách duyệt")
        self.assertEqual(engine.split_post_body(body)[0], "Nội dung mới\nDòng hai")
        self.assertEqual(meta["approval_digest"], engine.approval_digest(meta, body))
        self.assertFalse(meta.get("customer_approved_by"))
        before = self.post.read_bytes()
        self.assertTrue(self.update()["conflict"])
        self.assertEqual(self.post.read_bytes(), before)

    def test_customer_cannot_edit_internal_review_or_revision_in_progress(self):
        self.customer_session()
        for status in ["Chờ duyệt", "Sửa lại", "Nháp", "Đã duyệt", "Chờ đăng", "Đã đăng"]:
            self.change_meta(status=status)
            before = self.post.read_bytes()
            with self.subTest(status=status), self.assertRaises(PermissionError):
                self.update({**self.payload, "expected": {**self.payload["expected"], "status": status}})
            self.assertEqual(self.post.read_bytes(), before)

    def test_missing_expired_session_and_invalid_path_do_not_write(self):
        before = self.post.read_bytes()
        with patch.dict(os.environ, {"PK_WEB_SESSION_TOKEN": ""}):
            with self.assertRaises(PermissionError): self.update()
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z'")
        with self.assertRaises(PermissionError): self.update()
        with self.assertRaises((PermissionError, ValueError)):
            engine.update_post("../../outside.md", self.payload, "editor")
        self.assertEqual(self.post.read_bytes(), before)

    def test_internal_review_edit_does_not_stamp_customer_approval(self):
        self.change_meta(status="Chờ duyệt", admin_approved_by="", admin_approved_at="")
        self.payload["expected"]["status"] = "Chờ duyệt"
        self.assertTrue(self.update()["ok"])
        meta, _ = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        self.assertEqual(meta["status"], "Chờ duyệt")
        self.assertFalse(meta.get("admin_approved_by"))
        self.assertFalse(meta.get("customer_approved_by"))


if __name__ == "__main__":
    unittest.main()
