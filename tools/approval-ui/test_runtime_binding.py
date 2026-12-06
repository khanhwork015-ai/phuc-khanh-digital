import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

class RuntimeBindingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()/'Legacy workspace'
        self.legacy=self.root/'tools'/'approval-ui'/'server.py';self.legacy.parent.mkdir(parents=True)
        self.legacy.write_text('raise RuntimeError("Legacy engine must not execute")\n',encoding='utf-8')
        self.post=self.root/'fanpages'/'brand'/'bai-nhap'/'one.md';self.post.parent.mkdir(parents=True)
        approval_digest=hashlib.sha256(json.dumps(['Caption','QA',None],ensure_ascii=False,sort_keys=True).encode('utf-8')).hexdigest()
        self.post.write_text(f'---\nstatus: "Đã duyệt"\ntitle: "QA"\nadmin_approved_by: "Admin"\nadmin_approved_at: "2026-11-01 12:00"\napproval_digest: "{approval_digest}"\n---\nCaption\n',encoding='utf-8')
        (self.post.parent.parent/'ket-noi.md').write_text('---\npage_id: "123456"\n---\n',encoding='utf-8')
        self.db_path=self.root/'web.sqlite'
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.executescript("CREATE TABLE users (id TEXT, username TEXT, role TEXT, is_active INTEGER); CREATE TABLE sessions (id TEXT, user_id TEXT, expires_at TEXT, pin_verified_until TEXT); CREATE TABLE customers (id TEXT, javis_client_slug TEXT); CREATE TABLE user_fanpage_access (user_id TEXT, customer_id TEXT); CREATE TABLE content_items (javis_item_id TEXT, scheduled_at TEXT, updated_at TEXT, client_feedback TEXT);")
            db.execute("INSERT INTO users VALUES ('u','admin','ADMIN',1)")
            db.execute("INSERT INTO sessions VALUES (?,'u','2099-01-01T00:00:00.000Z','2098-01-01T00:00:00.000Z')",(hashlib.sha256(b'qa-session').hexdigest(),))
            db.execute("INSERT INTO customers VALUES ('c','brand')")
            db.execute("INSERT INTO content_items VALUES ('brand/bai-nhap/one.md',NULL,NULL,NULL)")
        self.bundled=Path(__file__).with_name('server.py').resolve()
        self.env={**os.environ,'PK_APPROVAL_RUNTIME_SERVER':str(self.legacy),'PK_WEB_DB_PATH':str(self.db_path),'PK_WEB_SESSION_TOKEN':'qa-session','PYTHONIOENCODING':'utf-8'}
    def test_bundled_engine_uses_legacy_data_without_executing_or_overwriting_legacy_code(self):
        before=self.legacy.read_bytes()
        result=subprocess.run([sys.executable,str(self.bundled),'--schedule-policy-version','2','--set-schedules','--actor-username','admin'],input=json.dumps(['brand/bai-nhap/one.md']),capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        data=json.loads(result.stdout);self.assertTrue(data['mirrorUpdated'])
        self.assertEqual(before,self.legacy.read_bytes())
        self.assertIn('scheduled_at:',self.post.read_text(encoding='utf-8'))
        self.assertTrue((self.legacy.parent/'data'/'publishing.lock').is_file())
        self.assertFalse((self.legacy.parent/'posting-windows.json').exists())
    def test_new_worker_commands_bind_the_same_runtime(self):
        script="import importlib.util,sys; s=importlib.util.spec_from_file_location('engine',sys.argv[1]); e=importlib.util.module_from_spec(s); s.loader.exec_module(e); print(e.build_publish_text('brand/bai-nhap/one.md', {'name':'QA','page_id':'123456'}, 'QA', 'qa-token'))"
        result=subprocess.run([sys.executable,'-c',script,str(self.bundled)],capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=10,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn('--runtime-server',result.stdout)
        self.assertIn(str(self.legacy),result.stdout)
        self.assertIn(str(self.bundled),result.stdout)

    def test_job_runtime_argument_works_without_inherited_environment(self):
        env={k:v for k,v in self.env.items() if k!='PK_APPROVAL_RUNTIME_SERVER'}
        result=subprocess.run([sys.executable,str(self.bundled),'--runtime-server',str(self.legacy),'--list-posts'],capture_output=True,text=True,encoding='utf-8',env=env,timeout=10,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        self.assertEqual(len(json.loads(result.stdout)['posts']),1)

    def test_delete_and_recall_cli_recheck_pin_and_keep_bundled_runtime_binding(self):
        for action, status in [('delete','Chờ duyệt'),('recall','Chờ khách duyệt')]:
            script = self.bundled.with_name(action+'_post.py')
            args = [sys.executable,str(script),'--server',str(self.bundled),'--file','brand/bai-nhap/one.md','--actor-role','admin','--actor','admin']
            if action=='recall':args += ['--reason','QA recall']
            self.post.write_text('---\nstatus: "'+status+'"\n---\nCaption\n',encoding='utf-8')
            before=self.post.read_bytes()
            for pin in (None,'2000-01-01T00:00:00.000Z','2098-01-01T00:00:00.000Z'):
                with self.subTest(action=action,pin=pin):
                    self.post.write_bytes(before)
                    with closing(sqlite3.connect(self.db_path)) as db,db:db.execute('UPDATE sessions SET pin_verified_until=?',(pin,))
                    result=subprocess.run(args,capture_output=True,text=True,encoding='utf-8',env=self.env,timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                    expected=0 if pin=='2098-01-01T00:00:00.000Z' else 1
                    self.assertEqual(result.returncode,expected,result.stdout+result.stderr)
                    data=json.loads(result.stdout);self.assertEqual(data['ok'],expected==0)
                    if expected:self.assertTrue(data.get('forbidden'));self.assertEqual(self.post.read_bytes(),before)
            if action=='delete':self.assertFalse(self.post.exists())
            else:self.assertIn('Chờ duyệt',self.post.read_text(encoding='utf-8'))
            self.assertIn('Legacy engine must not execute',self.legacy.read_text(encoding='utf-8'))

if __name__=='__main__': unittest.main()
