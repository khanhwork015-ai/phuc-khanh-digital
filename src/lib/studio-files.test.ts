import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { migrateDashboardStudio } from "./dashboard-studio.ts";
import { storeStudioUpload,studioMediaFile,resolveStudioBrandFile,legacyStudioPath } from "./studio-files.ts";
const png=await sharp({create:{width:1,height:1,channels:4,background:{r:20,g:40,b:60,alpha:1}}}).png().toBuffer();
const actor={id:"admin",username:"admin",role:"ADMIN" as const,customerIds:[]};
test("private uploads inspect actual bytes, enforce roles/size/ownership and never accept executable files",async()=>{
  const root=path.resolve("data/studio-tests");mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,"media-"));
  const previous=process.env.LOCAL_DB_PATH;process.env.LOCAL_DB_PATH=path.join(dir,"qa.sqlite");const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE customers(id TEXT PRIMARY KEY);INSERT INTO customers VALUES('a'),('b');");migrateDashboardStudio(db);
  try{
    const media=await storeStudioUpload(db,actor,"a",png,"logo.png","logo_light");
    assert.equal(media.mime,"image/png");assert.equal(media.width,1);assert.equal(readFileSync(studioMediaFile(media)).length,png.length);
    await assert.rejects(()=>storeStudioUpload(db,actor,"a",Buffer.from("<script>alert(1)</script>"),"logo.png","final"));
    await assert.rejects(()=>storeStudioUpload(db,actor,"a",Buffer.alloc(10*1024*1024+1),"huge.jpg","final"));
    await assert.rejects(()=>storeStudioUpload(db,actor,"a",Buffer.from("%PDF-1.7\n%%EOF"),"doc.pdf","final"));
    assert.throws(()=>studioMediaFile({...media,storage_name:"../../other-file.png"}));
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_media").get()!.n,1);
  }finally{db.close();if(previous===undefined)delete process.env.LOCAL_DB_PATH;else process.env.LOCAL_DB_PATH=previous;if(dir.startsWith(root+path.sep))rmSync(dir,{recursive:true,force:true});}
});
test("generated media is confined to the exact Brand directory, including resolved symlinks",()=>{
  const root=path.resolve("data/studio-tests");mkdirSync(root,{recursive:true});const dir=mkdtempSync(path.join(root,"brand-"));
  try{
    mkdirSync(path.join(dir,"a/bai-nhap"),{recursive:true});mkdirSync(path.join(dir,"b/bai-nhap"),{recursive:true});
    writeFileSync(path.join(dir,"a/bai-nhap/ok.png"),png);writeFileSync(path.join(dir,"b/bai-nhap/secret.png"),png);
    assert.equal(resolveStudioBrandFile(dir,"a","workspace/fanpages/a/bai-nhap/ok.png"),path.join(dir,"a/bai-nhap/ok.png"));
    for(const file of ["b/bai-nhap/secret.png","a/../b/bai-nhap/secret.png","C:/private.png","a/bai-nhap/missing.png"])assert.throws(()=>resolveStudioBrandFile(dir,"a",file));
    symlinkSync(path.join(dir,"b"),path.join(dir,"a/escape"),"junction");
    assert.throws(()=>resolveStudioBrandFile(dir,"a","a/escape/bai-nhap/secret.png"));
  }finally{if(dir.startsWith(root+path.sep))rmSync(dir,{recursive:true,force:true});}
});

test("legacy assets can be selected only from stored local-media URLs for the same Brand",()=>{
  assert.equal(legacyStudioPath("a","/api/local-media?path=a%2Fassets%2Flogo.png"),"a/assets/logo.png");
  for(const url of ["https://untrusted.example/secret.png","/api/local-media?path=b/assets/logo.png","/api/local-media?path=a/../b/logo.png","file:///C:/secret.png"])
    assert.throws(()=>legacyStudioPath("a",url));
});
