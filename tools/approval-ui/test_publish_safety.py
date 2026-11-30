import importlib.util
import tempfile
from contextlib import closing
import unittest
from pathlib import Path
from datetime import datetime, timedelta
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('publish_safety_engine', Path(__file__).with_name('server.py'))
e = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e)

class PublishSafetyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.post = self.root / 'brand' / 'bai-nhap' / 'one.md'
        self.post.parent.mkdir(parents=True)
        self.now = e.publish_now().replace(second=0, microsecond=0)
        for name, value in [('FANPAGES_DIR', self.root), ('DATA_DIR', self.root / '_data'),
            ('audit', lambda *a: None), ('sync_pending_queue_file', lambda: None),
            ('get_page_info', lambda p: {'slug':p.name,'name':p.name,'page_id':'123','connected':True}),
            ('needs_customer_approval', lambda s: False)]:
            p=patch.object(e,name,value); p.start(); self.addCleanup(p.stop)
        self.write(status='Chờ đăng', publish_token='valid', publish_at=self.fmt(self.now-timedelta(minutes=1)),
            scheduled_at=self.fmt(self.now-timedelta(minutes=1)), admin_approved_at=self.fmt(self.now-timedelta(days=1)), admin_approved_by='Admin')
    def fmt(self, d): return d.strftime('%Y-%m-%d %H:%M')
    def write(self, **meta):
        meta['approval_digest'] = e.approval_digest(meta, 'Caption')
        e.write_post(self.post, meta, 'Caption'); return meta
    def test_expired_schedule_is_never_immediate(self):
        with self.assertRaises(ValueError): e.resolve_publish_time({'scheduled_at':self.fmt(self.now-timedelta(hours=1))}, {})
    def test_schedule_requires_admin_evidence(self):
        self.write(status='Đã duyệt',scheduled_at=self.fmt(self.now+timedelta(days=1)))
        with patch.object(e,'create_javis_job') as create:
            self.assertFalse(e.schedule_publish(self.post,'test')['ok']); create.assert_not_called()
    def test_missing_token_rejected(self):
        self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','')['ok'])
    def test_approval_checks_expiry_before_writing_stamp(self):
        self.write(status='Chờ duyệt',scheduled_at=self.fmt(self.now-timedelta(hours=1)))
        before=self.post.read_text(encoding='utf-8')
        with self.assertRaises(ValueError): e.apply_decision({'username':'admin','role':'admin'},'brand/bai-nhap/one.md','approve','')
        self.assertEqual(before,self.post.read_text(encoding='utf-8'))
    def test_future_job_cannot_publish_early(self):
        m,b=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); m['publish_at']=self.fmt(self.now+timedelta(days=1)); e.write_post(self.post,m,b)
        self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok'])

    def other(self, name='other', **meta):
        target=self.post.with_name(name+'.md'); e.write_post(target, meta, 'Other'); return target
    def clean(self, args, **kwargs):
        Path(args[args.index('--out')+1]).write_text('Caption', encoding='utf-8')
    def test_valid_post_claims_once_and_marks_only_correct_page(self):
        with patch.object(e.subprocess,'run',side_effect=self.clean):
            self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok'])
            self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok'])
        self.assertFalse(e.mark_publish_result('brand/bai-nhap/one.md','', '123_456')['ok'])
        self.assertFalse(e.mark_publish_result('brand/bai-nhap/one.md','valid', '999_456')['ok'])
        self.assertTrue(e.mark_publish_result('brand/bai-nhap/one.md','valid', '123_456')['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'],'Đã đăng'); self.assertTrue(meta['published_at'])
    def test_unapproved_and_changed_content_never_reach_cleaner(self):
        for changes in [{'admin_approved_by':''},{'approval_digest':'wrong'},{'requires_customer_approval':'1'}]:
            m,b=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); m.update(changes); e.write_post(self.post,m,b)
            with patch.object(e.subprocess,'run') as clean:
                self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok']); clean.assert_not_called()
    def test_recent_publish_defers_late_jobs_into_distinct_slots(self):
        self.other(status='Đã đăng',published_at=self.fmt(self.now-timedelta(hours=1)))
        with patch.object(e,'create_javis_job',return_value={'ok':True,'id':'new'}), patch.object(e,'chat_id_from_sop',return_value='test'):
            result=e.cli_prepare_publish('brand/bai-nhap/one.md','valid')
            self.assertTrue(result.get('deferred')); self.assertGreaterEqual(e.parse_dt(result['publish_at']),self.now+timedelta(hours=3))
            # A second overdue post must skip the already reserved slot.
            first_time=e.parse_dt(result['publish_at'])
            meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
            second=self.other('two',**{**meta,'publish_token':'two','publish_at':self.fmt(self.now-timedelta(hours=1)),'scheduled_at':self.fmt(self.now-timedelta(hours=1))})
            e.write_post(second, {**meta,'publish_token':'two','publish_at':self.fmt(self.now-timedelta(hours=1)),'scheduled_at':self.fmt(self.now-timedelta(hours=1))}, 'Caption')
            result2=e.cli_prepare_publish('brand/bai-nhap/two.md','two')
            self.assertTrue(result2.get('deferred')); self.assertGreaterEqual(e.parse_dt(result2['publish_at'])-first_time,timedelta(hours=4))
    def test_inflight_other_worker_defers_and_ambiguous_failure_blocks(self):
        self.other(status='Chờ đăng',publish_at=self.fmt(self.now),publishing_started_at=self.fmt(self.now))
        with patch.object(e,'create_javis_job',return_value={'ok':True,'id':'new'}), patch.object(e,'chat_id_from_sop',return_value='test'):
            self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/one.md','valid').get('deferred'))
    def test_spacing_checks_actual_publish_and_page_scope(self):
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        meta['scheduled_at']=self.fmt(self.now+timedelta(hours=1))
        self.other(status='Đã đăng',published_at=self.fmt(self.now-timedelta(hours=1)))
        with self.assertRaisesRegex(ValueError,'4 giờ'): e.validate_review_schedule(self.post,meta)
    def test_failed_result_does_not_retry_unknown_facebook_outcome(self):
        with patch.object(e.subprocess,'run',side_effect=self.clean): self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok'])
        self.assertFalse(e.mark_publish_result('brand/bai-nhap/one.md','valid','', 'timeout')['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['publish_uncertain'],'1')
        self.assertTrue(meta['publishing_started_at'])
        self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok'])

    def test_schedule_change_revalidates_and_preserves_customer_review(self):
        self.write(status='Chờ khách duyệt', scheduled_at=self.fmt(self.now-timedelta(hours=1)))
        self.assertFalse(e.set_post_schedule('brand/bai-nhap/one.md', self.fmt(self.now-timedelta(hours=1)), 'Admin')['ok'])
        self.assertTrue(e.set_post_schedule('brand/bai-nhap/one.md', self.fmt(self.now+timedelta(days=1)), 'Admin')['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['status'],'Chờ khách duyệt')
    def test_two_concurrent_workers_only_one_receives_payload(self):
        from concurrent.futures import ThreadPoolExecutor
        with patch.object(e.subprocess,'run',side_effect=self.clean):
            with ThreadPoolExecutor(max_workers=2) as workers:
                results=list(workers.map(lambda _: e.cli_prepare_publish('brand/bai-nhap/one.md','valid'),range(2)))
        self.assertEqual(sum(bool(r['ok']) for r in results),1)
    def test_recalled_post_still_counts_toward_spacing(self):
        self.other(status='Sửa lại',last_published_at=self.fmt(self.now-timedelta(hours=1)))
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); meta['scheduled_at']=self.fmt(self.now+timedelta(hours=1))
        with self.assertRaisesRegex(ValueError,'4 giờ'): e.validate_review_schedule(self.post,meta)

    def test_audit_is_readonly_and_does_not_emit_tokens_or_captions(self):
        import json
        before=self.post.read_bytes()
        result=e.audit_publishing()
        self.assertEqual(before,self.post.read_bytes())
        output=json.dumps(result)
        self.assertNotIn('publish_token',output); self.assertNotIn('Caption',output)
        self.assertEqual(result['minimum_gap_hours'],4)

    def test_cli_cannot_claim_admin_role_without_web_session(self):
        with patch.dict(e.os.environ, {}, clear=True):
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','admin','admin')
    def test_actual_web_session_and_assigned_page_are_required(self):
        import sqlite3
        db_path=self.root/'web.sqlite'
        with closing(sqlite3.connect(db_path)) as db, db:
            db.executescript("CREATE TABLE users (id TEXT, username TEXT, role TEXT, is_active INTEGER); CREATE TABLE sessions (id TEXT, user_id TEXT, expires_at TEXT); CREATE TABLE customers (id TEXT, javis_client_slug TEXT); CREATE TABLE user_fanpage_access (user_id TEXT, customer_id TEXT);")
            db.execute("INSERT INTO users VALUES ('u','mod','MODERATOR',1)")
            db.execute("INSERT INTO sessions VALUES (?, 'u', '2099-01-01T00:00:00.000Z')", (e.hashlib.sha256(b'session').hexdigest(),))
            db.execute("INSERT INTO customers VALUES ('c','brand')")
        with patch.dict(e.os.environ, {'PK_WEB_SESSION_TOKEN':'session','PK_WEB_DB_PATH':str(db_path)}):
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','mod','admin')
            with closing(sqlite3.connect(db_path)) as db, db: db.execute("INSERT INTO user_fanpage_access VALUES ('u','c')")
            self.assertEqual(e.require_web_actor('brand/bai-nhap/one.md','mod','admin')['username'],'mod')
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','fake','admin')
    def test_admin_then_customer_approval_schedules_with_evidence(self):
        self.write(status='Chờ duyệt',scheduled_at=self.fmt(self.now+timedelta(days=1)))
        with patch.object(e,'needs_customer_approval',return_value=True), patch.object(e,'create_javis_job',return_value={'ok':True,'id':'job'}), patch.object(e,'chat_id_from_sop',return_value='test'):
            self.assertTrue(e.apply_decision({'role':'admin','username':'admin'},'brand/bai-nhap/one.md','approve','')['ok'])
            meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['status'],'Chờ khách duyệt')
            self.assertTrue(e.apply_decision({'role':'customer','username':'client','fanpages':['brand']},'brand/bai-nhap/one.md','approve','')['ok'])
            meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['status'],'Chờ đăng')
            self.assertTrue(meta['admin_approved_by']); self.assertTrue(meta['customer_approved_by'])

    def test_process_lock_serializes_independent_cli_processes(self):
        import subprocess, sys
        script = """import importlib.util,sys,time,os
from pathlib import Path
spec=importlib.util.spec_from_file_location('e',sys.argv[1]);e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)
e.DATA_DIR=Path(sys.argv[2])
with e.publishing_lock():
    with (e.DATA_DIR/'events').open('a') as f: f.write('enter\\n');f.flush()
    time.sleep(.15)
    with (e.DATA_DIR/'events').open('a') as f: f.write('exit\\n');f.flush()
"""
        # Decode the embedded newlines only in the child script's string literals.
        script=script.replace('\\\\n','\\n')
        children=[subprocess.Popen([sys.executable,'-c',script,str(Path(e.__file__).resolve()),str(self.root/'_data')], stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) for _ in range(2)]
        for child in children:
            _,err=child.communicate(timeout=10); self.assertEqual(child.returncode,0,err.decode(errors='replace'))
        self.assertEqual((self.root/'_data'/'events').read_text().splitlines(),['enter','exit','enter','exit'])

if __name__=='__main__': unittest.main()
