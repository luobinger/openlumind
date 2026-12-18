//! 索引通过独立工具导入，桌面检索不接收任何素材源凭据。
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

const BUNDLED: &str = include_str!("catalog.json");
const LIMIT: usize = 12;

/// 统一服务端素材包分类和工具的短类别，避免 model 漏掉 3D / Mini 一类的包。
fn kind(value: &str) -> String {
    let key = value.split('/').next().unwrap_or_default().trim().to_lowercase();
    match key.as_str() {
        "3d" | "models" | "模型" => "model".into(),
        "audio" | "sfx" | "sounds" | "音效" => "sound".into(),
        "material" | "textures" | "材质" | "贴图" => "texture".into(),
        "image" | "sprite" | "sprites" | "精灵" => "2d".into(),
        "" | "全部" => "all".into(),
        _ => key,
    }
}

/// 更新目录按来源页去重。坏文件不应使随包目录失效，也不能悄悄当成未收录。
fn rows(bytes: &[u8]) -> Result<Vec<Value>, String> {
    #[derive(serde::Deserialize)]
    struct Catalog {
        results: Vec<Value>,
    }
    let parsed: Catalog = serde_json::from_slice(bytes).map_err(|_| "素材索引格式有误")?;
    for r in &parsed.results {
        let url = |v: &Value| v.as_str().is_some_and(|s| s.starts_with("https://"));
        let valid = match r["format"].as_str() {
            Some("zip") => url(&r["download_url"]) || (r["download_method"] == "kenney_page"
                && r["source"] == "kenney" && r["url"].as_str().is_some_and(|s| s.starts_with("https://kenney.nl/assets/"))),
            Some("files") => r["files"].as_array().is_some_and(|fs| !fs.is_empty() && fs.iter().all(|f| {
                url(&f["url"]) && f["path"].as_str().is_some_and(|p| !p.contains([':', '\\']) && p.split('/').all(|s| !matches!(s,""|"."|"..")))
            })),
            _ => false,
        };
        if !valid || !url(&r["url"]) || r["license"] != "CC0" || ["name","source","type"].iter().any(|k| !r[*k].is_string()) {
            return Err("素材索引包含不完整或非 CC0 条目".into());
        }
    }
    Ok(parsed.results)
}

/// 只读约定目录内的可选覆盖索引，避免损坏文件导致每次查询都占用过多内存。
fn additions(path: &Path) -> Result<Vec<Value>, String> {
    use std::io::Read;
    let file = match std::fs::File::open(path) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err("无法读取更新目录".into()),
        Ok(file) => file,
    };
    let mut bytes = vec![];
    let max = super::MAX_GATEWAY_JSON_BYTES;
    file.take(max as u64 + 1).read_to_end(&mut bytes).map_err(|_| "读取更新目录失败")?;
    if bytes.len() > max {
        return Err("更新目录过大".into());
    }
    rows(&bytes)
}

/// 用户更新可刷新相同来源包的链接，仍保留随包提供的中文检索词。
pub(super) fn search(query: &str, asset_type: &str, overlay: Option<&Path>) -> Result<Value, String> {
    let mut notes = vec![];
    let mut catalog = BTreeMap::new();
    for r in rows(BUNDLED.as_bytes())? {
        catalog.insert(r["url"].as_str().unwrap().to_owned(), r);
    }
    if let Some(path) = overlay {
        match additions(path) {
            Ok(items) => for mut r in items {
                let url = r["url"].as_str().unwrap().to_owned();
                if let Some(previous) = catalog.get(&url) {
                    let mut tags = r["tags"].as_array().cloned().unwrap_or_default();
                    for tag in previous["tags"].as_array().into_iter().flatten() {
                        if !tags.contains(tag) { tags.push(tag.clone()); }
                    }
                    r["tags"] = Value::Array(tags);
                }
                catalog.insert(url, r);
            },
            Err(e) => notes.push(format!("{e}，仅检索随包索引")),
        }
    }
    let filter = kind(asset_type);
    let query = query.to_lowercase();
    let mut matches = vec![];
    let mut total = 0;
    for r in catalog.values() {
        let ty = kind(r["type"].as_str().unwrap());
        if filter != "all" && filter != ty {
            continue;
        }
        let mut fields = ["name", "source", "type", "style", "description"]
            .iter().filter_map(|key| r[*key].as_str()).collect::<Vec<_>>();
        fields.extend(r["tags"].as_array().into_iter().flatten().filter_map(Value::as_str));
        fields.push(&ty);
        let text = fields.join(" ").to_lowercase();
        if query.split_whitespace().all(|word| text.contains(word)) {
            total += 1;
            if matches.len() < LIMIT {
                matches.push(r);
            }
        }
    }
    if total == 0 {
        notes.push("本地目录未收录匹配素材，可用独立同步工具按主题扩充目录".into());
    }
    let mut page = json!({"results":[],"notes":notes,"catalog":"local","total":total,
        "how_to_use":"zip 使用 download_url。kenney_page 使用 url 作者页。两类包都用 download_file，dest 指定新 .zip 文件。files 逐项按 path 保留相对路径。记录作者、来源和许可到 assets/CREDITS.md。"});
    // 发布前端会截取 8000 个 UTF-16 单元。给提示和外层包装留余量，绝不截断 files 清单。
    for item in matches {
        let mut row = item.clone();
        if row["source"] == "kenney" && row["format"] == "zip" {
            row.as_object_mut().unwrap().remove("download_url");
            row["download_method"] = json!("kenney_page");
        }
        for key in ["", "description", "tags"] {
            if key != "" { row.as_object_mut().unwrap().remove(key); }
            page["results"].as_array_mut().unwrap().push(row.clone());
            if serde_json::to_string_pretty(&page).unwrap().encode_utf16().count() <= 7700 {
                break;
            }
            page["results"].as_array_mut().unwrap().pop();
        }
    }
    let count = page["results"].as_array().unwrap().len();
    if total > count {
        page["notes"].as_array_mut().unwrap().push(json!(format!("共匹配 {total} 条，受长度限制展示 {count} 条，完整清单请查本地索引")));
    }
    Ok(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    // 本机网关只接受宿主令牌，素材检索不应把模型密钥发送过去。
    #[tokio::test]
    async fn catalog_character_query_skips_gateway() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let (stop, done) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || loop {
            if let Ok((mut socket, _)) = listener.accept() {
                socket.set_nonblocking(false).unwrap();
                let _ = socket.read(&mut [0_u8; 4096]);
                socket.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"error\":\"local_runtime_unauthorized\"}").unwrap();
                return true;
            }
            if !matches!(done.recv_timeout(std::time::Duration::from_millis(5)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)) {
                return false;
            }
        });
        let result = super::super::search_game_assets(
            format!("http://{address}"),
            "test-key".into(),
            "character".into(),
            Some("model".into()),
        ).await;
        let _ = stop.send(());
        let contacted = server.join().unwrap();
        let results = result.unwrap();
        assert!(!contacted);
        for source in ["kaykit", "kenney"] {
            assert!(results["results"].as_array().unwrap().iter()
                .any(|r| r["source"] == source && r["license"] == "CC0"));
        }
    }

    #[test]
    fn catalog_filter_and_file_layout() {
        let characters = search("角色", "model", None).unwrap();
        assert_eq!(characters["total"], 9);
        assert_eq!(characters["results"], search("CHARACTER", "3d", None).unwrap()["results"]);
        let impact = search("撞击", "sfx", None).unwrap();
        assert_eq!(impact["results"][0]["name"], "Impact Sounds");
        let wrong = search("撞击", "model", None).unwrap();
        assert_eq!(wrong["total"], 0);
        assert!(wrong["notes"][0].as_str().unwrap().contains("未收录"));
        let nature = search("boulder", "model", None).unwrap();
        assert_eq!(nature["results"][0]["files"][2]["path"], "textures/boulder_01_arm_2k.jpg");
        let wall = search("brick wall", "texture", None).unwrap();
        assert_eq!(wall["results"][0]["files"].as_array().unwrap().len(), 5);
    }

    #[test]
    fn catalog_image_filter_finds_2d_pack() {
        let result = search("pixel platformer", "image", None).unwrap();
        assert!(result["results"].as_array().unwrap().iter().any(|r| r["name"] == "Pixel Platformer"));
    }

    #[test]
    fn catalog_results_do_not_get_cut_mid_file_by_frontend() {
        let page = search("nature", "all", None).unwrap();
        let pretty = serde_json::to_string_pretty(&page).unwrap();
        assert!(pretty.encode_utf16().count() <= 8000);
        assert!(page["results"].as_array().unwrap().iter().any(|r| r["files"].is_array()));
        let kenney = search("impact", "sound", None).unwrap();
        assert_eq!(kenney["results"][0]["download_method"], "kenney_page");
        assert!(kenney["results"][0]["download_url"].is_null());
    }

    #[test]
    fn catalog_update_does_not_duplicate_bundled_rows() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/game_catalog/catalog.json");
        let result = search("character", "model", Some(&path)).unwrap();
        assert_eq!(result["total"], 9);
        assert_eq!(result["notes"], json!([]));
        assert!(rows(b"{\"results\":[{}]}").is_err());
    }
}
