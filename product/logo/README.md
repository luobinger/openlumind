# openlumind 品牌资产包 Brand Kit v1.0

openlumind（Agent + IDE 桌面应用）的完整品牌资产。所有图形均为手工编写的矢量 SVG（几何图元 + 渐变 + SVG 滤镜柔光），字标已转为曲线，无需安装字体即可正确显示。

> 标志理念：**o = open（开放）**，**l = cursor / light / lumind（光标 · 光 · 被点亮的思维）**。圆环与竖条之间始终保留间隙，避免被读成字母 “q”。

---

## 00_reference — 定稿参考图
| 文件 | 说明 |
|---|---|
| `openlumind-icon-light.jpg` | 已确认的浅色（翡翠玻璃）效果图原稿 |
| `openlumind-icon-dark.jpg` | 已确认的深色（石墨霓虹）效果图原稿 |

仅作参考，正式使用请用下列矢量文件。

## 01_icon — 主图标（App Icon）
| 文件 | 用途 |
|---|---|
| `openlumind-icon-light.svg` / `-dark.svg` | 主图标矢量源文件，满版超椭圆（1024 画布） |
| `png/openlumind-icon-{light,dark}-{16,32,48,64,128,256,512,1024}.png` | 各尺寸 PNG（透明背景） |
| `openlumind-icon-light.icns` / `-dark.icns` | macOS 应用图标（16–1024，含 @2x 视网膜层），按 Apple 图标网格留边并带投影 |
| `openlumind-icon-light.ico` / `-dark.ico` | Windows 多尺寸图标（16/24/32/48/64/128/256；16–32 层为小尺寸简化版） |
| `macos/openlumind-icon-{light,dark}-macos.svg` / `-1024.png` | macOS 网格版（824px 图形居中 + 投影），可用于 Xcode / Electron 打包 |
| `web/favicon.ico` | 网站 favicon（16/32/48） |
| `web/favicon-32.png` / `web/favicon.svg` | 32px PNG favicon / SVG favicon |
| `web/apple-touch-icon.png` | iOS 主屏图标 180×180（不透明方形，系统自动圆角）；`-dark` 为深色备选 |

网页 head 示例：
```html
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
```

## 02_small-size — 小尺寸图标（≤ 32px）
无高光、无柔光、加粗加宽、按像素网格对齐。
| 文件 | 用途 |
|---|---|
| `openlumind-small-{light,dark}-16grid.svg` | 16px 专用源文件（16×16 网格） |
| `openlumind-small-{light,dark}-32grid.svg` | 20–32px 源文件（32×32 网格） |
| `png/openlumind-small-{light,dark}-{16,20,24,32}.png` | 标签页、任务栏、菜单栏、IDE 标题栏等 |

## 03_lockup — 组合标志
字标 “openlumind” 全小写：open = Outfit Light，lumind = Outfit SemiBold（已转曲）。SVG 画布已含四周安全空间 X（= 图标边长 / 4）。
| 文件 | 用途 |
|---|---|
| `openlumind-lockup-horizontal-light.svg` | 横版，用于浅色背景（透明底） |
| `openlumind-lockup-horizontal-dark.svg` | 横版，用于深色背景（透明底） |
| `openlumind-lockup-horizontal-{light,dark}-bg.svg` | 横版，带背景色（米白 #F5F6F3 / 墨黑 #111417） |
| `openlumind-lockup-stacked-{light,dark}[-bg].svg` | 竖版（上图标下字标） |
| `png/*.png` | 横版宽 2400px（另有 `-800w` 网页用小图），竖版高 1600px |

## 04_mono — 单色版本
| 文件 | 用途 |
|---|---|
| `openlumind-mark-{white-on-dark,black-on-light,green}.svg` | 单色图标（镂空字形），透明底 |
| `openlumind-mark-*-bg.svg` | 单色图标 + 背景 |
| `openlumind-symbol-*.svg` | 无容器符号（仅 “ol” 字形），用于水印、压印、雕刻等 |
| `openlumind-lockup-{white-on-dark,black-on-light,green}[-bg].svg` | 单色横版组合 |
| `png/*.png` | 对应 PNG（图标 1024px，组合宽 2400px） |

颜色：白 #FFFFFF（用于深色底）、黑 #0E1113（用于浅色底）、绿 #14A382。

## 05_color — 品牌色彩
| 名称 | HEX | RGB | 用途 |
|---|---|---|---|
| Lumind Emerald 翡翠绿 | `#14A382` | 20 163 130 | 品牌主色 |
| Deep Teal 深青 | `#04443A` | 4 68 58 | 图标暗部、深色底 |
| Teal 青绿 | `#0B7A68` | 11 122 104 | 辅助色、渐变中段 |
| Mint Glow 薄荷光 | `#7EF5AE` | 126 245 174 | 光标、高亮、焦点（勿大面积） |
| Mint Light 浅薄荷 | `#D6FFE6` | 214 255 230 | 浅色高亮底 |
| Graphite 石墨 | `#1C1F23` | 28 31 35 | 深色主题界面 |
| Ink 墨黑 | `#111417` | 17 20 23 | 深色背景 |
| Off-white 米白 | `#F5F6F3` | 245 246 243 | 浅色背景 |
| Slate 板岩 | `#2F3B42` | 47 59 66 | 正文、字标 |
| Slate Muted 灰板岩 | `#6B777E` | 107 119 126 | 次要文字 |

| 文件 | 用途 |
|---|---|
| `openlumind-palette.svg` / `.png` | 色板展示图 |
| `colors.json` | 机器可读色值（含 RGB、WCAG 对比度、渐变） |
| `openlumind-colors.css` | CSS 变量（`--ol-emerald` 等），直接引入前端项目 |

## 06_guidelines — 品牌规范
| 文件 | 用途 |
|---|---|
| `openlumind-brand-guidelines.pdf` | 13 页 A4 横版品牌规范：理念与构造、主图标、小尺寸、组合标志、安全空间与最小尺寸、单色、色彩、字体、错误使用、应用示例 |
| `openlumind-brand-overview-16x9.png` | 16:9 品牌总览图（3840×2160），适合演示与分享 |

## 字体
全部为开源字体（SIL OFL，可免费商用），在 Google Fonts 下载：
- **Outfit** — 字标、标题（字标已转曲，不需要安装）
- **Inter** — 界面与正文
- **JetBrains Mono** — 代码
- **思源黑体 / Noto Sans SC** — 中文

## 使用要点
- ≥ 48px 用主图标；≤ 32px 用小尺寸图标。
- 横版组合最小宽度 120px（印刷 30mm）；竖版最小高度 80px（印刷 20mm）。
- 不要拉伸、旋转、改色、加描边或投影，不要让竖条贴近圆环，不要重新输入字标。

## _source — 生成脚本
Python 生成脚本（SVG 由代码生成，可精确修改几何参数后重新导出）。依赖：librsvg（rsvg-convert）、ImageMagick、fontTools、uharfbuzz、icnsutil、Chrome（导出 PDF）。脚本里的路径指向当初的工作目录，复用时请改成你的路径。
