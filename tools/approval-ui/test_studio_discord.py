import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from studio_discord import RemoteFailure, new_category_name, provision_brand

GUILD = "1574323763091349534"
TEMPLATE = "1577975905425293403"
PROFILE = "1580000000000000001"
IMAGES = "1580000000000000002"


class StudioDiscordTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "qa.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.executescript("""
        CREATE TABLE studio_discord(customer_id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending',category_id TEXT NOT NULL DEFAULT '',category_name TEXT NOT NULL DEFAULT '',channels TEXT NOT NULL DEFAULT '{}',pending_name TEXT NOT NULL DEFAULT '',uncertain INTEGER NOT NULL DEFAULT 0,attempt_id TEXT NOT NULL DEFAULT '',lease_until TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);
        INSERT INTO studio_discord(customer_id,updated_at) VALUES('a','now');
        """)
        self.remote = [{"id": TEMPLATE, "type": 4, "name": "0A - CRM - Phúc Khánh Digital", "permission_overwrites": [{"id": GUILD, "type": 0, "allow": "0", "deny": "1024"}]}, {"id": "1577975743420563538", "type": 4, "name": "03A - CRM - Existing", "permission_overwrites": []},
                       {"id": PROFILE, "type": 15, "name": "📇・ho-so-khach-hang", "available_tags": [{"id": "tag-kh", "name": "Khách hàng"}]},
                       {"id": IMAGES, "type": 15, "name": "🖼️・thu-vien-anh", "available_tags": [{"id": "tag-kh", "name": "Khách hàng"}]}]
        self.threads = []
        self.calls = []
        self.next_id = 1800000000000000000
        self.profile = {"brandName": "New Coffee", "brandType": "customer", "internalNotes": "Never transmit this", "notesForAi": "Not part of channel scaffold"}
        self.fail = None

    def authorize(self, db, request):
        if request.get("actor") != "admin":
            raise PermissionError("Denied")
        return {"id": "u", "username": "admin", "role": "ADMIN"}

    def customer_for(self, db, actor, customer_id):
        if customer_id != "a":
            raise PermissionError("Other Brand")
        return {"id": "a", "slug": "new-coffee"}

    def transport(self, method, path, payload=None):
        self.calls.append((method, path, payload))
        self.assertIn(method, ("GET", "POST"))
        self.assertNotIn("messages", path)
        if self.fail and self.fail(method, path, payload):
            raise RemoteFailure("Simulated lost receipt", True)
        if method == "GET":
            if path.endswith("/threads/active"):
                return {"threads": [t for t in self.threads if not t.get("archived")]}
            if "/threads/archived/public" in path:
                fid = path.split("/")[2]
                return {"threads": [t for t in self.threads if t.get("archived") and t["parent_id"] == fid]}
            return list(self.remote)
        self.next_id += 1
        thread = {"id": str(self.next_id), "name": payload["name"], "parent_id": path.split("/")[2]}
        self.threads.append(thread)
        return thread

    def run_provision(self, actor="admin", customer_id="a"):
        return provision_brand(SimpleNamespace(BRAIN_ROOT=Path(self.tmp.name)), self.path,
                               {"actor": actor, "customerId": customer_id}, self.authorize, self.customer_for,
                               lambda db, id: (1, self.profile), self.transport, GUILD)

    def state(self):
        self.db.row_factory = sqlite3.Row
        return dict(self.db.execute("SELECT * FROM studio_discord WHERE customer_id='a'").fetchone())

    def test_new_brand_gets_two_forum_posts_and_is_idempotent(self):
        self.assertEqual(self.run_provision()["status"], "ready")
        writes = [c for c in self.calls if c[0] == "POST"]
        self.assertEqual(len(writes), 2)
        self.assertEqual({w[2]["name"] for w in writes}, {"04A - New Coffee"})
        self.assertEqual({w[1] for w in writes}, {"/channels/" + PROFILE + "/threads", "/channels/" + IMAGES + "/threads"})
        self.assertEqual(writes[0][2]["applied_tags"], ["tag-kh"])
        self.assertNotIn(self.profile["internalNotes"], json.dumps(self.calls))
        self.assertNotIn(self.profile["notesForAi"], json.dumps(self.calls))
        self.assertEqual(set(json.loads(self.state()["channels"])), {"profile", "images"})
        before = len(self.calls)
        self.assertEqual(self.run_provision()["status"], "ready")
        self.assertEqual(len(self.calls), before)

    def test_existing_posts_even_archived_are_reused_without_writes(self):
        self.threads += [{"id": "1800000000000000201", "name": "04A - New Coffee", "parent_id": PROFILE, "archived": True},
                         {"id": "1800000000000000202", "name": "04A - New Coffee", "parent_id": IMAGES}]
        self.assertEqual(self.run_provision()["status"], "ready")
        self.assertEqual([c for c in self.calls if c[0] == "POST"], [])

    def test_numbering_counts_existing_forum_posts(self):
        self.threads.append({"id": "1800000000000000301", "name": "04A - Other", "parent_id": PROFILE})
        self.assertEqual(self.run_provision()["status"], "ready")
        self.assertIn("05A - New Coffee", {c[2]["name"] for c in self.calls if c[0] == "POST"})

    def test_lost_post_receipt_never_creates_duplicate(self):
        self.fail = lambda method, path, payload: method == "POST"
        self.assertEqual(self.run_provision()["status"], "unknown")
        self.assertEqual(self.state()["pending_name"], "profile")
        self.fail = None
        count = len([c for c in self.calls if c[0] == "POST"])
        self.assertEqual(self.run_provision()["status"], "unknown")
        self.assertEqual(len([c for c in self.calls if c[0] == "POST"]), count)
        self.threads.append({"id": "1800000000000000500", "name": "04A - New Coffee", "parent_id": PROFILE})
        self.assertEqual(self.run_provision()["status"], "ready")
        self.assertEqual(len([c for c in self.calls if c[0] == "POST"]), count + 1)

    def test_live_lease_blocks_second_request_and_denied_brand_or_session_never_calls_discord(self):
        self.db.execute("UPDATE studio_discord SET lease_until='2099-01-01',status='running'")
        self.db.commit()
        self.assertEqual(self.run_provision()["status"], "running")
        with self.assertRaises(PermissionError):
            self.run_provision(actor="client")
        with self.assertRaises(PermissionError):
            self.run_provision(customer_id="b")
        self.assertEqual(self.calls, [])

    def test_missing_forum_stops_before_writes(self):
        self.remote = [c for c in self.remote if c["id"] != IMAGES]
        self.assertEqual(self.run_provision()["status"], "failed")
        self.assertEqual([c for c in self.calls if c[0] == "POST"], [])

    def test_role_and_assignment_are_rechecked_after_read_before_creating_channels(self):
        checks = 0

        def current_actor(db, request):
            nonlocal checks
            checks += 1
            return {"id": "u", "username": "admin", "role": "ADMIN" if checks == 1 else "MODERATOR"}

        def current_customer(db, actor, customer_id):
            if actor["role"] != "ADMIN":
                raise PermissionError("Assignment removed")
            return self.customer_for(db, actor, customer_id)

        with self.assertRaises(PermissionError):
            provision_brand(SimpleNamespace(BRAIN_ROOT=Path(self.tmp.name)), self.path,
                            {"actor": "admin", "customerId": "a"}, current_actor, current_customer,
                            lambda db, id: (1, self.profile), self.transport, GUILD)
        self.assertEqual([c for c in self.calls if c[0] == "POST"], [])

    def test_category_numbering_separates_internal_and_customer_years(self):
        names = ["0A - CRM - PKD", "0C - CRM - Studio", "03A - CRM - Old", "01B - CRM - Next"]
        self.assertEqual(new_category_name(names, "internal", "Internal", 2026), "0D - CRM - Internal")
        self.assertEqual(new_category_name(names, "customer", "Client", 2026), "04A - CRM - Client")
        self.assertEqual(new_category_name(names, "customer", "Client", 2027), "02B - CRM - Client")
