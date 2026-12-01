import json
import sqlite3
import subprocess
import sys
import time
import unittest
from contextlib import closing

from test_runtime_binding import RuntimeBindingTests

_runtime_setup = RuntimeBindingTests.setUp
del RuntimeBindingTests


class BrandLinksCliTests(unittest.TestCase):
    def setUp(self):
        _runtime_setup(self)
        self.data = self.legacy.parent / 'data'
        self.data.mkdir()
        (self.data / 'meta_pages.json').write_text(json.dumps({
            'synced_at': '2026-12-01 12:00',
            'pages': [{'id': '123456', 'name': 'First page'}, {'id': '654321', 'name': 'Second page'}],
        }), encoding='utf-8')
        (self.data / 'meta_sync_requested.txt').write_text(str(time.time()), encoding='utf-8')

    def cli(self, *args, env=None, expected=0):
        result = subprocess.run([sys.executable, str(self.bundled), *args, '--actor-username', 'admin'],
            capture_output=True, text=True, encoding='utf-8', env=env or self.env, timeout=15,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_lists_brands_and_meta_pages_from_bound_runtime(self):
        data = self.cli('--brand-links')
        self.assertTrue(data['ok'])
        self.assertEqual(data['brands'][0]['slug'], 'brand')
        self.assertEqual(data['brands'][0]['page_name'], 'First page')
        self.assertEqual(data['pages'][0]['linked_slug'], 'brand')
        self.assertEqual(data['synced_at'], '2026-12-01 12:00')

    def test_link_and_unlink_update_only_connection_not_posts_or_legacy_code(self):
        post = self.post.read_bytes()
        legacy = self.legacy.read_bytes()
        self.assertTrue(self.cli('--link-brand', 'brand', '--page-id', '654321')['ok'])
        self.assertEqual(self.cli('--brand-links')['brands'][0]['page_id'], '654321')
        self.assertTrue(self.cli('--unlink-brand', 'brand')['ok'])
        self.assertFalse(self.cli('--brand-links')['brands'][0]['connected'])
        self.assertEqual(self.post.read_bytes(), post)
        self.assertEqual(self.legacy.read_bytes(), legacy)

    def test_sync_command_supports_existing_pending_request(self):
        data = self.cli('--request-meta-sync')
        self.assertTrue(data['ok'])
        self.assertTrue(data['already'])

    def test_mutations_reject_missing_session_and_non_admin_roles(self):
        connection = self.post.parent.parent / 'ket-noi.md'
        original = connection.read_bytes()
        commands = [('--link-brand', 'brand', '--page-id', '654321'), ('--unlink-brand', 'brand'), ('--request-meta-sync',)]
        for command in commands:
            self.assertFalse(self.cli(*command, env={**self.env, 'PK_WEB_SESSION_TOKEN': ''}, expected=1)['ok'])
        for role in ('DIRECTOR', 'MODERATOR', 'CUSTOMER'):
            with closing(sqlite3.connect(self.db_path)) as db, db:
                db.execute('UPDATE users SET role=?', (role,))
            for command in commands:
                self.assertFalse(self.cli(*command, expected=1)['ok'])
        self.assertEqual(connection.read_bytes(), original)

    def test_unknown_meta_page_is_rejected_without_connection_changes(self):
        connection = self.post.parent.parent / 'ket-noi.md'
        original = connection.read_bytes()
        self.assertFalse(self.cli('--link-brand', 'brand', '--page-id', '999999', expected=1)['ok'])
        self.assertEqual(connection.read_bytes(), original)

    def test_sync_rejects_expired_disabled_and_mismatched_admin_sessions(self):
        for statement in ("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z'", "UPDATE users SET is_active=0", "UPDATE users SET username='different-admin'"):
            with closing(sqlite3.connect(self.db_path)) as db, db:
                db.execute("UPDATE sessions SET expires_at='2099-01-01T00:00:00.000Z'")
                db.execute("UPDATE users SET is_active=1,username='admin'")
                db.execute(statement)
            self.assertFalse(self.cli('--request-meta-sync', expected=1)['ok'])

    def test_unlink_refuses_posts_already_waiting_to_publish(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\ntitle: "Queued post"\n---\nCaption\n', encoding='utf-8')
        connection = self.post.parent.parent / 'ket-noi.md'
        original = connection.read_bytes()
        self.assertFalse(self.cli('--unlink-brand', 'brand', expected=1)['ok'])
        self.assertEqual(connection.read_bytes(), original)

    def test_sync_dispatches_existing_job_and_marks_request_only_after_acceptance(self):
        marker = self.data / 'meta_sync_requested.txt'
        marker.unlink()
        script = """import importlib.util,json,sys
sys.path.insert(0,str(__import__('pathlib').Path(sys.argv[1]).parent))
s=importlib.util.spec_from_file_location('engine',sys.argv[1]);e=importlib.util.module_from_spec(s);s.loader.exec_module(e)
def enqueue(text,title,agent,when,chat):
    assert 'fb_pages_list' in text
    assert '--runtime-server' in text
    assert agent==e.PUBLISH_AGENT and when is None
    return {'ok':True,'id':'qa-meta-sync'}
e.create_javis_job=enqueue
sys.argv=[sys.argv[1],'--request-meta-sync','--actor-username','admin']
raise SystemExit(e.main())
"""
        result = subprocess.run([sys.executable, '-c', script, str(self.bundled)], capture_output=True, text=True,
            encoding='utf-8', env=self.env, timeout=15, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(json.loads(result.stdout)['ok'])
        self.assertTrue(marker.is_file())


if __name__ == '__main__':
    unittest.main()
