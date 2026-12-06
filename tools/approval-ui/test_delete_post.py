import importlib.util
import hashlib
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from delete_post import delete_post


spec = importlib.util.spec_from_file_location("approval_engine", Path(__file__).with_name("server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class DeletePostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.post = self.root / "brand" / "bai-nhap" / "post.md"
        self.post.parent.mkdir(parents=True)
        self.post.write_text('---\nstatus: "Chờ duyệt"\ntitle: "Bài thử"\n---\nNội dung\n', encoding="utf-8")
        self.cancel = Mock(return_value=True)
        self.sync = Mock()
        self.audit = Mock()
        self.db = self.root / 'web.sqlite'
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("CREATE TABLE users(id TEXT,username TEXT,role TEXT,is_active INTEGER); CREATE TABLE sessions(id TEXT,user_id TEXT,expires_at TEXT,pin_verified_until TEXT); CREATE TABLE customers(id TEXT,javis_client_slug TEXT); CREATE TABLE content_items(javis_item_id TEXT,status TEXT,scheduled_at TEXT,client_feedback TEXT,updated_at TEXT); INSERT INTO users VALUES('u','tester','ADMIN',1); INSERT INTO customers VALUES('c','brand'); INSERT INTO content_items VALUES('brand/bai-nhap/post.md','pending_review',NULL,NULL,NULL);")
            db.execute("INSERT INTO sessions VALUES(?,'u','2099-01-01T00:00:00.000Z','2098-01-01T00:00:00.000Z')", (hashlib.sha256(b'qa-session').hexdigest(),))
        session = patch.dict(os.environ, {'PK_WEB_DB_PATH':str(self.db),'PK_WEB_SESSION_TOKEN':'qa-session'})
        session.start(); self.addCleanup(session.stop)
        for name, value in [("FANPAGES_DIR", self.root), ("cancel_javis_job", self.cancel),
                            ("sync_pending_queue_file", self.sync), ("audit", self.audit)]:
            patcher = patch.object(engine, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def delete(self, role="admin"):
        return delete_post(engine, "brand/bai-nhap/post.md", role, "tester")

    def test_deletes_source_but_keeps_other_posts_and_shared_media(self):
        other = self.post.with_name("other.md")
        other.write_text("other", encoding="utf-8")
        image = self.post.with_suffix(".png")
        image.write_bytes(b"shared")
        self.assertTrue(self.delete()["ok"])
        self.assertFalse(self.post.exists())
        self.assertTrue(other.exists())
        self.assertTrue(image.exists())
        self.cancel.assert_not_called()
        self.sync.assert_called_once()
        self.audit.assert_called_once_with("tester", "delete_post", "brand/bai-nhap/post.md")

    def test_customer_and_moderator_cannot_delete(self):
        for role in ["customer", "moderator"]:
            with self.assertRaises(PermissionError):
                self.delete(role)
        self.assertTrue(self.post.exists())

    def test_missing_or_expired_pin_denies_before_any_mutation(self):
        before = self.post.read_bytes()
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(PermissionError):self.delete()
        for pin in (None, '2000-01-01T00:00:00.000Z'):
            with self.subTest(pin=pin):
                with closing(sqlite3.connect(self.db)) as db, db:db.execute('UPDATE sessions SET pin_verified_until=?', (pin,))
                with self.assertRaises(PermissionError):self.delete()
                self.assertEqual(self.post.read_bytes(), before)
        self.cancel.assert_not_called();self.sync.assert_not_called();self.audit.assert_not_called()

    def test_verified_session_cannot_claim_admin_role(self):
        with closing(sqlite3.connect(self.db)) as db, db:db.execute("UPDATE users SET role='MODERATOR'")
        with self.assertRaises(PermissionError):self.delete()
        self.assertTrue(self.post.exists())

    def test_cancels_schedule_before_removing_file(self):
        self.post.write_text('---\nstatus: "Chờ duyệt"\npublish_job_id: "job-1"\n---\nbody', encoding="utf-8")
        def cancel(job_id):
            self.assertTrue(self.post.exists())
            self.assertEqual(job_id, "job-1")
            self.assertEqual(engine.parse_frontmatter(self.post.read_text(encoding='utf-8'))[0].get('publish_cancel_pending'),'job-1')
            return True
        self.cancel.side_effect = cancel
        self.assertTrue(self.delete()["ok"])
        self.assertFalse(self.post.exists())

    def test_failed_schedule_cancellation_keeps_post(self):
        self.post.write_text('---\nstatus: "Chờ duyệt"\npublish_job_id: "job-1"\n---\nbody', encoding="utf-8")
        self.cancel.return_value = False
        with self.assertRaisesRegex(ValueError, "Chưa huỷ"):
            self.delete()
        self.assertTrue(self.post.exists())
        self.sync.assert_not_called()
        self.assertEqual(engine.parse_frontmatter(self.post.read_text(encoding='utf-8'))[0].get('publish_cancel_pending'),'job-1')
        self.cancel.reset_mock()
        with self.assertRaises(ValueError):self.delete()
        self.cancel.assert_not_called()

    def test_rejects_traversal_and_non_post_files(self):
        registry = self.root / "_cho-duyet.md"
        registry.write_text("registry", encoding="utf-8")
        for rel in ["../outside.md", "_cho-duyet.md", "brand/bai-nhap/missing.md"]:
            with self.assertRaises(ValueError):
                delete_post(engine, rel, "admin", "tester")
        self.assertTrue(registry.exists())
        self.assertTrue(self.post.exists())

    def test_other_statuses_cannot_be_deleted(self):
        for status in ["Đã đăng", "Chờ đăng", "Chờ khách duyệt", "Đã duyệt", "Sửa lại"]:
            self.post.write_text(f'---\nstatus: "{status}"\n---\nbody', encoding="utf-8")
            with self.assertRaises(PermissionError):
                self.delete()
            self.assertTrue(self.post.exists())
        self.cancel.assert_not_called()

    def test_queue_sync_error_does_not_report_deleted_post_as_failed(self):
        self.sync.side_effect = OSError("queue unavailable")
        self.assertTrue(self.delete()["ok"])
        self.assertFalse(self.post.exists())


if __name__ == "__main__":
    unittest.main()
