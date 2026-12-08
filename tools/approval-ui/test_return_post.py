import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("return_engine", Path(__file__).with_name("server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

CUSTOMER = {"role": "customer", "username": "khach", "display_name": "Khách A", "fanpages": ["brand"]}
ADMIN = {"role": "admin", "username": "admin", "display_name": "Admin"}


class ReturnPostTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.post = self.root / "brand/bai-nhap/post.md"
        self.post.parent.mkdir(parents=True)
        engine.write_post(self.post, {"title": "T", "status": "Chờ đăng", "scheduled_at": "2027-01-01 14:00",
            "publish_at": "2027-01-01 14:00", "admin_approved_by": "a", "admin_approved_at": "2026-12-01 10:00",
            "customer_approved_by": "k", "customer_approved_at": "2026-12-01 11:00"}, "Caption")
        for p in [patch.object(engine, "FANPAGES_DIR", self.root), patch.object(engine, "DATA_DIR", self.root / "data"),
                  patch.object(engine, "sync_pending_queue_file"), patch.object(engine, "audit"),
                  patch.object(engine, "queue_revision", side_effect=AssertionError("bot must not be called"))]:
            p.start()
            self.addCleanup(p.stop)

    def meta(self):
        return engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))[0]

    def test_customer_return_clears_schedule_and_goes_back_to_admin(self):
        engine.apply_decision(CUSTOMER, "brand/bai-nhap/post.md", "return_post", "Ảnh chưa đúng ý")
        meta = self.meta()
        self.assertEqual(meta["status"], engine.STATUS_CHO_DUYET)
        self.assertEqual(meta["customer_return_reason"], "Ảnh chưa đúng ý")
        for key in ("scheduled_at", "publish_at", "admin_approved_at", "customer_approved_at"):
            self.assertFalse(meta.get(key), key)

    def test_reason_required_and_admin_cannot_return(self):
        with self.assertRaises(ValueError):
            engine.apply_decision(CUSTOMER, "brand/bai-nhap/post.md", "return_post", "ab")
        with self.assertRaises(PermissionError):
            engine.apply_decision(ADMIN, "brand/bai-nhap/post.md", "return_post", "lý do dài")

    def test_admin_approve_clears_flag(self):
        engine.apply_decision(CUSTOMER, "brand/bai-nhap/post.md", "return_post", "Ảnh chưa đúng ý")
        with patch.object(engine, "needs_customer_approval", return_value=True):
            engine.apply_decision(ADMIN, "brand/bai-nhap/post.md", "approve", "")
        self.assertFalse(self.meta().get("customer_returned_at"))


if __name__ == "__main__":
    unittest.main()
