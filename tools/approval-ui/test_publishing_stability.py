import importlib.util
import json
import sqlite3
import unittest
import urllib.error
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from test_cycle_schedule import CycleEngineTests
from test_runtime_binding import RuntimeBindingTests

_cycle_setup = CycleEngineTests.setUp
_cycle_add_post = CycleEngineTests.add_post
_cycle_write_approved = CycleEngineTests.write_approved
_runtime_setup = RuntimeBindingTests.setUp
del CycleEngineTests, RuntimeBindingTests


def load_engine(test):
    manager = patch.dict(__import__('os').environ, test.env)
    manager.start(); test.addCleanup(manager.stop)
    spec = importlib.util.spec_from_file_location('stability_engine', test.bundled)
    engine = importlib.util.module_from_spec(spec); spec.loader.exec_module(engine)
    return engine


def verified_fixture(test):
    with closing(sqlite3.connect(test.db_path)) as db, db:
        columns = {row[1] for row in db.execute('PRAGMA table_info(sessions)')}
        if 'pin_verified_until' not in columns:
            db.execute('ALTER TABLE sessions ADD COLUMN pin_verified_until TEXT')
        db.execute("UPDATE sessions SET pin_verified_until='2098-01-01T00:00:00.000Z'")


class DeliveryOutcomeTests(unittest.TestCase):
    def setUp(self):
        _runtime_setup(self)
        self.engine = load_engine(self)

    def test_only_positive_receipt_with_id_is_accepted(self):
        for response, outcome in [({'ok': True, 'id': 'job'}, 'accepted'),
                                  ({'ok': False, 'error': 'denied'}, 'rejected'),
                                  ({'ok': True}, 'unknown'), ({}, 'unknown'),
                                  ({'ok': True, 'id': True}, 'unknown'),
                                  ({'raw': []}, 'unknown')]:
            with self.subTest(response=response), patch.object(self.engine, '_post_javis', return_value=response):
                result = self.engine.create_javis_job('task', 'label', 'agent', None, 'chat')
                self.assertEqual(result.get('outcome'), outcome)
                self.assertEqual(result['ok'], outcome == 'accepted')

    def test_transport_and_ambiguous_http_errors_are_unknown(self):
        for error in [TimeoutError('response lost')] + [urllib.error.HTTPError('http://fixture', code, 'error', {}, None) for code in (408, 409, 429, 500)]:
            with self.subTest(error=error), patch.object(self.engine, '_post_javis', side_effect=error):
                self.assertEqual(self.engine.create_javis_job('task', 'label', 'agent', None, 'chat').get('outcome'), 'unknown')
        with patch.object(self.engine, '_post_javis', side_effect=urllib.error.HTTPError('http://fixture', 403, 'denied', {}, None)):
            self.assertEqual(self.engine.create_javis_job('task', 'label', 'agent', None, 'chat').get('outcome'), 'rejected')

    def test_malformed_scheduler_json_is_not_a_negative_ack(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self): return b'not-json'
        class Opener:
            def open(self, *args, **kwargs): return Response()
        with patch.object(self.engine.urllib.request, 'build_opener', return_value=Opener()):
            result = self.engine.create_javis_job('task', 'label', 'agent', None, 'chat')
        self.assertEqual(result.get('outcome'), 'unknown')

    def test_ambiguous_force_hint_never_resubmits(self):
        with patch.object(self.engine, '_post_javis', return_value={'can_force':True}) as send:
            self.assertEqual(self.engine.create_javis_job('task', 'label', 'agent', None, 'chat')['outcome'], 'unknown')
            self.assertEqual(send.call_count, 1)

    def test_cancellation_requires_explicit_positive_ack(self):
        for reply in ({'ok':'false'}, {'ok':1}, {}, {'ok':False}):
            with self.subTest(reply=reply), patch.object(self.engine, '_post_javis', return_value=reply):
                self.assertFalse(self.engine.cancel_javis_job('fixture-job'))


class PythonPinBoundaryTests(unittest.TestCase):
    def setUp(self):
        _runtime_setup(self)
        self.engine = load_engine(self)

    def gates(self):
        from cycle_schedule import read_web_actor
        self.engine.require_web_admin('admin')
        self.engine.require_web_actor('brand/bai-nhap/one.md', 'admin', 'admin')
        with closing(sqlite3.connect(self.db_path)) as db:
            db.row_factory = sqlite3.Row
            read_web_actor(db, 'c', 'admin')

    def test_all_web_gates_require_current_canonical_pin_window(self):
        verified_fixture(self)
        self.gates()
        for value in (None, '', '2000-01-01T00:00:00.000Z', 'not-a-date', '2098-01-01',
                      '2098-01-01T00:00:00+00:00', '2098-02-30T00:00:00.000Z', '2100-01-01T00:00:00.000Z'):
            with self.subTest(value=value):
                with closing(sqlite3.connect(self.db_path)) as db, db:
                    db.execute('UPDATE sessions SET pin_verified_until=?', (value,))
                for gate in (lambda: self.engine.require_web_admin('admin'),
                             lambda: self.engine.require_web_actor('brand/bai-nhap/one.md', 'admin', 'admin')):
                    with self.assertRaises(PermissionError): gate()
                from cycle_schedule import read_web_actor
                with closing(sqlite3.connect(self.db_path)) as db:
                    db.row_factory = sqlite3.Row
                    with self.assertRaises(PermissionError): read_web_actor(db, 'c', 'admin')

    def test_legacy_schema_without_pin_column_fails_closed(self):
        with closing(sqlite3.connect(self.db_path)) as db:
            if any(row[1] == 'pin_verified_until' for row in db.execute('PRAGMA table_info(sessions)')):
                db.execute('ALTER TABLE sessions DROP COLUMN pin_verified_until')
        with self.assertRaises(PermissionError): self.engine.require_web_admin('admin')


class CycleCheckpointTests(unittest.TestCase):
    add_post = _cycle_add_post
    write_approved = _cycle_write_approved

    def setUp(self):
        _cycle_setup(self)
        verified_fixture(self)
        self.engine = load_engine(self)

    def queued(self, pid, file):
        target = self.root / 'fanpages' / file
        self.engine.write_post(target, {'title': pid, 'status': 'Chờ đăng', 'publish_at': '2000-01-01 12:00',
            'scheduled_at': '2000-01-01 12:00', 'publish_job_id': 'job-' + pid, 'publish_token': 'token-' + pid}, 'Caption')
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE content_items SET status='scheduled',scheduled_at='2000-01-01T05:00:00.000Z' WHERE id=?", (pid,))
        return target

    def apply(self):
        from cycle_schedule import apply_cycle
        return apply_cycle(self.engine, 'cycle', 'admin')

    def assert_cancelled(self, target, pid):
        meta, _ = self.engine.parse_frontmatter(target.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'], 'Chờ duyệt')
        self.assertFalse(meta.get('publish_job_id')); self.assertFalse(meta.get('publish_token'))
        self.assertFalse(meta.get('publish_cancel_pending'))
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute('SELECT status FROM content_items WHERE id=?', (pid,)).fetchone()[0], 'pending_review')

    def test_second_cancel_failure_preserves_first_checkpoint_and_blocks_second(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        second = self.queued('p2', 'brand/bai-nhap/post-2.md')
        calls = []
        def cancel(job):
            target = first if job == 'job-p1' else second
            meta, _ = self.engine.parse_frontmatter(target.read_text(encoding='utf-8'))
            self.assertEqual(meta.get('publish_cancel_pending'), job, 'Intent must be durable before the RPC')
            with closing(sqlite3.connect(self.db_path)) as db:
                self.assertIn('đối soát', db.execute('SELECT client_feedback FROM content_items WHERE id=?', ('p1' if target == first else 'p2',)).fetchone()[0])
            calls.append(job)
            return len(calls) == 1
        with patch.object(self.engine, 'cancel_javis_job', side_effect=cancel):
            result = self.apply()
        self.assertFalse(result['ok']); self.assert_cancelled(first, 'p1')
        meta, _ = self.engine.parse_frontmatter(second.read_text(encoding='utf-8'))
        self.assertEqual(meta.get('publish_cancel_pending'), 'job-p2')
        with patch.object(self.engine, 'cancel_javis_job') as cancel_again:
            self.assertFalse(self.apply()['ok']); cancel_again.assert_not_called()

    def test_failure_after_ack_never_restores_cancelled_job(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        original = self.engine.write_post
        def write(target, meta, body):
            if meta.get('scheduled_at', '').startswith(str(self.start.year)) and not meta.get('publish_cancel_pending'):
                raise OSError('write failed')
            return original(target, meta, body)
        with patch.object(self.engine, 'cancel_javis_job', return_value=True), patch.object(self.engine, 'write_post', side_effect=write):
            self.assertFalse(self.apply()['ok'])
        self.assert_cancelled(first, 'p1')

    def test_intent_write_failure_sends_no_cancel(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        before = first.read_bytes()
        with patch.object(self.engine, 'write_post', side_effect=OSError('write failed')), patch.object(self.engine, 'cancel_javis_job') as cancel:
            self.assertFalse(self.apply()['ok']); cancel.assert_not_called()
        self.assertEqual(first.read_bytes(), before)

    def test_crash_after_remote_ack_keeps_intent_and_blocks_worker_and_retry(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        with patch.object(self.engine, 'cancel_javis_job', side_effect=SystemExit('lost receipt')):
            with self.assertRaises(SystemExit): self.apply()
        meta, _ = self.engine.parse_frontmatter(first.read_text(encoding='utf-8'))
        self.assertEqual(meta.get('publish_cancel_pending'), 'job-p1')
        self.assertFalse(self.engine.cli_prepare_publish('brand/bai-nhap/one.md', 'token-p1')['ok'])
        with patch.object(self.engine, 'cancel_javis_job') as cancel:
            self.assertFalse(self.apply()['ok']); cancel.assert_not_called()

    def test_intent_mirror_failure_blocks_remote_cancel(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.executescript("CREATE TRIGGER fail_warning BEFORE UPDATE OF client_feedback ON content_items BEGIN SELECT RAISE(ABORT,'mirror failed'); END;")
        with patch.object(self.engine, 'cancel_javis_job') as cancel:
            self.assertFalse(self.apply()['ok']); cancel.assert_not_called()
        self.assertEqual(self.engine.parse_frontmatter(first.read_text(encoding='utf-8'))[0].get('publish_cancel_pending'),'job-p1')

    def test_checkpoint_write_failure_after_ack_retains_blocked_intent(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        original=self.engine.write_post
        def write(target,meta,body):
            if not meta.get('publish_cancel_pending'):raise OSError('receipt write failed')
            return original(target,meta,body)
        with patch.object(self.engine,'write_post',side_effect=write),patch.object(self.engine,'cancel_javis_job',return_value=True):
            self.assertFalse(self.apply()['ok'])
        self.assertEqual(self.engine.parse_frontmatter(first.read_text(encoding='utf-8'))[0].get('publish_cancel_pending'),'job-p1')

    def test_swap_sql_failure_never_restores_cancelled_job(self):
        from cycle_schedule import swap_cycle_post
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        self.add_post(6)
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("UPDATE publishing_slots SET content_item_id='p1' WHERE id='s0'")
            db.executescript("CREATE TRIGGER fail_swap BEFORE UPDATE ON publishing_slots BEGIN SELECT RAISE(ABORT,'slot failed'); END;")
        with patch.object(self.engine,'cancel_javis_job',return_value=True):
            self.assertFalse(swap_cycle_post(self.engine,'cycle','s0','p6',1,'admin')['ok'])
        self.assert_cancelled(first,'p1')
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0],'p1')

    def test_swap_audit_failure_after_commit_is_warning(self):
        from cycle_schedule import swap_cycle_post
        self.add_post(6)
        with patch.object(self.engine,'audit',side_effect=OSError('audit failed')):
            result=swap_cycle_post(self.engine,'cycle','s0','p6',1,'admin')
        self.assertTrue(result['ok'],result);self.assertIn('warning',result)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0],'p6')

    def test_sql_failure_after_ack_keeps_checkpoint(self):
        first = self.queued('p1', 'brand/bai-nhap/one.md')
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.executescript("CREATE TRIGGER fail_slot BEFORE UPDATE ON publishing_slots BEGIN SELECT RAISE(ABORT,'slot write failed'); END;")
        with patch.object(self.engine, 'cancel_javis_job', return_value=True):
            self.assertFalse(self.apply()['ok'])
        self.assert_cancelled(first, 'p1')

    def test_audit_failure_after_commit_is_warning_not_false_failure(self):
        with patch.object(self.engine, 'audit', side_effect=OSError('audit failed')):
            result = self.apply()
        self.assertTrue(result['ok'], result); self.assertIn('warning', result)


if __name__ == '__main__': unittest.main()
