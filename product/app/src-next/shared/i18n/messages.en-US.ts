/**
 * English message catalog for the surfaces that are actually translated in src-next.
 *
 * Honesty contract: only add a key here when its rendered UI uses `t(...)`; pages that
 * remain Simplified Chinese (most settings tabs, panels, chat body, tool receipts)
 * are intentionally absent and are marked untranslated in SettingsPage / GeneralTab.
 */
import type { MessageKey } from "./messages.zh-CN";
import { enUSAppearance } from "./messages.en-US.appearance";

export const enUS: Record<MessageKey, string> = {
  // ---- Settings shell / shared primitives ----
  "settings.title": "Settings",
  "settings.closeAria": "Close settings",
  "settings.closeTitle": "Close settings (Esc)",
  "settings.navAria": "Settings navigation",
  "settings.searchPlaceholder": "Search settings",
  "settings.searchAria": "Search settings",
  "settings.clearSearch": "Clear search",
  "settings.searchResultsAria": "Search results",
  "settings.noResults": "No matching settings",
  "sections.learnMore": "Learn more",
  "sections.learnLess": "Collapse",
  "settings.pagesAria": "Settings pages",
  "settings.railExpandAria": "Expand settings navigation",
  "settings.railCollapseAria": "Collapse settings navigation",
  "settings.railExpandTitle": "Expand navigation",
  "settings.railCollapseTitle": "Collapse to rail",
  "settings.collapseNav": "Collapse navigation",
  "settings.loading": "Loading settings…",
  "settings.loadFailed": "Failed to load settings page: {message}",
  "settings.loadFailedDefault": "Failed to load settings module",
  "settings.untranslatedTitle": "This page is not translated into English yet",
  "settings.untranslatedBody":
    "Only General, Appearance, Editor, Agent, Privacy & Security, Shortcuts, Office, Labs, About, and the settings shell are translated so far. Other settings pages and some panels remain in Chinese instead of pretending to be supported.",
  "settings.wholePage": "Whole page",
  "sections.selectPlaceholder": "Select",
  "sections.itemsCount": "{count} items",
  "sections.expandAdvanced": "Expand advanced",
  "sections.collapseAdvanced": "Collapse advanced",
  "sections.jumpAria": "{title} section shortcuts",
  "sections.notConnected": "Not connected",

  // ---- Settings tab titles / descriptions ----
  "settings.group.settings": "Settings",
  "settings.group.ai": "AI",
  "settings.group.extensions": "Extensions",
  "settings.group.advanced": "Advanced",
  "settings.tab.general.title": "General",
  "settings.tab.general.description": "Language, window behavior, notifications, and reset to defaults.",
  "settings.tab.appearance.title": "Appearance",
  "settings.tab.appearance.description":
    "Light / dark thumbnails, layout, UI zoom, and reading typography.",
  "settings.tab.editor.title": "Editor",
  "settings.tab.editor.description":
    "Editor fonts, display, automation, and terminal runtime state.",
  "settings.tab.shortcuts.title": "Shortcuts",
  "settings.tab.shortcuts.description": "View keyboard shortcuts.",
  "settings.tab.agent.title": "Agent",
  "settings.tab.agent.description":
    "AI speech, approval, follow, workflow, and reminder runtime state.",
  "settings.tab.security.title": "Privacy & Security",
  "settings.tab.security.description":
    "Five real security gates, workspace boundaries, system permissions, and credential references.",
  "settings.tab.computer.title": "Computer Use",
  "settings.tab.computer.description":
    "Computer-use permissions, input boundaries, and screenshot privacy gaps.",
  "settings.tab.memory.title": "Personalization",
  "settings.tab.memory.description":
    "Project memory, global rules, answer style, and adaptive preferences.",
  "settings.tab.routing.title": "Smart Routing",
  "settings.tab.routing.description":
    "Routing policies that switch models by task or mode.",
  "settings.tab.models.title": "Models",
  "settings.tab.models.description":
    "Model registry, custom upstreams, context windows, and local model discovery.",
  "settings.tab.extensions.title": "Extensions",
  "settings.tab.extensions.description":
    "Installed plugins, built-in extensions, and the online marketplace.",
  "settings.tab.mcp.title": "MCP",
  "settings.tab.mcp.description":
    "Local and remote MCP connections, tool discovery, permissions, and runtime logs.",
  "settings.tab.skills.title": "Skills",
  "settings.tab.skills.description": "Scan, create, edit, and delete user and project Skills.",
  "settings.tab.office.title": "Office",
  "settings.tab.office.description":
    "View Office document support and the add-in status reported by the desktop app. You cannot install or update add-ins here.",
  "settings.tab.labs.title": "Labs",
  "settings.tab.labs.description":
    "This page is read-only. The six experiments are not connected and have no switches. Active features are listed under Current runtime.",
  "settings.tab.about.title": "About",
  "settings.tab.about.description":
    "Version, runtime track, update checks, and architecture summary.",
  "settings.tab.ssh.title": "SSH Remote",
  "settings.tab.ssh.description":
    "Read ~/.ssh/config hosts, manage keys and keychain credentials, and probe remote sessions.",
  "settings.tab.proxy.title": "Proxy Capture",
  "settings.tab.proxy.description":
    "Local HTTP/HTTPS capture proxy, mitmproxy detection, CA certificates, and live traffic.",
  "settings.tab.diagnostics.title": "Diagnostics",
  "settings.tab.diagnostics.description":
    "macOS TCC permissions, local key health, port usage, and log tail diagnostics.",
  "settings.tab.rea-module.title": "REA Forensics",
  "settings.tab.rea-module.description":
    "REA reverse-engineering forensics MCP module and host environment probe.",

  // ---- General settings ----
  "general.title": "General",
  "general.description":
    "Language, region, conversation timeline, agent team, and reset to defaults.",
  "general.section.language": "Language",
  "general.section.conversation": "Conversation",
  "general.section.window": "Window",
  "general.section.team": "Team",
  "general.main.languageHint": "Default is Simplified Chinese; applies as the global language preference for the UI, AI replies, and data tools.",
  "general.main.countryHint": "Shown in your local profile flag and used as the region preference for AI and data tools.",
  "general.main.timelineLabel": "Timeline",
  "general.main.timelineHint": "Show a timeline on the right of agent chats with one entry per prompt; hover to preview and click to jump.",
  "general.main.sendTimeHint": "Show the send time below each message you send; older messages without a timestamp do not display it.",
  "general.main.autoRecoverLabel": "Auto-resume after unexpected exit",
  "general.main.autoRecoverHint": "If the app crashes, is killed, or is quit or updated mid-task, resume the unfinished turn within 24 hours. It stops and waits for you after two further interruptions.",
  "general.language.label": "Software language",
  "general.language.hint":
    "English covers General, Appearance, Editor, Agent, Privacy & Security, Shortcuts, Office, Labs, About and the core workbench. Some other settings pages and some panels remain in Chinese.",
  "general.language.option.zh": "简体中文 (zh-CN)",
  "general.language.option.en": "English (en-US)",
  "general.language.saved":
    "Interface language preference saved. Built-in editor menus update after the next reload.",
  "general.language.restored": "Restored the interface language preference from the host.",
  "general.language.hostSyncFailed": "Failed to sync the language setting to the host: {message}",
  "general.country.label": "Country/Region",
  "general.country.hint":
    "Detected from the system time zone by default, or choose a region manually for later AI and data-tool preferences.",
  "general.country.option.auto": "Auto (system region) · {country}",
  "general.country.saved": "Country/region preference saved.",
  "general.notifications.label": "Background system notifications",
  "general.notifications.hint":
    "When the desktop window is unfocused, sends a real system notification if a reply takes over 10 seconds or an approval is pending.",
  "general.notifications.enabled": "Background system notifications enabled.",
  "general.notifications.disabled": "Background system notifications disabled.",
  "general.closeToBackground.label": "Keep running in background when window closes",
  "general.closeToBackground.hint":
    "The app continues running after the main window closes.",
  "general.closeToBackground.value": "Fixed on at runtime",
  "general.timeline.label": "Show conversation timeline",
  "general.timeline.hint":
    "In Agent layout, hover over the timeline to preview a message or click to jump to it.",
  "general.sendTime.label": "Show sent time",
  "general.sendTime.hint":
    "Show the time below your messages when a timestamp was recorded.",
  "general.autoRecover.label": "Auto-resume unfinished tasks",
  "general.autoRecover.hint":
    "Automatically restores interrupted reply drafts in the current session after reopening; after two interrupted resumes it pauses and waits for you.",
  "general.autoRecover.detail":
    "After exit or update, reopening checks for and restores interrupted reply drafts. It only restores the text already written and never re-runs tools or commands automatically, preventing duplicate side effects after a restart. After two interrupted resumes it pauses until you send another message.",
  "general.autoRecover.value": "Partial support",
  "general.team.label": "Agent team",
  "general.team.hint":
    "When enabled, OpenLumind can split work across parallel subagents.",
  "general.team.detail":
    "When enabled, the main agent coordinates each conversation: splittable work is delegated to team members (subagents) in parallel, while questions and single small edits stay with the main agent. Parallel members cost more than a single agent. When off, subagent delegation tools are no longer offered to the model and the agent returns to working alone.",
  "general.import.label": "Import local preferences",
  "general.import.hint": "Choose a JSON copy of local storage or shortcuts (up to 512 KiB). Only missing language, appearance, layout, grouping, sorting and shortcuts are imported. Conversations are untouched.",
  "general.import.button": "Choose copy",
  "general.import.result": "Imported {written}; kept {conflicts} local choices. Reopen the app to apply all changes.",
  "general.import.error": "Import incomplete. Check the file format, size and storage access. Select the same copy to resume.",
  "general.reset.label": "Reset to defaults",
  "general.reset.hint":
    "Appearance and editor options return to their defaults. AI-related switches are not affected.",
  "general.reset.detail":
    "Language, region, conversation display and auto-resume, zoom, theme, layout, reading, fonts and editor options return to their defaults. The Agent team switch on this page, switches on the Agent, Privacy and security, and Computer use pages, the model configuration above, and shortcuts are not affected.",
  "general.reset.button": "Reset to defaults",
  "general.reset.status": "Restored defaults for the connected options.",

  // ---- Search index (general rows) ----
  "search.general.language.hint":
    "Simplified Chinese by default; choosing a language sets the global preference for interface, AI replies, and data tools. 简体中文 English 语言 language locale",
  "search.general.country.hint":
    "Regional preference for AI and data tools. 国家 地区 区域 country region geo",
  "search.general.notifications.hint":
    "When the desktop window is unfocused, sends a real system notification for replies over 10 seconds or pending approvals. 通知 notification",
  "search.general.closeToBackground.hint":
    "The desktop lifecycle keeps background sessions alive and the host hides the main window; 关闭窗口 隐藏到后台 后台驻留 窗口关闭",
  "search.general.timeline.hint":
    "Shows a timeline on the right side of Agent-mode conversations, with hover previews and click-to-jump. 时间线 timeline",
  "search.general.sendTime.hint":
    "Shows a sent time under each of your messages; earlier messages have no recorded timestamp and omit it. 发送时间",
  "search.general.autoRecover.hint":
    "After exit or update, reopening checks for and restores interrupted reply drafts. It only restores text and never re-runs tools or commands. Pauses after two interrupted resumes until you send another message. 自动恢复 恢复草稿 恢复任务",
  "search.general.team.hint":
    "When enabled, OpenLumind can split work across parallel subagents with multiple models. 团队 多智能体 子智能体 team",
  "search.general.reset.hint":
    "Resets appearance and editor options to defaults without touching AI model switches. 恢复默认设置 恢复默认 重置 语言 缩放 通知 主题 阅读 编辑器 外观",

  // ---- Appearance settings (split into messages.en-US.appearance.ts) ----
  ...enUSAppearance,

  // ---- Search index (appearance rows) ----
  "search.appearance.light.hint":
    "Light theme appearance. 浅色 主题 外观 theme light",
  "search.appearance.dark.hint":
    "Dark theme appearance. 深色 主题 外观 theme dark",
  "search.appearance.followSystem.hint":
    "Follow the system appearance. 当前使用手动选择的外观。跟随系统 系统浅色 深色 外观 follow system",
  "search.appearance.windowMaterial.hint":
    "Determined by the current platform and transparency settings. 由当前平台和透明度设置决定。实底模式 原生透明材质 材质 窗口 window material",
  "search.appearance.bodyFontSize.hint":
    "Font size for chat body text and AI replies (14–20 px). 聊天正文和 AI 回复的字号（14–20 px）。对话字号 聊天字号 正文字体大小 正文大小 阅读 字号 body font size",
  "search.appearance.readingSettings.hint":
    "Body font, reading density, width, line height, paragraph spacing, palette, and code theme. 正文字体、阅读密度、宽度、行距、段间距、配色和代码主题。正文阅读 正文字体 阅读密度 阅读宽度 行距 段间距 正文配色 代码主题 字体 配色 阅读 reading settings",
  "search.appearance.layout.hint":
    "Editor arranges files, editor, and assistant side by side; Agent centers the conversation and opens files and terminal on demand. 编辑器为三栏并排；智能体以对话为中心，文件与终端按需打开。界面模式 布局 IDE Agent 编辑器 智能体 layout",
  "search.appearance.newLook.hint":
    "This version uses the new workbench; switching to the previous version is not supported yet. 当前版本使用新版工作台，暂不支持切换旧版。新外观 旧版 外观 界面模式 new look",
  "search.appearance.uiZoom.hint":
    "Scales all interface content up or down and applies immediately. 整体放大或缩小所有界面内容，随选择立即生效。缩放 zoom 界面缩放 放大 缩小 界面 ui zoom",
  "search.appearance.openingAnimation.hint":
    "Playing an animation on first launch is not supported yet. 暂不支持首次启动时播放动画。开场动画 开场 首次启动 动画 opening animation",
  "search.appearance.replayIntro.hint":
    "Replaying the layout tour and opening animation is not supported yet. 暂不支持重播布局引导和开场动画。重看开场 重播 布局引导 播放 开场 replay intro",
  "search.appearance.showCompanion.hint":
    "This version has no desktop pet. 当前版本没有桌面宠物。桌面伙伴 吉祥物 桌面宠物 显示桌面伙伴 show companion",
  "search.appearance.companionWorkshop.hint":
    "Switching characters and independent desktop display are not supported yet. 暂不支持切换角色和独立桌面显示。桌面伙伴工坊 桌面伙伴 像素 工坊 角色 companion workshop",
  "search.appearance.weather.hint":
    "Weather linkage is not supported yet. 暂不支持天气联动。天气 桌面伙伴 换装 温度 提醒 weather",
  "search.appearance.reminders.hint":
    "Custom reminder actions are not supported yet. 暂不支持自定义提醒动作。提醒 桌面伙伴 带伞 保暖 熬夜 reminders",
  "search.appearance.appIcon.hint":
    "Currently uses the OpenLumind icon; customization is not supported yet. 当前使用 OpenLumind 图标，暂不支持自定义。软件图标 应用图标 上传图标 logo 浏览器标签图标 图标 app icon",
  "search.appearance.skin.hint":
    "Custom backgrounds and transparency are not supported yet. 暂不支持自定义背景图和透明度。软件皮肤 皮肤 背景图 透明度 自定义软件皮肤 app skin",

  // ---- Editor settings ----
  "editor.description": "Font, display, and automation for the code editor.",
  "editor.section.font": "Font",
  "editor.section.display": "Display",
  "editor.section.automation": "Automation",
  "editor.section.terminal": "Terminal",
  "editor.font.label": "Font",
  "editor.font.hint": "Choose the monospace font used by the code editor.",
  "editor.font.option.default": "Default · SF Mono",
  "editor.font.value": "Default · SF Mono",
  "editor.unit.px": "px",
  "editor.fontSize.label": "Editor font size",
  "editor.fontSize.hint": "Controls the code editor font size.",
  "editor.lineHeight.label": "Line height",
  "editor.lineHeight.hint": "0 = Auto",
  "editor.lineHeight.value": "0 · Auto",
  "editor.wordWrap.label": "Word wrap",
  "editor.wordWrap.hint": "Controls whether and how long lines wrap.",
  "editor.wordWrap.value": "Off",
  "editor.wordWrap.off": "Off",
  "editor.wordWrap.on": "On",
  "editor.wordWrap.column": "Wrap at column",
  "editor.wordWrap.bounded": "Bounded wrap",
  "editor.tabSize.label": "Tab width",
  "editor.tabSize.hint": "Controls how many columns each indentation level spans.",
  "editor.renderWhitespace.label": "Show whitespace",
  "editor.renderWhitespace.hint": "Controls where spaces and tabs are shown.",
  "editor.renderWhitespace.value": "Selection",
  "editor.whitespace.none": "None",
  "editor.whitespace.boundary": "Boundary",
  "editor.whitespace.selection": "Selection",
  "editor.whitespace.trailing": "Trailing",
  "editor.whitespace.all": "All",
  "editor.cursorBlinking.label": "Cursor blinking",
  "editor.cursorBlinking.hint": "Controls the editor cursor animation.",
  "editor.cursorBlinking.value": "Smooth",
  "editor.cursor.blink": "Blink",
  "editor.cursor.smooth": "Smooth",
  "editor.cursor.phase": "Phase",
  "editor.cursor.expand": "Expand",
  "editor.cursor.solid": "Solid",
  "editor.minimap.label": "Code minimap",
  "editor.minimap.hint": "Shows or hides the code minimap.",
  "editor.minimap.value": "On",
  "editor.stickyScroll.label": "Sticky scroll",
  "editor.stickyScroll.hint": "Keeps the current scope header visible while scrolling.",
  "editor.stickyScroll.value": "On",
  "editor.bracketPairColorization.label": "Bracket pair colorization",
  "editor.bracketPairColorization.hint": "Uses distinct colors to identify bracket pairs.",
  "editor.bracketPairColorization.value": "On",
  "editor.autosave.label": "Auto save",
  "editor.autosave.detail":
    "Saves after typing pauses; external-change conflicts still prevent overwrites.",
  "editor.autosave.badge": "Manual save",
  "editor.rewriteIdentifiers.label": "Automatically rewrite identifier spelling",
  "editor.rewriteIdentifiers.brief": "Fixes words that are one letter off from a keyword.",
  "editor.rewriteIdentifiers.hint":
    "After a typing pause, fixes words that are one letter off from a keyword. Off by default: it cannot tell a misspelled keyword from a short name you meant (a variable named elf becomes elif).",
  "editor.translateIdentifiers.label": "AI auto-translate Chinese identifiers",
  "editor.translateIdentifiers.brief": "Has the model rename Chinese identifiers to English. Each run is billed as a model call.",
  "editor.translateIdentifiers.hint":
    "After a typing pause, asks the model to translate Chinese identifiers in code into English names and rewrites them. Off by default: every run bills one model call and auto-save writes it to disk; you can undo in the editor.",
  "editor.inlineCompletion.label": "Editor inline completion",
  "editor.inlineCompletion.hint":
    "After you stop typing, sends nearby code to the current model for a grey suggestion. Press Tab to accept; it is never written automatically.",
  "editor.terminalFontSize.label": "Terminal font size",
  "editor.terminalFontSize.hint": "Controls the integrated terminal font size.",
  "editor.terminalLineHeight.label": "Terminal line height",
  "editor.terminalLineHeight.hint": "Controls integrated terminal line spacing.",
  "editor.scrollback.label": "Scrollback lines",
  "editor.scrollback.hint": "Controls how many history lines the terminal keeps.",
  "editor.scrollback.value": "100,000 lines",
  "editor.lines": "{count} lines",

  // ---- Search index (editor rows) ----
  "search.editor.font.hint":
    "Choose the monospace font used by the code editor. Default SF Mono font 字体 monospace",
  "search.editor.fontSize.hint":
    "Controls the code editor font size. px 编辑器字号 字号 字体大小 editor font size",
  "search.editor.lineHeight.hint":
    "Controls the code editor line height. 0 = 自动 行高 line height",
  "search.editor.wordWrap.hint":
    "Controls whether and how long lines wrap. 关闭 开启 按列 有界 自动换行 wrap word wrap",
  "search.editor.tabSize.hint":
    "Controls how many columns each indentation level spans. Tab 宽度 缩进 tab size",
  "search.editor.renderWhitespace.hint":
    "Controls where spaces and tabs are shown. 不显示 仅边界 仅选区 仅行尾 全部 空白字符 whitespace",
  "search.editor.cursorBlinking.hint":
    "Controls the editor cursor animation. 闪烁 平滑 渐隐 展开 常亮 cursor blinking",
  "search.editor.minimap.hint":
    "Shows or hides the code minimap. 代码缩略图 minimap 缩略图",
  "search.editor.stickyScroll.hint":
    "Keeps the current scope header visible while scrolling. 粘性滚动 sticky scroll",
  "search.editor.bracketPairColorization.hint":
    "Uses distinct colors to identify bracket pairs. 括号配对着色 括号配对 着色 bracket pair",
  "search.editor.autosave.hint":
    "Saves after typing pauses; external-change conflicts still prevent overwrites. 自动保存 手动保存 保存 autosave auto save",
  "search.editor.rewriteIdentifiers.hint":
    "After a typing pause, fixes words one letter off from a keyword. Off by default; it cannot tell a typo from an intentional short variable name. 自动改写 标识符 拼写 关键字 rewrite identifier",
  "search.editor.translateIdentifiers.hint":
    "After a typing pause, asks the model to rename Chinese identifiers in code to English; each run bills a model call and auto-save writes it. 自动保存 翻译 中文标识符 AI 模型 translate chinese identifiers model",
  "search.editor.inlineCompletion.hint":
    "After you stop typing, sends nearby code to the model for a grey suggestion accepted with Tab. 灰字补全 补全 建议 模型 inline completion ghost text",
  "search.editor.terminalFontSize.hint":
    "Controls the integrated terminal font size. px 终端字号 字号 terminal font size",
  "search.editor.terminalLineHeight.hint":
    "Controls integrated terminal line spacing. 终端行高 行高 terminal line height",
  "search.editor.scrollback.hint":
    "Controls how many history lines the terminal keeps. 终端往上翻最多能看到多少行。回滚行数 回滚 行数 scrollback 终端 scrollback lines",

  // ---- Shortcuts settings ----
  "shortcuts.title": "Keyboard Shortcuts",
  "shortcuts.description":
    "View and customize keyboard shortcuts. Click the Change button, then press a new key combination (press Esc to cancel).",
  "shortcuts.custom": "Custom",
  "shortcuts.unbound": "Unbound",
  "shortcuts.change": "Change",
  "shortcuts.recording": "Press keys…",
  "shortcuts.resetAll": "Restore all defaults",
  "shortcuts.changeAria": "Change shortcut for {label}",
  "shortcuts.recordingAria": "Recording shortcut for {label}; press Esc to cancel",
  "shortcuts.loadError":
    "Failed to read keyboard shortcut settings. Check storage and retry or restore defaults.",
  "shortcuts.unknownError": "Unknown error",
  "shortcuts.toast.reset": "Default shortcuts restored",
  "shortcuts.toast.resetFailed": "Failed to restore default shortcuts",
  "shortcuts.toast.saveFailed": "Failed to save shortcut: {message}",
  "shortcuts.action.file.openFolder": "Open Folder",
  "shortcuts.action.file.newFile": "New File",
  "shortcuts.action.file.connectRemote": "Connect Remote Machine",
  "shortcuts.action.file.newChat": "New Chat",
  "shortcuts.action.file.settings": "Open Settings",
  "shortcuts.action.view.toggleTerminal": "Toggle Terminal",
  "shortcuts.action.view.quickOpen": "Quick Open",
  "shortcuts.action.file.save": "Save File",
  "shortcuts.action.file.closeTab": "Close File",
  "shortcuts.action.view.files": "File Manager",
  "shortcuts.action.view.toggleSidebar": "Toggle Sidebar",
  "shortcuts.action.view.explorer": "Show Explorer",
  "shortcuts.action.view.globalSearch": "Show Search",
  "shortcuts.action.tools.openGit": "Show Source Control",
  "shortcuts.action.view.assistant": "Toggle AI Assistant",
  "shortcuts.action.view.commands": "Command Palette",
  "shortcuts.action.view.toggleTheme": "Toggle Light/Dark Theme",
  "shortcuts.action.view.toggleMode": "Interface Mode Settings",
  "shortcuts.action.view.editor": "Return to Editor",
  "shortcuts.action.view.focusChat": "Ask Assistant",
  "shortcuts.action.view.toggleRightPanel": "Toggle Browser Preview",
  "shortcuts.action.tools.runActiveFile": "Run Current File",
  "shortcuts.action.tools.openWorkflow": "Open Workflow",
  "shortcuts.action.tools.openDatabase": "Open Database Tool",
  "shortcuts.action.tools.openRea": "Open REA",
  "shortcuts.action.tools.openSsh": "SSH Remote",
  "shortcuts.action.tools.openProxy": "Proxy Capture",
  "shortcuts.action.tools.refreshModels": "Refresh Model List",
  "shortcuts.action.help.shortcuts": "Keyboard Shortcuts Page",
  "shortcuts.action.help.about": "About OpenLumind",
  "shortcuts.action.help.diagnostics": "System Diagnostics",
  "shortcuts.action.help.checkUpdates": "Check for Updates",
  "shortcuts.action.tools.openExtensions": "Open Extensions",
  "shortcuts.action.ui.escape": "Close Overlay / Go Back",
  "shortcuts.search.actionWithDefaults":
    "{label}: keyboard shortcut action, defaults {combos}; click Change on this row to record a new binding. shortcut keybinding {englishWords}",
  "shortcuts.search.actionNoDefault":
    "{label}: keyboard shortcut action, no default binding; click Change on this row to record a new binding. shortcut keybinding {englishWords}",
  "shortcuts.search.reset":
    "Clear all custom keybindings and restore default shortcut bindings. shortcut reset restore defaults",

  // ---- Office settings ----
  "office.section.documents": "Document support",
  "office.section.addins": "Office add-ins",
  "office.section.gaps": "Unavailable installation features",
  "office.preview.label": "Read and preview documents",
  "office.preview.hint": "The desktop app can read DOCX, XLSX, PPTX, PDF and text files with office_preview.",
  "office.spreadsheet.label": "Generate spreadsheets",
  "office.spreadsheet.hint": "The desktop app can create Excel workbooks with office_xlsx_write.",
  "office.refresh": "Refresh Office status",
  "office.loading": "Reading…",
  "office.desktopOnly": "Desktop only",
  "office.web.title": "Web preview cannot read Office add-in status",
  "office.web.detail": "Check in the desktop app. “Unknown” does not indicate whether an add-in is installed.",
  "office.error.title": "Failed to read Office add-in status",
  "office.unsupported.title": "This build does not include Office add-ins",
  "office.unsupported.detail": "The desktop app reports no add-in support on {platform} (supported=false). The values below are from that report, not a scan of local apps.",
  "office.word.label": "Word",
  "office.excel.label": "Excel",
  "office.powerpoint.label": "PowerPoint",
  "office.app.unknown": "Unknown",
  "office.app.noReport": "No desktop status available.",
  "office.app.found": "Found",
  "office.app.notFound": "Not found",
  "office.app.installed": "Installed",
  "office.app.notInstalled": "Not installed",
  "office.app.report": "Application: {found} · Add-in: {installed}",
  "search.office.app.hint": "Check {label} add-in installation status in the desktop app. Detect refresh office_addin_status",
  "office.install.label": "Install in Word / Excel / PowerPoint",
  "office.install.hint": "This version has no add-in package or installation interface.",
  "office.connection.label": "Add-in connection status and updates",
  "office.connection.hint": "Checking the task pane connection and updating add-ins are not supported yet.",
  "office.store.label": "Office Store and diagnostics",
  "office.store.hint": "Store distribution, signing and add-in diagnostics are not supported yet.",

  // ---- Labs settings ----
  "labs.section.performance": "Performance",
  "labs.section.runtime": "Current runtime",
  "labs.restore.label": "Restore recent files after compression",
  "labs.restore.hint": "Automatically rereading recently viewed or edited files after a long conversation is compressed is not supported yet.",
  "labs.errors.label": "Report new errors after edits",
  "labs.errors.hint": "Immediate feedback on new type errors after AI edits to JS / TS files is not supported yet.",
  "labs.dependencies.label": "Install dependencies for built-in document skills",
  "labs.dependencies.hint": "Automatic installation on first use of DOCX, PPTX, XLSX or PDF skills is not supported yet.",
  "labs.cpu.label": "Reduce CPU usage",
  "labs.cpu.hint": "Reducing background polling or batching rendering to save CPU during tasks is not supported yet.",
  "labs.memory.label": "Release memory when idle",
  "labs.memory.hint": "Recycling the interface process when it is idle and over its memory budget is not supported yet.",
  "labs.sessions.label": "Suspend inactive sessions",
  "labs.sessions.hint": "Suspending session views after ten minutes of inactivity and restoring them on return is not supported yet.",
  "labs.compression.label": "Context compression",
  "labs.compression.hint": "The chat engine supports context compression and recovery budgets without an experimental switch.",
  "labs.gates.hint": "Command, path, network, credentials and scope checks are always on.",
  "labs.workflow.label": "Workflow / test_flow",
  "labs.workflow.hint": "The declarative workflow panel and test flow runner are connected.",
  "labs.alwaysOn": "Always on",
  "sections.connected": "Connected",

  // ---- About settings ----
  "about.title": "About",
  "about.description": "Version, update checks, documentation, and runtime architecture.",
  "about.heroAria": "{brand} version",
  "about.heroTitle":
    "Version v{version} · {track} · AI-native code editor and local development workbench",
  "about.section.version": "Version & Updates",
  "about.section.architecture": "Runtime Architecture",
  "about.section.gaps": "Not Yet Connected",
  "about.version.label": "App version",
  "about.version.hint":
    "Read dynamically from build metadata; hard-coding version numbers in settings is forbidden.",
  "about.updates.label": "Check for Updates",
  "about.updates.defaultHint": "Click Check for Updates to view the real update service status.",
  "about.updates.noPortHint":
    "updaterPort is not injected, so update check results cannot be fabricated.",
  "about.updates.button.downloadAndInstall": "Download & Install",
  "about.updates.button.relaunch": "Restart Now",
  "about.updates.button.check": "Check",
  "about.updates.button.checking": "Checking…",
  "about.updates.badge.idle": "Not Checked Yet",
  "about.updates.badge.checking": "Checking…",
  "about.updates.badge.available": "Update Available",
  "about.updates.badge.upToDate": "Up to Date",
  "about.updates.badge.downloading": "Downloading",
  "about.updates.badge.ready": "Restart to Apply",
  "about.updates.badge.error": "Check Failed",
  "about.updates.badge.disabled": "Disabled",
  "about.docs.label": "Documentation",
  "about.docs.hint":
    "The original online documentation entry needs an external-link opening port; only the gap is shown here, with no unusable Open button.",
  "about.docs.value": "Pending integration",
  "about.track.label": "Frontend Track",
  "about.track.hint": "Source-only build and architecture boundary gates.",
  "about.track.value": "{track} (source-only build)",
  "about.developer.label": "Development & Maintenance",
  "about.developer.hint": "Current build metadata.",
  "about.platform.label": "Runtime Host",
  "about.platform.hint": "Host platform and UI stack.",
  "about.gaps.onlineDocs.title": "Online Documentation Entry",
  "about.gaps.onlineDocs.detail":
    "Missing a security-validated port for opening local documents or websites.",
  "about.gaps.legacyCleanup.title": "Clean Up Legacy Leftovers",
  "about.gaps.legacyCleanup.detail":
    "Cleanup deletes files on the user's machine and requires a separate maintenance flow with explicit authorization.",

  // ---- Search index (about rows) ----
  "search.about.version.hint":
    "Read dynamically from build metadata; version numbers must not be hard-coded in settings. Version App version",
  "search.about.updates.hint":
    "Click Check for Updates to view the real update service status. Prompts you to install when a new version is available. Check for Updates Update Upgrade Version",
  "search.about.docs.hint":
    "User guide and FAQ. The original online documentation entry needs an external-link opening port. Documentation Help User Guide",
  "search.about.track.hint":
    "Source-only build and architecture boundary gates. Frontend Track track next",
  "search.about.developer.hint":
    "Current build metadata. Development & Maintenance developer luobinger",
  "search.about.platform.hint": "Host platform and UI stack. Runtime Host platform",
  "search.about.onlineDocs.hint":
    "Missing a security-validated port for opening local documents or websites. Online Documentation Documentation Entry",
  "search.about.legacyCleanup.hint":
    "Cleanup deletes files on the user's machine and requires a separate maintenance flow with explicit authorization. Cleanup Legacy Leftovers",

  // ---- Agent settings ----
  "agent.description":
    "How AI talks to you, whether it asks before working, whether it lets you watch, and how many agents it dispatches at once.",
  "agent.section.speaking": "Speaking",
  "agent.section.working": "Working",
  "agent.section.connections": "Connections it can use",
  "agent.section.workflow": "Workflow",
  "agent.section.worktrees": "Remaining Worktrees",
  "agent.section.watching": "Watching for you",
  "agent.speakingStyle.label": "Speaking style",
  "agent.style.default": "Standard (default)",
  "agent.style.professional": "Professional",
  "agent.style.natural": "Natural: talk like a real person",
  "agent.style.playful": "Playful: jokes and banter",
  "agent.speakingStyle.hint":
    "Only changes how AI talks to you in conversation, not what it does, how carefully it works, or how complete the answer is. Takes effect from your next message.",
  "agent.approvalNotice.title": "Current real approval policy",
  "agent.approvalNotice.body":
    "Tool execution goes through five security gates and the approval queue by default. Dangerous commands outside full mode must be confirmed or are blocked directly by “Dangerous command blocking”; writes outside the workspace are rejected or require approval by the path gate.",
  "agent.approval.label": "Approval before changes",
  "agent.approval.hint": "Asks you before writing files, deleting, or running commands.",
  "agent.approval.detail":
    "When on, asks before writing files, deleting, running commands, controlling the computer, and other side effects. When off, no per-action prompt; dangerous-command blocking and path gates in Privacy & Security still apply. Fine-grained Auto / Ask / Strict modes remain in Privacy & Security.",
  "agent.approval.value": "Real gates · approval queue",
  "agent.riskCheck.label": "Assess risk before direct edits",
  "agent.riskCheck.hint":
    "When approval is not required, steps such as running commands, deleting, pushing, or touching files outside the project are first reviewed by the current model: risky ones are stopped and the reason is reported to the agent; after a few consecutive blocks the same step goes ahead without a dialog. In-project file writes are not reviewed. Each review is one short model call.",
  "agent.follow.label": "Follow in real time",
  "agent.follow.hint":
    "When on, automatically opens related files, terminals, or panels while the agent works so you can see each step, without stealing text focus from an editor you are using.",
  "agent.newTask.label": "New tasks",
  "agent.newTask.hint": "What to do when you ask for something unrelated to this conversation.",
  "agent.newTask.detail":
    "When you ask for something unrelated to what this conversation has been doing, the AI can move it to a fresh session so the old conversation doesn't steer the new task and every step doesn't pay for the old context. Ask each time: asks first. Always in this conversation: never asks and keeps working here. Always in a new session: starts one without asking. Follow-ups and anything a few steps settle always stay in the conversation.",
  "agent.newTask.ask": "Ask each time",
  "agent.newTask.here": "Always in this conversation",
  "agent.newTask.newSession": "Always in a new session",
  "agent.newTask.cardTitle": "Start a new session for this task?",
  "agent.newTask.cardBody": "It looks unrelated to what this conversation has been working on. A new session drops the old context; staying here continues with it.",
  "agent.newTask.chooseNew": "Start a new session",
  "agent.newTask.chooseHere": "Do it here",
  "agent.initiative.label": "Initiative",
  "agent.initiative.hint":
    "How much the AI takes on beyond what you literally asked for. Medium (default): does what you asked and mentions anything else it notices. High: once a task is done it thinks about what you would ask for next and does it right away — runs tests, fixes failures, applies the same fix elsewhere, picks up the adjacent bug it exposed, and does not stop to ask about anything that can be undone. Anything that would change what you asked for is still left to you. To have it ask before changing anything, turn on “Approval before changes” above. Takes effect from your next message.",
  "agent.initiative.default": "Medium (default)",
  "agent.initiative.proactive": "High: finish the loose ends",
  "agent.git.label": "Git",
  "agent.git.hint":
    "Whether the agent asks before committing, pushing, or opening a PR. With Never it stops prompting for Git actions, while security gates and dangerous-command blocking still apply.",
  "agent.git.everyStep": "Ask at every step",
  "agent.git.beforePush": "Ask before pushing",
  "agent.git.never": "Never ask",
  "agent.coauthor.label": "Commit attribution",
  "agent.coauthor.hint":
    "When the AI commits for you, the commit message ends with a Co-authored-by: OpenLumind line. Commits you write yourself in the Git panel are never changed.",
  "agent.dynamicWorkflow.label": "Dynamic workflows",
  "agent.dynamicWorkflow.brief": "Lets the AI dispatch a batch of read-only subagents in parallel.",
  "agent.dynamicWorkflow.hint":
    "When on, the AI can use run_subagent's tasks array to dispatch parallel read-only subagents when you explicitly ask or include ultracode in a message. Each call takes at most 4 tasks; larger batches use multiple calls. Off also turns ultracode off.",
  "agent.ultracode.label": "ultracode keyword",
  "agent.ultracode.hint":
    "Writing ultracode in a message runs that turn as a multi-agent workflow.",
  "agent.workflowScale.label": "Workflow size",
  "agent.workflowScale.brief": "Roughly how many subagents to dispatch per orchestration round.",
  "agent.workflowScale.hint":
    "A guideline for the AI, not a hard cap: if you ask for a different scale in a message, it follows you. Each run_subagent call takes at most 4 tasks, so larger batches use multiple rounds.",
  "agent.workflowScale.unrestricted": "Unrestricted",
  "agent.workflowScale.small": "Small (under 5 agents)",
  "agent.workflowScale.medium": "Medium (under 10 agents)",
  "agent.workflowScale.large": "Large (under 50 agents)",
  "agent.worktrees.label": "Remaining worktrees",
  "agent.worktrees.hint":
    "Worktrees that sessions and subagents opened in this folder and that are still on disk. Deleting removes the folder: a branch with commits past its starting point is kept, so no commits are lost, but uncommitted changes go with it. Worktrees in use can't be deleted.",
  "agent.worktrees.loading": "Checking…",
  "agent.worktrees.empty": "No kept worktrees.",
  "agent.worktrees.noRepo": "Open a git repository folder to see its worktrees.",
  "agent.worktrees.kind.session": "Session worktree",
  "agent.worktrees.kind.isolated": "Isolated worktree",
  "agent.worktrees.kind.candidate": "Candidate worktree",
  "agent.worktrees.kind.other": "Worktree",
  "agent.worktrees.dirty": "{n} uncommitted",
  "agent.worktrees.ahead": "{n} unmerged commits",
  "agent.worktrees.clean": "clean",
  "agent.worktrees.locked": "in use, can't delete",
  "agent.worktrees.delete": "Delete",
  "agent.worktrees.cancel": "Cancel",
  "agent.worktrees.confirmTitle": "Delete this worktree?",
  "agent.worktrees.confirmBody":
    "{dirty} uncommitted changes will be deleted and can't be recovered; branches with commits are kept.",
  "agent.worktrees.confirm": "Delete",
  "agent.worktrees.removed": "Deleted {n} worktree(s)",
  "agent.worktrees.failed": "Delete failed: {why}",
  "agent.worktrees.refresh": "Refresh",
  "agent.dailyReminder.label": "Daily reminder card",
  "agent.dailyReminder.hint":
    "When on, the “What's next?” area in the conversation lists work paused partway recently and scheduled tasks run since yesterday. No push notifications.",
  "agent.dailyReminder.detail":
    "When on, a compact reminder card appears under the greeting in an empty session. It only shows real interrupted drafts and background schedule status; it never pushes notifications or invents schedules.",
  "agent.pendingDrafts.label": "Work left unfinished",
  "agent.pendingDrafts.hint": "Recently interrupted reply drafts. Restoring only recovers the text and never re-runs tools.",
  "agent.pendingDrafts.none": "No work left unfinished.",
  "agent.pendingDrafts.unavailable": "Only available in the desktop app.",
  "agent.pendingDrafts.resume": "Restore",
  "agent.schedules.label": "Scheduled tasks",
  "agent.schedules.hint": "The real status of the background schedule slot.",
  "agent.schedules.unavailable": "Only available in the desktop app.",
  "agent.schedules.error": "Couldn't read the schedule status right now.",
  "agent.schedules.paused": "Not enabled",
  "agent.schedules.running": "Running",
  "agent.schedules.next": "Next wake {time}",
  "agent.schedules.unknown": "Unknown state",
  "agent.connections.label": "Connections it can use",
  "agent.connections.hint":
    "For each connected service (email, calendar, …): tools declared read-only always work; for tools that send or change things, you decide how far it can go. Every conversation follows this.",
  "agent.connections.none":
    "No connections yet. Add services such as email or calendar in Settings → MCP, then come back here to set their permissions.",
  "agent.connections.tools": "{n} tools, {r} read-only",
  "agent.connections.scope.read": "Read-only",
  "agent.connections.scope.ask": "Ask before sending",
  "agent.connections.scope.act": "May send",
  "agent.connections.saved": "“{name}” updated; takes effect on the next call.",
  "agent.connections.disabled": "Disabled",

  // ---- Search index (agent rows) ----
  "search.agent.speakingStyle.hint":
    "How AI talks to you: standard, professional, more natural, or with memes and jokes. Standard Professional Natural Lively speaking style tone 专业 说话风格 语气 风格",
  "search.agent.approval.hint":
    "When on, asks before writing files, deleting, or running commands; when off, uses Auto mode while dangerous-command blocking remains active. Fine-grained Auto / Ask / Strict modes are saved in Privacy & Security. approval mode automatic auto ask strict approval command dangerous block blocking 审批 改动前审批 门禁 审批队列 自动 询问 严格 高危命令拦截 默认审批模式",
  "search.agent.riskCheck.hint":
    "When approval is not required, checks commands, deletes, pushes, and steps outside the project with the current model first: risky actions are stopped and the reason is reported; after a few consecutive blocks it goes ahead. risk assessment guardrails 风险 拦截 模型",
  "search.agent.follow.hint":
    "Locates changed files in the editor and file tree and opens the terminal for visible terminal tasks. follow live follow 跟随 自动跟随",
  "search.agent.newTask.hint":
    "What happens when you ask AI to do something unrelated to this conversation: ask every time, always in the current session, or always start a new session. new task new session 每次问我 总在当前会话做 总开新会话 新任务 新会话",
  "search.agent.initiative.hint":
    "How much extra work AI does beyond what you asked: Medium (default) or High. initiative proactivity 中（默认） 高 主动性",
  "search.agent.git.hint":
    "Whether the agent asks before committing, pushing, or opening a PR. Ask at every step / Ask before pushing / Never ask. Git commit push PR approval 提交 推送 审批 不问",
  "search.agent.coauthor.hint":
    "Adds OpenLumind Co-authored-by attribution to AI-created commits and PRs. commit attribution Co-authored-by 提交署名 署名 提交",
  "search.agent.dynamicWorkflow.hint":
    "Lets AI orchestrate a batch of agents at once. dynamic workflow orchestration 动态工作流 编排 智能体 工作流",
  "search.agent.ultracode.hint":
    "Typing ultracode in a message orchestrates a batch of agents for that turn. ultracode keyword 关键词 工作流",
  "search.agent.workflowScale.hint":
    "How many agents AI dispatches at once when writing a workflow: Medium (up to 10). workflow size scale subagents 中（10 个以内） 工作流规模 规模 子智能体",
  "search.agent.worktrees.hint":
    "Worktrees created in this folder by sessions and subagents that still exist on disk; delete and clean up supported. worktree cleanup 工作树 worktree 清理",
  "search.agent.dailyReminder.hint":
    "Shows work paused partway recently and scheduled tasks run since yesterday under “What's next?” in the conversation. No push notifications. daily reminder card reminder scheduled task 提醒卡 提醒 定时任务 停在半路",
  "search.agent.connections.hint":
    "For each connected service (email, calendar, …): read-only tools always work; for sending or modifying tools, you decide how far it can go. connections service permissions email calendar MCP 连接 服务权限 邮箱 日历",

  // ---- Privacy & Security settings ----
  "security.description":
    "What can be sent to models, where AI commands can connect, and local permissions, boundaries, and credential references.",
  "security.refresh": "Refresh security status",
  "security.section.companyData": "Company data protection",
  "security.section.workData": "Work & Data",
  "security.section.beforeModel": "Before sending to models",
  "security.section.vault": "Key Vault",
  "security.section.network": "AI Network",
  "security.section.devices": "My Devices",
  "security.section.logs": "Runtime Logs",
  "security.section.desktop": "Desktop permissions & sandbox",
  "security.companyData.label": "Protect company data",
  "security.companyData.hint":
    "When on, redaction is stricter and files you list are not sent to cloud models. When off, secrets, passphrases, and sensitive terms are still redacted. Cloud-model path denylists, core-code model routing, and company-data policy storage are missing.",
  "security.approvalNotice.title": "Approval and dangerous command policy",
  "security.approvalNotice.body":
    "Tool calls pass through five gates in order: scope → credentials → path → command → network. Dangerous commands in default / auto mode always request approval or are blocked directly by the switch below; writes outside the workspace are denied by default, and cross-domain network access or credential leaks are intercepted first.",
  "security.workspaceRoots.label": "Writable workspace roots",
  "security.workspaceRoots.hintEmpty":
    "No workspace is open; without a registered root, write-path gates fail closed.",
  "security.workspaceRoots.countZero": "0 roots",
  "security.badge.registered": "Registered",
  "security.gates.label": "Five security gates",
  "security.gates.hint":
    "core/security/gates.ts is called directly by ChatOrchestrator and the subagent runtime.",
  "security.badge.active": "Active",
  "security.approval.label": "Approval before changes",
  "security.approval.hint":
    "Your choice is saved immediately to local security settings and decides whether sensitive tools such as writing files or running commands ask first or execute directly by default.",
  "security.approval.groupAria": "Default approval mode",
  "security.approval.auto.title": "Auto",
  "security.approval.auto.desc": "Low-risk tools run directly; only dangerous commands are blocked",
  "security.approval.ask.title": "Ask (recommended)",
  "security.approval.ask.desc": "Requests confirmation before writing files or running commands",
  "security.approval.strict.title": "Strict",
  "security.approval.strict.desc": "All external changes and Shell operations require manual approval",
  "security.dangerous.label": "Dangerous command blocking",
  "security.dangerous.hint":
    "When on, blocks dangerous commands such as recursive force deletes, privilege escalation, disk wipes, and overwriting remote history directly; when off, dangerous commands still require manual approval and are never allowed automatically.",
  "security.sandbox.label": "Local sandbox",
  "security.sandbox.hint":
    "sandbox_available reports whether the current host can run isolated executions.",
  "security.badge.undetected": "Not detected",
  "security.badge.available": "Available",
  "security.badge.unavailable": "Unavailable",
  "security.sensitiveTerms.label": "Sensitive terms replaced before sending",
  "security.sensitiveTerms.hint":
    "Terms such as company and customer names are replaced with placeholders before being sent to models. core/security redacts credentials, but a user-defined sensitive-term list is not connected yet.",
  "security.machineProfile.label": "Tell AI about this computer's condition",
  "security.machineProfile.hint":
    "Model, memory, battery, installed browsers and apps, connected devices, and file names when mentioning the desktop and downloads. Machine-profile collection and injection switches are missing.",
  "security.serviceAccess.label": "Share third-party service access with AI",
  "security.serviceAccess.hint":
    "gh, git, cloud and deployment CLIs, secret variable names in the shell, saved SSH servers and databases. No control for collecting or sending this information is available.",
  "security.rawConversation.label": "Do not redact conversation content",
  "security.rawConversation.hint":
    "When on, secrets you paste into the conversation go to the model unchanged. A raw-conversation passthrough switch is not implemented; redaction is always on by default.",
  "security.vault.errorTitle": "Failed to read credential references",
  "security.vault.errorDetail": "Failed to read credential reference list: {message}",
  "security.vaultStored.label": "Stored secrets",
  "security.vaultStored.hintLoading": "Reading names and status through secret_vault_list.",
  "security.vaultStored.hintEmptyList":
    "Stored in the system keychain and available to every conversation; AI only knows their names. No credential references are registered in the vault yet (only names and notes are shown; plaintext is never displayed).",
  "security.vaultStored.hintEmptyPreview":
    "Stored in the system keychain and available to every conversation; AI only knows their names. Web preview cannot read the desktop vault; connect to the desktop app to see real reference names and status.",
  "security.vaultStored.hintReady":
    "Stored in the system keychain and available to every conversation; AI only knows their names (only names and notes are shown; plaintext is never displayed).",
  "security.vault.loading": "Loading…",
  "security.badge.configured": "Configured",
  "security.vault.hintPrefix": "Note: {hint}",
  "security.vault.fallbackHint": "Registered credential reference",
  "security.allowlist.label": "Addresses AI may send to",
  "security.allowlist.hint":
    "Sending project files and secrets to these addresses is not blocked. SSRF guards are active, but a user-maintained allowlist is missing.",
  "security.blocklist.label": "Websites AI must not open",
  "security.blocklist.hint":
    "Sites on the list are neither opened nor read by AI in the built-in browser or your Chrome. SSRF guards are active, but a user-maintained blocklist is missing.",
  "security.lockdown.label": "Lockdown mode: AI commands cannot access the network",
  "security.lockdown.hint":
    "Commands run by AI cannot reach the internet, including npm install and similar tools. System-level network isolation runtime and toggle ports are missing.",
  "security.deviceName.label": "What this computer is called",
  "security.deviceName.hint":
    "Your other devices and AI use this name for it. Device discovery, naming, and pairing-code connection APIs are missing.",
  "security.remoteDevice.label": "Allow my other devices to operate this computer",
  "security.remoteDevice.hint":
    "Off by default; only someone sitting at this computer can turn it on. Remote-device connection APIs are missing.",
  "security.helpOthers.label": "Help someone else",
  "security.helpOthers.hint":
    "Enter the code they read out to you. Their computer appears in the list above and disappears after an hour. Device discovery and pairing-code connection APIs are missing.",
  "security.runtimeLogs.label": "Send runtime logs",
  "security.runtimeLogs.hint":
    "When you report a problem, we can see what was happening at that moment. Local log tails are readable, but remote telemetry upload and 30-day retention are not connected yet.",
  "security.accessibility.label": "Accessibility",
  "security.accessibility.hint":
    "System permission for controlling mouse and keyboard and reading the accessibility tree.",
  "security.screenRecording.label": "Screen Recording",
  "security.screenRecording.hint": "System permission required for screenshots and OCR.",
  "security.automation.label": "Automation (Apple Events)",
  "security.automation.hint": "Permission required to drive System Events.",
  "security.badge.authorized": "Authorized",
  "security.badge.unauthorized": "Not authorized",
  "security.badge.identityPinned": "Signature pinned to this build",

  // ---- Search index (security rows) ----
  "search.security.companyData.hint":
    "When on, redaction is stricter and files you list are not sent to cloud models. When off, secrets, passphrases, and sensitive terms are still redacted. company data protection redaction secret 公司资料保护 打码 密钥 敏感词 云端模型",
  "search.security.workspaceRoots.hint":
    "No workspace is open; without a registered root, write-path gates fail closed. writable workspace roots boundary 0 roots 工作区 根目录 可写 边界 0 个",
  "search.security.gates.hint":
    "core/security/gates.ts is called directly by ChatOrchestrator and the subagent runtime. five security gates scope credentials path command network active 五项安全门禁 作用域 凭据 路径 命令 出网 真实生效",
  "search.security.approval.hint":
    "Asks before writing files or running commands. Auto / Ask / Strict default approval mode is saved to local security settings. approval mode automatic auto ask strict approval before changes 审批 改动前审批 自动模式 自动 询问 严格",
  "search.security.dangerous.hint":
    "Directly blocks dangerous commands such as recursive force deletes, privilege escalation, disk wipes, and overwriting remote history; when off, dangerous commands still require manual approval. dangerous command block blocking dangerous commands 高危命令 拦截 危险指令 递归强删 提权 磁盘擦除",
  "search.security.sandbox.hint":
    "sandbox_available reports whether the current host can run isolated executions. local sandbox sandbox_available 本地沙箱 沙箱 sandbox",
  "search.security.sensitiveTerms.hint":
    "Terms such as company and customer names are replaced with placeholders before being sent to models. sensitive terms redaction placeholder cloud model 发出前替换的敏感词 敏感词 打码 占位符 云端模型",
  "search.security.machineProfile.hint":
    "Model, memory, battery, installed browsers and apps, connected devices, and file names for the desktop and downloads. machine profile device info system info 电脑状况 设备信息 系统信息 模型",
  "search.security.serviceAccess.hint":
    "gh, git, cloud and deployment CLIs, secret variable names in the shell, saved SSH servers and databases. service access token SSH 第三方服务授权 密钥 令牌 SSH 模型",
  "search.security.rawConversation.hint":
    "Secrets pasted into the conversation are sent to the model unchanged. context redaction conversation 对话 内容 打码 密钥 模型",
  "search.security.vaultStored.hint":
    "Stored in the system keychain and available to every conversation; AI only knows the names. secret vault keychain credential 密钥 密钥库 钥匙串 凭据 凭据库 secret vault",
  "search.security.allowlist.hint":
    "Sending project files and secrets to these addresses is not blocked. allow list send address network egress SSRF 允许 发送 地址 出网 密钥 SSRF",
  "search.security.blocklist.hint":
    "Sites on the list are not opened or read by AI in the built-in browser or your Chrome. block list website browser URL 禁止 网站 名单 浏览器 网址",
  "search.security.lockdown.hint":
    "Commands run by AI cannot reach the internet, including npm install. lockdown mode network offline 锁定模式 联网 网络 命令",
  "search.security.deviceName.hint":
    "Your other devices and AI use this name for it. device computer name local host name 设备 电脑名 本机名称 我的设备",
  "search.security.remoteDevice.hint":
    "Off by default; only someone sitting at this computer can turn it on. remote device operate 远程 设备 操作 不允许（默认） 密钥 账号 凭据",
  "search.security.helpOthers.hint":
    "Enter the code they read out to you. Their computer appears in the list above and disappears after an hour. pairing code device connect 配对码 设备 连上",
  "search.security.runtimeLogs.hint":
    "When you report a problem, we can see what was happening at that moment. Runtime logs telemetry diagnostics 运行日志 日志 遥测 诊断 密钥 敏感词",
  "search.security.accessibility.hint":
    "System permission for controlling mouse and keyboard and reading the accessibility tree. accessibility TCC permission 辅助功能 可访问性 TCC 权限",
  "search.security.screenRecording.hint":
    "System permission required for screenshots and OCR. screen recording screenshot TCC 屏幕录制 截屏 TCC 权限",
  "search.security.automation.hint":
    "Permission required to drive System Events and system menus. automation Apple Events TCC 自动化 Apple Events TCC 权限",

  // ---- Menus / window frame ----
  "menu.group.file": "File",
  "menu.group.edit": "Edit",
  "menu.group.view": "View",
  "menu.group.tools": "Tools",
  "menu.group.help": "Help",
  "menu.item.file.newFile": "New file…",
  "menu.item.file.openFolder": "Open folder…",
  "menu.item.file.recent": "Open recent",
  "menu.item.file.connectRemote": "Connect to remote machine…",
  "menu.item.file.newChat": "New session",
  "menu.item.file.save": "Save",
  "menu.item.file.closeTab": "Close tab",
  "menu.item.edit.undo": "Undo",
  "menu.item.edit.redo": "Redo",
  "menu.item.edit.find": "Find…",
  "menu.item.edit.replace": "Replace…",
  "menu.item.edit.selectAll": "Select all",
  "menu.item.view.files": "File explorer",
  "menu.item.view.globalSearch": "Search",
  "menu.item.tools.openGit": "Source control",
  "menu.item.tools.openGitDesktop": "Open Git",
  "menu.item.view.toggleRightPanel": "Live preview",
  "menu.item.view.toggleSidebar": "Toggle sidebar",
  "menu.item.view.assistant": "Toggle AI assistant",
  "menu.item.view.toggleTerminal": "Open terminal",
  "menu.item.view.commands": "Command palette…",
  "menu.item.view.quickOpen": "Quick open file",
  "menu.item.view.focusChat": "Ask assistant",
  "menu.item.view.editor": "Back to editor",
  "menu.item.view.toggleMode": "Interface mode settings…",
  "menu.item.view.toggleTheme": "Toggle light/dark theme",
  "menu.item.tools.runActiveFile": "Run current file",
  "menu.item.tools.openDatabase": "Database tool",
  "menu.item.tools.openSsh": "SSH connection",
  "menu.item.file.settings": "Settings",
  "menu.item.tools.openExtensions": "Extensions",
  "menu.item.tools.openWorkflow": "Open Workflow",
  "menu.item.tools.openRea": "Open REA",
  "menu.item.tools.openProxy": "Proxy capture",
  "menu.item.tools.refreshModels": "Refresh model list",
  "menu.item.help.shortcuts": "Keyboard shortcuts",
  "menu.item.help.about": "About",
  "menu.item.help.diagnostics": "Diagnostics",
  "menu.item.help.checkUpdates": "Check for updates",
  "menu.hint.openExtensions": "MCP, skills, and extension marketplace",
  "menu.hint.openFolderFirst": "Open a folder first",
  "menu.hint.noRecentFolders": "No recently opened folders",
  "menu.hint.openFileToRun": "Open a file in the editor to run it",
  "menu.item.view.toggleSidebar.ide.close": "Close file explorer",
  "menu.item.view.toggleSidebar.ide.open": "Open file explorer",
  "menu.item.view.toggleSidebar.desktop.hide": "Hide session list",
  "menu.item.view.toggleSidebar.desktop.show": "Show session list",
  "menu.item.view.assistant.close": "Close AI assistant",
  "menu.item.view.assistant.open": "Open AI assistant",
  "menu.item.view.toggleRightPanel.hide": "Hide live preview",
  "menu.item.view.toggleRightPanel.show": "Live preview",
  "menu.item.view.toggleTerminal.open": "Open terminal",
  "menu.item.view.toggleTerminal.hide": "Hide terminal",
  "menu.item.view.toggleTheme.toLight": "Switch to light",
  "menu.item.view.toggleTheme.toDark": "Switch to dark",
  "menu.item.view.toggleTheme.toggle": "Toggle light/dark theme",

  "window.hideSessionList": "Hide session list",
  "window.showSessionList": "Show session list",
  "window.mainMenu": "Main menu",
  "window.menuAria": "{label} menu",
  "window.recentFolders": "Recently opened folders",
  "window.noRecentFolders": "No recently opened folders",
  "window.closeAssistant": "Close AI assistant",
  "window.openAssistant": "Open AI assistant",
  "window.debugPanel": "Debug panel",
  "window.runActiveFile": "Run current file",
  "window.runActiveFileDisabled": "Open a file in the editor to run it",
  "window.databaseTool": "Database tool",
  "window.closeDatabaseTool": "Close database tool",
  "window.openDatabaseTool": "Open database tool",
  "window.toggleTerminalTitle": "Toggle terminal (⌃`)",
  "window.toggleTerminal": "Toggle terminal",
  "window.notifications": "Notifications",
  "window.clearAll": "Clear all",
  "window.noNotifications": "No notifications.",
  "window.noNotificationsShort": "No notifications",
  "window.settings": "Settings",
  "chat.opening": "What would you like to do next?",
  "chat.dailyBrief.aria": "Today's reminder",
  "window.quickSettings": "Quick settings",
  "window.modeSwitchAria": "Chat or code",
  "window.modeChat": "Chat",
  "window.modeCode": "Code",

  // ---- Workbench canvas ----
  "workbench.tab.editor": "Code editor",
  "workbench.tab.chat": "Chat",
  "workbench.tab.split": "Split",
  "workbench.tab.workflow": "Workflow",
  "workbench.tab.rea": "REA",
  "workbench.tab.browser": "Built-in browser",
  "workbench.welcome.workspaceOpened":
    "Workspace opened. Pick a file on the left or create a new file.",
  "workbench.welcome.empty":
    "An editor with a built-in AI assistant. Open a folder, pick a file, and ask the assistant on the right.",
  "workbench.welcome.newFile": "New file",
  "workbench.welcome.loadDemo": "Load a sample project",
  "workbench.welcome.openProject": "Open project",
  "workbench.welcome.openFolder": "Open folder…",
  "workbench.welcome.recentProjects": "Recent projects",
  "workbench.welcome.commandPalette": "Command palette…",
  "workbench.welcome.askAssistant": "Ask assistant",
  "workbench.resizeSidebar": "Resize sidebar",
  "workbench.resizeAssistant": "Resize assistant",
  "workbench.resizeTerminal": "Resize terminal",
  "workbench.assistantAria": "AI assistant",
  "workbench.terminalPanelAria": "Terminal panel",
  "workbench.fileTreeAria": "Workspace file tree",
  "workbench.leftTabsAria": "Left sidebar tabs",
  "workbench.files": "Files",
  "workbench.search": "Search",
  "workbench.tab.git": "Git",
  "workbench.debug": "Debug",
  "workbench.backToFiles": "Back to files",
  "workbench.collapseWorkspacePanel": "Collapse workspace panel",
  "workbench.backToEditor": "Back to editor",
  "workbench.ideViewTabsAria": "IDE view tabs",
  "workbench.collapseTerminal": "Collapse terminal",
  "workbench.expandTerminal": "Expand terminal",
  "workbench.terminalAreaAria": "Integrated terminal area",
  "workbench.rightPreviewAria": "Right live preview pane",
  "workbench.rightToolsAria": "Right-side tools",
  "workbench.collapse": "Collapse",
  "workbench.commandPalette": "Command palette…",
  "workbench.problems": "Problems",
  "workbench.closeProblems": "Close problems panel",
  "workbench.viewGit": "View Git",
  "workbench.noRepo": "No repository",
  "workbench.problemsSummary": "Current file · {error} errors, {warning} warnings",
  "workbench.noFileOpen": "No file open",
  "workbench.commandsButton": "Commands",
  "workbench.viewsButton": "Views",

  // ---- Sidebar ----
  "sidebar.openSession": "Open conversation",
  "sidebar.rename": "Rename",
  "sidebar.fork": "Fork",
  "sidebar.copySessionId": "Copy session ID",
  "sidebar.delete": "Delete",
  "sidebar.section.folders": "Folders",
  "sidebar.section.open": "Open sessions",
  "sidebar.section.recent": "Recent",
  "sidebar.empty.search": "No matching conversations",
  "sidebar.empty.loading": "Loading sessions…",
  "sidebar.empty.open": "No open sessions",
  "sidebar.empty.folder": "New sessions are listed by folder here",
  "sidebar.empty.recent": "New conversations are listed here",
  "sidebar.renameSessionAria": "Rename session",
  "sidebar.confirmDeleteAria": "Confirm delete session",
  "sidebar.confirm": "Confirm",
  "sidebar.cancel": "Cancel",
  "sidebar.cancelDeleteAria": "Cancel delete session",
  "sidebar.forkSessionAria": "Fork session",
  "sidebar.deleteSessionAria": "Delete session",
  "sidebar.newSessionInFolder": "New session in {name}",
  "sidebar.noSessionsInFolder": "No sessions yet",
  "sidebar.loadFailed": "Failed to load sessions: {error}",
  "sidebar.retry": "Retry",
  "sidebar.emptyAria": "No sessions yet; click above to start a new conversation",
  "sidebar.historyAria": "Session history",
  "sidebar.sidebarAria": "Recent conversations sidebar",
  "sidebar.history.heading": "Sessions",
  "sidebar.history.description":
    "Older turns are compacted into summaries kept in context, not just the ones still visible on screen.",
  "sidebar.newSession": "New session",
  "sidebar.allSessions": "All sessions",
  "sidebar.groupSortTitle": "Group and sort",
  "sidebar.addFolder": "Add folder",
  "sidebar.menu.group": "Group",
  "sidebar.menu.byFolder": "By folder",
  "sidebar.menu.openSessions": "Open sessions",
  "sidebar.menu.sort": "Sort",
  "sidebar.menu.recentActivity": "Recent activity",
  "sidebar.menu.name": "Name",
  "sidebar.settings": "Settings",
  "sidebar.shortcuts": "Shortcuts",
  "sidebar.actionsMenuAria": "Session actions menu",
  "sidebar.close": "Close",
  "sidebar.searchPlaceholder": "Search sessions, projects, file clues…",
  "sidebar.searchAria": "Search sessions, projects, file clues",
  "sidebar.dialog.emptySearch": "No matching sessions",
  "sidebar.dialog.empty": "No sessions yet",

  // ---- File tree ----
  "tree.rename": "Rename",
  "tree.confirmRename": "Confirm rename",
  "tree.cancelRename": "Cancel rename",
  "tree.confirmDelete": "Confirm move to Trash",
  "tree.cancel": "Cancel",
  "tree.delete": "Delete",
  "tree.newFileInDir": "New file in this folder",
  "tree.newDirInDir": "New folder in this folder",
  "tree.moveToTrash": "Move to Trash",
  "tree.newFile": "New file",
  "tree.newFolder": "New folder",
  "tree.refresh": "Refresh folder",
  "tree.copyPath": "Copy path",
  "tree.open": "Open",
  "tree.noFolder": "No folder open",
  "tree.closeError": "Dismiss error",
  "tree.newFileName": "New file name",
  "tree.newFolderName": "New folder name",
  "tree.fileNamePlaceholder": "Enter file name…",
  "tree.folderNamePlaceholder": "Enter folder name…",
  "tree.confirmCreate": "Confirm create",
  "tree.cancelCreate": "Cancel create",
  "tree.opening": "Opening…",
  "tree.openFolder": "Open folder…",
  "tree.openToStart": "Open a folder to get started.",
  "tree.recent": "Recently opened",
  "tree.emptyDir": "Folder is empty",
  "tree.actionsMenu": "File tree actions menu",

  // ---- Quick settings / command palette ----
  "quick.themeGroupAria": "Interface theme",
  "quick.appearance": "Appearance",
  "quick.theme.system": "System",
  "quick.theme.light": "Light",
  "quick.theme.dark": "Dark",
  "quick.fontSizeGroupAria": "Conversation font size",
  "quick.fontSize": "Conversation font size",
  "quick.decreaseFontSize": "Decrease conversation font size",
  "quick.increaseFontSize": "Increase conversation font size",
  "quick.readingSettings": "Reading settings",
  "quick.memoryRules": "Memory & rules",
  "quick.models": "Models",
  "quick.settings": "Settings",
  "quick.layout": "Interface mode",
  "commands.aria": "Command palette",
  "commands.placeholder": "Search commands",
  "commands.noResults": "No matching commands",

  // ---- Assistant header ----
  "assistant.newSession": "New session",
  "assistant.viewMode": "View mode",
  "assistant.team": "Team",
  "assistant.teamPending": "{team} (not connected)",
  "assistant.closeChat": "Close AI chat",
  "assistant.habits": "User habits",
  "assistant.rules": "User rules",
  "assistant.modelRecords": "Model records",
  "assistant.browser": "Browser",
  "assistant.capabilities": "My capabilities",
  "assistant.capabilitiesMenu": "Capabilities menu",
  "assistant.openCapabilitiesMenu": "Open user habits and user rules menu",
  "assistant.modelRecordsUnavailable": "Model records are not connected in this workbench",
  "assistant.readingSettings": "Reading settings",
  "assistant.openTerminal": "Open terminal",
  "assistant.hideTerminal": "Hide terminal",
  "assistant.sessionTabsAria": "Assistant session tabs",
  "assistant.closeSession": "Close session {title}",
  "assistant.closeAssistant": "Close assistant",
  "assistant.closeSessionTitle": "Close {title}",
  "assistant.newChat": "New chat",
  "assistant.security": "Security & gates",
  "assistant.history": "Session history",
  "assistant.tabActions": "Session actions",
  "assistant.tabRenameAria": "Rename session {title}",
  "assistant.confirmDeleteTab": "Confirm deleting session {title}",
  "assistant.tabDeletePrompt": "Delete?",

  // ---- App shell strings ----
  "app.loadOpenSessionFailed": "Failed to open session: {error}",
  "app.layoutSaveFailed": "Interface mode applies for this session only and cannot be saved locally.",
  "app.previewNoLocalSessions":
    "Web preview cannot access local sessions; create a chat in the desktop app.",
  "app.chooseSessionFolder": "Choose session folder",
  "app.sessionFolderMismatch":
    "The selected folder does not match the session folder; no session was created.",
  "app.newChatFailed": "Failed to create chat: {error}",
  "app.previewTerminalUnsupported":
    "Web preview cannot run terminal commands; run this in the desktop app: {command}",
  "app.terminalStartFailed": "Failed to start terminal: {error}",
  "app.terminalNotReady": "Terminal session is not ready yet",
  "app.runFileFailed": "Failed to run file: {error}",
  "app.chooseExtensionZip": "Choose extension package (.zip)",
  "app.extensionZipLabel": "Extension package (.zip)",
  "app.chooseSqlite": "Choose SQLite database file",
  "app.sqliteLabel": "SQLite database",
  "app.cloneSwitchWorkspaceFailed": "Failed to switch workspace after cloning: {error}",
  "app.previewOpenLocalProjectUnsupported":
    "Web preview cannot open local projects; choose a folder in the desktop app.",
  "app.runActiveFileTitle": "Run current file: {command}",
  "app.databaseTool": "Database tool",
  "app.newSession": "New session",
  "app.sessionHistory": "Session history",
  "app.loadingMonaco": "Monaco code editor",
  "app.loadingTerminal": "xterm integrated terminal",
  "app.close": "Close",
  "app.openSettings": "Open settings",
  "app.sidebarNewChat": "New session",
  "app.modeAria": "Interface mode",
  "app.sidebarAria": "Recent conversations sidebar",
  "app.assistantHeaderTitle": "New session",
  "run.unsupportedFileType": "This file type cannot be run directly yet",
  "run.openFileFirst": "Open a file in the editor to run it",
  "browser.back": "Back",
  "browser.forward": "Forward",
  "browser.reload": "Reload",
  "browser.addressPlaceholder": "Enter http(s):// or a local port (e.g. 5175) and press Enter…",
  "browser.addressAria": "Browser address bar",
  "browser.openExternalTitle": "Open in system default browser (⌘+Click / Middle click)",
  "browser.openExternalAria": "Open in system default browser",
  "browser.invalidUrl": "Invalid or blocked URL",
  "browser.navigateFailed": "Navigation failed",
  "browser.openExternalFailed": "Failed to open system browser",
  "browser.modeNative": "Native view",
  "browser.modeLocalPreview": "Local preview",
  "browser.bridgeConnected": "Bridge connected",
  "browser.bridgeWaiting": "Waiting for bridge",
  "browser.bridgeLocalOnly": "Bridge runs only on local loopback preview pages",
  "browser.pickElement": "Pick element",
  "browser.pickCancel": "Cancel pick",
  "browser.logs": "Logs",
  "browser.logsClear": "Clear",
  "browser.logsEmpty": "No local preview logs yet",
  "browser.pickedTitle": "Picked element",
  "browser.pickedCopy": "Copy context",
  "browser.pickedCopied": "Copied",
  "browser.pickedNoSource": "No source location detected; check component styles instead of copying computed values.",
  "browser.pickedSource": "Source",
  "browser.lastLocalCandidate": "Last local preview",
  "browser.nativeBadge": "WKWebView native child view anchor",
  "browser.syncedBounds": "Bounds: x={x}, y={y}, {width}×{height} ({state})",
  "browser.stateVisible": "visible",
  "browser.stateHidden": "hidden",
  "browser.nativeHint": "Click links to open here · ⌘+Click / Middle click / [↗] opens system browser",
  "browser.localIframeTitle": "Local test preview",
};
