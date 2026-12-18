use std::path::PathBuf;
use tokio::{fs, io::AsyncWriteExt};

macro_rules! template {
    ($file:literal) => {
        include_str!(concat!("game_templates/", $file))
    };
}

/// 每个入口选择一组完整文件；避免界面声明了一种玩法却静默生成另一种工程。
fn files(engine: &str) -> Result<Vec<(&'static str, &'static str)>, String> {
    let mut files = vec![];
    match engine {
        "godot" | "godot4" | "gd" | "gdscript" | "godot2d" | "godot-arena" => {
            files.push(("project.godot", template!("project.godot.in")));
            files.push(("studio.gd", template!("studio.gd")));
            if engine == "godot2d" {
                files.push(("main.tscn", template!("platform.tscn")));
                files.push(("main.gd", template!("platform.gd")));
            } else {
                files.push(("main.tscn", template!("flight.tscn")));
                files.push(("main.gd", template!("flight.gd")));
            }
            return Ok(files);
        }
        "phaser" | "2d" | "phaser-arena" => {
            files.push(("package.json", template!("phaser.json")));
            files.push(("src/main.ts", template!("phaser.ts")));
        }
        "three" | "three.js" | "threejs" | "threejs-arena" => {
            files.push(("package.json", template!("three.json")));
            files.push(("src/main.ts", template!("three.ts")));
        }
        "deckbuilder" => {
            files.push(("package.json", template!("deck.json")));
            files.push(("src/main.ts", template!("deck.ts")));
        }
        "babylon" | "babylonjs" | "babylon.js" => {
            return Ok(vec![("index.html", BABYLON_HTML), ("game.js", BABYLON_JS)]);
        }
        _ => return Err(format!("不支持的游戏模板：{engine}")),
    }
    files.extend([
        ("tsconfig.json", template!("tsconfig.json.in")),
        ("index.html", template!("index.html")),
        ("src/studio.ts", template!("studio.ts")),
        ("src/style.css", template!("style.css")),
    ]);
    if engine.ends_with("-arena") {
        files.push(("src/rules.ts", template!("arena.ts")));
    } else if engine == "phaser" || engine == "2d" {
        files.push(("src/rules.ts", template!("platform.ts")));
    } else if engine != "deckbuilder" {
        files.push(("src/rules.ts", template!("flight.ts")));
    }
    Ok(files)
}

/// 先校验模板，再独占新目录及文件，重复请求不可覆盖用户已经编辑过的工程。
#[tauri::command]
pub async fn game_scaffold(
    engine: String,
    name: String,
    workspace: String,
) -> Result<String, String> {
    let engine = engine.trim().to_ascii_lowercase();
    let manifest = files(&engine)?;
    if workspace.trim().is_empty() {
        return Err("请先选择工作区".into());
    }
    let proj = if name.trim().is_empty() {
        "my-game".to_string()
    } else {
        name.trim().to_lowercase().chars().map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }
        }).collect()
    };
    let dir = PathBuf::from(workspace).join(&proj);
    fs::create_dir(&dir).await.map_err(|e| format!("无法新建 {proj}（不会覆盖已有工程）：{e}"))?;
    let instructions = if engine.starts_with("babylon") {
        "打开 index.html"
    } else if manifest.iter().any(|(path, _)| *path == "package.json") {
        fs::create_dir(dir.join("src")).await.map_err(|e| e.to_string())?;
        "进入工程目录，执行 npm install 后 npm run dev，发布前 npm run build"
    } else {
        "使用 Godot 4.7 打开 project.godot，按 F5 运行"
    };
    for (path, template) in manifest {
        let contents = template.replace("{{NAME}}", &proj).replace("{{ENGINE}}", &engine);
        let mut file = fs::File::create_new(dir.join(path)).await.map_err(|e| format!("创建 {path} 失败：{e}"))?;
        file.write_all(contents.as_bytes()).await.map_err(|e| format!("写入 {path} 失败：{e}"))?;
        file.flush().await.map_err(|e| format!("保存 {path} 失败：{e}"))?;
    }
    Ok(format!("已创建 {proj}/（{engine}）。{instructions}。"))
}

#[cfg(test)]
#[path = "game_templates/tests.rs"]
mod tests;

// 旧别名仍可打开原 Babylon 工程。
const BABYLON_HTML: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{{NAME}}</title>
<style>
*{margin:0;padding:0}body{overflow:hidden}
#renderCanvas{width:100vw;height:100vh;display:block;outline:none}
#ui{position:absolute;top:10px;left:10px;color:#fff;font:13px/1.6 monospace;pointer-events:none;text-shadow:0 1px 4px #000}
</style>
</head>
<body>
<div id="ui">WASD to move · Collect the orbs!</div>
<canvas id="renderCanvas"></canvas>
<script src="https://cdn.babylonjs.com/babylon.js"></script>
<script src="game.js"></script>
</body>
</html>"##;

const BABYLON_JS: &str = r##"// {{NAME}} — Babylon.js 3D Collector Game
// WASD to move, collect glowing orbs, dodge red obstacles

const canvas = document.getElementById('renderCanvas');
const engine = new BABYLON.Engine(canvas, true);
const ui = document.getElementById('ui');

function createScene() {
  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(0.04, 0.04, 0.1, 1);
  scene.ambientColor = new BABYLON.Color3(0.1, 0.1, 0.15);

  // ── camera ──
  const cam = new BABYLON.ArcRotateCamera('cam', -Math.PI / 2, Math.PI / 3.5, 18, BABYLON.Vector3.Zero(), scene);
  cam.attachControl(canvas, true);
  cam.lowerRadiusLimit = 8;
  cam.upperRadiusLimit = 35;

  // ── lights ──
  new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0, 1, 0), scene).intensity = 0.4;
  const sun = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-1, -3, -1), scene);
  sun.intensity = 0.7;

  // ── ground ──
  const ground = BABYLON.MeshBuilder.CreateGround('ground', { width: 30, height: 30, subdivisions: 2 }, scene);
  const gmat = new BABYLON.StandardMaterial('gmat', scene);
  gmat.diffuseColor = new BABYLON.Color3(0.12, 0.12, 0.2);
  gmat.specularColor = BABYLON.Color3.Black();
  ground.material = gmat;

  // ── player ──
  const player = BABYLON.MeshBuilder.CreateSphere('player', { diameter: 1.2, segments: 20 }, scene);
  player.position.y = 0.6;
  const pmat = new BABYLON.StandardMaterial('pmat', scene);
  pmat.diffuseColor = new BABYLON.Color3(0.18, 0.77, 0.71);
  pmat.emissiveColor = new BABYLON.Color3(0.06, 0.25, 0.22);
  player.material = pmat;

  const playerGlow = new BABYLON.PointLight('pglow', player.position, scene);
  playerGlow.diffuse = new BABYLON.Color3(0.18, 0.77, 0.71);
  playerGlow.intensity = 0.6;
  playerGlow.range = 6;

  // ── collectible orbs ──
  let score = 0, total = 12;
  const orbs = [];
  for (let i = 0; i < total; i++) {
    const orb = BABYLON.MeshBuilder.CreateSphere('orb' + i, { diameter: 0.5, segments: 12 }, scene);
    const a = (i / total) * Math.PI * 2;
    const r = 4 + Math.random() * 8;
    orb.position = new BABYLON.Vector3(Math.cos(a) * r, 0.8 + Math.random() * 2, Math.sin(a) * r);
    const mat = new BABYLON.StandardMaterial('omat' + i, scene);
    mat.diffuseColor = new BABYLON.Color3(1, 0.85, 0.2);
    mat.emissiveColor = new BABYLON.Color3(0.4, 0.35, 0.05);
    orb.material = mat;
    orb._baseY = orb.position.y;
    orb._phase = Math.random() * 6.28;
    orbs.push(orb);
  }

  // ── obstacles ──
  const obstacles = [];
  for (let i = 0; i < 6; i++) {
    const obs = BABYLON.MeshBuilder.CreateBox('obs' + i, { size: 1.2 }, scene);
    const a = (i / 6) * Math.PI * 2 + 0.5;
    obs.position = new BABYLON.Vector3(Math.cos(a) * 7, 0.6, Math.sin(a) * 7);
    const mat = new BABYLON.StandardMaterial('obsmat' + i, scene);
    mat.diffuseColor = new BABYLON.Color3(1, 0.3, 0.3);
    mat.emissiveColor = new BABYLON.Color3(0.3, 0.05, 0.05);
    obs.material = mat;
    obs._center = obs.position.clone();
    obs._radius = 3 + Math.random() * 3;
    obs._speed = 0.5 + Math.random() * 1.5;
    obs._phase = Math.random() * 6.28;
    obstacles.push(obs);
  }

  // ── movement ──
  const speed = 0.12;
  const keys = {};
  window.addEventListener('keydown', e => keys[e.key.toLowerCase()] = true);
  window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);

  let t = 0, alive = true;
  scene.onBeforeRenderObservable.add(() => {
    t += engine.getDeltaTime() / 1000;

    if (alive) {
      let dx = 0, dz = 0;
      if (keys['w'] || keys['arrowup']) dz = -speed;
      if (keys['s'] || keys['arrowdown']) dz = speed;
      if (keys['a'] || keys['arrowleft']) dx = -speed;
      if (keys['d'] || keys['arrowright']) dx = speed;
      player.position.x = Math.max(-14, Math.min(14, player.position.x + dx));
      player.position.z = Math.max(-14, Math.min(14, player.position.z + dz));
      playerGlow.position = player.position;
    }

    // orbit obstacles
    obstacles.forEach(o => {
      o.position.x = o._center.x + Math.cos(t * o._speed + o._phase) * o._radius;
      o.position.z = o._center.z + Math.sin(t * o._speed + o._phase) * o._radius;
      o.rotation.y += 0.02;
    });

    // float orbs
    orbs.forEach(o => {
      if (!o.isDisposed()) o.position.y = o._baseY + Math.sin(t * 2 + o._phase) * 0.3;
    });

    // collision: orbs
    orbs.forEach((o, i) => {
      if (o.isDisposed()) return;
      if (BABYLON.Vector3.Distance(player.position, o.position) < 1) {
        o.dispose();
        score++;
        ui.textContent = score >= total ? '🎉 You collected all orbs!' : `Orbs: ${score}/${total} · WASD to move`;
      }
    });

    // collision: obstacles
    if (alive) {
      for (const o of obstacles) {
        if (BABYLON.Vector3.Distance(player.position, o.position) < 1.1) {
          alive = false;
          pmat.emissiveColor = new BABYLON.Color3(0.4, 0.05, 0.05);
          pmat.diffuseColor = new BABYLON.Color3(0.6, 0.2, 0.2);
          ui.textContent = '💀 Hit! Press R to restart';
          break;
        }
      }
    }

    cam.target = BABYLON.Vector3.Lerp(cam.target, player.position, 0.08);
  });

  window.addEventListener('keydown', e => {
    if (e.key.toLowerCase() === 'r') location.reload();
  });

  return scene;
}

const scene = createScene();
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());"##;
