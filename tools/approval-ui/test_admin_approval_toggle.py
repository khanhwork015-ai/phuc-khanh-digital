"""Regression tests for per-brand admin approval toggle (avoiding PIN-style bridge drift)."""
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import server as engine  # noqa: E402


class AdminApprovalToggleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.fanpages = self.root / "fanpages"
        self.slug = "brand-a"
        self.page_dir = self.fanpages / self.slug
        self.draft_dir = self.page_dir / "bai-nhap"
        self.draft_dir.mkdir(parents=True)
        self.post = self.draft_dir / "post-1.md"
        self.settings_file = self.root / "settings.json"
        self.now = datetime(2026, 12, 22, 10, 0, 0)
        self.future = (self.now + timedelta(hours=6)).strftime("%Y-%m-%d %H:%M")

        self.patches = [
            patch.object(engine, "FANPAGES_DIR", self.fanpages),
            patch.object(engine, "SETTINGS_FILE", self.settings_file),
            patch.object(engine, "NEEDS_ADMIN_OVERRIDE", None),
            patch.object(engine, "NEEDS_CUSTOMER_OVERRIDE", None),
            patch.object(engine, "publish_now", lambda: self.now),
            patch.object(engine, "now_str", lambda: self.now.strftime("%Y-%m-%d %H:%M:%S")),
            patch.object(engine, "audit", lambda *a, **kw: None),
            patch.object(engine, "sync_pending_queue_file", lambda: None),
            patch.object(engine, "list_fanpages", lambda: [{"slug": self.slug, "name": "Brand A"}]),
            patch.object(engine, "customer_fanpages", lambda: {self.slug}),
            patch.object(
                engine,
                "get_page_info",
                lambda *_: {
                    "slug": self.slug,
                    "name": "Brand A",
                    "page_id": "1234567890",
                    "connected": True,
                },
            ),
            patch.object(
                engine,
                "create_javis_job",
                lambda *a, **kw: {"ok": True, "id": "job-123"},
            ),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def write_post(self, body="Caption test", **meta):
        base = {"title": "Bài 1", "status": engine.STATUS_CHO_DUYET}
        base.update(meta)
        engine.write_post(self.post, base, body)

    def read_meta(self):
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        return meta, body

    def customer_user(self):
        return {
            "username": "khach-a",
            "role": "customer",
            "display_name": "Khách A",
            "fanpages": [self.slug],
            "active": True,
        }

    def test_customer_approve_skips_admin_and_schedules_when_admin_approval_off(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        self.write_post(scheduled_at=self.future)

        res = engine.apply_decision(
            self.customer_user(),
            f"{self.slug}/bai-nhap/post-1.md",
            "approve",
            "",
        )
        self.assertTrue(res["ok"])
        self.assertTrue(res["schedule"]["ok"])
        meta, body = self.read_meta()
        self.assertEqual(meta["status"], engine.STATUS_CHO_DANG)
        self.assertEqual(meta["requires_admin_approval"], "0")
        self.assertTrue(meta["customer_approved_by"])
        self.assertEqual(engine.approval_error(meta, body, self.slug), "")

    def test_customer_approve_lands_at_approved_without_schedule_when_admin_approval_off(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        self.write_post(scheduled_at="")

        res = engine.apply_decision(
            self.customer_user(),
            f"{self.slug}/bai-nhap/post-1.md",
            "approve",
            "",
        )
        self.assertTrue(res["ok"])
        meta, body = self.read_meta()
        self.assertEqual(meta["status"], engine.STATUS_DA_DUYET)
        self.assertEqual(meta["requires_admin_approval"], "0")
        self.assertEqual(engine.approval_error(meta, body, self.slug), "")

    def test_customer_approve_waits_for_admin_when_admin_approval_on_default(self):
        self.write_post(scheduled_at=self.future)

        res = engine.apply_decision(
            self.customer_user(),
            f"{self.slug}/bai-nhap/post-1.md",
            "approve",
            "",
        )
        self.assertTrue(res["ok"])
        meta, body = self.read_meta()
        self.assertEqual(meta["status"], engine.STATUS_CHO_DUYET)
        self.assertEqual(meta["requires_admin_approval"], "1")
        self.assertIn("duyệt nội bộ", engine.approval_error(meta, body, self.slug))

    def test_zero_approvals_is_always_blocked_even_when_admin_approval_off(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        body = "Caption test"
        meta = {
            "title": "Bài 1",
            "status": engine.STATUS_DA_DUYET,
            "requires_admin_approval": "0",
            "requires_customer_approval": "0",
        }
        meta["approval_digest"] = engine.approval_digest(meta, body)
        self.assertTrue(engine.approval_error(meta, body, self.slug))

    def test_cannot_turn_off_both_toggles(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        with self.assertRaises(ValueError):
            engine.set_customer_approval(self.slug, False)

    def test_turning_admin_approval_back_on_fails_closed(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        self.write_post(scheduled_at=self.future)
        engine.apply_decision(
            self.customer_user(),
            f"{self.slug}/bai-nhap/post-1.md",
            "approve",
            "",
        )
        meta, body = self.read_meta()
        self.assertEqual(engine.approval_error(meta, body, self.slug), "")

        engine.set_admin_approval(self.slug, True)
        self.assertIn("duyệt nội bộ", engine.approval_error(meta, body, self.slug))

    def test_return_post_clears_requires_admin_approval(self):
        engine.set_admin_approval(self.slug, False, check_legacy_customer=True)
        self.write_post(scheduled_at=self.future)
        engine.apply_decision(
            self.customer_user(),
            f"{self.slug}/bai-nhap/post-1.md",
            "approve",
            "",
        )
        with patch.object(engine, "cancel_javis_job", return_value=True):
            engine.apply_decision(
                self.customer_user(),
                f"{self.slug}/bai-nhap/post-1.md",
                "return_post",
                "Cần sửa lại câu mở đầu",
            )
        meta, _ = self.read_meta()
        self.assertEqual(meta["status"], engine.STATUS_CHO_DUYET)
        self.assertEqual(meta["requires_admin_approval"], "")


if __name__ == "__main__":
    unittest.main()
