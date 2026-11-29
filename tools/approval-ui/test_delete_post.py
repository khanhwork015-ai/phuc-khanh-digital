import importlib.util
import tempfile
import unittest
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
        self.root = Path(self.temp.name)
        self.post = self.root / "brand" / "bai-nhap" / "post.md"
        self.post.parent.mkdir(parents=True)
        self.post.write_text('---\nstatus: "Chờ duyệt"\ntitle: "Bài thử"\n---\nNội dung\n', encoding="utf-8")
        self.cancel = Mock(return_value=True)
        self.sync = Mock()
        self.audit = Mock()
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

    def test_cancels_schedule_before_removing_file(self):
        self.post.write_text('---\nstatus: "Chờ duyệt"\npublish_job_id: "job-1"\n---\nbody', encoding="utf-8")
        def cancel(job_id):
            self.assertTrue(self.post.exists())
            self.assertEqual(job_id, "job-1")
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
