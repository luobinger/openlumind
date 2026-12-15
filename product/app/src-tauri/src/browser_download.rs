use super::{scope::Scope, BrowserState};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Component, Path};
use std::sync::Arc;
use std::time::Duration;

const MAX_BYTES: u64 = 16 * 1024 * 1024;

fn parameters(request: &Value) -> Result<(&str, &str, &str), String> {
    let object = request.as_object().ok_or("download requires an object")?;
    if request["openlumind"] != "download" || object.keys().any(|key| !["openlumind","url","root","dest"].contains(&key.as_str())) {
        return Err("unsupported browser control request".into());
    }
    let url = request["url"].as_str().ok_or("download requires url")?;
    let parsed = url::Url::parse(url).map_err(|_| "invalid download URL")?;
    if !matches!(parsed.scheme(), "http" | "https") || !parsed.username().is_empty() || parsed.password().is_some() || parsed.fragment().is_some() || parsed.query().is_some() {
        return Err("download requires an HTTP(S) URL without credentials, query or fragment".into());
    }
    let root = request["root"].as_str().ok_or("download requires an explicit directory")?;
    let dest = request["dest"].as_str().ok_or("download requires an explicit filename")?;
    if !Path::new(root).is_absolute() || Path::new(root).components().any(|part| matches!(part,Component::ParentDir)) ||
        dest.is_empty() || dest.len() > 128 || dest.starts_with('.') || dest.ends_with('.') ||
        !dest.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte)) {
        return Err("invalid download directory or filename".into());
    }
    Ok((url, root, dest))
}

#[cfg(unix)]
struct Destination {
    directory: std::fs::File,
    temporary: std::ffi::CString,
    dest: std::ffi::CString,
    file: std::fs::File,
}

#[cfg(unix)]
impl Destination {
    fn create(root: &str, dest: &str) -> Result<Self, String> {
        use std::os::fd::{AsRawFd, FromRawFd};
        let resolved = crate::files::require_inside_workspace(&Path::new(root).join(dest).to_string_lossy(), true)?;
        let base = Path::new(root).canonicalize().map_err(|_| "download directory must exist")?;
        if resolved != base.join(dest) || std::fs::symlink_metadata(root).map_err(|error| error.to_string())?.file_type().is_symlink() {
            return Err("download symlinks are forbidden".into());
        }
        let mut directory = std::fs::File::open("/").map_err(|error| error.to_string())?;
        for component in base.components() {
            if let Component::Normal(part) = component {
                let part = std::ffi::CString::new(part.as_encoded_bytes()).map_err(|_| "invalid directory")?;
                let descriptor = unsafe { libc::openat(directory.as_raw_fd(),part.as_ptr(),libc::O_RDONLY|libc::O_DIRECTORY|libc::O_NOFOLLOW|libc::O_CLOEXEC) };
                if descriptor < 0 { return Err("download directory changed or contains symlinks".into()) }
                directory = unsafe { std::fs::File::from_raw_fd(descriptor) };
            }
        }
        let temporary = std::ffi::CString::new(format!(".openlumind-{}.part",uuid::Uuid::new_v4())).unwrap();
        let dest = std::ffi::CString::new(dest).map_err(|_| "invalid filename")?;
        let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
        if unsafe { libc::fstatat(directory.as_raw_fd(),dest.as_ptr(),metadata.as_mut_ptr(),libc::AT_SYMLINK_NOFOLLOW) } == 0 {
            return Err("download destination already exists".into());
        }
        if std::io::Error::last_os_error().kind() != std::io::ErrorKind::NotFound { return Err("cannot inspect download destination".into()) }
        let descriptor = unsafe { libc::openat(directory.as_raw_fd(),temporary.as_ptr(),libc::O_WRONLY|libc::O_CREAT|libc::O_EXCL|libc::O_NOFOLLOW|libc::O_CLOEXEC,0o600) };
        if descriptor < 0 { return Err("cannot create download temporary file".into()) }
        Ok(Self { directory,temporary,dest,file:unsafe { std::fs::File::from_raw_fd(descriptor) } })
    }

    fn publish(&mut self) -> Result<(), String> {
        use std::os::fd::AsRawFd;
        self.file.sync_all().map_err(|error| error.to_string())?;
        let descriptor = self.directory.as_raw_fd();
        if unsafe { libc::linkat(descriptor,self.temporary.as_ptr(),descriptor,self.dest.as_ptr(),0) } != 0 {
            return Err("download destination appeared or could not be published; nothing overwritten".into());
        }
        Ok(())
    }
}

#[cfg(unix)]
impl Drop for Destination {
    fn drop(&mut self) {
        use std::os::fd::AsRawFd;
        unsafe { libc::unlinkat(self.directory.as_raw_fd(),self.temporary.as_ptr(),0); }
    }
}

pub(super) async fn execute(owner: Arc<Scope>, request: Value) -> Result<BrowserState, String> {
    owner.ensure_active()?;
    let (url, root, dest) = parameters(&request)?;
    crate::files::require_inside_workspace(&Path::new(root).join(dest).to_string_lossy(),true)?;
    let target = crate::net_guard::resolve_and_validate(url,crate::net_guard::EgressPolicy::AllowLoopback).await?;
    owner.ensure_active()?;
    #[cfg(not(unix))]
    { let _ = (target, root, dest); Err("controlled download requires a platform with safe directory handles".into()) }
    #[cfg(unix)]
    {
        let root = root.to_string();
        let dest = dest.to_string();
        tokio::task::spawn_blocking(move || {
            let _operation = owner.automation.operation.lock().map_err(|_| "browser operation lock poisoned")?;
            owner.ensure_active()?;
            let mut output = Destination::create(&root,&dest)?;
            let client = crate::net_guard::build_pinned_blocking_client(&target,Duration::from_secs(30))?;
            let mut response = client.get(target.url).send().map_err(|_| "download request failed")?;
            if !response.status().is_success() { return Err(format!("download HTTP {}",response.status().as_u16())) }
            if response.content_length().is_some_and(|length| length > MAX_BYTES) { return Err("download exceeds 16 MiB".into()) }
            let mut buffer = [0u8;16384];
            let mut bytes = 0u64;
            loop {
                owner.ensure_active()?;
                let count = response.read(&mut buffer).map_err(|_| "download read failed")?;
                if count == 0 { break }
                bytes = bytes.saturating_add(count as u64);
                if bytes > MAX_BYTES { return Err("download exceeds 16 MiB".into()) }
                output.file.write_all(&buffer[..count]).map_err(|_| "download write failed")?;
            }
            owner.ensure_active()?;
            output.publish()?;
            Ok(BrowserState {
                diagnostics:json!({"scope":owner.handle}), title:String::new(),url:String::new(),text:String::new(),screenshot:String::new(),elements:Vec::new(),
                result:Some(json!({"download":{"path":Path::new(&root).join(&dest),"bytes":bytes,"credentialsIncluded":false}}).to_string()),
                blocked:None,session_note:None,favicon:None,description:None,scroll:None,focus:None,text_total:None,tab_count:None,dialog:None,opened_tab:None,overlay_dismissed:None,
            })
        }).await.map_err(|error| error.to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[tokio::test]
    async fn controlled_download_reaches_local_fixture_and_refuses_unsafe_or_expired_requests() {
        let _roots_guard = crate::files::roots_serial();
        use std::net::TcpListener;
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/wave3-browser/download").join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        crate::files::register_workspace_root(root.to_string_lossy().into_owned()).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket,_) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
            let mut request = [0;4096];
            let count = socket.read(&mut request).unwrap();
            let request = String::from_utf8_lossy(&request[..count]).to_lowercase();
            assert!(!request.contains("cookie:") && !request.contains("authorization:"));
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nfixture").unwrap();
        });
        let page = super::super::scope::page("get",Some("download-scope"),None,None).unwrap();
        let on = page.get("on").cloned();
        let request = json!({"openlumind":"download","url":format!("http://{address}/fixture"),"root":root,"dest":"fixture.bin"});
        let launches = super::super::LAUNCH_ATTEMPTS.load(std::sync::atomic::Ordering::SeqCst);
        let result = super::super::browser_eval(request.to_string(),on.clone()).await.unwrap();
        server.join().unwrap();
        assert_eq!(std::fs::read(root.join("fixture.bin")).unwrap(),b"fixture");
        assert_eq!(super::super::LAUNCH_ATTEMPTS.load(std::sync::atomic::Ordering::SeqCst),launches);
        assert!(result.screenshot.is_empty());
        assert!(super::super::browser_eval(request.to_string(),on.clone()).await.is_err());
        for dest in ["../escape",".hidden","nested/file","bad:name",""] {
            let mut bad = request.clone(); bad["dest"] = json!(dest);
            assert!(parameters(&bad).is_err());
        }
        for url in ["file:///etc/passwd","http://user:pass@example.com","http://169.254.169.254/x","http://192.168.1.1/x","http://127.0.0.1/?token=secret"] {
            let mut bad = request.clone(); bad["url"]=json!(url); bad["dest"]=json!("new.bin");
            assert!(super::super::browser_eval(bad.to_string(),on.clone()).await.is_err());
        }
        let owner = super::super::scope::resolve(on.as_ref(),None).unwrap();
        super::super::scope::release(owner.handle).unwrap();
        assert!(super::super::browser_eval(request.to_string(),on).await.is_err());
        assert_eq!(std::fs::read(root.join("fixture.bin")).unwrap(),b"fixture");
        std::os::unix::fs::symlink(root.join("missing"),root.join("dangling.bin")).unwrap();
        assert!(Destination::create(root.to_str().unwrap(),"dangling.bin").is_err());
        let mut pending = Destination::create(root.to_str().unwrap(),"raced.bin").unwrap();
        std::fs::write(root.join("raced.bin"),b"prior").unwrap();
        assert!(pending.publish().is_err());
        assert_eq!(std::fs::read(root.join("raced.bin")).unwrap(),b"prior");
    }
}
