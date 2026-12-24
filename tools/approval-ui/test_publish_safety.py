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
    def test_page_after_reel_requires_separate_receipt(self):
        rel='brand/bai-nhap/one.md'
        file=self.post.parent.parent/'test.mp4'
        file.write_bytes(b'video')
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf8'))
        meta.update(video=file.name,video_sha256=e.hashlib.sha256(b'video').hexdigest(),
                    video_targets=['reels','page'],images=[],publishing_started_at=self.fmt(self.now))
        self.write(**meta)
        self.assertFalse(e.video_receipt(rel,'valid','reels','12')['published'])
        self.assertFalse(e.video_receipt(rel,'valid','story','45')['ok'])
        self.assertFalse(e.video_receipt(rel,'valid','reels','12')['ok'])
        self.assertTrue(e.video_receipt(rel,'valid','page','45')['published'])
        saved,_=e.parse_frontmatter(self.post.read_text(encoding='utf8'))
        self.assertEqual(saved['video_id_reels'],'12')
        self.assertEqual(saved['video_id_page'],'45')


    def test_video_requires_all_receipts(self):
        rel='brand/bai-nhap/one.md'
        file=self.post.parent.parent/'test.mp4'
        file.write_bytes(b'video')
        meta,body=e.parse_frontmatter(self.post.read_text(encoding='utf8'))
        meta.update(video=file.name,video_sha256=e.hashlib.sha256(b'video').hexdigest(),video_targets=['reels','page'],images=[],publishing_started_at=self.fmt(self.now))
        self.write(**meta)
        self.assertFalse(e.video_receipt(rel,'valid','page','13')['ok'])
        self.assertFalse(e.video_receipt(rel,'wrong','reels','12')['ok'])
        self.assertFalse(e.video_receipt(rel,'valid','reels','12')['published'])
        self.assertFalse(e.video_receipt(rel,'valid','reels','12')['ok'])
        self.assertFalse(e.mark_publish_result(rel,'valid','123_12')['ok'])
        self.assertTrue(e.video_receipt(rel,'valid','page','13')['published'])
        self.assertFalse(e.video_receipt(rel,'valid','page','13')['ok'])
        saved,_=e.parse_frontmatter(self.post.read_text(encoding='utf8'))
        self.assertEqual((saved['video_id_reels'],saved['video_id_page']),('12','13'))
        self.assertNotEqual(e.approval_digest(meta,body),e.approval_digest(dict(meta,video_targets=['page']),body))
        file.write_bytes(b'changed')
        with self.assertRaises(ValueError): e.video_file(meta,file.parent)

    def test_expired_schedule_is_never_immediate(self):
        with self.assertRaises(ValueError): e.resolve_publish_time({'scheduled_at':self.fmt(self.now-timedelta(hours=1))}, {})
    def test_schedule_requires_admin_evidence(self):
        self.write(status='Đã duyệt',scheduled_at=self.fmt(self.now+timedelta(days=1)))
        with patch.object(e,'create_javis_job') as create:
            self.assertFalse(e.schedule_publish(self.post,'test')['ok']); create.assert_not_called()
    def test_missing_token_rejected(self):
        self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','')['ok'])
    def test_audit_allows_approved_backlog_and_preapproval_schedule(self):
        self.write(status='Đã duyệt', scheduled_at='', admin_approved_by='Admin', admin_approved_at=self.fmt(self.now))
        result=e.audit_publishing()
        self.assertEqual(result['problem_count'],0)
        self.write(status='Chờ duyệt', scheduled_at=self.fmt(self.now+timedelta(days=1)))
        result=e.audit_publishing()
        self.assertEqual(result['problem_count'],0)

    def test_admin_approves_overdue_post_and_requires_reschedule_before_queued(self):
        self.write(status='Chờ duyệt',scheduled_at=self.fmt(self.now-timedelta(hours=1)))
        result=e.apply_decision({'username':'admin','role':'admin'},'brand/bai-nhap/one.md','approve','')
        self.assertTrue(result['ok']);self.assertFalse(result['schedule']['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'],'Đã duyệt');self.assertTrue(meta.get('scheduled_at'))
        self.assertIn('chưa hẹn được giờ đăng',result['message'])

    def test_customer_approval_schedules_valid_post_and_holds_overdue_at_approved(self):
        self.write(status='Chờ khách duyệt',scheduled_at=self.fmt(self.now-timedelta(hours=1)),
            admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        result=e.apply_decision({'username':'client','role':'customer','fanpages':['brand']},'brand/bai-nhap/one.md','approve','')
        self.assertTrue(result['ok']);self.assertFalse(result['schedule']['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'],'Đã duyệt')
        self.assertIn('xếp lại lịch đăng',result['message'])

    def test_schedule_job_requires_manual_date_after_approval(self):
        self.write(status='Đã duyệt',scheduled_at='')
        with patch.object(e,'create_javis_job') as create:
            result=e.schedule_publish(self.post,'test')
        self.assertFalse(result['ok']);create.assert_not_called()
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

    def test_legacy_force_flag_cannot_bypass_recent_publish_or_uncertain_result(self):
        meta, body=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        meta['publish_force_now']='1';e.write_post(self.post,meta,body)
        self.other(status='Đã đăng',published_at=self.fmt(self.now-timedelta(hours=1)))
        with patch.object(e,'create_javis_job',return_value={'ok':True,'id':'new'}), patch.object(e,'chat_id_from_sop',return_value='test'), patch.object(e.subprocess,'run',side_effect=self.clean):
            self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/one.md','valid').get('deferred'))
        self.other(status='Chờ đăng',publish_at=self.fmt(self.now),publish_uncertain='1')
        meta.update(publish_at=self.fmt(self.now-timedelta(minutes=1)),publish_token='valid');e.write_post(self.post,meta,body)
        with patch.object(e.subprocess,'run',side_effect=self.clean) as cleaner:
            self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok']); cleaner.assert_not_called()

    def test_publish_now_obeys_gap_before_cancelling_old_job(self):
        self.other(status='Đã đăng',published_at=self.fmt(self.now-timedelta(hours=1)))
        with patch.object(e,'cancel_javis_job') as cancel, patch.object(e,'create_javis_job') as create:
            self.assertFalse(e.publish_now_admin(self.post,'admin')['ok']);cancel.assert_not_called();create.assert_not_called()

    def test_valid_worker_token_cannot_bypass_pending_cancel_or_uncertain_self(self):
        meta,body=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        for marker,value in [('publish_cancel_pending','old-job'),('publish_uncertain','1')]:
            with self.subTest(marker=marker):
                e.write_post(self.post,{**meta,'publish_force_now':'1',marker:value},body)
                with patch.object(e.subprocess,'run',side_effect=self.clean) as cleaner,patch.object(e,'create_javis_job') as create:
                    self.assertFalse(e.cli_prepare_publish('brand/bai-nhap/one.md','valid')['ok']);cleaner.assert_not_called();create.assert_not_called()

    def test_schedule_change_allowed_before_customer_review_finishes(self):
        self.write(status='Chờ khách duyệt', scheduled_at=self.fmt(self.now-timedelta(hours=1)))
        self.assertFalse(e.set_post_schedule('brand/bai-nhap/one.md', self.fmt(self.now-timedelta(hours=1)), 'Admin')['ok'])
        future=self.fmt(self.now+timedelta(days=1))
        self.assertTrue(e.set_post_schedule('brand/bai-nhap/one.md', future, 'Admin')['ok'])
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'],'Chờ khách duyệt'); self.assertEqual(meta['scheduled_at'], future)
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

    def test_audit_reports_pending_cancel_uncertain_and_schedule_warnings_safely(self):
        import json
        meta,body=e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        for field,value in [('publish_cancel_pending','private-job'),('publish_uncertain','1'),('schedule_error','private-token response')]:
            with self.subTest(field=field):
                e.write_post(self.post,{**meta,field:value},body)
                before=self.post.read_bytes();result=e.audit_publishing()
                self.assertEqual(result['problem_count'],1)
                self.assertTrue(any('đối soát' in warning for warning in result['posts'][0]['problems']))
                output=json.dumps(result,ensure_ascii=False)
                for private in ('private-job','private-token','Caption','publish_token'):self.assertNotIn(private,output)
                self.assertEqual(self.post.read_bytes(),before)

    def test_cli_cannot_claim_admin_role_without_web_session(self):
        with patch.dict(e.os.environ, {}, clear=True):
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','admin','admin')
    def test_actual_web_session_and_assigned_page_are_required(self):
        import sqlite3
        db_path=self.root/'web.sqlite'
        with closing(sqlite3.connect(db_path)) as db, db:
            db.executescript("CREATE TABLE users (id TEXT, username TEXT, role TEXT, is_active INTEGER); CREATE TABLE sessions (id TEXT, user_id TEXT, expires_at TEXT, pin_verified_until TEXT); CREATE TABLE customers (id TEXT, javis_client_slug TEXT); CREATE TABLE user_fanpage_access (user_id TEXT, customer_id TEXT);")
            db.execute("INSERT INTO users VALUES ('u','mod','MODERATOR',1)")
            db.execute("INSERT INTO sessions VALUES (?, 'u', '2099-01-01T00:00:00.000Z', '2098-01-01T00:00:00.000Z')", (e.hashlib.sha256(b'session').hexdigest(),))
            db.execute("INSERT INTO customers VALUES ('c','brand')")
        with patch.dict(e.os.environ, {'PK_WEB_SESSION_TOKEN':'session','PK_WEB_DB_PATH':str(db_path)}):
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','mod','admin')
            with closing(sqlite3.connect(db_path)) as db, db: db.execute("INSERT INTO user_fanpage_access VALUES ('u','c')")
            self.assertEqual(e.require_web_actor('brand/bai-nhap/one.md','mod','admin')['username'],'mod')
            with self.assertRaises(PermissionError): e.require_web_actor('brand/bai-nhap/one.md','fake','admin')
    def test_admin_then_customer_approval_schedules_once_valid(self):
        self.write(status='Chờ duyệt',scheduled_at=self.fmt(self.now+timedelta(days=1)))
        with patch.object(e,'needs_customer_approval',return_value=True), patch.object(e,'create_javis_job',return_value={'ok':True,'id':'job'}), patch.object(e,'chat_id_from_sop',return_value='test'):
            result=e.apply_decision({'role':'admin','username':'admin'},'brand/bai-nhap/one.md','approve','')
            self.assertTrue(result['ok']); self.assertNotIn('schedule',result)
            meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['status'],'Chờ khách duyệt')
            result=e.apply_decision({'role':'customer','username':'client','fanpages':['brand']},'brand/bai-nhap/one.md','approve','')
            self.assertTrue(result['ok']); self.assertTrue(result['schedule']['ok'])
            meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8')); self.assertEqual(meta['status'],'Chờ đăng')
            self.assertTrue(meta['admin_approved_by']); self.assertTrue(meta['customer_approved_by'])
            e.create_javis_job.assert_called_once()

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

    def test_auto_uses_next_preferred_window_instead_of_drifting_by_minutes(self):
        self.write(status='Đã duyệt',admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        fixed=datetime(2026,11,30,9,0)
        self.other(status='Chờ đăng',publish_at='2026-11-30 12:00')
        with patch.object(e,'publish_now',return_value=fixed):
            result=e.set_post_schedule('brand/bai-nhap/one.md','auto','admin')
        self.assertTrue(result['ok']); self.assertEqual(result['scheduledAt'],'2026-12-01T12:00:00+07:00')
    def test_bulk_preserves_future_schedules_and_requires_manual_conflict_resolution(self):
        self.write(status='Đã duyệt', scheduled_at='2026-11-30 12:00',admin_approved_by='Admin',admin_approved_at='2026-11-29 12:00')
        other=self.other('two',status='Đã duyệt',scheduled_at='2026-11-30 12:00')
        with patch.object(e,'publish_now',return_value=datetime(2026,11,30,9,0)):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'admin')
        self.assertTrue(result['ok']); self.assertEqual(len(result['items']),0)
        times=[e.parse_dt(e.parse_frontmatter(p.read_text(encoding='utf-8'))[0]['scheduled_at']) for p in [self.post,other]]
        self.assertEqual(times[1],times[0])
        self.assertEqual(e.parse_frontmatter(other.read_text(encoding='utf-8'))[0]['status'],'Đã duyệt')
    def test_bulk_rolls_back_if_any_source_write_fails(self):
        self.write(status='Đã duyệt'); self.other('two',status='Đã duyệt')
        before={p:p.read_bytes() for p in self.post.parent.glob('*.md')}
        original=e.write_post
        calls=[]
        def failing(target,meta,body):
            calls.append(target)
            if len(calls)==2: raise OSError('disk error')
            return original(target,meta,body)
        with patch.object(e,'write_post',side_effect=failing):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'admin')
        self.assertFalse(result['ok'])
        for p,raw in before.items(): self.assertEqual(p.read_bytes(),raw)

    def test_batch_mirrors_database_under_lock_and_rolls_back_missing_mapping(self):
        import sqlite3
        db_path=self.root/'mirror.sqlite'
        self.write(status='Đã duyệt'); self.other('two',status='Đã duyệt')
        with closing(sqlite3.connect(db_path)) as db, db:
            db.execute('CREATE TABLE content_items (javis_item_id TEXT, scheduled_at TEXT, updated_at TEXT)')
            db.execute("INSERT INTO content_items VALUES ('brand/bai-nhap/one.md','old','old')")
        before={p:p.read_bytes() for p in self.post.parent.glob('*.md')}
        with patch.dict(e.os.environ, {'PK_WEB_DB_PATH':str(db_path)}):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'admin')
            self.assertFalse(result['ok'])
            for p,raw in before.items(): self.assertEqual(p.read_bytes(),raw)
            with closing(sqlite3.connect(db_path)) as db, db:
                self.assertEqual(db.execute('SELECT scheduled_at FROM content_items').fetchone()[0],'old')
                db.execute("INSERT INTO content_items VALUES ('brand/bai-nhap/two.md','old','old')")
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'admin')
            self.assertTrue(result['ok']); self.assertTrue(result['mirrorUpdated'])
            with closing(sqlite3.connect(db_path)) as db:
                dates=[r[0] for r in db.execute('SELECT scheduled_at FROM content_items')]
                self.assertTrue(all(d.endswith('Z') for d in dates))
                self.assertGreaterEqual(abs(datetime.fromisoformat(dates[0])-datetime.fromisoformat(dates[1])),timedelta(hours=4))

    def test_cancel_javis_job_treats_not_found_as_cancelled(self):
        with patch.object(e, '_post_javis', return_value={'ok': False, 'error': 'not found'}):
            self.assertTrue(e.cancel_javis_job('r_expired'))
        with patch.object(e, '_post_javis', return_value={'ok': False, 'error': 'server busy'}):
            self.assertFalse(e.cancel_javis_job('r_busy'))

    def test_verified_not_posted_failure_does_not_lock_fanpage(self):
        with patch.object(e.subprocess, 'run', side_effect=self.clean):
            self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/one.md', 'valid')['ok'])
        res = e.mark_publish_result(
            'brand/bai-nhap/one.md',
            'valid',
            '',
            'Facebook API loi khi dang anh (fb_page_photo): unexpected error. Da doi soat fb_page_posts: khong co bai nay tren Trang.',
        )
        self.assertFalse(res['ok'])
        meta, _ = e.parse_frontmatter(self.post.read_text(encoding='utf-8'))
        self.assertEqual(meta['status'], 'Đã duyệt')
        self.assertEqual(meta['publish_uncertain'], '')
        self.assertEqual(meta['publishing_started_at'], '')
        self.assertEqual(meta['publish_job_id'], '')
        # A second post on the same Fanpage must NOT be blocked.
        other = self.other(
            'two',
            status='Chờ đăng',
            publish_token='two',
            publish_at=self.fmt(self.now - timedelta(minutes=1)),
            scheduled_at=self.fmt(self.now - timedelta(minutes=1)),
            admin_approved_at=self.fmt(self.now - timedelta(days=1)),
            admin_approved_by='Admin',
        )
        m2, b2 = e.parse_frontmatter(other.read_text(encoding='utf-8'))
        m2['approval_digest'] = e.approval_digest(m2, b2)
        e.write_post(other, m2, b2)
        with patch.object(e.subprocess, 'run', side_effect=self.clean):
            self.assertTrue(e.cli_prepare_publish('brand/bai-nhap/two.md', 'two')['ok'])

if __name__=='__main__': unittest.main()
