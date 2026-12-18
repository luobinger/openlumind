use super::game_scaffold;
use std::{fs, path::PathBuf};

fn workspace() -> PathBuf {
    let path = std::env::temp_dir().join(format!("ol-game-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&path).unwrap();
    path
}

// 前端选了网页竞技场，旧分派却静默创建 Godot，且返回了成功提示。
#[tokio::test]
async fn web_arena_is_a_web_project() {
    let root = workspace();
    let receipt = game_scaffold("threejs-arena".into(), "sky".into(), root.display().to_string()).await.unwrap();
    let files = fs::read_dir(root.join("sky")).unwrap().map(|f| f.unwrap().file_name()).collect::<Vec<_>>();
    assert!(root.join("sky/index.html").exists(), "{receipt} {files:?}");
    assert!(!root.join("sky/project.godot").exists());
}

const ENGINES: [&str; 8] = ["godot", "godot2d", "godot-arena", "phaser", "phaser-arena", "threejs", "threejs-arena", "deckbuilder"];

// 明确验证每个名称对应的工程类型，并检查同一引擎下没有生成相同的玩法。
async fn generate(root: &std::path::Path) {
    for name in ENGINES {
        game_scaffold(name.into(), name.into(), root.display().to_string()).await.unwrap();
        let path = root.join(name);
        if name.starts_with("godot") {
            for file in ["project.godot", "main.tscn", "main.gd", "studio.gd"] {
                assert!(path.join(file).is_file(), "{name} missing {file}");
            }
        } else {
            let package: serde_json::Value = serde_json::from_slice(&fs::read(path.join("package.json")).unwrap()).unwrap();
            assert_eq!(package["scripts"]["dev"],"vite");
            assert!(path.join("src/main.ts").is_file());
            if name != "deckbuilder" {
                let library=if name.starts_with("phaser"){"phaser"}else{"three"};
                assert!(package["dependencies"][library].is_string());
                assert!(path.join("src/rules.ts").is_file());
            } else { assert!(package["dependencies"].is_null()); }
        }
    }
    for (basic, arena, file) in [("godot", "godot2d", "main.gd"), ("godot", "godot-arena", "main.gd"), ("threejs", "threejs-arena", "src/rules.ts"), ("phaser", "phaser-arena", "src/rules.ts")] {
        assert_ne!(fs::read(root.join(basic).join(file)).unwrap(),fs::read(root.join(arena).join(file)).unwrap());
    }
}

#[tokio::test]
async fn all_declared_templates_generate() { generate(&workspace()).await; }

// 手动验收时输出可直接打开的工程；禁止指向已经存在的目录。
#[tokio::test]
#[ignore = "set OL_GAME_OUTPUT to a new directory"]
async fn emit_templates() {
    let root = PathBuf::from(std::env::var_os("OL_GAME_OUTPUT").unwrap());
    fs::create_dir(&root).unwrap();
    generate(&root).await;
}

// 旧分派对拼错的引擎返回成功，重试同名工程还会覆盖已有脚本。
#[tokio::test]
async fn no_unknown_or_overwrite() {
    let root = workspace();
    let make=|key:&str| game_scaffold(key.into(),"star".into(),root.display().to_string());
    assert!(make("godto").await.is_err());
    assert!(!root.join("star").exists());
    make("gd").await.unwrap();
    let path=root.join("star/main.gd");
    fs::write(&path,"user work").unwrap();
    assert!(make("godot").await.is_err());
    assert_eq!(fs::read_to_string(path).unwrap(),"user work");
}

// Godot 脚本报错或播放对象泄漏时仍可能退出 0，逐项核对实测结果及错误输出。
#[tokio::test]
#[ignore = "set OL_GODOT to the Godot 4.7 executable"]
async fn drive_godot_templates() {
    let root = workspace();
    let godot = std::env::var_os("OL_GODOT").expect("set OL_GODOT");
    let mut failures = vec![];
    for name in ["godot", "godot2d", "godot-arena"] {
        game_scaffold(name.into(), name.into(), root.display().to_string()).await.unwrap();
        let project = root.join(name);
        fs::write(project.join("drive.gd"), include_str!("drive.gd")).unwrap();
        let output = std::process::Command::new(&godot)
            .env("HOME", &root)
            .arg("--path").arg(&project)
            .args(["--headless", "--fixed-fps", "60", "--quit-after", "360", "--script", "res://drive.gd"])
            .output().expect("launch Godot");
        let log = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        println!("{}: {log}", project.display());
        if !output.status.success() || !log.contains("reset=true") || log.contains("ERROR:") || log.contains("leaked") {
            failures.push(name);
        }
    }
    assert!(failures.is_empty(), "failed: {failures:?}");
}

