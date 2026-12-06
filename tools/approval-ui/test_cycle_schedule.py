import json
import importlib.util
import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import datetime,timedelta,timezone
from pathlib import Path
import unittest
from test_runtime_binding import RuntimeBindingTests
spec = importlib.util.spec_from_file_location('cycle_engine', Path(__file__).with_name('server.py'))
e = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e)
_runtime_setup = RuntimeBindingTests.setUp
del RuntimeBindingTests

class CycleEngineTests(unittest.TestCase):
    def setUp(self):
        _runtime_setup(self)
        now=datetime.now(timezone(timedelta(hours=7)))
        self.start=now.date();self.end=self.start+timedelta(days=29)
        with closing(sqlite3.connect(self.db_path)) as db,db:
            for name,kind in [('id','TEXT'),('customer_id','TEXT'),('title','TEXT'),('status','TEXT'),('published_at','TEXT')]:db.execute(f'ALTER TABLE content_items ADD COLUMN {name} {kind}')
            db.execute("UPDATE content_items SET id='p1',customer_id='c',title='One',status='approved'")
            db.executescript('CREATE TABLE publishing_cycles(id TEXT PRIMARY KEY,customer_id TEXT,starts_on TEXT,ends_on TEXT,target_count INTEGER,version INTEGER,updated_at TEXT); CREATE TABLE publishing_slots(id TEXT PRIMARY KEY,cycle_id TEXT,position INTEGER,scheduled_at TEXT,content_item_id TEXT UNIQUE);')
            db.execute("INSERT INTO publishing_cycles VALUES ('cycle','c',?,?,10,1,NULL)",(str(self.start),str(self.end)))
            for i in range(10):
                when=(now+timedelta(days=1+i*3)).replace(hour=12,minute=0,second=0,microsecond=0)
                db.execute('INSERT INTO publishing_slots VALUES (?,?,?,?,NULL)',(f's{i}','cycle',i,when.astimezone(timezone.utc).isoformat()))
        self.write_approved(self.post,'One',scheduled_at='2000-01-01 12:00')
        for i in range(2,6):self.add_post(i)
    def add_post(self,i):
        rel=f'brand/bai-nhap/post-{i}.md'
        self.write_approved(self.root/'fanpages'/rel,f'Post {i}',scheduled_at='2000-01-01 12:00')
        with closing(sqlite3.connect(self.db_path)) as db,db:db.execute('INSERT INTO content_items(javis_item_id,id,customer_id,title,status) VALUES (?,?,?,?,?)',(rel,f'p{i}','c',f'Post {i}','approved'))
    def write_approved(self,path,title,body='Caption',**fields):
        meta={'status':'Đã duyệt','title':title,'admin_approved_by':'admin','admin_approved_at':'2026-11-01 12:00',**fields}
        meta['approval_digest']=e.approval_digest(meta,body)
        e.write_post(path,meta,body)
        return meta
    def apply(self, expect_ok=True):
        result=subprocess.run([sys.executable,str(self.bundled),'--apply-cycle','cycle','--actor-username','admin'],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0 if expect_ok else 1,result.stdout+result.stderr);return json.loads(result.stdout)
    def test_five_overdue_posts_fill_first_five_slots_and_leave_five_reserved(self):
        result=self.apply();self.assertEqual(result['assigned'],5);self.assertEqual(result['changed'],5)
        with closing(sqlite3.connect(self.db_path)) as db:
            slots=db.execute('SELECT scheduled_at,content_item_id FROM publishing_slots ORDER BY scheduled_at').fetchall()
            self.assertEqual(len(slots),10);self.assertEqual(sum(bool(row[1]) for row in slots),5)
            self.assertGreater(datetime.fromisoformat(slots[4][0])-datetime.fromisoformat(slots[0][0]),timedelta(days=10))
            self.assertEqual(db.execute("SELECT count(*) FROM content_items WHERE status='approved'").fetchone()[0],5)
            before=dict(db.execute('SELECT id,scheduled_at FROM content_items'))
        self.add_post(6);self.add_post(7)
        second=self.apply();self.assertEqual(second['assigned'],7);self.assertEqual(second['changed'],2)
        with closing(sqlite3.connect(self.db_path)) as db:
            after=dict(db.execute('SELECT id,scheduled_at FROM content_items'))
            for key,value in before.items():self.assertEqual(after[key],value)
    def test_overflow_is_unscheduled_instead_of_squeezed_into_cycle(self):
        for i in range(6,14):self.add_post(i)
        result=self.apply();self.assertEqual(result['assigned'],10);self.assertEqual(result['unassigned'],3)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM content_items WHERE scheduled_at IS NULL').fetchone()[0],3)
    def test_cycle_does_not_schedule_unapproved_posts_and_clears_legacy_times(self):
        self.post.write_text('---\nstatus: "Chờ duyệt"\ntitle: "One"\nscheduled_at: "2000-01-01 12:00"\n---\nCaption\n',encoding='utf-8')
        with closing(sqlite3.connect(self.db_path)) as db,db:
            db.execute("UPDATE content_items SET status='pending_review',scheduled_at='2000-01-01T05:00:00Z' WHERE id='p1'")
            db.execute("UPDATE publishing_slots SET content_item_id='p1' WHERE id='s0'")
        result=self.apply()
        self.assertEqual(result['assigned'],4);self.assertEqual(result['changed'],4)
        meta,_=e.parse_frontmatter(self.post.read_text(encoding='utf-8'));self.assertEqual(meta['status'],'Chờ duyệt');self.assertFalse(meta.get('scheduled_at'))
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertIsNone(db.execute("SELECT content_item_id FROM publishing_slots WHERE content_item_id='p1'").fetchone())
            self.assertIsNone(db.execute("SELECT scheduled_at FROM content_items WHERE id='p1'").fetchone()[0])
    def test_old_pending_job_is_cancelled_without_granting_missing_approval(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\ntitle: "One"\npublish_at: "2000-01-01 12:00"\npublish_job_id: "old"\npublish_token: "old-token"\n---\nCaption\n',encoding='utf-8')
        script="import importlib.util,sys,json;sys.path.insert(0,str(__import__('pathlib').Path(sys.argv[1]).parent));s=importlib.util.spec_from_file_location('e',sys.argv[1]);e=importlib.util.module_from_spec(s);s.loader.exec_module(e);e.cancel_javis_job=lambda job: True;from cycle_schedule import apply_cycle;print(json.dumps(apply_cycle(e,'cycle','admin')))"
        result=subprocess.run([sys.executable,'-c',script,str(self.bundled)],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stderr);data=json.loads(result.stdout)
        self.assertTrue(data['ok'],data);self.assertEqual(data['expiredQueued'],1)
        with closing(sqlite3.connect(self.db_path)) as db:self.assertEqual(db.execute("SELECT status FROM content_items WHERE id='p1'").fetchone()[0],'pending_review')
        self.assertNotIn('old-token',self.post.read_text(encoding='utf-8'))

    def test_unknown_publish_attempt_stays_blocked(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\npublish_at: "2000-01-01 12:00"\npublishing_started_at: "2000-01-01 12:00"\n---\nCaption\n',encoding='utf-8')
        before=self.post.read_bytes();data=self.apply(False)
        self.assertFalse(data['ok']);self.assertEqual(before,self.post.read_bytes())
    def test_moderator_cannot_apply_other_brand_cycle_in_engine(self):
        with closing(sqlite3.connect(self.db_path)) as db,db:db.execute("UPDATE users SET role='MODERATOR'")
        self.assertFalse(self.apply(False)['ok'])
    def test_failed_cancellation_preserves_job_and_persists_reconciliation_intent(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\npublish_at: "2000-01-01 12:00"\npublish_job_id: "old"\n---\nCaption\n',encoding='utf-8')
        script="import importlib.util,sys,json;sys.path.insert(0,str(__import__('pathlib').Path(sys.argv[1]).parent));s=importlib.util.spec_from_file_location('e',sys.argv[1]);e=importlib.util.module_from_spec(s);s.loader.exec_module(e);e.cancel_javis_job=lambda job: False;from cycle_schedule import apply_cycle;print(json.dumps(apply_cycle(e,'cycle','admin')))"
        result=subprocess.run([sys.executable,'-c',script,str(self.bundled)],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertFalse(json.loads(result.stdout)['ok']);self.assertIn(b'publish_cancel_pending',self.post.read_bytes())

    def test_swap_replaces_future_slot_and_returns_old_post_to_backlog(self):
        self.apply()
        self.add_post(6)
        result=subprocess.run([sys.executable,str(self.bundled),'--swap-cycle-post','cycle','--actor-username','admin'],
            input=json.dumps({'slotId':'s0','contentItemId':'p6','version':1}),capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        data=json.loads(result.stdout);self.assertTrue(data['ok'],data)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0],'p6')
            self.assertIsNone(db.execute("SELECT scheduled_at FROM content_items WHERE id='p1'").fetchone()[0])
            self.assertIsNotNone(db.execute("SELECT scheduled_at FROM content_items WHERE id='p6'").fetchone()[0])

    def move(self, time, version=1, expect_ok=True, env=None):
        result=subprocess.run([sys.executable,str(self.bundled),'--move-cycle-post','p1','--actor-username','admin'],
            input=json.dumps({'scheduledAt':time,'version':version}),capture_output=True,text=True,encoding='utf-8',env=env or self.env,timeout=15,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0 if expect_ok else 1,result.stdout+result.stderr)
        return json.loads(result.stdout)

    def slot_time(self, slot):
        with closing(sqlite3.connect(self.db_path)) as db:
            return db.execute('SELECT scheduled_at FROM publishing_slots WHERE id=?',(slot,)).fetchone()[0]

    def test_move_swaps_occupied_slots_and_preserves_approval_metadata(self):
        self.apply()
        meta=self.write_approved(self.post,'One',admin_approved_by='reviewer')
        second=self.post.with_name('post-2.md')
        self.write_approved(second,'Post 2',body='Caption two',admin_approved_by='reviewer')
        first_time=self.slot_time('s0');second_time=self.slot_time('s1')
        data=self.move(second_time);self.assertTrue(data['mirrorUpdated'])
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0],'p2')
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s1'").fetchone()[0],'p1')
            self.assertEqual(db.execute("SELECT status,scheduled_at FROM content_items WHERE id='p1'").fetchone(),('approved',second_time))
            self.assertEqual(db.execute("SELECT status,scheduled_at FROM content_items WHERE id='p2'").fetchone(),('approved',first_time))
        self.assertIn(f'approval_digest: "{meta["approval_digest"]}"',self.post.read_text(encoding='utf-8'))
        self.assertIn('Caption two',second.read_text(encoding='utf-8'))

    def test_move_to_empty_slot_and_manual_time(self):
        self.apply();time=self.slot_time('s8')
        self.move(time)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertIsNone(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0])
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s8'").fetchone()[0],'p1')
        manual=(datetime.fromisoformat(time)+timedelta(hours=6)).isoformat()
        self.move(manual,version=2)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT scheduled_at FROM publishing_slots WHERE id='s8'").fetchone()[0],manual)

    def test_move_same_slot_is_idempotent_and_stale_version_is_rejected(self):
        self.apply();time=self.slot_time('s0');self.move(time)
        self.move(self.slot_time('s1'),version=0,expect_ok=False)
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT version FROM publishing_cycles").fetchone()[0],1)

    def test_move_rejects_missing_session_and_other_brand_moderator(self):
        self.apply();time=self.slot_time('s1')
        self.assertFalse(self.move(time,env={**self.env,'PK_WEB_SESSION_TOKEN':''},expect_ok=False)['ok'])
        with closing(sqlite3.connect(self.db_path)) as db,db:db.execute("UPDATE users SET role='MODERATOR'")
        self.assertFalse(self.move(time,expect_ok=False)['ok'])

    def test_move_rejects_live_jobs_on_either_post_without_writing(self):
        self.apply();time=self.slot_time('s1')
        for path in (self.post,self.post.with_name('post-2.md')):
            original=path.read_bytes()
            path.write_text('---\nstatus: "Chờ duyệt"\npublish_job_id: "active-job"\n---\nCaption\n',encoding='utf-8')
            before=self.post.read_bytes()
            self.assertFalse(self.move(time,expect_ok=False)['ok'])
            self.assertEqual(before,self.post.read_bytes())
            path.write_bytes(original)

    def test_move_allows_assigned_internal_roles_but_rejects_customer(self):
        self.apply();time=self.slot_time('s0')
        with closing(sqlite3.connect(self.db_path)) as db,db:
            db.execute("INSERT INTO user_fanpage_access VALUES ('u','c')")
        for role in ('DIRECTOR','MODERATOR','CUSTOMER'):
            with closing(sqlite3.connect(self.db_path)) as db,db:db.execute('UPDATE users SET role=?',(role,))
            self.move(time,expect_ok=role!='CUSTOMER')

    def test_move_rejects_protected_statuses_and_invalid_times(self):
        self.apply();time=self.slot_time('s1')
        for post_id in ('p1','p2'):
            for status in ('scheduled','published'):
                with closing(sqlite3.connect(self.db_path)) as db,db:db.execute('UPDATE content_items SET status=? WHERE id=?',(status,post_id))
                self.assertFalse(self.move(time,expect_ok=False)['ok'])
            with closing(sqlite3.connect(self.db_path)) as db,db:db.execute("UPDATE content_items SET status='approved' WHERE id=?",(post_id,))
        for invalid in ('invalid-time','2000-01-01T12:00:00+07:00',(datetime.fromisoformat(time)+timedelta(hours=1)).isoformat(),(datetime.fromisoformat(time)+timedelta(days=50)).isoformat()):
            self.assertFalse(self.move(invalid,expect_ok=False)['ok'])

    def test_move_file_failure_rolls_back_both_sources_and_sqlite(self):
        self.apply();before=self.post.read_bytes();second=self.post.with_name('post-2.md');other=second.read_bytes()
        script="import importlib.util,sys,json;sys.path.insert(0,str(__import__('pathlib').Path(sys.argv[1]).parent));s=importlib.util.spec_from_file_location('e',sys.argv[1]);e=importlib.util.module_from_spec(s);s.loader.exec_module(e);original=e.write_post;count=[0]\ndef fail(*args):\n count[0]+=1\n if count[0]==2:raise OSError('second write failed')\n return original(*args)\ne.write_post=fail\nfrom cycle_schedule import move_cycle_post;print(json.dumps(move_cycle_post(e,'p1',sys.argv[2],1,'admin')))"
        result=subprocess.run([sys.executable,'-c',script,str(self.bundled),self.slot_time('s1')],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertFalse(json.loads(result.stdout)['ok'])
        self.assertEqual(before,self.post.read_bytes());self.assertEqual(other,second.read_bytes())
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT content_item_id FROM publishing_slots WHERE id='s0'").fetchone()[0],'p1')
            self.assertEqual(db.execute("SELECT version FROM publishing_cycles").fetchone()[0],1)
