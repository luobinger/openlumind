//! Flet / PySide6 桌面脚手架：模板与返回值组装从 web_scaffold.rs 拆出，
//! 主模块只负责建目录与落盘。

pub struct PythonScaffold {
    pub framework: &'static str,
    pub style: &'static str,
    pub main_py: String,
    pub requirements: &'static str,
    pub gitignore: &'static str,
    pub readme: String,
    pub tokens_css: String,
    pub next: String,
    pub note: String,
}

pub const PYTHON_GITIGNORE: &str =
    ".venv/\nvenv/\n__pycache__/\n*.py[cod]\n*$py.class\n.DS_Store\n*.local\n";

fn escape_python_string(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\0' => out.push_str("\\0"),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn python_readme(proj: &str, is_flet: bool, style_key: &str) -> String {
    let stack = if is_flet { "Flet" } else { "PySide6" };
    format!(
        r#"# {proj}

{stack} desktop app starter (`{style_key}` preset).

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python main.py
```

- Entry point: `main.py`
- Dependencies: `requirements.txt`
"#
    )
}

fn python_style_key(raw: &str) -> (&'static str, &'static str) {
    match raw.trim().to_lowercase().as_str() {
        "apple" | "macos" | "ios" => ("apple", "#007AFF"),
        "fluent" | "winui" | "windows" => ("fluent", "#0F6CBD"),
        _ => ("material", "#2563EB"),
    }
}

const FLET_APP: &str = r#"import flet as ft

PROJECT = "__PROJECT__"
ACCENT = "__ACCENT__"

def main(page: ft.Page):
    page.title = PROJECT
    page.theme_mode = ft.ThemeMode.SYSTEM
    page.theme = ft.Theme(color_scheme_seed=ACCENT)
    page.padding = 24

    def add_item(_e):
        page.add(ft.Text("New item"))

    page.add(
        ft.Row(
            [
                ft.Text(PROJECT, size=28, weight=ft.FontWeight.BOLD),
                ft.Container(expand=True),
                ft.FilledButton("New item", on_click=add_item),
            ],
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
        ),
        ft.Divider(),
        ft.Text("Replace this starter screen with the real first screen."),
    )

if __name__ == "__main__":
    ft.app(target=main)
"#;

const PYSIDE_APP: &str = r#"import sys

from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QMainWindow,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

PROJECT = "__PROJECT__"
ACCENT = "__ACCENT__"

def build_window() -> QMainWindow:
    window = QMainWindow()
    window.setWindowTitle(PROJECT)
    window.resize(960, 640)
    root = QWidget()
    layout = QVBoxLayout(root)
    header = QHBoxLayout()
    title = QLabel(PROJECT)
    title.setObjectName("title")
    action = QPushButton("New item")
    action.setObjectName("primary")
    header.addWidget(title)
    header.addStretch(1)
    header.addWidget(action)
    layout.addLayout(header)
    divider = QFrame()
    divider.setFrameShape(QFrame.Shape.HLine)
    layout.addWidget(divider)
    hint = QLabel("Replace this starter screen with the real first screen.")
    hint.setObjectName("hint")
    layout.addWidget(hint)
    layout.addStretch(1)
    window.setCentralWidget(root)
    window.setStyleSheet(
        f"QPushButton#primary {{ background: {ACCENT}; color: white; border-radius: 8px; padding: 8px 14px; }}"
        f"QLabel#title {{ font-size: 24px; font-weight: 600; }}"
        f"QLabel#hint {{ color: palette(mid); }}"
    )
    action.clicked.connect(lambda _checked: layout.insertWidget(layout.count() - 1, QLabel("New item")))
    return window

def main() -> None:
    app = QApplication(sys.argv)
    app.setStyle("Fusion")
    window = build_window()
    window.show()
    sys.exit(app.exec())

if __name__ == "__main__":
    main()
"#;


pub fn build_python_scaffold(proj: &str, is_flet: bool, preset: &str, learned: &str) -> PythonScaffold {
    let (style_key, accent) = python_style_key(preset);
    let template = if is_flet { FLET_APP } else { PYSIDE_APP };
    let escaped_proj = escape_python_string(proj);
    let main_py = template
        .replace("__PROJECT__", &escaped_proj)
        .replace("__ACCENT__", accent);
    let mut note = format!(
        "已铺好 {} 桌面脚手架（main.py + requirements.txt；视觉预设 {}，主色 {}）。{} 改主窗口结构与控件即用；运行：python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && python main.py。",
        if is_flet { "Flet" } else { "PySide6" },
        style_key,
        accent,
        if is_flet { "用 Flet 自带的 Material/Cupertino 控件，不要手绘控件。" } else { "用 Qt 官方控件与布局管理器，不要用裸绝对坐标硬摆。" }
    );
    let tokens_css = if learned.trim().is_empty() { String::new() } else { learned.to_string() };
    if !tokens_css.is_empty() {
        note.push_str(" 已附带 tokens.css；把其中的 --learned-* 映射到主题颜色。");
    }
    PythonScaffold {
        framework: if is_flet { "flet" } else { "pyside6" },
        style: style_key,
        main_py,
        requirements: if is_flet { "flet>=0.24,<1.0\n" } else { "PySide6>=6.6\n" },
        gitignore: PYTHON_GITIGNORE,
        readme: python_readme(proj, is_flet, style_key),
        tokens_css,
        next: format!("cd {proj} && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && python main.py"),
        note,
    }
}
