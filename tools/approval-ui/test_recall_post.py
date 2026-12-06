import importlib.util
import hashlib
import io
import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

import recall_post as recall


spec = importlib.util.spec_from_file_location("approval_engine", Path(__file__).with_name("server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class RecallPostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.post = self.root / "brand" / "bai-nhap" / "post.md"
        self.post.parent.mkdir(parents=True)
        self.post.write_text('---\nstatus: "Đã đăng"\npost_id: "123_456"\npublished_at: "2026-11-29"\n'
                             'admin_approved_at: "old"\ncustomer_approved_at: "old"\n'
                             'publish_job_id: "old-job"\nscheduled_at: "2026-11-29"\n---\nCaption\n', encoding="utf-8")
        self.remove = Mock()
        self.cancel = Mock(return_value=True)
        self.revision = Mock(return_value={"ok": True, "job_id": "revision-1"})
        self.sync = Mock()
        self.db = self.root / 'web.sqlite'
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript("CREATE TABLE users(id TEXT,username TEXT,role TEXT,is_active INTEGER); CREATE TABLE sessions(id TEXT,user_id TEXT,expires_at TEXT,pin_verified_until TEXT); CREATE TABLE customers(id TEXT,javis_client_slug TEXT); CREATE TABLE content_items(javis_item_id TEXT,status TEXT,scheduled_at TEXT,client_feedback TEXT,updated_at TEXT); INSERT INTO users VALUES('u','tester','ADMIN',1); INSERT INTO customers VALUES('c','brand'); INSERT INTO content_items VALUES('brand/bai-nhap/post.md','published',NULL,NULL,NULL);")
            db.execute("INSERT INTO sessions VALUES(?,'u','2099-01-01T00:00:00.000Z','2098-01-01T00:00:00.000Z')", (hashlib.sha256(b'qa-session').hexdigest(),))
        session = patch.dict(os.environ, {'PK_WEB_DB_PATH':str(self.db),'PK_WEB_SESSION_TOKEN':'qa-session'})
        session.start(); self.addCleanup(session.stop)
        patches = [patch.object(engine, "FANPAGES_DIR", self.root),
                   patch.object(engine, "get_page_info", return_value={"page_id": "123"}),
                   patch.object(engine, "cancel_javis_job", self.cancel),
                   patch.object(engine, "queue_revision", self.revision),
                   patch.object(engine, "sync_pending_queue_file", self.sync),
                   patch.object(engine, "audit", Mock()),
                   patch.object(recall, "remove_facebook_post", self.remove)]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def recall(self, role="admin", reason="Sửa thông tin giá"):
        return recall.recall_post(engine, "brand/bai-nhap/post.md", role, "tester", reason)

    def meta(self):
        return engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))[0]

    def test_facebook_removal_precedes_return_to_review_and_clears_old_approvals(self):
        def removed(*args):
            self.assertEqual(self.meta()["status"], "Đã đăng")
            self.revision.assert_not_called()
        self.remove.side_effect = removed
        self.assertTrue(self.recall()["ok"])
        self.remove.assert_called_once_with(engine, "123_456", "123")
        meta = self.meta()
        self.assertEqual(meta["status"], "Chờ duyệt")
        self.assertEqual(meta["feedback"], "Sửa thông tin giá")
        self.assertEqual(meta["recall_removed_post_id"], "123_456")
        for field in ["post_id", "published_at", "scheduled_at", "publish_job_id", "admin_approved_at", "customer_approved_at"]:
            self.assertEqual(meta[field], "")
        self.assertIn("Thu hồi bởi Admin tester", self.post.read_text(encoding="utf-8"))
        self.revision.assert_not_called()

    def test_failed_facebook_removal_preserves_published_post_exactly(self):
        original = self.post.read_bytes()
        self.remove.side_effect = ValueError("Facebook unavailable")
        with self.assertRaises(ValueError):
            self.recall()
        self.assertEqual(self.post.read_bytes(), original)
        self.revision.assert_not_called()

    def test_requires_admin_and_reason(self):
        for role in ["customer", "moderator"]:
            with self.assertRaises(PermissionError):
                self.recall(role=role)
        for reason in ["", "  ", "ab", "x" * 1501]:
            with self.assertRaises(ValueError):
                self.recall(reason=reason)
        self.remove.assert_not_called()

    def test_missing_or_expired_pin_denies_before_external_or_source_mutation(self):
        before = self.post.read_bytes()
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(PermissionError):self.recall()
        for pin in (None, '2000-01-01T00:00:00.000Z'):
            with self.subTest(pin=pin):
                with closing(sqlite3.connect(self.db)) as db, db:db.execute('UPDATE sessions SET pin_verified_until=?', (pin,))
                with self.assertRaises(PermissionError):self.recall()
                self.assertEqual(self.post.read_bytes(), before)
        self.remove.assert_not_called();self.cancel.assert_not_called();self.sync.assert_not_called()

    def test_verified_session_cannot_claim_admin_role(self):
        with closing(sqlite3.connect(self.db)) as db, db:db.execute("UPDATE users SET role='DIRECTOR'")
        with self.assertRaises(PermissionError):self.recall()
        self.remove.assert_not_called()

    def test_rejects_nonpublished_missing_or_mismatched_ids(self):
        for fields in [{"status": "Chờ duyệt"}, {"post_id": ""}, {"post_id": "999_456"}]:
            meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
            engine.write_post(self.post, {**meta, "status": "Đã đăng", "post_id": "123_456", **fields}, body)
            with self.assertRaises((PermissionError, ValueError)):
                self.recall()
        self.remove.assert_not_called()

    def test_cancels_scheduled_job_before_returning_to_review(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\npublish_job_id: "job-1"\npublish_token: "secret"\n'
                             'publish_at: "2026-12-02 14:00"\nscheduled_at: "2026-12-02 14:00"\n'
                             'admin_approved_at: "old"\n---\nCaption\n', encoding="utf-8")
        def cancelled(job_id):
            meta, _ = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
            self.assertEqual(meta["status"], "Chờ đăng")
            self.assertEqual(meta.get('publish_cancel_pending'), 'job-1')
            self.assertEqual(job_id, "job-1")
            return True
        self.cancel.side_effect = cancelled
        result = self.recall()
        meta = self.meta()
        self.assertTrue(result["ok"])
        self.assertIn("huỷ lịch đăng", result["message"])
        self.assertEqual(meta["status"], "Chờ duyệt")
        self.assertEqual(meta["recall_cancelled_job_id"], "job-1")
        self.assertEqual(meta["feedback"], "Sửa thông tin giá")
        for field in ["publish_job_id", "publish_token", "publish_at", "scheduled_at", "admin_approved_at"]:
            self.assertEqual(meta[field], "")
        self.cancel.assert_called_once_with("job-1")
        self.remove.assert_not_called()
        self.revision.assert_not_called()

    def test_failed_schedule_cancellation_preserves_post(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\npublish_job_id: "job-1"\n---\nCaption\n', encoding="utf-8")
        self.cancel.return_value = False
        with self.assertRaisesRegex(ValueError, "Chưa huỷ được lịch đăng"):
            self.recall()
        self.assertEqual(self.meta().get('publish_cancel_pending'), 'job-1')
        self.cancel.reset_mock()
        with self.assertRaises(ValueError):self.recall()
        self.cancel.assert_not_called()
        self.sync.assert_not_called()

    def test_approved_post_returns_to_review_without_external_schedule(self):
        self.post.write_text('---\nstatus: "Đã duyệt"\nadmin_approved_at: "old"\nrecall_reason: "lý do cũ"\n---\nCaption\n', encoding="utf-8")
        result = self.recall()
        self.assertTrue(result["ok"])
        self.assertEqual(self.meta()["status"], "Chờ duyệt")
        self.assertEqual(self.meta()["feedback"], "Sửa thông tin giá")
        self.cancel.assert_not_called()
        self.remove.assert_not_called()
        self.revision.assert_not_called()

    def test_pending_customer_returns_to_internal_review_without_revision_job(self):
        self.post.write_text('---\nstatus: "Chờ khách duyệt"\nadmin_approved_at: "old"\n'
                             'admin_approved_by: "admin"\napproval_digest: "old-digest"\n'
                             'scheduled_at: "2026-12-02 14:00"\nimages: ["photo.jpg"]\n---\nCaption\n', encoding="utf-8")
        result = self.recall()
        self.assertTrue(result["ok"])
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        self.assertEqual(meta["status"], "Chờ duyệt")
        self.assertEqual(meta["admin_approved_by"], "")
        self.assertEqual(meta["approval_digest"], "")
        self.assertEqual(meta["scheduled_at"], "")
        self.assertEqual(engine.split_post_body(body)[0], "Caption")
        self.cancel.assert_not_called()
        self.remove.assert_not_called()
        self.revision.assert_not_called()

    def test_persisted_receipt_recovers_without_second_facebook_delete(self):
        meta, body = engine.parse_frontmatter(self.post.read_text(encoding="utf-8"))
        meta.update(recall_removed_post_id="123_456", recall_reason="Lý do đã xác nhận")
        engine.write_post(self.post, meta, body)
        self.assertTrue(self.recall()["ok"])
        self.remove.assert_not_called()
        self.assertEqual(self.meta()["feedback"], "Lý do đã xác nhận")

    def test_duplicate_request_does_not_remove_or_queue_twice(self):
        self.recall()
        with self.assertRaises(PermissionError):
            self.recall()
        self.remove.assert_called_once()
        self.revision.assert_not_called()

    def test_revised_post_returns_to_admin_review(self):
        self.recall()
        with patch.object(engine, "sync_pending_queue_file", Mock()):
            engine.cli_set_status("brand/bai-nhap/post.md", status=engine.STATUS_CHO_DUYET,
                                  feedback="", _note="Đã sửa giá")
        self.assertEqual(self.meta()["status"], "Chờ duyệt")
        self.assertEqual(self.meta()["admin_approved_at"], "")


class HubTests(unittest.TestCase):
    def rpc(self, result, lazy=False):
        responses = [io.BytesIO(json.dumps({"result": {"tools": [{"name": "javis_run_tool" if lazy else "fb_page_delete"}]}}).encode()),
                     io.BytesIO(json.dumps({"result": result}).encode())]
        opener = Mock()
        opener.open.side_effect = responses
        return opener

    def test_calls_real_delete_tool_through_authenticated_hub(self):
        for lazy in [False, True]:
            opener = self.rpc({"content": [{"type": "text", "text": json.dumps({"ok": True, "post_id": "123_456"})}]}, lazy)
            with patch.dict(os.environ, {"JAVIS_HUB_TOKEN": "test-only-token", "JAVIS_HUB_URL": "http://127.0.0.1:7777/hub/mcp"}), \
                 patch.object(recall.urllib.request, "build_opener", return_value=opener):
                recall.remove_facebook_post(engine, "123_456", "123")
            request = opener.open.call_args.args[0]
            payload = json.loads(request.data)
            self.assertEqual(request.get_header("Authorization"), "Bearer test-only-token")
            self.assertEqual(payload["params"]["name"], "javis_run_tool" if lazy else "fb_page_delete")

    def test_requires_positive_acknowledgement_for_exact_post(self):
        for result in [{"isError": True}, {"content": [{"type": "text", "text": "ERROR: denied"}]},
                       {"content": [{"type": "text", "text": '{"ok":false,"post_id":"123_456"}'}]},
                       {"content": [{"type": "text", "text": '{"ok":true,"post_id":"other"}'}]}]:
            with patch.dict(os.environ, {"JAVIS_HUB_TOKEN": "test-only-token", "JAVIS_HUB_URL": "http://127.0.0.1:7777/hub/mcp"}), \
                 patch.object(recall.urllib.request, "build_opener", return_value=self.rpc(result)):
                with self.assertRaises(ValueError):
                    recall.remove_facebook_post(engine, "123_456", "123")

    def test_does_not_send_hub_credentials_to_remote_host(self):
        with patch.dict(os.environ, {"JAVIS_HUB_URL": "https://example.com/hub/mcp"}), \
             patch.object(recall.urllib.request, "build_opener") as opener:
            with self.assertRaises(ValueError):
                recall.remove_facebook_post(engine, "123_456", "123")
            opener.assert_not_called()


if __name__ == "__main__":
    unittest.main()
