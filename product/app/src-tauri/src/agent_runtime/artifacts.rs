//! 临时页导图后会被清理。命令只报变更数量，不能证明没有同时改源码。
//! 基线只记元数据，不读取原有文件内容；只给完整、稳定的纯交付物差集签发证据。
use super::{conversation_store, db, owner, session, validate_project_root, Reply};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, HashMap}, fs, io::{Cursor, Read}, path::{Path, PathBuf}, sync::{Arc, LazyLock, Mutex}, time::{Duration, Instant, SystemTime}};
use tauri::{AppHandle, WebviewWindow};
use uuid::Uuid;

type Index = BTreeMap<PathBuf, Stamp>;
#[derive(PartialEq, Eq)]
struct Stamp {
    size: u64,
    modified: SystemTime,
    regular: bool,
    #[cfg(unix)]
    identity: (u64,u64,i64,i64),
}
impl Stamp {
    fn from(m:&fs::Metadata) -> Option<Self> {
        #[cfg(unix)] use std::os::unix::fs::MetadataExt;
        Some(Self {size:m.len(),modified:m.modified().ok()?,regular:m.is_file(),
            #[cfg(unix)] identity:(m.dev(),m.ino(),m.ctime(),m.ctime_nsec())})
    }
}
struct Baseline { scope:(String,String,PathBuf), started:Instant, index:Index }
static ACTIVE: LazyLock<Mutex<HashMap<String,Arc<Baseline>>>>=LazyLock::new(Default::default);

/// 不跟随软链，不截断后误称仅改了图片。大型工程超预算时沿用原验收规则。
fn scan(root:&Path)->Option<Index>{
    let mut files=Index::new();
    let mut dirs=vec![root.to_owned()];
    let started=Instant::now();
    let mut count=0;
    while let Some(dir)=dirs.pop(){
        if dir.canonicalize().ok()? != dir {return None;}
        for item in fs::read_dir(dir).ok()? {
            let item=item.ok()?;
            let path=item.path();
            let m=fs::symlink_metadata(&path).ok()?;
            count+=1;
            if count>100_000 || started.elapsed()>Duration::from_secs(2){return None;}
            if m.is_dir(){
                // 不进入工具的私有数据目录。项目中存在这些目录本身不代表扫描失败。
                if !matches!(item.file_name().to_str(),Some(".git"|".lumind"|".mrdayone"|".openlumind")) { dirs.push(path); }
            } else if !matches!(item.file_name().to_str(),Some(".DS_Store"|"Thumbs.db")) {
                files.insert(path.strip_prefix(root).ok()?.to_path_buf(),Stamp::from(&m)?);
            }
        }
    }
    Some(files)
}

fn is_allowed_artifact_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png"
            | "jpg"
            | "jpeg"
            | "md"
            | "markdown"
            | "txt"
            | "csv"
            | "tsv"
            | "rst"
            | "rtf"
            | "svg"
            | "pdf"
            | "docx"
            | "xlsx"
            | "pptx"
    )
}

/// 摘要与解码使用同一缓冲区，截断的尾块不能靠可恢复的像素数据过关；文档类校验非空与格式头/UTF-8。
fn inspect(data:&[u8],ext:&str)->Option<Value>{
    if data.is_empty(){return None;}
    let mut facts=json!({"bytes":data.len(),"sha256":format!("{:x}",Sha256::digest(data))});
    match ext {
        "png"|"jpg"|"jpeg"=>{
            let format=if ext=="png" {
                if !data.ends_with(b"\0\0\0\0IEND\xaeB`\x82"){return None;}
                image::ImageFormat::Png
            }else{
                if !data.ends_with(&[0xff,0xd9]){return None;}
                image::ImageFormat::Jpeg
            };
            let (w,h)=image::ImageReader::with_format(Cursor::new(data),format).into_dimensions().ok()?;
            if w==0 || h==0 || u64::from(w)*u64::from(h)>32_000_000 {return None;}
            image::load_from_memory_with_format(data,format).ok()?;
            facts["width"]=json!(w);facts["height"]=json!(h);
        },
        "md"|"markdown"|"txt"|"csv"|"tsv"|"rst"|"rtf"|"svg"=>{
            if data.contains(&0) || std::str::from_utf8(data).is_err() { return None; }
        },
        "pdf"=>{
            if !data.starts_with(b"%PDF-") { return None; }
        },
        "docx"|"xlsx"|"pptx"=>{
            if !data.starts_with(b"PK\x03\x04") { return None; }
        },
        _=>return None,
    }
    Some(facts)
}

/// 删除历史文件、残留脚本和未知格式都不能由成品检查代替代码测试。
fn verify(root:&Path,before:&Index)->Option<Value>{
    let after=scan(root)?;
    let mut outputs=Vec::new();
    let mut budget=64*1024*1024u64;
    let mut mixed=before.keys().any(|p|!after.contains_key(p));
    for (path,stamp) in &after {
        if before.get(path)==Some(stamp){continue;}
        let ext=path.extension().and_then(|v|v.to_str()).unwrap_or("").to_ascii_lowercase();
        if !stamp.regular || !is_allowed_artifact_ext(&ext) {
            mixed=true;continue;
        }
        if outputs.len()>=64{return None;}
        budget=budget.checked_sub(stamp.size)?;
        let full=root.join(path);
        if full.canonicalize().ok()?!=full{return None;}
        let mut opts=fs::OpenOptions::new();opts.read(true);
        #[cfg(unix)] {use std::os::unix::fs::OpenOptionsExt;opts.custom_flags(libc::O_NOFOLLOW|libc::O_NONBLOCK);}
        let file=opts.open(&full).ok()?;
        if &Stamp::from(&file.metadata().ok()?)? != stamp{return None;}
        let mut data=Vec::new();
        if file.take(stamp.size+1).read_to_end(&mut data).ok()? as u64!=stamp.size{return None;}
        let Some(mut facts)=inspect(&data,&ext) else {return Some(json!({"status":"invalid","problem":path.to_str()?}));};
        facts["path"]=json!(path.to_str()?);
        outputs.push(facts);
    }
    if mixed{return Some(json!({"status":"mixed"}));}
    if outputs.is_empty(){return Some(json!({"status":"empty"}));}
    if scan(root)?!=after{return None;}
    Some(json!({"status":"verified","files":outputs}))
}

/// 校验限定在当前已保存会话、窗口和根目录。文件 I/O 不持有数据库或全局锁。
#[tauri::command]
pub async fn agent_artifact_probe(app:AppHandle,window:WebviewWindow,root:String,session_id:String,action:String,token:Option<String>)->Reply {
    let pool=conversation_store::pool(&app).await.map_err(|_|"STORE_UNAVAILABLE")?;
    let mut tx=pool.begin().await.map_err(db)?;
    let key=session(&mut tx,&session_id,&root).await?;
    tx.rollback().await.map_err(db)?;
    let checked=validate_project_root(&root)?;
    if super::hash(checked.to_str().ok_or("SCOPE_REQUIRED")?)!=key{return Err("SCOPE_REQUIRED".into());}
    let scope=(owner(window.label()),session_id,checked);
    tokio::task::spawn_blocking(move||probe(scope,&action,token.as_deref()).unwrap_or_else(||json!({"status":"unavailable"}))).await.map_err(|_|"CHECK_UNAVAILABLE".into())
}

/// 同一轮的多次补救必须沿用首次写入前的基线，不能在第二次尝试时遗漏第一次改过的源文件。
fn probe(scope:(String,String,PathBuf),action:&str,token:Option<&str>)->Option<Value>{
    let mut active=ACTIVE.lock().ok()?;
    active.retain(|_,b|b.started.elapsed()<Duration::from_secs(7200));
    if action=="begin" {
        if active.len()>=8{return None;}
        drop(active);
        let index=scan(&scope.2)?;
        let mut active=ACTIVE.lock().ok()?;
        if active.len()>=8{return None;}
        let id=Uuid::new_v4().to_string();
        active.insert(id.clone(),Arc::new(Baseline{scope,started:Instant::now(),index}));
        return Some(json!({"token":id}));
    }
    let id=token?;
    let baseline=active.get(id)?.clone();
    if baseline.scope!=scope{return None;}
    if action=="release"{active.remove(id);return Some(json!({"status":"released"}));}
    drop(active);
    if action!="verify"{return None;}
    verify(&scope.2,&baseline.index)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 只替换 WebView 的传输层。数据库放在被测项目外，避免把日记自身当作源码变更。
    #[tokio::test(flavor="multi_thread",worker_threads=2)]
    #[ignore = "需要 prepare_dist 生成的正式前端和 Node"]
    async fn weather_dist_journal() {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        crate::local_crypto::ensure_test_key();
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();
        fs::create_dir(dir.join("project")).unwrap();
        let root = dir.join("project").canonicalize().unwrap();
        let sample = dir.join("sample.png");
        if let Some(src) = std::env::var_os("OL_WEATHER_PNG") {
            fs::copy(src, &sample).unwrap();
        } else {
            image::RgbImage::new(20,30).save(&sample).unwrap();
        }
        let saved = crate::local_crypto::seal(&json!({"id":"s","project":root}).to_string(),"sessions").unwrap();
        sqlx::query("INSERT INTO conversation_sessions VALUES('s',?,0,1)")
            .bind(saved).execute(&pool).await.unwrap();
        let mut node = Command::new("node").args(["--input-type=module","-e",r#"
            import {createContextHost} from './ol_context_wave3.js';
            import {createInterface} from 'node:readline';
            import {writeFileSync,copyFileSync,unlinkSync} from 'node:fs';
            import assert from 'node:assert/strict';
            const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
            const root=process.argv[1],session={id:'s',project:root,memory:[]},run={session,mode:'agent'};
            const host=createContextHost({recordRuns:true,request:async()=>({ok:true}),setting:()=>undefined,
                memoryEnabled:()=>false,refreshSettings:async()=>{},toolName:c=>c.type,succeeded:(_,r)=>r.ok,notify:()=>{},
                invoke:async(cmd,args)=>{
                    if(cmd==='rea_module_state') return {};
                    console.log(JSON.stringify([cmd,args]));
                    return JSON.parse((await lines.next()).value);
                }});
            await host.run({session,root,config:{},typed:'生成一张天气卡片'},async()=>{
                host.bind(run);
                const step=(call,fn)=>host.tool({},call,root,run,async()=>{fn();return {ok:true,changedFiles:1,exitCode:0}});
                await step({type:'write',path:'temp.html'},()=>writeFileSync(root+'/temp.html','<html></html>'));
                await step({type:'cmd',command:'export-image'},()=>copyFileSync(process.argv[2],root+'/天气.png'));
                await step({type:'cmd',command:'rm temp.html'},()=>unlinkSync(root+'/temp.html'));
                assert.equal((await host.checkedAcceptance(run,{id:'1'},{allow:true})).allow,true);
                const stop=await host.settleStop(run);
                assert.equal(stop.outcome,'success',stop.content);
            });
            process.stdin.destroy();
        "#]).arg(&root).arg(&sample).current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist/assets"))
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let mut input = node.stdin.take().unwrap();
        for line in BufReader::new(node.stdout.take().unwrap()).lines() {
            let (cmd,args):(String,Value) = serde_json::from_str(&line.unwrap()).unwrap();
            let result = match cmd.as_str() {
                "agent_journal" => super::super::dispatch(&pool,"main",args["request"].clone()).await.unwrap(),
                "agent_artifact_probe" => {
                    assert_eq!(args["sessionId"],"s");
                    assert_eq!(args["root"],root.to_str().unwrap());
                    probe((owner("main"),"s".into(),root.clone()),args["action"].as_str().unwrap(),args["token"].as_str()).unwrap()
                },
                _ => panic!("unexpected command {cmd}"),
            };
            writeln!(input,"{result}").unwrap();
        }
        let status = node.wait().unwrap();
        pool.close().await;
        let pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();
        let record = super::super::dispatch(&pool,"main",json!({"op":"recover","sessionId":"s","root":root})).await.unwrap();
        pool.close().await;
        let digest = format!("{:x}",Sha256::digest(fs::read(sample).unwrap()));
        fs::remove_dir_all(dir).unwrap();
        assert!(status.success());
        assert_eq!(record["outcome"],"success");
        let evidence = &record["ledger"]["evidence"][0];
        assert_eq!(evidence["facts"]["files"][0]["sha256"],digest);
        println!("weather: {} {}",record["outcome"],evidence["facts"]["files"][0]);
    }

    #[test]
    fn weather_export_requires_stable_decodable_output_and_no_source_change(){
        let dir=std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let root=dir.canonicalize().unwrap();
        let scope=("window".into(),"session".into(),root.clone());
        fs::create_dir(root.join(".mrdayone")).unwrap();
        let code=root.join("app.js");fs::write(&code,"v1").unwrap();
        let begin=probe(scope.clone(),"begin",None).unwrap();
        let id=begin["token"].as_str();
        let check=||probe(scope.clone(),"verify",id).unwrap();
        let page=root.join("card.html");let png=root.join("天气.png");
        fs::write(&page,"<html></html>").unwrap();
        if let Some(src)=std::env::var_os("OL_WEATHER_PNG") { fs::copy(src,&png).unwrap(); }
        else { image::RgbImage::new(20,30).save(&png).unwrap(); }
        assert_eq!(check()["status"],"mixed");
        fs::remove_file(page).unwrap();
        let first=check();assert_eq!(first["status"],"verified");assert!(first["files"][0]["height"].as_u64().unwrap()>0);
        if std::env::var_os("OL_WEATHER_PNG").is_some(){println!("WEATHER_PROOF={first}");}
        let original=fs::read(&png).unwrap();
        fs::write(&png,&original[..original.len()-4]).unwrap();assert_eq!(check()["status"],"invalid");
        fs::remove_file(&png).unwrap();assert_eq!(check()["status"],"empty");
        fs::write(&png,original).unwrap();
        fs::write(&code,"v2").unwrap();assert_eq!(check()["status"],"mixed");
        fs::remove_file(code).unwrap();assert_eq!(check()["status"],"mixed");
        assert!(probe(("other".into(),scope.1.clone(),root),"verify",id).is_none());
        probe(scope.clone(),"release",id).unwrap();assert!(probe(scope,"verify",id).is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn image_plus_docs_and_os_noise_verify_cleanly_while_code_and_corrupt_reject() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        let scope = ("window".into(), "session-docs".into(), root.clone());
        let old_doc = root.join("legacy.txt");
        fs::write(&old_doc, "keep").unwrap();

        let begin = probe(scope.clone(), "begin", None).unwrap();
        let id = begin["token"].as_str();
        let check = || probe(scope.clone(), "verify", id).unwrap();

        // 1. png + 多份 .md + .DS_Store / Thumbs.db 噪声 → verified 且每份文件带 sha256/bytes
        let png = root.join("雪溪夜归.png");
        image::RgbImage::new(16, 16).save(&png).unwrap();
        fs::write(root.join("poem.md"), "# 雪溪夜归\n").unwrap();
        fs::write(root.join("handoff.md"), "## 交接\n").unwrap();
        fs::write(root.join("README.md"), "说明\n").unwrap();
        fs::write(root.join(".DS_Store"), b"\x00\x00\x00\x01Bud1").unwrap();
        fs::write(root.join("Thumbs.db"), b"noise").unwrap();

        let res = check();
        assert_eq!(res["status"], "verified", "unexpected: {res}");
        let files = res["files"].as_array().unwrap();
        assert_eq!(files.len(), 4);
        for f in files {
            assert!(f["sha256"].as_str().unwrap().len() == 64);
            assert!(f["bytes"].as_u64().unwrap() > 0);
        }

        // 2. 空 .md → invalid
        fs::write(root.join("empty.md"), "").unwrap();
        assert_eq!(check()["status"], "invalid");
        fs::remove_file(root.join("empty.md")).unwrap();

        // 3. 损坏 PDF → invalid
        fs::write(root.join("broken.pdf"), "NOT_A_PDF").unwrap();
        assert_eq!(check()["status"], "invalid");
        fs::write(root.join("broken.pdf"), "%PDF-1.7\n%%EOF\n").unwrap();
        assert_eq!(check()["status"], "verified");

        // 4. 截断 PNG → invalid
        let orig_png = fs::read(&png).unwrap();
        fs::write(&png, &orig_png[..orig_png.len() - 4]).unwrap();
        assert_eq!(check()["status"], "invalid");
        fs::write(&png, orig_png).unwrap();

        // 5. 混入 .js / .html / .py → mixed
        for code_name in ["script.js", "page.html", "tool.py"] {
            let p = root.join(code_name);
            fs::write(&p, "x").unwrap();
            assert_eq!(check()["status"], "mixed", "expected mixed for {code_name}");
            fs::remove_file(&p).unwrap();
        }

        // 6. 删除历史文件 → mixed
        fs::remove_file(&old_doc).unwrap();
        assert_eq!(check()["status"], "mixed");

        probe(scope, "release", id).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}
