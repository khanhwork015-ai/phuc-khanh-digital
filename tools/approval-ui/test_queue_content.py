import io
import hashlib
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from queue_content import build_task_text, main


class QueueContentTests(unittest.TestCase):
    def queue(self, result, *, pin="2098-01-01T00:00:00.000Z", role="ADMIN", assigned=True,
              token="fixture-session", configured_db=True, slug="brand", expected_calls=1,
              session_expiry="2099-01-01T00:00:00.000Z", active=1, customer_id="customer-fixture"):
        with tempfile.TemporaryDirectory() as temp:
            server = Path(temp) / "server.py"
            server.touch()
            runtime = Path(temp) / "runtime.py"
            runtime.touch()
            scheduler = Mock(side_effect=result) if isinstance(result, Exception) else Mock(return_value=result)
            (Path(temp)/"agents").mkdir()
            (Path(temp)/"agents/crm-brand.md").write_text("---\ntype: agent\nslug: crm-brand\n---\n", encoding="utf-8")
            engine = SimpleNamespace(create_javis_job=scheduler, BRAIN_ROOT=Path(temp),
                                     chat_id_from_sop=lambda: "fixture")
            db_path = Path(temp) / "fixture.db"
            with closing(sqlite3.connect(db_path)) as db, db:
                db.executescript("""CREATE TABLE users(id TEXT,username TEXT,role TEXT,is_active INTEGER);
                    CREATE TABLE sessions(id TEXT,user_id TEXT,expires_at TEXT,pin_verified_until TEXT);
                    CREATE TABLE user_fanpage_access(user_id TEXT,customer_id TEXT);
                    CREATE TABLE customers(id TEXT,javis_client_slug TEXT,business_name TEXT);
                    INSERT INTO customers VALUES('customer-fixture','brand','Canonical Brand');""")
                db.execute("INSERT INTO users VALUES('actor','actual-username',?,?)", (role, active))
                db.execute("INSERT INTO sessions VALUES(?,'actor',?,?)",
                           (hashlib.sha256(b"fixture-session").hexdigest(), session_expiry, pin))
                if assigned:
                    db.execute("INSERT INTO user_fanpage_access VALUES('actor','customer-fixture')")
            output = io.StringIO()
            request = {"requestId": "batch-fixture", "customerId": customer_id, "brandName": "Brand",
                       "brandSlug": slug, "count": 2, "note": "fixture"}
            with patch("queue_content.sys.argv", ["queue_content.py", "--server", str(server), "--runtime-server", str(runtime)]), \
                    patch("queue_content.sys.stdin", io.StringIO(json.dumps(request))), \
                    patch("queue_content.importlib.util.spec_from_file_location", return_value=SimpleNamespace(loader=Mock())), \
                    patch("queue_content.importlib.util.module_from_spec", return_value=engine), \
                    patch.dict("queue_content.os.environ", {"PK_WEB_DB_PATH": str(db_path) if configured_db else "",
                                                             "PK_WEB_SESSION_TOKEN": token}), redirect_stdout(output):
                self.assertEqual(main(), 0)
            self.assertEqual(engine.create_javis_job.call_count, expected_calls)
            if expected_calls:
                self.assertEqual(engine.create_javis_job.call_args.args[2],"crm-brand")
                self.assertIn("generation_request_id 'batch-fixture'", engine.create_javis_job.call_args.args[0])
                self.assertIn("Brand: Canonical Brand (slug brand)", engine.create_javis_job.call_args.args[0])
            return json.loads(output.getvalue())

    def test_missing_or_invalid_web_authorization_never_calls_scheduler(self):
        for overrides in ({"configured_db": False}, {"token": ""}, {"token": "invalid-session"},
                          {"pin": None}, {"pin": "2000-01-01T00:00:00.000Z"}, {"pin": "malformed"},
                          {"role": "CUSTOMER"}, {"role": "MODERATOR", "assigned": False},
                          {"role": "DIRECTOR", "assigned": False}, {"slug": "foreign-brand"},
                          {"customer_id": "foreign-customer"}, {"session_expiry": "2000-01-01T00:00:00.000Z"},
                          {"pin": "2099-01-01T00:00:00.000Z", "session_expiry": "2098-01-01T00:00:00.000Z"},
                          {"active": 0}):
            with self.subTest(overrides=overrides):
                response = self.queue({"ok": True, "id": "must-not-be-queued", "outcome": "accepted"},
                                      expected_calls=0, **overrides)
                self.assertFalse(response["ok"])
                self.assertEqual(response["outcome"], "rejected")

    def test_verified_admin_and_assigned_content_managers_can_queue(self):
        for role, assigned in (("ADMIN", False), ("MODERATOR", True), ("DIRECTOR", True)):
            with self.subTest(role=role):
                self.assertTrue(self.queue({"ok": True, "id": "job-fixture", "outcome": "accepted"},
                                           role=role, assigned=assigned)["ok"])

    def test_transport_exception_after_scheduler_call_remains_unknown(self):
        response = self.queue(TimeoutError("response lost after delivery"))
        self.assertFalse(response["ok"])
        self.assertEqual(response["outcome"], "unknown")

    def test_queue_reports_only_explicit_receipts_with_a_real_job_id_as_accepted(self):
        response = self.queue({"ok": True, "id": "job-fixture", "outcome": "accepted"})
        self.assertTrue(response["ok"])
        self.assertEqual(response["outcome"], "accepted")
        self.assertEqual(response["id"], "job-fixture")

    def test_missing_legacy_or_invalid_receipts_remain_uncertain(self):
        for result in ({"ok": True, "id": "job-legacy"}, {"ok": True, "outcome": "accepted"},
                       {"ok": False, "id": "job", "outcome": "accepted"}, {"ok": True, "outcome": "invalid"},
                       {"ok": True, "id": "  ", "outcome": "accepted"},
                       {"ok": True, "id": 123, "outcome": "accepted"},
                       {"ok": True, "id": "job", "outcome": "rejected"}, None):
            with self.subTest(result=result):
                response = self.queue(result)
                self.assertFalse(response["ok"])
                self.assertEqual(response["outcome"], "unknown")

    def test_definitive_rejection_is_preserved(self):
        response = self.queue({"ok": False, "outcome": "rejected", "error": "fixture rejection"})
        self.assertFalse(response["ok"])
        self.assertEqual(response["outcome"], "rejected")

    def test_prompt_contains_brand_quantity_and_collaborator_note(self):
        text = build_task_text({
            "requestId": "batch-123",
            "brandName": "Vựa Tôm Khô Cà Mau",
            "brandSlug": "vuatom",
            "count": 3,
            "note": "Ưu tiên món ăn gia đình, giọng gần gũi.",
        })

        self.assertIn("Mã yêu cầu: batch-123", text)
        self.assertIn("tạo chính xác 3 bài riêng biệt", text)
        self.assertIn("Ưu tiên món ăn gia đình, giọng gần gũi.", text)
        self.assertIn("workspace/fanpages/vuatom/bai-nhap/", text)
        self.assertIn("generated_by 'crm-vuatom'", text)
        self.assertIn("generation_request_id 'batch-123'", text)
        self.assertIn("Không duyệt, không hẹn lịch và không đăng bài.", text)

    def test_empty_note_gets_explicit_default(self):
        text = build_task_text({
            "requestId": "batch-456",
            "brandName": "Brand",
            "brandSlug": "brand",
            "count": 1,
            "note": "  ",
        })
        self.assertIn("Ghi chú/prompt bổ sung từ Admin: Không có ghi chú bổ sung.", text)


if __name__ == "__main__":
    unittest.main()
