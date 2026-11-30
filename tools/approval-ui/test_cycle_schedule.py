import json
import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import datetime,timedelta,timezone
from pathlib import Path
import unittest
from test_runtime_binding import RuntimeBindingTests
_runtime_setup = RuntimeBindingTests.setUp
del RuntimeBindingTests

class CycleEngineTests(unittest.TestCase):
    def setUp(self):
        _runtime_setup(self)
        now=datetime.now(timezone(timedelta(hours=7)))
        self.start=now.date();self.end=self.start+timedelta(days=29)
        with closing(sqlite3.connect(self.db_path)) as db,db:
            for name,kind in [('id','TEXT'),('customer_id','TEXT'),('title','TEXT'),('status','TEXT'),('published_at','TEXT')]:db.execute(f'ALTER TABLE content_items ADD COLUMN {name} {kind}')
            db.execute("UPDATE content_items SET id='p1',customer_id='c',title='One',status='pending_review'")
            db.executescript('CREATE TABLE publishing_cycles(id TEXT PRIMARY KEY,customer_id TEXT,starts_on TEXT,ends_on TEXT,target_count INTEGER,version INTEGER,updated_at TEXT); CREATE TABLE publishing_slots(id TEXT PRIMARY KEY,cycle_id TEXT,position INTEGER,scheduled_at TEXT,content_item_id TEXT UNIQUE);')
            db.execute("INSERT INTO publishing_cycles VALUES ('cycle','c',?,?,10,1,NULL)",(str(self.start),str(self.end)))
            for i in range(10):
                when=(now+timedelta(days=1+i*3)).replace(hour=12,minute=0,second=0,microsecond=0)
                db.execute('INSERT INTO publishing_slots VALUES (?,?,?,?,NULL)',(f's{i}','cycle',i,when.astimezone(timezone.utc).isoformat()))
        self.post.write_text('---\nstatus: "Chờ duyệt"\ntitle: "One"\nscheduled_at: "2000-01-01 12:00"\n---\nCaption\n',encoding='utf-8')
        for i in range(2,6):self.add_post(i)
    def add_post(self,i):
        rel=f'brand/bai-nhap/post-{i}.md'
        (self.root/'fanpages'/rel).write_text(f'---\nstatus: "Chờ duyệt"\ntitle: "Post {i}"\nscheduled_at: "2000-01-01 12:00"\n---\nCaption\n',encoding='utf-8')
        with closing(sqlite3.connect(self.db_path)) as db,db:db.execute('INSERT INTO content_items(javis_item_id,id,customer_id,title,status) VALUES (?,?,?,?,?)',(rel,f'p{i}','c',f'Post {i}','pending_review'))
    def apply(self, expect_ok=True):
        result=subprocess.run([sys.executable,str(self.bundled),'--apply-cycle','cycle','--actor-username','admin'],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0 if expect_ok else 1,result.stdout+result.stderr);return json.loads(result.stdout)
    def test_five_overdue_posts_fill_first_five_slots_and_leave_five_reserved(self):
        result=self.apply();self.assertEqual(result['assigned'],5);self.assertEqual(result['changed'],5)
        with closing(sqlite3.connect(self.db_path)) as db:
            slots=db.execute('SELECT scheduled_at,content_item_id FROM publishing_slots ORDER BY scheduled_at').fetchall()
            self.assertEqual(len(slots),10);self.assertEqual(sum(bool(row[1]) for row in slots),5)
            self.assertGreater(datetime.fromisoformat(slots[4][0])-datetime.fromisoformat(slots[0][0]),timedelta(days=10))
            self.assertEqual(db.execute("SELECT count(*) FROM content_items WHERE status='pending_review'").fetchone()[0],5)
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
    def test_failed_cancellation_keeps_source_and_cycle_unchanged(self):
        self.post.write_text('---\nstatus: "Chờ đăng"\npublish_at: "2000-01-01 12:00"\npublish_job_id: "old"\n---\nCaption\n',encoding='utf-8');before=self.post.read_bytes()
        script="import importlib.util,sys,json;sys.path.insert(0,str(__import__('pathlib').Path(sys.argv[1]).parent));s=importlib.util.spec_from_file_location('e',sys.argv[1]);e=importlib.util.module_from_spec(s);s.loader.exec_module(e);e.cancel_javis_job=lambda job: False;from cycle_schedule import apply_cycle;print(json.dumps(apply_cycle(e,'cycle','admin')))"
        result=subprocess.run([sys.executable,'-c',script,str(self.bundled)],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertFalse(json.loads(result.stdout)['ok']);self.assertEqual(before,self.post.read_bytes())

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
