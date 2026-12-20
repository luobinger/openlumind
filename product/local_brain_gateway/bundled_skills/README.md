<!--
  OpenLumind 技能系统全景索引 (Complete Skills Catalog)
  解决问题：将系统支持的全部 71 项专业工程技能标准与规范文档集中归集到本地桌面，供学习研读。
  体系角色：作为桌面 all-skills/ 目录的全局索引，按领域系统分类呈现每个技能的定位与应用场景。
  执行原则：每个技能包遵循 SOP 结构，在特定任务场景触发时由 read_skill 按需动态注入上下文。
-->

# OpenLumind 技能系统全量清单 (All 71 Skills)

本目录为当前系统中支持的全部 **71 项** 垂直领域专业工程技能包。每个子目录均包含核心规范文档 `SKILL.md`，您可以在本地任意查阅、比对与学习。

---

## 1. 界面与交互设计类 (Design & UI)
- `ui-design/`：网页界面设计总纲（字阶跨度、三档嵌套网格、用色克制律、严格杜绝 Emoji）
- `openlumind-design/`：OpenLumind Design 蓝图系统（构图谱系、调色板库、7大交互状态契约）
- `native-ui-design/`：原生跨端与桌面设计体系（SwiftUI / Compose / Qt 平台原语）
- `shadcn/`：Tailwind + Radix UI 现代前端组件工程规范
- `vercel-react-best-practices/`：React / Next.js 性能与最佳实践（8类70条）
- `swiftui-expert-skill/`：iOS/macOS 原生 SwiftUI 界面编写与状态流
- `liquid-glass/`：Apple Liquid Glass 拟物玻璃化控件与微动效规范
- `material-3/`：Google Material You 设计体系与动态取色
- `expo-native-ui/`：React Native / Expo 原生手感打造指南
- `flutter-build-responsive-layout/`：Flutter 多端响应式布局自适应
- `qt-ui-design/`：Qt / QML / PySide 桌面端界面设计规范
- `winui-design/`：Windows WinUI 桌面端设计体系
- `adaptive/`：Android 屏幕与多窗格设备自适应
- `edge-to-edge/`：Android 全面屏与系统栏沉浸式适配
- `navigation-3/`：Android Jetpack Navigation 3 实战
- `navigation-event/`：Android 预测性返回手势与动画拦截
- `display-glasses-with-jetpack-compose-glimmer/`：Android XR 显示眼镜交互体系
- `wear-compose-m3/`：智能手表 Wear OS 界面与交互规范
- `leanback-to-compose-tv-migration/`：Android TV 界面迁移规范
- `ios-accessibility/`：iOS 深度无障碍支持（VoiceOver 与大字号）

---

## 2. 软件架构、建模与后端工程 (Architecture & Backend)
- `architecture/`：架构决策记录（ADR）与技术选型权衡
- `architecture-patterns/`：整洁架构（Clean Architecture）、六边形架构与 DDD 限界上下文
- `codebase-design/`：深模块设计、接口缝隙规划与解耦
- `domain-modeling/`：领域建模与业务词汇表统一
- `system-design/`：大规模分布式系统架构与数据流设计
- `fastapi/`：Python FastAPI 生产级标准（依赖注入、SSE 流式）
- `mysql/`：MySQL / InnoDB 表结构、索引设计与慢查询排查
- `supabase-postgres-best-practices/`：PostgreSQL 生产级实战规范（RLS、索引、迁移）
- `redis-core/`：Redis 场景化数据建模与 Key 规范

---

## 3. 测试驱动、质量保障与审查 (Testing & Quality)
- `find-bugs/`：缺陷深度排查与漏洞分类学
- `diagnosing-bugs/`：疑难 Bug 现场诊断循环与证据链提取
- `verify/`：改动运行验收准则（真实运行证据闭环）
- `code-review/`：规范轴与需求轴双轴代码审查
- `review/`：全方位改动审查与分级预警
- `simplify/`：行为守恒下的四维精简重构
- `security-review/`：8分以上高置信真实利用路径安全审查
- `tdd/`：测试驱动开发标准与红-绿-重构循环
- `playwright-best-practices/`：端到端（E2E）自动化测试黄金法则
- `webapp-testing/`：Web 应用全流程测试策略与脚本编写
- `ci-cd-and-automation/`：自动化 CI/CD 流水线搭建与质量门禁
- `gh-fix-ci/`：GitHub Actions 失败日志诊断与修复
- `git-commit/`：Conventional Commits 规范化提交工具
- `resolving-merge-conflicts/`：进行中 Git 冲突智能解决

---

## 4. 游戏开发与多媒体创作 (Game & 3D)
- `game-craft/`：通用游戏手感打磨（震屏、打击停顿、缓动动力学）
- `game-dev/`：全流程游戏研发与平台选型
- `godot/`：Godot 4.x 2D/3D 游戏开发规范
- `unity/`：Unity 6 游戏开发体系与架构
- `unreal/`：Unreal Engine 5 蓝图与 C++ 高品质游戏开发
- `threejs-game/`：Web 3D Three.js 浏览器游戏开发
- `phaser/`：HTML5 2D 游戏开发体系
- `blender/`：Blender 自动化脚本处理与 3D 资产减面渲染

---

## 5. 文档处理与办公生产力 (Office & Productivity)
- `docx/`：Word 文档动态生成、排版与样式模板处理
- `pptx/`：演示文稿、路演幻灯片结构设计与排版
- `xlsx/`：Excel 复杂公式、数据分析与图表生成
- `pdf/`：PDF 文档解析、表单填写与内容抽取

---

## 6. 规划协同与智能体工作流 (Workflows & Planning)
- `workflow-authoring/`：多智能体协作流水线编排规范
- `build-app/`：从零到一构建完整应用规范
- `prototype/`：轻量原型设计与验证
- `grilling/` / `grill-me/` / `grill-with-docs/`：方案深度追问与压力测试
- `research/`：高可信一手资料调研与 Markdown 研报生成
- `teach/`：交互式教学与逐步指导规范
- `to-spec/` / `to-tickets/` / `to-questionnaire/`：需求规格化与工单拆解
- `triage/`：缺陷与需求分流筛选
- `writing-for-agents/`：面向 Agent 编写高可读文档的工程规范
- `wizard/` / `wayfinder/` / `handoff/` / `implement/` / `ask-matt/`：开发各阶段辅助流
