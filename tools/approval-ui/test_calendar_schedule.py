import importlib.util
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('calendar_engine', Path(__file__).with_name('server.py'))
e = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e)


class CalendarScheduleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve(); self.posts = self.root / 'brand/bai-nhap'; self.posts.mkdir(parents=True)
        self.db = self.root / 'web.sqlite'
        self.now = e.publish_now().replace(hour=7, minute=0, second=0, microsecond=0)
        with closing(sqlite3.connect(self.db)) as db, db:
            db.executescript('CREATE TABLE customers(id TEXT,javis_client_slug TEXT); CREATE TABLE content_items(id TEXT,customer_id TEXT,javis_item_id TEXT,status TEXT,scheduled_at TEXT,updated_at TEXT,client_feedback TEXT); CREATE TABLE publishing_cycles(id TEXT,customer_id TEXT,starts_on TEXT,ends_on TEXT,target_count INTEGER,version INTEGER,updated_at TEXT); CREATE TABLE publishing_slots(id TEXT,cycle_id TEXT,content_item_id TEXT,scheduled_at TEXT); INSERT INTO customers VALUES("c","brand");')
        for p in [patch.object(e,'FANPAGES_DIR',self.root), patch.object(e,'DATA_DIR',self.root/'data'),
                  patch.object(e,'audit'), patch.object(e,'sync_pending_queue_file'),
                  patch.object(e,'publish_now',lambda:self.now), patch.object(e,'needs_customer_approval',lambda _:False),
                  patch.object(e,'get_page_info',lambda _: {'slug':'brand','page_id':'123','connected':True,'name':'Brand','preferred_post_hours':['12:00','20:00']}),
                  patch.dict(e.os.environ,{'PK_WEB_DB_PATH':str(self.db)})]:
            p.start(); self.addCleanup(p.stop)

    def add_post(self, pid, **fields):
        meta={'title':pid,'status':'Đã duyệt',**fields}; e.write_post(self.posts/f'{pid}.md',meta,'Caption')
        with closing(sqlite3.connect(self.db)) as db, db:
            state={'Đã duyệt':'approved','Chờ đăng':'scheduled','Chờ duyệt':'pending_review','Chờ khách duyệt':'pending_client','Sửa lại':'changes_requested'}.get(meta['status'],'pending_review')
            db.execute('INSERT INTO content_items VALUES(?,?,?,?,?,NULL,NULL)',(pid,'c',f'brand/bai-nhap/{pid}.md',state,None))

    def read(self,pid):return e.parse_frontmatter((self.posts/f'{pid}.md').read_text(encoding='utf-8'))[0]
    def fmt(self,time):return time.strftime('%Y-%m-%d %H:%M')

    def queued_post(self, pid):
        self.add_post(pid,status='Chờ đăng',scheduled_at=self.fmt(self.now-timedelta(hours=1)),publish_at=self.fmt(self.now-timedelta(hours=1)),publish_token=f'token-{pid}',publish_job_id=f'job-{pid}',admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        meta=self.read(pid);meta['approval_digest']=e.approval_digest(meta,'Caption');e.write_post(self.posts/f'{pid}.md',meta,'Caption')

    def assert_cancelled_state(self, pid):
        meta=self.read(pid)
        self.assertEqual(meta['status'],'Đã duyệt')
        self.assertFalse(meta.get('publish_job_id'));self.assertFalse(meta.get('publish_token'));self.assertFalse(meta.get('publish_at'))
        self.assertEqual(meta['scheduled_at'],self.fmt(self.now-timedelta(hours=1)))
        with closing(sqlite3.connect(self.db)) as db:
            row=db.execute('SELECT status,scheduled_at FROM content_items WHERE id=?',(pid,)).fetchone()
        self.assertEqual(row[0],'approved')
        self.assertEqual(datetime.fromisoformat(row[1].replace('Z','+00:00')), (self.now-timedelta(hours=1)).replace(tzinfo=timezone(timedelta(hours=7))))

    def test_manual_ignores_old_cycle_bounds_and_detaches_slot_atomically(self):
        self.add_post('one')
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute('INSERT INTO publishing_cycles VALUES("cycle","c","2000-01-01","2000-01-30",10,1,NULL)')
            db.execute('INSERT INTO publishing_slots VALUES("slot","cycle","one","2000-01-01T05:00:00Z")')
        time=self.fmt(self.now+timedelta(days=2))
        data=e.set_post_schedule('brand/bai-nhap/one.md',time,'Admin')
        self.assertTrue(data['ok'],data); self.assertEqual(self.read('one')['scheduled_at'],time)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertIsNone(db.execute('SELECT content_item_id FROM publishing_slots').fetchone()[0])
            self.assertEqual(db.execute('SELECT version FROM publishing_cycles').fetchone()[0],2)

    def test_preapproval_posts_can_be_scheduled(self):
        for offset, status in enumerate(('Chờ duyệt','Chờ khách duyệt','Sửa lại'), start=2):
            pid=status.replace(' ','-')
            self.add_post(pid,status=status)
            when=self.fmt(self.now+timedelta(days=offset))
            result=e.set_post_schedule(f'brand/bai-nhap/{pid}.md',when,'Admin')
            self.assertTrue(result['ok'],status)
            self.assertEqual(self.read(pid).get('scheduled_at'),when,status)

    def test_auto_preserves_future_schedule_and_spreads_daily(self):
        self.add_post('one',scheduled_at=self.fmt(self.now-timedelta(days=1)))
        fixed=self.fmt(self.now+timedelta(hours=5)); self.add_post('fixed',scheduled_at=fixed)
        self.add_post('two')
        data=e.set_post_schedules([f'brand/bai-nhap/{pid}.md' for pid in ['one','fixed','two']],'Admin')
        self.assertTrue(data['ok'],data); self.assertEqual(len(data['items']),2); self.assertEqual(self.read('fixed')['scheduled_at'],fixed)
        times=[e.parse_dt(item['scheduledAt'].replace('T',' ')[:16]) for item in data['items']]
        self.assertEqual(len(set(time.date() for time in times)),2)
        self.assertTrue(all(time.date()!=self.now.date() for time in times))
        self.assertGreaterEqual(times[1]-times[0],timedelta(days=1))

    def test_auto_uses_existing_quota_without_requiring_reservations(self):
        for pid in ['one','two','three']:self.add_post(pid)
        start=self.now.date(); end=start+timedelta(days=29)
        with closing(sqlite3.connect(self.db)) as db,db:db.execute('INSERT INTO publishing_cycles VALUES("cycle","c",?,?,10,1,NULL)',(str(start),str(end)))
        data=e.set_post_schedules([f'brand/bai-nhap/{pid}.md' for pid in ['one','two','three']],'Admin')
        self.assertTrue(data['ok'],data)
        times=[e.parse_dt(item['scheduledAt'].replace('T',' ')[:16]) for item in data['items']]
        self.assertGreaterEqual(times[1]-times[0],timedelta(days=3))

    def test_scheduled_post_requires_confirmed_cancellation_and_reschedules_valid_approval(self):
        self.add_post('one',status='Chờ đăng',scheduled_at=self.fmt(self.now-timedelta(hours=1)),publish_at=self.fmt(self.now-timedelta(hours=1)),publish_token='old',publish_job_id='job',admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        meta=self.read('one');meta['approval_digest']=e.approval_digest(meta,'Caption');e.write_post(self.posts/'one.md',meta,'Caption')
        with patch.object(e,'cancel_javis_job',return_value=True) as cancel, patch.object(e,'create_javis_job',return_value={'ok':True,'id':'job-new'}) as create:
            data=e.set_post_schedule('brand/bai-nhap/one.md',self.fmt(self.now+timedelta(days=1)),'Admin')
            self.assertTrue(data['ok'],data);cancel.assert_called_once_with('job');create.assert_called_once()
        meta=self.read('one');self.assertEqual(meta['status'],'Chờ đăng');self.assertEqual(meta['publish_job_id'],'job-new');self.assertNotEqual(meta['publish_token'],'old')
        self.assertEqual(meta['admin_approved_by'],'Admin')
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute('SELECT status FROM content_items WHERE id="one"').fetchone()[0],'scheduled')

    def test_unknown_claim_remains_blocked_even_when_cancellation_available(self):
        self.add_post('one',status='Chờ đăng',publish_job_id='job',publishing_started_at=self.fmt(self.now))
        with patch.object(e,'cancel_javis_job',return_value=True) as cancel:
            self.assertFalse(e.set_post_schedule('brand/bai-nhap/one.md',self.fmt(self.now+timedelta(days=1)),'Admin')['ok']);cancel.assert_not_called()

    def test_second_cancellation_failure_keeps_first_post_safely_cancelled_in_source_and_mirror(self):
        self.queued_post('one');self.queued_post('two')
        with patch.object(e,'cancel_javis_job',side_effect=[True,False]):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'Admin')
        self.assertFalse(result['ok']);self.assert_cancelled_state('one')
        self.assertEqual(self.read('two').get('publish_cancel_pending'),'job-two')
        with patch.object(e,'cancel_javis_job') as cancel:
            self.assertFalse(e.set_post_schedules(['brand/bai-nhap/two.md'],'Admin')['ok']);cancel.assert_not_called()
        self.assertIn('1',result['error'])

    def test_mirror_failure_does_not_restore_cancelled_job_identity(self):
        self.queued_post('one')
        with patch.object(e,'cancel_javis_job',return_value=True),patch.object(e,'mirror_web_schedules',side_effect=sqlite3.OperationalError('mirror failed')):
            result=e.set_post_schedule('brand/bai-nhap/one.md',self.fmt(self.now+timedelta(days=1)),'Admin')
        self.assertFalse(result['ok']);self.assert_cancelled_state('one')

    def test_source_write_failure_does_not_restore_cancelled_job_identity(self):
        self.queued_post('one')
        original=e.write_post
        def write(target,meta,body):
            if meta.get('scheduled_at')!=self.fmt(self.now-timedelta(hours=1)):raise OSError('source write failed')
            return original(target,meta,body)
        with patch.object(e,'cancel_javis_job',return_value=True),patch.object(e,'write_post',side_effect=write):
            result=e.set_post_schedule('brand/bai-nhap/one.md',self.fmt(self.now+timedelta(days=1)),'Admin')
        self.assertFalse(result['ok']);self.assert_cancelled_state('one')

    def test_lost_cancellation_receipt_is_visible_and_blocks_followup(self):
        self.queued_post('one')
        def crash(job):
            self.assertEqual(self.read('one').get('publish_cancel_pending'),'job-one')
            with closing(sqlite3.connect(self.db)) as db:
                self.assertIn('đối soát',db.execute('SELECT client_feedback FROM content_items WHERE id="one"').fetchone()[0])
            raise SystemExit('lost receipt')
        with patch.object(e,'cancel_javis_job',side_effect=crash):
            with self.assertRaises(SystemExit):e.set_post_schedules(['brand/bai-nhap/one.md'],'Admin')
        with patch.object(e,'cancel_javis_job') as cancel:
            self.assertFalse(e.set_post_schedules(['brand/bai-nhap/one.md'],'Admin')['ok']);cancel.assert_not_called()

    def test_audit_failure_after_commit_does_not_rollback_only_the_source(self):
        self.add_post('one')
        new_time=self.fmt(self.now+timedelta(days=1))
        with patch.object(e,'audit',side_effect=OSError('audit failed')):
            result=e.set_post_schedule('brand/bai-nhap/one.md',new_time,'Admin')
        self.assertTrue(result['ok'],result);self.assertEqual(self.read('one')['scheduled_at'],new_time)
        with closing(sqlite3.connect(self.db)) as db:
            saved=db.execute('SELECT scheduled_at FROM content_items WHERE id="one"').fetchone()[0]
        self.assertEqual(datetime.fromisoformat(saved.replace('Z','+00:00')),(self.now+timedelta(days=1)).replace(tzinfo=timezone(timedelta(hours=7))))

    def test_expired_perpetual_quota_uses_current_anchored_month_without_creating_slots(self):
        for pid in ['one','two']:self.add_post(pid)
        with closing(sqlite3.connect(self.db)) as db,db:
            db.executescript('ALTER TABLE publishing_cycles ADD COLUMN repeat_origin TEXT; ALTER TABLE publishing_cycles ADD COLUMN duration_months INTEGER;')
            db.execute('INSERT INTO publishing_cycles VALUES("cycle","c","2027-01-31","2027-02-27",10,1,NULL,"2027-01-31",1)')
        with patch.object(e,'publish_now',return_value=datetime(2027,3,1,7,0)):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'Admin')
        self.assertTrue(result['ok'],result)
        self.assertEqual([item['scheduledAt'] for item in result['items']],['2027-03-01T12:00:00+07:00','2027-03-04T20:00:00+07:00'])
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM publishing_cycles').fetchone()[0],1)
            self.assertEqual(db.execute('SELECT count(*) FROM publishing_slots').fetchone()[0],0)

    def test_later_stopped_plan_does_not_resurrect_older_perpetual_quota(self):
        for pid in ['one','two']:self.add_post(pid)
        with closing(sqlite3.connect(self.db)) as db,db:
            db.executescript('ALTER TABLE publishing_cycles ADD COLUMN repeat_origin TEXT; ALTER TABLE publishing_cycles ADD COLUMN duration_months INTEGER;')
            db.execute('INSERT INTO publishing_cycles VALUES("cycle","c","2027-01-31","2027-02-27",10,1,NULL,"2027-01-31",1)')
            db.execute('INSERT INTO publishing_cycles VALUES("stopped","c","2027-02-28","2027-03-01",10,1,NULL,NULL,NULL)')
        with patch.object(e,'publish_now',return_value=datetime(2027,3,2,7,0)):
            result=e.set_post_schedules(['brand/bai-nhap/one.md','brand/bai-nhap/two.md'],'Admin')
        self.assertTrue(result['ok'],result)
        self.assertEqual([item['scheduledAt'] for item in result['items']],['2027-03-02T12:00:00+07:00','2027-03-03T12:00:00+07:00'])

    def test_approved_post_auto_schedules_publish_job_on_save(self):
        self.add_post('one',status='Đã duyệt',admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        meta=self.read('one');meta['approval_digest']=e.approval_digest(meta,'Caption');e.write_post(self.posts/'one.md',meta,'Caption')
        with patch.object(e,'create_javis_job',return_value={'ok':True,'id':'job-1'}) as create:
            data=e.set_post_schedule('brand/bai-nhap/one.md',self.fmt(self.now+timedelta(days=1)),'Admin')
            self.assertTrue(data['ok'],data);create.assert_called_once()
        meta=self.read('one');self.assertEqual(meta['status'],'Chờ đăng');self.assertEqual(meta['publish_job_id'],'job-1')
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute('SELECT status FROM content_items WHERE id="one"').fetchone()[0],'scheduled')

    def test_approved_post_keeps_schedule_with_warning_when_job_creation_fails(self):
        self.add_post('one',status='Đã duyệt',admin_approved_by='Admin',admin_approved_at=self.fmt(self.now-timedelta(days=1)))
        meta=self.read('one');meta['approval_digest']=e.approval_digest(meta,'Caption');e.write_post(self.posts/'one.md',meta,'Caption')
        target_time=self.fmt(self.now+timedelta(days=1))
        with patch.object(e,'create_javis_job',return_value={'ok':False,'error':'Javis offline'}):
            data=e.set_post_schedule('brand/bai-nhap/one.md',target_time,'Admin')
            self.assertTrue(data['ok'],data);self.assertIn('Javis offline',data.get('warning',''))
        meta=self.read('one');self.assertEqual(meta['status'],'Đã duyệt');self.assertEqual(meta['scheduled_at'],target_time)

    def test_preapproval_posts_enforce_four_hour_gap(self):
        first_time=self.fmt(self.now+timedelta(days=2))
        self.add_post('one',status='Chờ khách duyệt',scheduled_at=first_time)
        self.add_post('two',status='Chờ khách duyệt')
        conflict=e.set_post_schedule('brand/bai-nhap/two.md',first_time,'Admin')
        self.assertFalse(conflict['ok'])
        self.assertIn('4 giờ',conflict.get('error',''))
        near=self.fmt(self.now+timedelta(days=2,hours=3))
        conflict_near=e.set_post_schedule('brand/bai-nhap/two.md',near,'Admin')
        self.assertFalse(conflict_near['ok'])
        self.assertIn('4 giờ',conflict_near.get('error',''))
        ok_time=self.fmt(self.now+timedelta(days=2,hours=4))
        ok=e.set_post_schedule('brand/bai-nhap/two.md',ok_time,'Admin')
        self.assertTrue(ok['ok'],ok)

    def test_preapproval_pending_review_blocks_conflict(self):
        first_time=self.fmt(self.now+timedelta(days=3))
        self.add_post('one',status='Chờ duyệt',scheduled_at=first_time)
        self.add_post('two',status='Chờ khách duyệt')
        conflict=e.set_post_schedule('brand/bai-nhap/two.md',first_time,'Admin')
        self.assertFalse(conflict['ok'])
        self.assertIn('4 giờ',conflict.get('error',''))

if __name__=='__main__':unittest.main()
