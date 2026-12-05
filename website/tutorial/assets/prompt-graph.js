/* 提交 1dcc582 的 product/server/prompts/prompt_graph.json 原文，以及各提示词文件的 [字符数, UTF-8 字节数]，供第 06 章的实验使用。 */
window.OLPromptGraph = {
   "version": 3,
   "core": [
    "system_invariants",
    "agent_core",
    "memory",
    "truth_core",
    "answer_core"
   ],
   "modes": {
    "chat": [
     "system_invariants",
     "chat",
     "truth_core",
     "truth_sources",
     "no_flattery",
     "answer_core",
     "voice"
    ],
    "plan": [
     "system_invariants",
     "memory",
     "plan",
     "tool_batching",
     "truth_core",
     "truth_sources",
     "no_flattery",
     "answer_core",
     "answer_professional"
    ],
    "explorer": [
     "system_invariants",
     "memory",
     "explorer",
     "tool_batching",
     "truth_core",
     "no_flattery",
     "answer_core",
     "answer_professional"
    ],
    "reviewer": [
     "system_invariants",
     "memory",
     "reviewer",
     "defect_hunting",
     "tool_batching",
     "truth_core",
     "no_flattery",
     "answer_core"
    ]
   },
   "modules": [
    {
     "id": "engineering",
     "title": "工程实现与验证",
     "files": [
      "engineering_core"
     ],
     "head": {
      "flags": [
       "engineering"
      ],
      "unjudged_default": true
     },
     "pull": "code, config, builds, tests, deployment: how to read, change and verify an engineering task"
    },
    {
     "id": "writing",
     "title": "写代码",
     "files": [
      "writing"
     ],
     "tail": {
      "tools": [
       "write_file",
       "edit_file",
       "multi_edit"
      ]
     },
     "pull": "maintainability defaults, configuration as a deliverable, contract table before writing, comment the why"
    },
    {
     "id": "debugging",
     "title": "排错",
     "files": [
      "debugging"
     ],
     "head": {
      "flags": [
       "debug"
      ]
     },
     "pull": "fixing a bug: reproduce, falsifiable hypothesis, root cause, re-run the failing path"
    },
    {
     "id": "scaffold_commands",
     "title": "脚手架与 CLI 命令",
     "files": [
      "scaffold_commands"
     ],
     "tail": {
      "commands": [
       "npx ",
       "npm create",
       "pnpm create",
       "yarn create",
       "bun create",
       "cargo new",
       "cargo init",
       "create-next-app",
       "create-vite",
       "tailwindcss init",
       "django-admin startproject",
       "rails new",
       "dotnet new",
       "flutter create",
       "shadcn"
      ]
     },
     "pull": "scaffold / init / CLI commands change across major versions: check the installed version before typing them"
    },
    {
     "id": "capture",
     "title": "抓真实请求",
     "files": [
      "capture"
     ],
     "head": {
      "flags": [
       "network_capture"
      ]
     },
     "tail": {
      "tools": [
       "capture_start",
       "capture_flows",
       "capture_replay"
      ]
     },
     "pull": "getting the real request, session or signature with a browser capture instead of guessing"
    },
    {
     "id": "defects",
     "title": "缺陷分类目录",
     "files": [
      "defect_hunting"
     ],
     "head": {
      "flags": [
       "defects"
      ]
     },
     "pull": "the full defect and vulnerability class catalogue for a deep audit or project-wide debugging pass"
    },
    {
     "id": "defects_write",
     "title": "写安全敏感面",
     "derived": "defect_classes_writing",
     "head": {
      "flags": [
       "defects_write"
      ],
      "not_flags": [
       "defects"
      ]
     }
    },
    {
     "id": "collaboration",
     "title": "多角色协作",
     "files": [
      "collaboration_decide"
     ],
     "head": {
      "flags": [
       "collaboration"
      ]
     },
     "pull": "when to parallelize work across sub-roles, and when not to"
    },
    {
     "id": "collaboration_dispatch",
     "title": "派发子角色",
     "files": [
      "collaboration_dispatch"
     ],
     "tail": {
      "tools": [
       "run_subagent",
       "run_worker"
      ]
     },
     "pull": "staged vs parallel roles, self-contained sub-tasks, merging sub-role reports"
    },
    {
     "id": "research",
     "title": "调研与外部证据",
     "files": [
      "research_core",
      "truth_sources"
     ],
     "head": {
      "flags": [
       "research"
      ]
     },
     "tail": {
      "tools": [
       "web_search",
       "web_fetch",
       "developer_community_search",
       "github_search",
       "stackoverflow_search",
       "hackernews_search",
       "package_search",
       "mdn_search",
       "wiki_search",
       "cve_search",
       "arxiv_search",
       "crossref_search",
       "openalex_search",
       "bundlephobia_search",
       "codrops_search",
       "smashingmag_search",
       "awwwards_search"
      ]
     },
     "pull": "research depth, source choice, freshness sweep, time fields, and when to stop searching"
    },
    {
     "id": "research_medicine",
     "title": "医学与药物",
     "files": [
      "research_medicine"
     ],
     "head": {
      "flags": [
       "domain_healthcare"
      ]
     },
     "tail": {
      "tools": [
       "pubmed_search",
       "clinical_trials_search",
       "pubchem_search"
      ]
     },
     "pull": "medical, health and drug questions: evidence levels and what never to write up as a diagnosis"
    },
    {
     "id": "research_games",
     "title": "游戏与游戏开发",
     "files": [
      "research_games"
     ],
     "head": {
      "flags": [
       "domain_gaming"
      ]
     },
     "tail": {
      "tools": [
       "steam_search",
       "search_game_assets"
      ]
     },
     "pull": "game prices, patches and game-development sources"
    },
    {
     "id": "research_local",
     "title": "本地生活与出行",
     "files": [
      "research_local"
     ],
     "tail": {
      "tools": [
       "local_discovery"
      ]
     },
     "pull": "nearby places and travel: what a POI proves, opening hours, distances, ranking bias"
    },
    {
     "id": "research_realtime",
     "title": "实时数据",
     "files": [
      "research_realtime"
     ],
     "tail": {
      "tools": [
       "live_environment"
      ]
     },
     "pull": "weather, air, ocean, earthquakes, quotes, flights and parcels: which are real results and which are lookup entries"
    },
    {
     "id": "research_finance",
     "title": "金融与市场",
     "files": [
      "research_finance"
     ],
     "head": {
      "flags": [
       "domain_finance"
      ]
     },
     "pull": "rates, crypto, stocks, fees and regulation: official sources, timestamps, costs and risk boundaries"
    },
    {
     "id": "automation",
     "title": "浏览器与桌面自动化",
     "files": [
      "agent_automation"
     ],
     "head": {
      "flags": [
       "automation"
      ]
     },
     "tail": {
      "tools": [
       "browser",
       "automation",
       "system",
       "ui_click",
       "read_screen",
       "background_monitor"
      ]
     },
     "pull": "driving web pages and desktop apps as a small state machine, recovering by changing strategy"
    },
    {
     "id": "git",
     "title": "Git 工作流",
     "files": [
      "git_guide"
     ],
     "head": {
      "flags": [
       "git"
      ]
     },
     "tail": {
      "tools": [
       "git_commit",
       "git_branch",
       "git_push",
       "git_pull",
       "git_stash",
       "git_stash_pop",
       "git_clone",
       "gh_pr_create",
       "gh_pr_reply"
      ],
      "commands": [
       "git commit",
       "git push",
       "git pull",
       "git checkout",
       "git switch",
       "git branch",
       "git merge",
       "git rebase",
       "git stash",
       "git add",
       "git reset",
       "git cherry-pick",
       "git tag",
       "gh pr"
      ]
     },
     "pull": "branches, verified commits, conventional messages, precise staging, PRs, conflicts, cleanup"
    },
    {
     "id": "design",
     "title": "界面设计核心",
     "files": [
      "design_core",
      "design_tokens"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design"
      ]
     },
     "tail": {
      "tools": [
       "write_file",
       "edit_file",
       "multi_edit"
      ],
      "files": [
       "*.tsx",
       "*.jsx",
       "*.vue",
       "*.svelte",
       "*.astro",
       "*.html",
       "*.css",
       "*.scss",
       "*.less"
      ]
     },
     "pull": "michael-design category, colour decision chain, layout and the numeric token layer for any visible UI"
    },
    {
     "id": "design_implementation",
     "title": "界面实现",
     "files": [
      "design_implementation",
      "design_components",
      "design_engineering"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_implementation"
      ],
      "requires": [
       "design"
      ]
     },
     "tail": {
      "tools": [
       "write_file",
       "edit_file",
       "multi_edit"
      ],
      "files": [
       "*.tsx",
       "*.jsx",
       "*.vue",
       "*.svelte",
       "*.astro",
       "*.html",
       "*.css",
       "*.scss",
       "*.less"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "implementing real UI: components, tokens, icons, typography, states, accessibility, performance"
    },
    {
     "id": "design_restyle",
     "title": "改已有界面",
     "files": [
      "design_restyle"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_restyle"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "changing the look of an existing interface: restyle a component or section, take token evidence first, inherit the project instead of rebuilding"
    },
    {
     "id": "design_scaffold",
     "title": "前端脚手架",
     "files": [
      "design_scaffold"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_scaffold"
      ],
      "requires": [
       "design"
      ]
     },
     "tail": {
      "commands": [
       "create-vite",
       "npm create vite",
       "pnpm create vite",
       "create-next-app",
       "shadcn"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "starting a UI project from zero: the default stack and the five wiring steps"
    },
    {
     "id": "design_content",
     "title": "内容与真实媒体",
     "files": [
      "design_content"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_content"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "real content and media for a full site: assets, avatars, placeholders, mockups"
    },
    {
     "id": "design_data",
     "title": "数据与业务状态",
     "files": [
      "design_data"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_data"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "deciding the data strategy of a UI product before coding"
    },
    {
     "id": "design_review",
     "title": "界面验收",
     "files": [
      "design_verification"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_review",
       "design_verification"
      ],
      "requires": [
       "design"
      ]
     },
     "tail": {
      "tools": [
       "browser"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "the real-browser verification matrix and stop conditions for UI work"
    },
    {
     "id": "design_motion",
     "title": "动效",
     "files": [
      "design_motion"
     ],
     "head": {
      "modes": [
       "agent",
       "plan"
      ],
      "flags": [
       "design_motion"
      ],
      "requires": [
       "design"
      ]
     },
     "pull": "scroll storytelling, section entrances, micro-interactions, reduced-motion fallbacks"
    },
    {
     "id": "reasoning",
     "title": "推理纪律（完整版）",
     "files": [
      "reasoning"
     ],
     "pull": "the full reasoning discipline: task contract, evidence branches, build-me-an-X, taste decisions"
    },
    {
     "id": "reply_style",
     "title": "回答风格",
     "files": [
      "no_flattery",
      "voice"
     ],
     "pull": "no flattery or softening, and how to sound like a person rather than a chatbot"
    },
    {
     "id": "answer_professional",
     "title": "专业回答",
     "files": [
      "answer_professional"
     ],
     "pull": "reply strategy, evidence weighting, high-risk advice boundaries, formatting"
    }
   ]
  };
window.OLPromptSizes = {"files": {"agent_automation": [7017, 7049], "agent_core": [6654, 6674], "answer_core": [2046, 2076], "answer_professional": [2700, 2716], "capture": [599, 600], "chat": [1993, 2007], "collaboration_decide": [927, 929], "collaboration_dispatch": [1644, 1647], "debugging": [1123, 1128], "defect_hunting": [9291, 9319], "design_components": [3101, 3123], "design_content": [2211, 2225], "design_core": [5610, 5624], "design_data": [840, 842], "design_engineering": [1534, 1540], "design_implementation": [868, 872], "design_motion": [2374, 2388], "design_restyle": [790, 792], "design_scaffold": [1371, 1517], "design_tokens": [3390, 5072], "design_verification": [2212, 2230], "engineering_core": [4088, 4096], "explorer": [2384, 2394], "git_guide": [3903, 3943], "memory": [510, 1304], "no_flattery": [2148, 2160], "plan": [4698, 4768], "reasoning": [2717, 2787], "research_core": [5058, 5086], "research_finance": [575, 576], "research_games": [646, 647], "research_local": [1130, 1135], "research_medicine": [621, 626], "research_realtime": [675, 678], "reviewer": [4184, 4238], "scaffold_commands": [746, 749], "system_invariants": [581, 1539], "tool_batching": [676, 680], "truth_core": [2483, 2503], "truth_sources": [1688, 1698], "voice": [2404, 2596], "writing": [501, 1421]}, "notes": {"model_notes@glm.txt": [1000, 1004], "model_notes@deepseek.txt": [1143, 1145], "model_notes@openai.txt": [785, 789], "model_notes@grok.txt": [704, 706], "model_notes@qwen.txt": [809, 809]}};
