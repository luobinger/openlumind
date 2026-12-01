<!--
  Mr. Day One 官方原生内置技能：native-ui-design
  定位：原生 App 与桌面/终端界面（SwiftUI、Compose、Flutter、Qt、WinUI、Textual 等）设计规约。
  特点：由系统运行时底层常驻支持，区别于 Web 设计，强制依循宿主平台的原生设计哲学。
-->

# native-ui-design（原生界面设计规约）

> 本规约适用于所有非网页技术栈的原生应用界面：iOS/macOS (SwiftUI / UIKit / AppKit)、Android (Jetpack Compose)、Flutter、跨端原生 (React Native)、桌面 (Qt / PySide / QML、WinUI / WPF) 及终端界面 (Textual / Ratatui)。

---

## 1. 核心铁律：平台原语胜过自定义杂凑

- **严禁生搬网页思维**：
  - 严禁在原生 App 中使用自定义 HTML/CSS 风格的拼凑边框和杂乱阴影。
  - 严格依从各操作系统的设计语言：
    - **Apple 平台**：依从 Apple Human Interface Guidelines (HIG)，使用系统材质（Materials/Vibrancy/Liquid Glass）、SF Symbols 符号体系与系统强调色。
    - **Android 平台**：依从 Material Design 3 (Material You)，使用动态取色（Dynamic Color）、语义容器（Surface/Surface-Container）与 M3 形状体系。
    - **Windows 平台**：依从 Fluent Design System，使用 Mica / Acrylic 云母材质、Segoe Fluent 图标。
    - **终端界面**：依从 ANSI / Unicode 盒模型与语义色彩。

---

## 2. 语义色与深浅模式自适应

- **严禁写死 RGB / Hex 色值**：
  - SwiftUI 中必须使用 `Color(uiColor: .systemBackground)`、`.label`、`.secondaryLabel`、`Color.accentColor`。
  - Jetpack Compose 中必须使用 `MaterialTheme.colorScheme.primary`、`.surface`、`.onSurface`。
  - 自动保障高对比度无障碍模式（Accessibility Contrast）与系统深浅色切换无需任何冗余代码。

---

## 3. 点击热区与触控标准

- **触控靶区（Touch Target）下限**：
  - 移动端每个可交互控件的最小触控区域必须达到 **44×44 pt (iOS)** 或 **48×48 dp (Android)**。
  - 即使视觉元素只有 20px（如小图标），也必须通过内边距或不可见的扩展点击区满足热区要求。

---

## 4. 交付验证规范

- 原生界面完成实现后，必须通过本地模拟器、截图或无头窗口在以下三种极限场景下核验通过：
  1. **浅色模式（Light Mode）**：各层级对比度与反光材质正常。
  2. **深色模式（Dark Mode）**：背景层级不产生眩光，文字清晰。
  3. **超大字号 / Dynamic Type 模式**：文字放大后不发生截断、重叠或布局溢出。
