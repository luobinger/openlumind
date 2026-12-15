---
name: native-ui-design
description: "OpenLumind 自带的原生界面规范：SwiftUI / UIKit / AppKit、Jetpack Compose、Flutter、React Native / Expo、Qt / PySide / QML、WinUI / WPF / MAUI、GTK，以及终端界面（Textual、Ratatui）。做这些界面之前读——照平台自己的设计语言、语义色、系统字号和图标来，用官方生成器起项目，做完在模拟器或窗口里截浅色、深色、最大字号三张图看过。网页、以及 Electron / Tauri 这种网页做的桌面壳读 ui-design。"
---

# 原生界面规范

这份规范管原生界面：SwiftUI / UIKit / AppKit、Jetpack Compose、Flutter、React Native / Expo、Qt / PySide / QML、WinUI / WPF / .NET MAUI、GTK，以及终端界面（Textual、Ratatui）。网页、以及 Electron / Tauri 这种网页做的桌面壳，按 ui-design 走。

## 0. 开始前
- 先认清目标平台，再读项目里这次对话已经写过的界面文件，照这份规范和平台的规矩对一遍；已有的文件沿用，不重做。
- Python 写的桌面程序（Flet / PySide）有现成的大厂组件库底子：`scaffold(action="web", path=<目录>, style="material" | "apple" | "fluent", framework="flet" | "pyside")`（macOS 用 `apple`，Windows 用 `fluent`，跨平台默认 `material`，直接走本地脚手架而不走网页套件查询）；别用裸 tkinter 或手写一大段样式表画控件。
- 从零做多页面、多弹窗界面时，第一步只先落 1 个主屏骨架并跑起来看，副页面、次级列表、弹窗和边缘反模式留到首屏文件落盘后再逐屏迭代——不要在动第一刀之前把所有页面在思考里一次想全。

## 1. 先认平台，用平台自己的设计语言
- 先写清目标平台（iOS、iPadOS、macOS、Android、Windows、Linux 桌面、终端），再按它的规范设计：Apple Human Interface Guidelines、Material 3、Fluent 2、GNOME HIG / libadwaita。Flutter 和 React Native 跟着发布目标走（Android 用 Material 3，iOS 用 Apple 的样子），除非用户点名品牌风格。
- 别把网页习惯搬过来：主题文件里不写 Tailwind 色名或十六进制调色板；不做整宽 hero 带；不在状态栏下自造网页式顶栏；触摸平台不做只靠 hover 的交互；不打包网页字体替换系统字体。

## 2. 颜色用语义角色，浅色深色同一套代码
- SwiftUI：`Color.primary` / `.secondary` / `Color(.systemBackground)`，强调色放 `AccentColor` 资源。
- Compose：`MaterialTheme.colorScheme.*`，Android 12+ 支持动态取色。
- Flutter：`ColorScheme.fromSeed` 生成浅色和深色两套 `ThemeData`，界面里用 `Theme.of(context).colorScheme`。
- WinUI：`{ThemeResource …}` 画刷。
- Qt：`QPalette` 角色和系统配色（`QStyleHints.colorScheme`，Qt 6.5+）。
- Textual：设计变量 `$primary`、`$surface`、`$text`。
- 字面颜色只给品牌强调色和插画用，不给文字、背景、描边用。

## 3. 字号用平台的文本样式，跟随用户放大
- SwiftUI：`.font(.body)` / `.headline`（Dynamic Type）。
- Compose：`MaterialTheme.typography.bodyLarge`，单位 `sp`。
- Flutter：`Theme.of(context).textTheme`。
- WinUI：`BodyTextBlockStyle` / `SubtitleTextBlockStyle`。
- Qt：应用字体。
- 正文不用固定磅值。常见正文默认：iOS 17 pt、Android 16 sp、Windows 14 epx、macOS 13 pt。

## 4. 触摸与点击目标
- iOS 44×44 pt；Android 48×48 dp；Windows 触摸 40×40 epx；macOS 控件按标准 28 pt 高。间距按平台栅格（4 / 8 pt；Material 4 dp）。

## 5. 图标用平台图标集
- SF Symbols（`Image(systemName:)`）、Material Symbols（`Icons.Outlined.*`）、Segoe Fluent Icons（`SymbolIcon` / `FontIcon`）、Flutter 的 `CupertinoIcons` 或 `Icons`、Qt 的 `QIcon.fromTheme` 或随包 SVG。
- 不用 emoji 当图标，不手绘 SVG 图标。

## 6. 导航按平台的形态
- iOS：`NavigationStack` + `TabView`（最多五个标签）。
- iPad 与 macOS：`NavigationSplitView`，侧栏加工具栏。
- Android：按窗口尺寸类选 `NavigationBar` 或 `NavigationRail`，处理 edge-to-edge 系统栏内边距。
- Windows：`NavigationView`。
- GNOME 应用：头栏（header bar）。
- 尊重安全区与系统栏，不要画到状态栏上。

## 7. 用官方生成器起项目，跑一次再写屏
- 用平台自己的工具建工程并先构建一次：`flutter create`、`npx create-expo-app@latest`、`dotnet new winui` / `wpf` / `maui`、Android Studio 模板或 `android` CLI、Ratatui 用 `cargo generate` 模板、TUI 用 `pip install textual`。Xcode 工程用 XcodeGen（`project.yml` + `xcodegen generate`）或 Xcode 模板——不要手写 `project.pbxproj`、Gradle 构建或 `.csproj`，生成的才是工具链维护得动的。
- 用当前稳定 SDK 和语言模式（Swift 6、最新 Kotlin / AGP / compileSdk、Flutter stable、当前 .NET），最低系统版本要有意选择，不要抄旧值。新工程里编译器和分析器的弃用警告当成要修的问题（`flutter analyze`、Swift 与 Kotlin 编译警告、`dotnet build` 警告）。

## 8. 做完要看：浅色、深色、最大字号三张图
构建、运行主界面，截三种状态：浅色、深色、最大字号，然后打开图片看：浅色深色下字都读得清、深色里没有看不见的元素、最大字号下没有裁切或重叠、布局该滚动就滚动不溢出、控件长得像平台自己的。构建成功不等于界面能用。
- iOS 模拟器：`xcrun simctl ui booted appearance dark`（或 `light`），`xcrun simctl ui booted content_size accessibility-extra-extra-extra-large`（还原用 `large`），`xcrun simctl io booted screenshot shot.png`。
- Android 模拟器：`adb shell cmd uimode night yes`（或 `no`），`adb shell settings put system font_scale 2.0`（还原 `1.0`），`adb exec-out screencap -p > shot.png`。
- macOS 应用：用 `open -n App.app --args -AppleInterfaceStyle Dark` 跑一次深色（不改系统设置）；用 computer 工具或 `screencapture -l <窗口 id> shot.png` 截窗口；字号用 `.dynamicTypeSize(.accessibility3)` 预览或调试构建。
- Flutter：widget test 用 `ThemeMode.dark` 和 `MediaQuery(textScaler: TextScaler.linear(2.0))` 泵出页面，`matchesGoldenFile` 加 `flutter test --update-goldens`，然后看 PNG；或者按上面模拟器/模拟机跑。
- Qt / PySide：离屏渲染——`QT_QPA_PLATFORM=offscreen`，设深色方案（`app.styleHints().setColorScheme(Qt.ColorScheme.Dark)`，Qt 6.8+）和加倍的应用程序字体，然后 `widget.grab().save("shot.png")`。
- WinUI / WPF：在 Windows 上跑；深色截图临时把根元素设 `RequestedTheme="Dark"`。这台机器跑不了目标平台就说明哪几张截图没截，不要报成检查过。
- 终端界面：Textual 用 `app.save_screenshot()` 或 `textual run --screenshot`，浅色深色主题各来一张；Ratatui 用 `TestBackend` 读缓冲区输出。
