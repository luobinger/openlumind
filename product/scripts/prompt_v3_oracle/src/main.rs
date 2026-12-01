#[path = "../../../server/src/prompt_modules.rs"]
mod prompt_modules;

use prompt_modules::{head_modules, plan_tail, PromptGraph};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const TAIL_GUIDE_PREFIX: &str = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n";

const DEFECT_WANTED: &[&str] = &[
    "## Untrusted input reaching a powerful sink",
    "## Authentication, authorization, and session",
    "## Business abuse",
    "## Concurrency, resources, and failure paths",
    "## Secrets, crypto, and exposure",
];

fn defect_classes_for_writing(dir: &Path) -> String {
    let full = std::fs::read_to_string(dir.join("defect_hunting.txt")).unwrap_or_default();
    let mut out = String::from(
        "# Loaded because this turn is WRITING a security-sensitive surface\n\n\
         These are the holes that get written in, not a checklist to audit afterwards. \
         For the code you are about to write, decide for each class below whether it applies; \
         where it does, handle it in the code you write now rather than noting it for later. \
         Say plainly which ones you handled and which you judged not to apply.\n",
    );
    for section in full.split("\n## ") {
        let head = format!("## {}", section.split('\n').next().unwrap_or(""));
        if DEFECT_WANTED.iter().any(|w| head.starts_with(w)) {
            out.push_str("\n## ");
            out.push_str(section.trim_end());
            out.push('\n');
        }
    }
    out
}

fn prompt_family(model: &str) -> Option<&'static str> {
    let m = model.to_ascii_lowercase();
    let has = |ns: &[&str]| ns.iter().any(|n| m.contains(n));
    Some(if has(&["claude", "opus", "sonnet", "haiku", "fable", "mythos"]) { "claude" }
    else if has(&["deepseek"]) { "deepseek" }
    else if has(&["glm", "zhipu"]) { "glm" }
    else if has(&["grok"]) { "grok" }
    else if has(&["gemini"]) { "gemini" }
    else if has(&["kimi", "moonshot"]) { "kimi" }
    else if has(&["qwen"]) { "qwen" }
    else if has(&["gpt", "codex", "o1-", "o3-", "o4-"]) { "openai" }
    else { return None; })
}

fn read_prompt_for(name: &str, family: Option<&str>, dir: &Path) -> String {
    if let Some(fam) = family {
        let ok = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !fam.is_empty() && fam.chars().all(|c| c.is_ascii_lowercase());
        if ok {
            let p = dir.join(format!("{name}@{fam}.txt"));
            if p.is_file() { return std::fs::read_to_string(&p).unwrap_or_default(); }
        }
    }
    std::fs::read_to_string(dir.join(format!("{name}.txt"))).unwrap_or_default()
}

fn append(names: &[String], sys: &mut String, blocks: &mut Vec<String>, family: Option<&str>, dir: &Path) {
    for name in names {
        if blocks.iter().any(|b| b == name) { continue; }
        let text = read_prompt_for(name, family, dir);
        if text.trim().is_empty() { continue; }
        if !sys.is_empty() { sys.push_str("\n\n"); }
        sys.push_str(&text);
        blocks.push(name.clone());
    }
}

fn derived_text(derived: &str, dir: &Path) -> String {
    match derived {
        "defect_classes_writing" => defect_classes_for_writing(dir),
        _ => String::new(),
    }
}

fn module_text(spec: &prompt_modules::ModuleSpec, family: Option<&str>, dir: &Path) -> String {
    let mut out = String::new();
    if let Some(d) = spec.derived.as_deref() {
        out.push_str(&derived_text(d, dir));
    }
    for name in &spec.files {
        let t = read_prompt_for(name, family, dir);
        if !out.is_empty() { out.push_str("\n\n"); }
        out.push_str(&t);
    }
    out
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let graph_path = PathBuf::from(&args[1]);
    let dir = PathBuf::from(&args[2]);
    let input: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&args[3]).unwrap()).unwrap();
    let graph: PromptGraph = serde_json::from_str(&std::fs::read_to_string(&graph_path).unwrap()).unwrap();
    let _ = graph.validate();
    let mode = input["mode"].as_str().unwrap_or("agent").to_string();
    let model = input["model"].as_str().unwrap_or("").to_string();
    let flags: HashSet<String> = input["flags"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let family = if model.is_empty() { None } else { prompt_family(&model) };

    let mut sys = String::new();
    let mut blocks: Vec<String> = Vec::new();
    if mode == "agent" {
        append(&graph.core, &mut sys, &mut blocks, family, &dir);
    } else {
        let mods = graph.modes.get(&mode).cloned().unwrap_or_default();
        append(&mods, &mut sys, &mut blocks, family, &dir);
    }
    if mode != "chat" {
        if let Some(f) = family {
            let p = dir.join(format!("model_notes@{f}.txt"));
            if p.is_file() {
                let n = std::fs::read_to_string(&p).unwrap_or_default();
                sys.push_str("\n\n"); sys.push_str(&n); blocks.push("model_notes".to_string());
            }
        }
    }
    let mut loaded: HashSet<String> = HashSet::new();
    for spec in head_modules(&graph, &mode, &flags) {
        if let Some(d) = spec.derived.as_deref() {
            if !blocks.iter().any(|b| b == d) {
                let text = derived_text(d, &dir);
                if !text.is_empty() { if !sys.is_empty() { sys.push_str("\n\n"); } sys.push_str(&text); }
                blocks.push(d.to_string());
            }
        }
        append(&spec.files, &mut sys, &mut blocks, family, &dir);
        loaded.insert(spec.id.clone());
    }
    let mut tail: Vec<serde_json::Value> = Vec::new();
    if mode != "chat" {
        if let Some(msgs) = input["messages"].as_array() {
            let plans = plan_tail(&graph, &mode, msgs, &loaded);
            for plan in plans {
                let mut titles: Vec<String> = Vec::new();
                let mut text = String::new();
                for id in &plan.modules {
                    if let Some(spec) = graph.module(id) {
                        let bt = module_text(spec, family, &dir);
                        if !text.is_empty() { text.push_str("\n\n"); }
                        text.push_str(&bt);
                        titles.push(if spec.title.is_empty() { spec.id.clone() } else { spec.title.clone() });
                    }
                }
                if !plan.unknown.is_empty() {
                    if !text.is_empty() { text.push_str("\n\n"); }
                    let ids = prompt_modules::pullable_ids(&graph).join(", ");
                    text.push_str(&format!("〔没有名为 {} 的指南。可用的指南 id：{}〕", plan.unknown.join(" / "), ids));
                }
                let label = if titles.is_empty() { "〔按需指南〕".to_string() } else { format!("〔按需指南·{}〕", titles.join("、")) };
                let content = format!("{TAIL_GUIDE_PREFIX}{label}\n\n{text}");
                tail.push(serde_json::json!({"anchor": plan.anchor, "content": content}));
            }
        }
    }
    let out = serde_json::json!({"system": sys, "blocks": blocks, "tail": tail});
    println!("{}", serde_json::to_string(&out).unwrap());
}
