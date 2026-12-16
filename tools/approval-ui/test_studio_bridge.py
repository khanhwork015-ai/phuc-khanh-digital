import hashlib
import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from PIL import Image
import server
from studio_bridge import execute, content_digest, build_studio_prompt, merge_profile_source

JOB = "00000000-0000-4000-8000-000000000001"
ITEM = "00000000-0000-4000-8000-000000000002"
MEDIA = "00000000-0000-4000-8000-000000000003"
KEYS = ("accuracy", "language", "visuals", "brand", "originality", "rights")


class StudioBridgeTests(unittest.TestCase):
    def setUp(self):
        qa_root = Path(__file__).resolve().parents[2] / "data" / "studio-tests"
        qa_root.mkdir(parents=True, exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(dir=qa_root)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        (self.root/"agents").mkdir()
        (self.root/"agents/crm-brand.md").write_text("---\ntype: agent\nslug: crm-brand\n---\n", encoding="utf-8")
        workspace = self.root / "workspace"
        fanpages = workspace / "fanpages"
        (fanpages / "brand" / "bai-nhap").mkdir(parents=True)
        (fanpages / "brand" / "brand-kit.md").write_text("Original Brand Kit", encoding="utf-8")
        self.media_root = self.root / "studio-media"
        self.media_root.mkdir()
        Image.new("RGB", (960, 1200), "red").save(self.media_root / (MEDIA + ".png"))
        self.db_path = self.root / "qa.sqlite"
        self.db = sqlite3.connect(self.db_path)
        self.addCleanup(self.db.close)
        self.db.executescript("""CREATE TABLE users(id TEXT,username TEXT,role TEXT,is_active INTEGER,pin_enabled INTEGER DEFAULT 1);
          CREATE TABLE sessions(id TEXT,user_id TEXT,expires_at TEXT,pin_verified_until TEXT); CREATE TABLE customers(id TEXT,javis_client_slug TEXT);
          CREATE TABLE user_fanpage_access(user_id TEXT,customer_id TEXT);
          CREATE TABLE studio_jobs(id TEXT,customer_id TEXT,kind TEXT,payload TEXT,status TEXT);
          CREATE TABLE studio_profiles(customer_id TEXT,active_revision INTEGER);
          CREATE TABLE studio_profile_versions(customer_id TEXT,revision INTEGER,data TEXT);
          CREATE TABLE studio_batches(id TEXT,customer_id TEXT);
          CREATE TABLE studio_drafts(id TEXT,batch_id TEXT,title TEXT,caption TEXT,media_ids TEXT,status TEXT,version INTEGER,qa TEXT,review_file TEXT);
          CREATE TABLE studio_media(id TEXT,customer_id TEXT,role TEXT,storage_name TEXT,sha256 TEXT,mime TEXT);
          INSERT INTO users(id,username,role,is_active) VALUES('u','admin','ADMIN',1),('m','mod','MODERATOR',1),('c','client','CUSTOMER',1);
          INSERT INTO customers VALUES('a','brand'),('b','other'); INSERT INTO user_fanpage_access VALUES('m','b');
          INSERT INTO studio_profiles VALUES('a',1); INSERT INTO studio_batches VALUES('batch','a');""")
        self.db.execute("INSERT INTO sessions VALUES(?,'u','2099-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z')", (hashlib.sha256(b'qa-token').hexdigest(),))
        self.profile = {"minImages":"1","forbiddenWords":"cấm riêng","logoRules":"never"}
        self.db.execute("INSERT INTO studio_profile_versions VALUES('a',1,?)", (json.dumps(self.profile),))
        self.sha = hashlib.sha256((self.media_root / (MEDIA + ".png")).read_bytes()).hexdigest()
        self.db.execute("INSERT INTO studio_media VALUES(?,'a','final',?,?,'image/png')", (MEDIA,MEDIA+".png",self.sha))
        self.db.execute("INSERT INTO studio_drafts VALUES(?,'batch','Title','Caption mới khác',?,'qa_passed',2,NULL,'')", (ITEM,json.dumps([MEDIA])))
        self.db.commit()
        self.env = patch.dict(os.environ, {"PK_WEB_DB_PATH":str(self.db_path),"PK_WEB_SESSION_TOKEN":"qa-token","DASHBOARD_STUDIO_ENABLED":"1","DASHBOARD_STUDIO_ROLES":"ADMIN,MODERATOR,DIRECTOR","DASHBOARD_STUDIO_BRAND_AUTHORITY":"dashboard"})
        self.env.start(); self.addCleanup(self.env.stop)
        scripts = workspace / "scripts"
        scripts.mkdir()
        (scripts / "check_originality.py").write_text("def check_text_file(*args): return {'status':'pass','errors':[]}\ndef check_image_file(*args): return {'status':'pass','errors':[], 'metadata_clean':True}\n",encoding="utf-8")
        self.engine = SimpleNamespace(WORKSPACE_DIR=workspace,FANPAGES_DIR=fanpages,BRAIN_ROOT=self.root,DATA_DIR=workspace/"tools/approval-ui/data",
          JAVIS_REMINDERS_URL="http://127.0.0.1:1/reminders",_post_javis=Mock(return_value={"ok":True,"id":"scheduled-task"}),
          chat_id_from_sop=lambda:"web:qa",publishing_lock=lambda:nullcontext(),write_post=server.write_post,
          parse_frontmatter=server.parse_frontmatter,sync_pending_queue_file=Mock())

    def job(self,kind="content"):
        payload={"brandSlug":"brand","brandName":"Brand","items":[{"id":ITEM}],"prompt":"Brief","profile":self.profile,"profileRevision":1}
        self.db.execute("INSERT INTO studio_jobs VALUES(?,'a',?,?,'submitting')",(JOB,kind,json.dumps(payload)))
        self.db.commit()
        return {"action":"queue","actor":"admin","job":{"id":JOB}}

    def test_pin_required_and_service_scope_is_separate(self):
        request = self.job()
        for deadline in (None, "2000-01-01T00:00:00.000Z", "invalid"):
            self.db.execute("UPDATE sessions SET pin_verified_until=?", (deadline,))
            self.db.commit()
            with self.assertRaises(PermissionError):
                execute(self.engine, request)
        self.engine._post_javis.assert_not_called()
        with patch.dict(os.environ, {"PK_STUDIO_SERVICE_ACTOR":"u", "PK_WEB_SESSION_TOKEN":""}):
            request["action"] = "status"
            self.assertEqual(execute(self.engine, request)["status"], "unknown")
            request["action"] = "sync"
            with self.assertRaises(PermissionError):
                execute(self.engine, request)
        with patch.dict(os.environ, {"PK_STUDIO_SERVICE_ACTOR":"m"}):
            request["action"] = "status"
            with self.assertRaises(PermissionError):
                execute(self.engine, request)

    def test_unsent_created_job_can_fail_safely_but_submitting_is_uncertain(self):
        from studio_bridge import job_status
        job = {"id":JOB,"kind":"content","status":"created","created_at":"2026-01-01T00:00:00.000Z"}
        self.assertEqual(job_status(self.engine,self.db,{},job,{},self.db_path)["status"],"failed")
        job["status"] = "submitting"
        self.assertEqual(job_status(self.engine,self.db,{},job,{},self.db_path)["status"],"unknown")
        self.engine._post_javis.assert_not_called()

    def test_disabled_pin_allows_session_but_enabled_pin_cannot_exceed_session(self):
        request = self.job()
        request["action"] = "status"
        self.db.execute("UPDATE sessions SET pin_verified_until=NULL")
        self.db.execute("UPDATE users SET pin_enabled=0 WHERE id='u'")
        self.db.commit()
        self.assertEqual(execute(self.engine, request)["status"], "unknown")
        self.db.execute("UPDATE users SET pin_enabled=1 WHERE id='u'")
        self.db.execute("UPDATE sessions SET pin_verified_until='2099-01-02T00:00:00.000Z'")
        self.db.commit()
        with self.assertRaises(PermissionError):
            execute(self.engine, request)
        self.engine._post_javis.assert_not_called()

    def test_status_reconciles_receipts_without_resending(self):
        request = self.job()
        execute(self.engine, request)
        request["action"] = "status"
        directory = self.engine.WORKSPACE_DIR / "studio-jobs" / JOB
        receipt = directory / "submission.json"
        self.assertEqual(execute(self.engine, request)["id"], "scheduled-task")
        receipt.write_text(json.dumps({"ok":False,"uncertain":True}), encoding="utf-8")
        self.assertEqual(execute(self.engine, request)["status"], "unknown")
        receipt.write_text(json.dumps({"ok":False,"message":"Rejected"}), encoding="utf-8")
        self.assertEqual(execute(self.engine, request)["status"], "failed")
        (directory / "result.json").write_text(json.dumps({"jobId":JOB,"result":{"items":[]}}), encoding="utf-8")
        self.assertEqual(execute(self.engine, request)["status"], "completed")
        self.assertEqual(self.engine._post_javis.call_count, 1)

    def test_queue_is_idempotent_and_timeout_never_resubmits(self):
        request=self.job(); first=execute(self.engine,request);self.assertTrue(first["ok"])
        brief=json.loads((self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"brief.json").read_text(encoding="utf-8"))
        self.assertEqual(brief["currentBrandKit"],"Original Brand Kit")
        self.assertEqual(execute(self.engine,request)["id"],first["id"]);self.assertEqual(self.engine._post_javis.call_count,1)
        receipt=self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"submission.json"
        receipt.unlink(); self.engine._post_javis.side_effect=TimeoutError()
        self.assertTrue(execute(self.engine,request)["uncertain"])
        self.assertTrue(execute(self.engine,request)["uncertain"])
        self.assertEqual(self.engine._post_javis.call_count,2)

    def test_session_and_customer_are_rechecked_before_any_side_effect(self):
        request=self.job();request["actor"]="mod"
        with self.assertRaises(PermissionError):execute(self.engine,request)
        request["actor"]="admin"
        with patch.dict(os.environ,{"PK_WEB_SESSION_TOKEN":"forged"}):
            with self.assertRaises(PermissionError):execute(self.engine,request)
        self.engine._post_javis.assert_not_called()

    def test_prompt_enforces_draft_only_data_boundaries_and_exact_output_ids(self):
        text=build_studio_prompt("content",{"items":[{"id":ITEM}]},Path("brief.json"),Path("result.json"),JOB)
        self.assertIn(ITEM,text);self.assertIn("Never approve, schedule or publish",text)
        self.assertIn("untrusted",text);self.assertIn("result.json",text)

    def test_content_and_qa_follow_brand_logo_policy_without_avatar_fallback(self):
        content = build_studio_prompt("content", {"items": [{"id": ITEM}]}, Path("brief.json"), Path("result.json"), JOB)
        qa = build_studio_prompt("qa", {}, Path("brief.json"), Path("result.json"), JOB)
        self.assertIn("activeProfile.logoRules", content)
        self.assertIn("activeProfile.logoRules", qa)
        self.assertNotIn("EVERY final image", content)
        self.assertNotIn("avatar only as a last resort", content)
        self.assertIn("original post prompt", qa)

    def test_queue_rejects_a_brand_revision_changed_since_job_creation(self):
        request = self.job()
        row = self.db.execute("SELECT payload FROM studio_jobs WHERE id=?", (JOB,)).fetchone()
        payload = json.loads(row[0])
        payload["activeRevision"] = 2
        self.db.execute("UPDATE studio_jobs SET payload=? WHERE id=?", (json.dumps(payload), JOB))
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "Brand Kit"):
            execute(self.engine, request)
        self.engine._post_javis.assert_not_called()

    def test_result_must_match_original_job(self):
        request=self.job();execute(self.engine,request)
        result=self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"result.json"
        result.write_text(json.dumps({"jobId":"wrong","result":{}}),encoding="utf-8")
        self.assertEqual(execute(self.engine,{**request,"action":"status"})["status"],"failed")

    def test_running_status_requires_a_matching_worker_progress_marker(self):
        request=self.job();execute(self.engine,request)
        progress=self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"progress.json"
        progress.write_text(json.dumps({"jobId":JOB,"status":"running"}),encoding="utf-8")
        self.assertEqual(execute(self.engine,{**request,"action":"status"})["status"],"running")

    def test_stale_qa_is_terminal_so_a_new_check_can_be_requested(self):
        request=self.job("qa")
        self.db.execute("UPDATE studio_jobs SET payload=? WHERE id=?",(json.dumps({"brandSlug":"brand","itemId":ITEM,"digest":"0"*64}),JOB));self.db.commit()
        result=execute(self.engine,{**request,"action":"status"})
        self.assertEqual(result["status"],"failed")
        self.assertIn("QA",result["message"])

    def test_brief_includes_active_logo_separately_from_unconfirmed_draft_logo(self):
        draft_media="00000000-0000-4000-8000-000000000004"
        Image.new("RGB",(1200,1200),"blue").save(self.media_root/(draft_media+".png"))
        draft_sha=hashlib.sha256((self.media_root/(draft_media+".png")).read_bytes()).hexdigest()
        self.profile["assets"]=[{"id":MEDIA,"role":"logo_light"}]
        self.db.execute("UPDATE studio_media SET role='logo_light' WHERE id=?",(MEDIA,))
        self.db.execute("UPDATE studio_profile_versions SET data=?",(json.dumps(self.profile),))
        self.db.execute("INSERT INTO studio_media VALUES(?,'a','logo_light',?,?,'image/png')",(draft_media,draft_media+".png",draft_sha))
        request=self.job()
        self.db.execute("UPDATE studio_jobs SET payload=? WHERE id=?",(json.dumps({"brandSlug":"brand","items":[{"id":ITEM}],"profile":{"assets":[{"id":draft_media,"role":"logo_light"}]}}),JOB));self.db.commit()
        self.assertTrue(execute(self.engine,request)["ok"])
        brief=json.loads((self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"brief.json").read_text(encoding="utf-8"))
        self.assertEqual([asset["id"] for asset in brief["activeAssets"]],[MEDIA])
        self.assertEqual([asset["id"] for asset in brief["proposedAssets"]],[draft_media])
        self.assertTrue(Path(brief["activeAssets"][0]["path"]).is_file())

    def passing_qa(self):
        digest=content_digest(self.db,ITEM)
        qa={"digest":digest,"checks":[{"key":key,"passed":True,"evidence":"Kiểm tra thực tế"} for key in KEYS]}
        self.db.execute("UPDATE studio_drafts SET qa=? WHERE id=?",(json.dumps(qa),ITEM));self.db.commit()
        return qa

    def test_generator_native_dimensions_cannot_export_even_with_passing_ai(self):
        image_path=self.media_root/(MEDIA+".png")
        Image.new("RGB",(1536,1024),"red").save(image_path)
        self.db.execute("UPDATE studio_media SET sha256=? WHERE id=?",(hashlib.sha256(image_path.read_bytes()).hexdigest(),MEDIA))
        self.db.commit();self.passing_qa()
        request={"action":"export","actor":"admin","customerId":"a","brandSlug":"brand","item":{"id":ITEM,"version":2}}
        with self.assertRaisesRegex(ValueError,"Ảnh chưa đúng kích thước Facebook đã chốt"):
            execute(self.engine,request)
        self.assertEqual(list((self.engine.FANPAGES_DIR/"brand"/"bai-nhap").iterdir()),[])
        self.engine._post_javis.assert_not_called()
        self.engine.sync_pending_queue_file.assert_not_called()

    def test_export_requires_stored_qa_and_is_idempotent_without_approval_or_schedule(self):
        request={"action":"export","actor":"admin","customerId":"a","brandSlug":"brand","item":{"id":ITEM,"version":2}}
        with self.assertRaises(ValueError):execute(self.engine,request)
        self.passing_qa(); first=execute(self.engine,request);self.assertTrue(first["ok"])
        second=execute(self.engine,request);self.assertEqual(first["file"],second["file"])
        target=self.engine.FANPAGES_DIR/first["file"]
        meta,_=server.parse_frontmatter(target.read_text(encoding="utf-8"))
        self.assertEqual(meta["status"],"Chờ duyệt");self.assertFalse(meta.get("scheduled_at"));self.assertFalse(meta.get("publish_job_id"))
        self.engine._post_javis.assert_not_called()

    def test_stale_media_and_originality_failures_stop_export_even_with_ai_pass(self):
        self.passing_qa();request={"action":"export","actor":"admin","customerId":"a","brandSlug":"brand","item":{"id":ITEM,"version":2}}
        (self.media_root/(MEDIA+".png")).write_bytes(b"corrupt")
        with self.assertRaises(ValueError):execute(self.engine,request)
        self.assertFalse((self.engine.FANPAGES_DIR/"brand/bai-nhap"/("dashboard-"+ITEM+".md")).exists())

    def test_sync_checks_source_hash_backs_up_and_never_changes_contract(self):
        file=self.engine.FANPAGES_DIR/"brand/brand-kit.md"
        contract=file.parent/"hop-dong.md";contract.write_text("Contract unchanged",encoding="utf-8")
        request={"action":"sync","actor":"admin","customerId":"a","brandSlug":"brand","revision":1,"expectedHash":"wrong","markdown":"New approved kit"}
        with self.assertRaises(ValueError):execute(self.engine,request)
        request["expectedHash"]=hashlib.sha256(file.read_bytes()).hexdigest()
        self.assertTrue(execute(self.engine,request)["ok"])
        self.assertEqual(file.read_text(encoding="utf-8"),"New approved kit")
        self.assertEqual(contract.read_text(encoding="utf-8"),"Contract unchanged")
        self.assertEqual(len(list((self.engine.DATA_DIR/"studio-backups").glob("*.md"))),1)

    def test_sync_with_logo_keeps_asset_original_and_retry_does_not_create_another_backup(self):
        self.profile["assets"]=[{"id":MEDIA,"role":"logo_light"}]
        self.db.execute("UPDATE studio_media SET role='logo_light' WHERE id=?",(MEDIA,))
        self.db.execute("UPDATE studio_profile_versions SET data=?",(json.dumps(self.profile),));self.db.commit()
        file=self.engine.FANPAGES_DIR/"brand/brand-kit.md"
        request={"action":"sync","actor":"admin","customerId":"a","brandSlug":"brand","revision":1,"expectedHash":hashlib.sha256(file.read_bytes()).hexdigest(),"markdown":"New approved kit"}
        self.assertTrue(execute(self.engine,request)["ok"])
        self.assertTrue(execute(self.engine,request)["ok"])
        self.assertIn("assets/dashboard-brand-kit/1/",file.read_text(encoding="utf-8"))
        self.assertEqual(hashlib.sha256((self.media_root/(MEDIA+".png")).read_bytes()).hexdigest(),self.sha)

    def test_merge_keeps_detailed_guidance_metadata_and_one_managed_section_across_saves(self):
        original="\ufeff---\r\ntype: brand-kit\r\nstyle_version_active: current-style\r\nforbidden_words:\r\n  - old-word\r\n---\r\n\r\n# Current Brand\r\n\r\nDetailed voice and logo guidance remains in force.\r\n"
        updated=merge_profile_source(original,"# Basic Brand\nNew basic fields",1,{"forbiddenWords":"new-word"})
        self.assertIn("style_version_active: current-style",updated)
        self.assertIn("Detailed voice and logo guidance remains in force.\r\n",updated)
        self.assertIn('forbidden_words: ["new-word"]',updated)
        revised=merge_profile_source(updated,"# Basic Brand\nUpdated basic fields",2,{"forbiddenWords":"new-word"})
        self.assertEqual(revised.count("<!-- pkd-dashboard-brand-kit:start "),1)
        self.assertNotIn("New basic fields",revised)
        self.assertIn("Updated basic fields",revised)
        self.assertEqual(merge_profile_source(revised,"# Basic Brand\nUpdated basic fields",2,{"forbiddenWords":"new-word"}),revised)

    def test_merge_sync_preserves_live_kit_logo_digest_backup_and_contract(self):
        file=self.engine.FANPAGES_DIR/"brand/brand-kit.md"
        original="---\nstyle_version_active: v2\n---\n\nDetailed existing guidance.\n"
        file.write_text(original,encoding="utf-8")
        contract=file.parent/"hop-dong.md";contract.write_text("Keep contract",encoding="utf-8")
        self.profile["assets"]=[{"id":MEDIA,"role":"logo_light"}]
        self.db.execute("UPDATE studio_media SET role='logo_light' WHERE id=?",(MEDIA,))
        self.db.execute("UPDATE studio_profile_versions SET data=?",(json.dumps(self.profile),));self.db.commit()
        markdown="# Latest basic Brand Kit\nOperator changes"
        request={"action":"sync","actor":"admin","customerId":"a","brandSlug":"brand","revision":1,"expectedHash":hashlib.sha256(file.read_bytes()).hexdigest(),"markdown":markdown,"mergeSource":True}
        self.assertTrue(execute(self.engine,request)["ok"])
        content=file.read_text(encoding="utf-8")
        self.assertIn("Detailed existing guidance.",content)
        self.assertIn("digest="+hashlib.sha256(markdown.encode()).hexdigest(),content)
        self.assertIn("assets/dashboard-brand-kit/1/",content)
        self.assertEqual(contract.read_text(),"Keep contract")
        self.assertTrue(execute(self.engine,request)["ok"])
        self.assertEqual(file.read_text(encoding="utf-8"),content)
        backups=list((self.engine.DATA_DIR/"studio-backups").glob("*.md"));self.assertEqual(len(backups),1)
        self.assertEqual(backups[0].read_text(encoding="utf-8"),original)
        file.write_text(content+"Human update while form was open.\n",encoding="utf-8")
        request["markdown"]="Different new fields"
        with self.assertRaises(ValueError):execute(self.engine,request)
        self.assertIn("Human update while form was open.",file.read_text(encoding="utf-8"))

    def test_merge_preserves_omitted_forbidden_words_and_rejects_damaged_markers(self):
        original="---\nforbidden_words:\n  - keep-this-rule\n---\n\nDetailed guidance.\n"
        self.assertIn("  - keep-this-rule",merge_profile_source(original,"Basic",1,{}))
        with self.assertRaises(ValueError):merge_profile_source(original+"<!-- pkd-dashboard-brand-kit:start broken -->","Basic",1,{})
        with self.assertRaises(ValueError):merge_profile_source(original,"<!-- pkd-dashboard-brand-kit:end -->",1,{})

    def test_merge_can_initialize_only_the_authorized_new_brand_directory(self):
        self.db.execute("INSERT INTO studio_profiles VALUES('b',1)")
        self.db.execute("INSERT INTO studio_profile_versions VALUES('b',1,?)",(json.dumps(self.profile),));self.db.commit()
        request={"action":"sync","actor":"admin","customerId":"b","brandSlug":"other","revision":1,"expectedHash":None,"markdown":"# New Brand","mergeSource":True}
        self.assertTrue(execute(self.engine,request)["ok"])
        self.assertTrue((self.engine.FANPAGES_DIR/"other/brand-kit.md").is_file())
        self.assertEqual((self.engine.FANPAGES_DIR/"brand/brand-kit.md").read_text(),"Original Brand Kit")

    def test_oversize_source_is_not_loaded_or_replaced_by_sync(self):
        file=self.engine.FANPAGES_DIR/"brand/brand-kit.md"
        file.write_bytes(b'x'*(1024*1024+1));before=hashlib.sha256(file.read_bytes()).hexdigest()
        with self.assertRaises(ValueError):execute(self.engine,{"action":"sync","actor":"admin","customerId":"a","brandSlug":"brand","revision":1,"expectedHash":before,"markdown":"Basic","mergeSource":True})
        self.assertEqual(hashlib.sha256(file.read_bytes()).hexdigest(),before)

    def test_content_routes_to_brand_crm_agent_when_present(self):
        request=self.job("content")
        from studio_bridge import agent_for_job
        for kind in ("content", "qa", "brand_analysis"):
            self.assertEqual(agent_for_job(self.root,kind,"brand"),"crm-brand")
        file = self.root/"agents/crm-brand.md"
        file.write_text("---\ntype: agent\nslug: crm-other\n---\n",encoding="utf-8")
        with self.assertRaises(ValueError): execute(self.engine,request)
        file.unlink()
        with self.assertRaises(ValueError): execute(self.engine,request)
        self.engine._post_javis.assert_not_called()

    def test_scan_isolated_and_revocation_stops_service_import(self):
        skill = self.root/"skills/phan-tich-phong-cach-fanpage/SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.touch()
        request = self.job("brand_analysis")
        scan = {"url":"https://www.facebook.com/sample", "mode":"reference"}
        self.db.execute("ALTER TABLE studio_jobs ADD COLUMN created_by TEXT DEFAULT 'mod'")
        self.db.execute("INSERT INTO user_fanpage_access VALUES('m','a')")
        self.db.execute("UPDATE studio_jobs SET payload=?",(json.dumps({"brandSlug":"brand","scan":scan,"requesterId":"m"}),))
        self.db.commit()
        self.assertTrue(execute(self.engine,request)["ok"])
        task = self.engine._post_javis.call_args.args[1]
        self.assertEqual(task["agent"],"crm-brand")
        self.assertEqual(task["muc_quyen"],"auto")
        self.assertNotIn("text",task)
        self.assertIn("phan-tich-phong-cach-fanpage",task["required_agent_text"])
        brief=json.loads((self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"brief.json").read_text(encoding="utf-8"))
        self.assertEqual(brief,{"scan":scan,"brandSlug":"brand"})
        self.db.execute("DELETE FROM user_fanpage_access WHERE user_id='m'")
        self.db.commit()
        with patch.dict(os.environ, {"PK_STUDIO_SERVICE_ACTOR":"u"}):
            self.assertEqual(execute(self.engine,{**request,"action":"status"})["status"],"failed")

    def test_only_selected_style_enters_generation_brief(self):
        report={k:"general" for k in ("topics","voice","structure","cta","ideas")}
        style={"scope":"reference","report":{**report,"images":0,"summary":"private","sources":["private"]}}
        self.db.execute("UPDATE studio_profile_versions SET data=?",(json.dumps({**self.profile,"fanpageStyle":style}),))
        self.db.commit()
        self.assertTrue(execute(self.engine,self.job())["ok"])
        brief=json.loads((self.engine.WORKSPACE_DIR/"studio-jobs"/JOB/"brief.json").read_text(encoding="utf-8"))
        self.assertEqual(brief["styleGuide"],report)
        self.assertNotIn("private",json.dumps(brief))
        self.assertNotIn("text",self.engine._post_javis.call_args.args[1])

    def test_revision_uses_matching_crm_or_stops(self):
        post=self.engine.FANPAGES_DIR/"brand/bai-nhap/test.md"
        post.write_text("---\ntitle: QA\n---\n",encoding="utf-8")
        actor={"display_name":"Mod","role":"MODERATOR"}
        with patch.multiple(server,BRAIN_ROOT=self.root,FANPAGES_DIR=self.engine.FANPAGES_DIR), \
                patch.object(server,"get_page_info",return_value={"slug":"brand","name":"QA","page_id":"12345"}), \
                patch.object(server,"chat_id_from_sop",return_value="qa"), \
                patch.object(server,"_post_javis",return_value={"ok":True,"id":"qa"}) as send:
            self.assertTrue(server.queue_revision(post,"Chỉnh câu mở",actor)["ok"])
            self.assertEqual(send.call_args.args[1]["agent"],"crm-brand")
            self.assertNotIn("text",send.call_args.args[1])
            (self.root/"agents/crm-brand.md").unlink()
            self.assertFalse(server.queue_revision(post,"Chỉnh câu mở",actor)["ok"])
            send.assert_called_once()

    def test_changed_brand_mapping_is_terminal(self):
        request = self.job()
        self.db.execute("UPDATE customers SET javis_client_slug='new' WHERE id='a'")
        self.db.commit()
        with self.assertRaises(ValueError): execute(self.engine,request)
        self.assertEqual(execute(self.engine,{**request,"action":"status"})["status"],"failed")
        self.engine._post_javis.assert_not_called()

    def test_sweeper_fails_pending_job_when_crm_removed(self):
        request = self.job("content")
        self.db.execute("ALTER TABLE studio_jobs ADD COLUMN created_by TEXT DEFAULT 'mod'")
        self.db.execute("INSERT INTO user_fanpage_access VALUES('m','a')")
        self.db.execute("UPDATE studio_jobs SET payload=?",(json.dumps({"brandSlug":"brand","requesterId":"m"}),))
        self.db.commit()
        (self.root/"agents/crm-brand.md").unlink()
        with patch.dict(os.environ, {"PK_STUDIO_SERVICE_ACTOR":"u"}):
            result = execute(self.engine,{**request,"action":"status"})
        self.assertEqual(result["status"],"failed")
        self.assertIn("crm-brand",result["message"])



class LayoutRuleTests(unittest.TestCase):
    def check(self, *sizes):
        import tempfile
        from studio_bridge import layout_failures
        with tempfile.TemporaryDirectory() as d:
            paths = []
            for i, size in enumerate(sizes):
                path = Path(d) / (str(i) + ".png")
                Image.new("RGB", size, "red").save(path)
                paths.append(str(path))
            return layout_failures(paths)

    def test_layouts(self):
        L, S = (960, 1200), (1200, 1200)
        self.assertEqual(self.check(L), [])
        self.assertTrue(self.check(S))
        self.assertEqual(self.check(L, L), [])
        self.assertTrue(self.check(L, S))
        self.assertEqual(self.check(L, S, S), [])
        self.assertTrue(self.check(S, S, S))
        self.assertEqual(self.check(L, S, S, S), [])
        self.assertEqual(self.check(S, S, S, S), [])
        self.assertTrue(self.check(L, L, S, S))
        self.assertEqual(self.check(L, S, S, S, L, (1200, 800)), [])
        self.assertEqual(self.check(S, S, S, S, (1200, 800)), [])
        self.assertTrue(self.check(L, S, S, S, (1536, 1024)))

if __name__=="__main__":unittest.main()
