use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct WriteFlags {
    pub commercial_write_note: bool,
    pub file_bloat_note: bool,
    pub boundary_case_note: bool,
}

#[derive(Clone, Debug)]
enum Token {
    Word(String),
    Literal(String),
    Punct(char),
}

fn tokens(text: &str, python: bool) -> Vec<Token> {
    lex(text, python).0
}

fn lex(text: &str, python: bool) -> (Vec<Token>, Vec<String>) {
    let characters: Vec<char> = text.chars().collect();
    let mut cursor = 0;
    let mut output = Vec::new();
    let mut comments = Vec::new();
    while cursor < characters.len() {
        let current = characters[cursor];
        let next = characters.get(cursor + 1).copied();
        if (python && current == '#') || (!python && current == '/' && next == Some('/')) {
            let start = cursor;
            while cursor < characters.len() && characters[cursor] != '\n' { cursor += 1; }
            comments.push(characters[start..cursor].iter().collect());
        } else if !python && current == '/' && next == Some('*') {
            let start = cursor;
            cursor += 2;
            while cursor + 1 < characters.len() && !(characters[cursor] == '*' && characters[cursor + 1] == '/') { cursor += 1; }
            cursor = (cursor + 2).min(characters.len());
            comments.push(characters[start..cursor].iter().collect());
        } else if current == '\'' || current == '"' || current == '`' {
            let triple = python && next == Some(current) && characters.get(cursor + 2) == Some(&current);
            cursor += if triple { 3 } else { 1 };
            let mut literal = String::new();
            while cursor < characters.len() {
                if characters[cursor] == '\\' { cursor = (cursor + 2).min(characters.len()); continue; }
                if characters[cursor] == current && (!triple || (characters.get(cursor + 1) == Some(&current) && characters.get(cursor + 2) == Some(&current))) {
                    cursor += if triple { 3 } else { 1 };
                    break;
                }
                literal.push(characters[cursor]);
                cursor += 1;
            }
            if !triple && current != '`' { output.push(Token::Literal(literal)); }
        } else if current.is_alphanumeric() || matches!(current, '_' | '$') {
            let mut word = String::new();
            while cursor < characters.len() && (characters[cursor].is_alphanumeric() || matches!(characters[cursor], '_' | '$')) {
                word.push(characters[cursor]); cursor += 1;
            }
            output.push(Token::Word(word));
        } else {
            if !current.is_whitespace() || current == '\n' { output.push(Token::Punct(current)); }
            cursor += 1;
        }
    }
    (output, comments)
}

fn js_imports(text: &str) -> HashSet<String> {
    let parts = tokens(text, false);
    let mut imports = HashSet::new();
    for (index, token) in parts.iter().enumerate() {
        let Token::Word(word) = token else { continue };
        if matches!(parts.get(index.wrapping_sub(1)), Some(Token::Punct('.'))) { continue; }
        if word == "require" || word == "import" {
            if let Some(Token::Literal(specifier)) = parts.get(index + 1) { imports.insert(specifier.clone()); }
            if matches!(parts.get(index + 1), Some(Token::Punct('('))) {
                if let Some(Token::Literal(specifier)) = parts.get(index + 2) { imports.insert(specifier.clone()); }
            }
        }
        if word == "import" || word == "export" {
            for offset in index + 1..(index + 80).min(parts.len()) {
                if matches!(parts.get(offset), Some(Token::Punct(';'))) { break; }
                if matches!(parts.get(offset), Some(Token::Word(word)) if word == "from") {
                    if let Some(Token::Literal(specifier)) = parts.get(offset + 1) { imports.insert(specifier.clone()); }
                    break;
                }
            }
        }
    }
    imports
}

fn nearest_manifest(root: &Path, file: &Path, name: &str) -> Option<PathBuf> {
    let mut directory = file.parent()?;
    while directory.starts_with(root) {
        let candidate = directory.join(name);
        if candidate.is_file() { return Some(candidate); }
        directory = directory.parent()?;
    }
    None
}

fn bounded_text(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > 1024 * 1024 { return None; }
    std::fs::read_to_string(path).ok()
}

fn json_file(path: &Path) -> Value {
    bounded_text(path).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(Value::Null)
}

fn node_builtin(specifier: &str) -> bool {
    if specifier.starts_with("node:") { return true; }
    let base = specifier.split('/').next().unwrap_or("");
    matches!(base, "assert" | "async_hooks" | "buffer" | "child_process" | "cluster" | "console" | "constants" | "crypto" | "dgram" | "diagnostics_channel" | "dns" | "domain" | "events" | "fs" | "http" | "http2" | "https" | "inspector" | "module" | "net" | "os" | "path" | "perf_hooks" | "process" | "punycode" | "querystring" | "readline" | "repl" | "stream" | "string_decoder" | "sys" | "test" | "timers" | "tls" | "trace_events" | "tty" | "url" | "util" | "v8" | "vm" | "wasi" | "worker_threads" | "zlib")
}

fn alias_matches(specifier: &str, pattern: &str) -> bool {
    if let Some((prefix, suffix)) = pattern.split_once('*') { specifier.starts_with(prefix) && specifier.ends_with(suffix) }
    else { specifier == pattern }
}

fn config_aliases(root: &Path, file: &Path) -> Vec<String> {
    let mut aliases = vec!["@/*".into(), "~/*".into()];
    for name in ["tsconfig.json", "jsconfig.json"] {
        if let Some(config) = nearest_manifest(root, file, name) {
            if let Some(text) = bounded_text(&config) {
                let cleaned = strip_json_comments(&text);
                let trailing = Regex::new(r",\s*([}\]])").unwrap().replace_all(&cleaned, "$1");
                if let Ok(parsed) = serde_json::from_str::<Value>(&trailing) {
                    if let Some(paths) = parsed.pointer("/compilerOptions/paths").and_then(Value::as_object) { aliases.extend(paths.keys().cloned()); }
                }
            }
        }
    }
    aliases
}

fn strip_json_comments(text: &str) -> String {
    let mut result = String::new();
    let mut characters = text.chars().peekable();
    let mut quoted = false;
    while let Some(current) = characters.next() {
        if current == '"' { quoted = !quoted; result.push(current); }
        else if quoted && current == '\\' { result.push(current); if let Some(next) = characters.next() { result.push(next); } }
        else if !quoted && current == '/' && characters.peek() == Some(&'/') {
            for next in characters.by_ref() { if next == '\n' { result.push('\n'); break; } }
        } else if !quoted && current == '/' && characters.peek() == Some(&'*') {
            characters.next();
            while let Some(next) = characters.next() { if next == '*' && characters.peek() == Some(&'/') { characters.next(); break; } }
        } else { result.push(current); }
    }
    result
}

fn npm_diagnostics(root: &Path, file: &Path, text: &str) -> Vec<Value> {
    let Some(manifest_path) = nearest_manifest(root, file, "package.json") else { return Vec::new() };
    let manifest = json_file(&manifest_path);
    let aliases = config_aliases(root, file);
    let mut results = Vec::new();
    for specifier in js_imports(text) {
        if specifier.starts_with(['.', '/', '#']) || specifier.contains("://") || node_builtin(&specifier) || aliases.iter().any(|alias| alias_matches(&specifier, alias)) { continue; }
        let pieces: Vec<&str> = specifier.split('/').collect();
        let package = if specifier.starts_with('@') { pieces.iter().take(2).copied().collect::<Vec<_>>().join("/") } else { pieces[0].to_string() };
        if manifest["name"].as_str() == Some(package.as_str()) { continue; }
        let declared = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].iter().any(|section| manifest[section].get(&package).is_some());
        let optional = manifest["optionalDependencies"].get(&package).is_some() || manifest["peerDependenciesMeta"][&package]["optional"].as_bool() == Some(true);
        let mut directory = file.parent();
        let mut installed = false;
        while let Some(parent) = directory.filter(|parent| parent.starts_with(root)) {
            if parent.join("node_modules").join(&package).join("package.json").is_file() { installed = true; break; }
            directory = parent.parent();
        }
        if !declared || (!installed && !optional) {
            results.push(json!({"code": if declared {"dependency_not_installed"} else {"dependency_undeclared"}, "ecosystem":"npm", "package":package, "specifier":specifier, "declared":declared, "installed":installed, "severity":"warning", "message":if declared {"依赖已声明，但当前项目 node_modules 未安装"} else {"真实 import 引用了清单未声明的包"}}));
        }
    }
    results
}

fn normalize_distribution(name: &str) -> String { name.to_ascii_lowercase().replace(['_', '.'], "-") }

fn python_builtin(name: &str) -> bool {
    const STANDARD: &str = "__future__ _thread abc argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg cProfile crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder multiprocessing netrc nis nntplib ntpath numbers operator optparse os pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo";
    STANDARD.split_whitespace().any(|standard| standard == name)
}

fn python_imports(text: &str) -> HashSet<String> {
    let parts = tokens(text, true);
    let mut imports = HashSet::new();
    for (index, token) in parts.iter().enumerate() {
        let Token::Word(word) = token else { continue };
        if word == "from" {
            if let Some(Token::Word(module)) = parts.get(index + 1) { imports.insert(module.clone()); }
        } else if word == "import" {
            let start = parts[..index].iter().rposition(|token| matches!(token, Token::Punct('\n' | ';'))).map_or(0, |offset| offset + 1);
            if parts[start..index].iter().any(|token| matches!(token, Token::Word(word) if word == "from")) { continue; }
            if let Some(Token::Word(module)) = parts.get(index + 1) { imports.insert(module.clone()); }
            for offset in index + 2..parts.len() {
                if matches!(parts[offset], Token::Punct('\n' | ';')) { break; }
                if matches!(parts[offset], Token::Punct(',')) {
                    if let Some(Token::Word(module)) = parts.get(offset + 1) { imports.insert(module.clone()); }
                }
            }
        }
    }
    imports
}

fn python_diagnostics(root: &Path, file: &Path, text: &str) -> Vec<Value> {
    let mut declared = HashSet::new();
    let mut optional_declared = HashSet::new();
    let requirement = Regex::new(r"^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)").unwrap();
    let mut has_manifest = false;
    for name in ["requirements.txt", "requirements-dev.txt", "pyproject.toml"] {
        if let Some(manifest) = nearest_manifest(root, file, name).and_then(|manifest| bounded_text(&manifest)) {
            has_manifest = true;
            if name.ends_with(".txt") {
                for line in manifest.lines() { if let Some(capture) = requirement.captures(line) { declared.insert(normalize_distribution(&capture[1])); } }
            } else {
                let mut in_dependencies = false;
                let mut project = false;
                let mut optional_section = false;
                for line in manifest.lines() {
                    let trimmed = line.trim();
                    if trimmed.starts_with('[') && !in_dependencies {
                        project = trimmed == "[project]";
                        optional_section = trimmed == "[project.optional-dependencies]";
                    }
                    if project && trimmed.starts_with("dependencies") && trimmed.contains('[') { in_dependencies = true; }
                    if optional_section && trimmed.contains('=') && trimmed.contains('[') { in_dependencies = true; }
                    if in_dependencies {
                        for token in tokens(line, true) { if let Token::Literal(value) = token { if let Some(capture) = requirement.captures(&value) {
                            if optional_section { optional_declared.insert(normalize_distribution(&capture[1])); }
                            declared.insert(normalize_distribution(&capture[1]));
                        } } }
                        if trimmed.contains(']') { in_dependencies = false; }
                    }
                }
            }
        }
    }
    if !has_manifest { return Vec::new(); }
    let mut installed = HashSet::new();
    let mut module_distributions = std::collections::HashMap::new();
    for environment in [".venv", "venv"] {
        let base = root.join(environment);
        let mut sites = vec![base.join("Lib/site-packages")];
        if let Ok(entries) = std::fs::read_dir(base.join("lib")) {
            sites.extend(entries.flatten().take(16).map(|entry| entry.path().join("site-packages")));
        }
        for site in sites {
            let Ok(entries) = std::fs::read_dir(&site) else { continue };
            for entry in entries.flatten().take(2000) {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.ends_with(".dist-info") {
                    let distribution = bounded_text(&entry.path().join("METADATA")).and_then(|metadata| metadata.lines().find_map(|line| line.strip_prefix("Name: ").map(normalize_distribution)));
                    if let Some(distribution) = distribution {
                        installed.insert(distribution.clone());
                        if let Some(top) = bounded_text(&entry.path().join("top_level.txt")) { for module in top.lines() { module_distributions.insert(module.to_string(), distribution.clone()); } }
                        if let Some(record) = bounded_text(&entry.path().join("RECORD")) {
                            for line in record.lines().take(4000) {
                                let module = line.split('/').next().unwrap_or("").trim_end_matches(".py");
                                if module.chars().all(|character| character.is_alphanumeric() || character == '_') { module_distributions.insert(module.to_string(), distribution.clone()); }
                            }
                        }
                    }
                }
            }
        }
    }
    let optional = Regex::new(r"(?ms)^([ \t]*)try:\s*\n(.*?)^[ \t]*except\s+(?:\([^)]*)?(?:ImportError|ModuleNotFoundError)\b").unwrap();
    let optional_imports: HashSet<String> = optional.captures_iter(text).flat_map(|capture| python_imports(&capture[2])).collect();
    python_imports(text).into_iter().filter_map(|module| {
        if python_builtin(&module) || optional_imports.contains(&module) || [root.to_path_buf(), root.join("src"), file.parent().unwrap_or(root).to_path_buf()].iter().any(|directory| directory.join(format!("{module}.py")).is_file() || directory.join(&module).is_dir()) { return None; }
        let conventional = match module.as_str() { "PIL" => "pillow", "yaml" => "pyyaml", "cv2" => "opencv-python", "sklearn" => "scikit-learn", "bs4" => "beautifulsoup4", _ => &module };
        let distribution = module_distributions.get(&module).cloned().unwrap_or_else(|| normalize_distribution(conventional));
        if optional_declared.contains(&distribution) { return None; }
        let is_declared = declared.contains(&distribution);
        let is_installed = installed.contains(&distribution);
        if is_declared && is_installed { None } else { Some(json!({"code":if is_declared {"dependency_not_installed"} else {"dependency_undeclared"}, "ecosystem":"pip", "package":distribution, "specifier":module, "declared":is_declared, "installed":is_installed, "severity":"warning", "message":if is_declared {"依赖已声明，但项目虚拟环境未安装；系统环境未执行探测"} else {"真实 import 对应的发行包未在已支持清单声明"}})) }
    }).collect()
}

pub(crate) fn import_diagnostics(root: &Path, file: &Path, text: &str) -> Vec<Value> {
    let mut diagnostics = match file.extension().and_then(|extension| extension.to_str()).unwrap_or("") {
        "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" => npm_diagnostics(root, file, text),
        "py" => python_diagnostics(root, file, text),
        _ => Vec::new(),
    };
    for diagnostic in &mut diagnostics { diagnostic["path"] = json!(file.strip_prefix(root).unwrap_or(file).to_string_lossy()); }
    diagnostics.sort_by_key(|diagnostic| diagnostic["specifier"].as_str().unwrap_or("").to_string());
    diagnostics
}

pub(crate) fn reject_omitted_write(path: &Path, content: &str) -> Result<(), String> {
    if !matches!(path.extension().and_then(|extension| extension.to_str()), Some("js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "py" | "rs" | "go" | "java" | "c" | "cpp" | "h" | "vue" | "svelte")) { return Ok(()); }
    let marker = Regex::new(r"(?im)^\s*(?://|#|/\*|\*)\s*(?:其余代码不变|其余代码保持不变|剩余代码省略|rest of (?:the )?code (?:unchanged|omitted)|remaining code (?:unchanged|omitted))[.;。；]?\s*(?:\*/)?\s*$").unwrap();
    if !marker.is_match(content) { return Ok(()); }
    let python = path.extension().and_then(|extension| extension.to_str()) == Some("py");
    let comments = lex(content, python).1.join("\n");
    if marker.is_match(&comments) {
        let previous = bounded_text(path).unwrap_or_default();
        let previous_comments = lex(&previous, python).1.join("\n");
        if marker.find_iter(&comments).any(|found| !previous_comments.lines().any(|line| line.trim() == found.as_str().trim())) { return Err("[OMITTED_CODE] 检测到明确省略代码标记；未写入，请提供完整内容或精确局部编辑".into()); }
    }
    Ok(())
}

pub(crate) fn write_diagnostics(root: &Path, file: &Path, content: &str, flags: &WriteFlags) -> Value {
    let mut diagnostics = import_diagnostics(root, file, content);
    let blocked = reject_omitted_write(file, content).is_err();
    if blocked { diagnostics.push(json!({"code":"omitted_code", "severity":"error", "message":"明确省略代码不能覆盖源文件"})); }
    if flags.file_bloat_note {
        let old_lines = bounded_text(file).unwrap_or_default().lines().count();
        let new_lines = content.lines().count();
        if old_lines >= 700 && new_lines >= old_lines + 80 { diagnostics.push(json!({"code":"file_bloat", "severity":"warning", "old_lines":old_lines, "new_lines":new_lines, "message":"已有700行且新增至少80行，考虑按真实职责拆分"})); }
    }
    if flags.commercial_write_note && content.lines().any(|line| line.trim() == "TODO_IMPLEMENT" || line.trim() == "throw new Error('Not implemented');") { diagnostics.push(json!({"code":"implementation_placeholder", "severity":"warning", "message":"存在明确未实现占位，请验证真实业务入口"})); }
    if flags.boundary_case_note && content.contains("JSON.parse(") && !content.contains("catch") { diagnostics.push(json!({"code":"boundary_review", "severity":"info", "message":"检查JSON解析失败分支；此提示不判定写入不安全"})); }
    json!({"diagnostics":diagnostics, "blocked":blocked})
}

#[tauri::command(async)]
pub fn codebase_write_diagnostics(root: String, path: String, content: String, flags: Option<WriteFlags>) -> Result<Value, String> {
    let root = crate::files::require_inside_workspace(&root, false)?;
    let file = crate::files::require_inside_workspace(&root.join(path).to_string_lossy(), true)?;
    if !root.is_dir() || !file.starts_with(&root) { return Err("diagnostic target outside requested project".into()); }
    if content.len() > 5 * 1024 * 1024 { return Err("diagnostic content exceeds 5 MiB".into()); }
    Ok(write_diagnostics(&root, &file, &content, &flags.unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> PathBuf {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/wave3-code-quality-fixtures").join(format!("rust-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        crate::files::register_workspace_root(root.to_string_lossy().into_owned()).unwrap();
        root
    }

    #[test]
    fn npm_real_imports_distinguish_declared_installed_alias_optional_and_comments() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        std::fs::write(root.join("package.json"), r##"{"name":"self-package","dependencies":{"present":"1","missing":"1"},"optionalDependencies":{"optional":"1"},"imports":{"#local":"./a.js"}}"##).unwrap();
        std::fs::write(root.join("tsconfig.json"), r#"{ // JSONC alias
            "compilerOptions":{"paths":{"app/*":["src/*"]}},
        }"#).unwrap();
        std::fs::create_dir_all(root.join("node_modules/present")).unwrap();
        std::fs::write(root.join("node_modules/present/package.json"), "{}").unwrap();
        let report = import_diagnostics(&root, &root.join("a.ts"), r#"
            import fs from 'node:fs'; import path from 'path';
            import './relative'; import 'app/model'; import '@/view'; import '#local';
            import 'present/subpath'; import 'optional'; import 'self-package';
            // import 'commented';
            const example = "require('string-only')";
            export { foo } from 'missing';
            const runtime = import('undeclared');
        "#);
        assert_eq!(report.len(), 2, "{report:?}");
        assert!(report.iter().any(|item| item["package"] == "missing" && item["code"] == "dependency_not_installed"));
        assert!(report.iter().any(|item| item["package"] == "undeclared" && item["code"] == "dependency_undeclared"));
    }

    #[test]
    fn pip_imports_use_real_metadata_mapping_and_exempt_builtin_relative_local_optional() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        std::fs::write(root.join("requirements.txt"), "Pillow>=10\nrequests>=2\n").unwrap();
        std::fs::write(root.join("local.py"), "").unwrap();
        let metadata = root.join(".venv/lib/python3.12/site-packages/pillow-10.dist-info");
        std::fs::create_dir_all(&metadata).unwrap();
        std::fs::write(metadata.join("METADATA"), "Name: Pillow\nVersion: 10\n").unwrap();
        std::fs::write(metadata.join("top_level.txt"), "PIL\n").unwrap();
        let report = import_diagnostics(&root, &root.join("main.py"), "import os, pathlib\nfrom .relative import x\nfrom PIL import Image\nimport local\n# import fake_comment\n\"\"\"import fake_doc\"\"\"\ntry:\n    import optional_runtime\nexcept ImportError:\n    pass\nimport requests\nimport undeclared_python\n");
        assert_eq!(report.len(), 2, "{report:?}");
        assert!(report.iter().any(|item| item["package"] == "requests" && item["declared"] == true && item["installed"] == false));
        assert!(report.iter().any(|item| item["package"] == "undeclared-python" && item["code"] == "dependency_undeclared"));
    }

    #[test]
    fn pyproject_optional_groups_and_multiline_dependencies_are_not_guessed_as_packages() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        std::fs::write(root.join("pyproject.toml"), "[project]\nname = 'fixture'\ndependencies = [\n 'required-package>=1',\n]\n[project.optional-dependencies]\nextra = ['optional-package>=2']\n").unwrap();
        let report = import_diagnostics(&root, &root.join("entry.py"), "import required_package\nimport optional_package\n");
        assert_eq!(report.len(), 1, "{report:?}");
        assert_eq!(report[0]["package"], "required-package");
        assert_eq!(report[0]["code"], "dependency_not_installed");
    }

    #[test]
    fn health_tool_reaches_import_analysis_and_diagnosed_write_keeps_cas() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        std::fs::write(root.join("package.json"), r#"{"dependencies":{"missing":"1"}}"#).unwrap();
        let file = root.join("main.js");
        std::fs::write(&file, "import 'missing';\n").unwrap();
        let scan = crate::platform_b1::codebase_health_scan(root.to_string_lossy().into_owned(), None, None).unwrap();
        assert_eq!(scan["dependency_diagnostics"][0]["package"], "missing");
        assert!(crate::files::write_text_file_diagnosed(file.to_string_lossy().into_owned(), Some("stale".into()), "import 'other';".into(), None).unwrap_err().contains("CONFLICT"));
        let result = crate::files::write_text_file_diagnosed(file.to_string_lossy().into_owned(), Some("import 'missing';\n".into()), "import 'other';".into(), None).unwrap();
        assert_eq!(result["written"], true);
        assert_eq!(result["diagnostics"][0]["code"], "dependency_undeclared");
    }

    #[test]
    fn real_file_tools_reject_explicit_omission_and_preserve_b5_exactness() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        let file = root.join("main.js").to_string_lossy().into_owned();
        let original = "const first = 1;\r\nconst second = 2;\nconst third = 3;\r\n";
        crate::files::write_text_file(file.clone(), original.into()).unwrap();
        assert!(crate::files::write_text_file(file.clone(), "// 其余代码不变\n".into()).unwrap_err().contains("OMITTED_CODE"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), original);
        crate::files::edit_text_file(file.clone(), "second = 2".into(), "second = 4".into(), None).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), original.replace("second = 2", "second = 4"));
        let error = crate::files::edit_text_file(file.clone(), "const".into(), "let".into(), None).unwrap_err();
        assert!(error.contains("[1, 2, 3]"), "{error}");
        assert!(crate::files::edit_text_file(file.clone(), "first = 1".into(), "first = 1;\n// rest of code omitted".into(), None).is_err());
        let missing = root.join("missing/main.js").to_string_lossy().into_owned();
        assert!(crate::files::edit_text_file(missing, "first".into(), "last".into(), None).is_err());
        assert!(!reject_omitted_write(&PathBuf::from("notes.md"), "// 其余代码不变").is_err());
        assert!(reject_omitted_write(&PathBuf::from("main.js"), "const help = '其余代码不变';\n// TODO review boundary\n").is_ok());
        assert!(reject_omitted_write(&PathBuf::from("main.js"), "const help = `\n// 其余代码不变\n`;\n").is_ok());
    }

    #[test]
    fn write_diagnostics_flags_are_advisory_and_700_plus_80_is_exact() {
        let _roots_guard = crate::files::roots_serial();
        let root = fixture();
        let file = root.join("main.js");
        std::fs::write(&file, "const row = 1;\n".repeat(700)).unwrap();
        let content = "const row = 1;\n".repeat(780);
        assert_eq!(write_diagnostics(&root, &file, &content, &WriteFlags::default())["diagnostics"], json!([]));
        let flags = WriteFlags { file_bloat_note: true, commercial_write_note: true, boundary_case_note: true };
        let response = write_diagnostics(&root, &file, &content, &flags);
        assert_eq!(response["blocked"], false);
        assert_eq!(response["diagnostics"][0]["code"], "file_bloat");
        assert_eq!(write_diagnostics(&root, &file, &"x\n".repeat(779), &flags)["diagnostics"], json!([]));
        let ipc = codebase_write_diagnostics(root.to_string_lossy().into_owned(), "main.js".into(), "// 其余代码不变".into(), None).unwrap();
        assert_eq!(ipc["blocked"], true);
        let written = crate::files::write_text_file_diagnosed(file.to_string_lossy().into_owned(), Some("const row = 1;\n".repeat(700)), content.clone(), Some(flags)).unwrap();
        assert_eq!(written["written"], true);
        assert_eq!(written["diagnostics"][0]["code"], "file_bloat");
        let blocked = crate::files::write_text_file_diagnosed(file.to_string_lossy().into_owned(), Some(content.clone()), "// 其余代码不变".into(), None).unwrap();
        assert_eq!(blocked["written"], false);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), content);
    }
}
