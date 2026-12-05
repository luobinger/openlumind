/* 提交 1dcc582 的 product/server/prompts/tools.json 里五个条目的原文，供第 05 章的实验展示。 */
window.OLToolSamples = {
  "read_file": {
    "type": "function",
    "function": {
      "name": "read_file",
      "description": "Read a file's contents. Files up to 2500 lines come back whole; longer files are paged (about 1800 lines per page) and the result says so. Omit offset/limit for a normal read; pass them only to continue a file the result marked truncated, or to re-fetch exact text for an edit when the original has left your context. Also reads the text layer of .pdf/.docx/.pptx/.xlsx (image-only scans need OCR).",
      "parameters": {
        "type": "object",
        "properties": {
          "path": {
            "type": "string",
            "description": "Path relative to the workspace root, or absolute."
          },
          "offset": {
            "type": "integer",
            "description": "1-based starting line; only to continue a truncated file."
          },
          "limit": {
            "type": "integer",
            "description": "Number of lines to read; omit to read the whole file."
          }
        },
        "required": [
          "path"
        ]
      }
    }
  },
  "git_pull": {
    "type": "function",
    "function": {
      "name": "git_pull",
      "description": "Fetch from the remote and merge the current branch.",
      "parameters": {
        "type": "object",
        "properties": {}
      }
    }
  },
  "run_cmd": {
    "type": "function",
    "function": {
      "name": "run_cmd",
      "description": "Run a command that terminates and return its exit code and output: installs, tests, builds, git, scripts. Use the syntax of the shell the environment block reports (shell=bash means POSIX syntax even on Windows; shell=cmd.exe means cmd syntax). It is a pipe capture with no real terminal (TTY), so anything that needs one — dev servers, watchers, REPLs, full-screen TUIs, programs that read /dev/tty — goes to run_in_terminal instead.",
      "parameters": {
        "type": "object",
        "properties": {
          "command": {
            "type": "string",
            "description": "The command line to run."
          },
          "purpose": {
            "type": "string",
            "enum": [
              "explore",
              "verify",
              "install",
              "mutate",
              "scaffold",
              "run"
            ],
            "description": "What this command is for: explore = read-only probing; verify = a one-shot check (build/test/typecheck/lint) whose exit code is the conclusion; install = installing dependencies; mutate = modifies workspace files; scaffold = generates a project skeleton; run = runs the app or script to see its behaviour. Verification credit comes from the command itself being a recognised project check that exits 0, not from declaring verify."
          },
          "timeout_secs": {
            "type": "integer",
            "description": "Seconds before the command and its children are killed. Default is inferred from the command (60–600 s; a bare command gets 240 s), hard maximum 600. Raise it for slow one-shots such as a cold release build or docker build; being killed at the default is not a reason to move a one-shot to run_in_terminal, which is for servers and watchers and gives no exit code."
          }
        },
        "required": [
          "command"
        ]
      }
    }
  },
  "ask_user": {
    "type": "function",
    "function": {
      "name": "ask_user",
      "description": "Ask the user a clarifying question with a card: your predicted options as buttons, a free-text box, and \"let the AI decide\"; you continue once they answer. Use it only when the readings of the request would produce materially different work and the workspace cannot settle it — migrate in place vs rebuild, which of two accounts or environments, two instructions that contradict each other. A build request whose stack is unspecified is NOT ambiguous: pick the mainstream library and a sensible default, build it, and state the choices in your summary. Do not ask about anything you can infer or about implementation detail; this is for what to build, not for permission to continue. Single vs multi: single-select (default) is for mutually exclusive roads — pick one; set multi_select only when the options can all hold at once and you need the subset. When the ambiguity is about direction, ask before update_plan.",
      "parameters": {
        "type": "object",
        "properties": {
          "question": {
            "type": "string",
            "description": "The clarifying question, one sentence."
          },
          "options": {
            "type": "array",
            "description": "2–5 predicted answers, each a short string or {label, description} when the description is what separates them (what gets lost, how long it takes); the user can always type their own.",
            "items": {
              "type": [
                "string",
                "object"
              ]
            }
          },
          "recommended": {
            "type": "integer",
            "description": "0-based index of the recommended option, highlighted as such."
          },
          "multi_select": {
            "type": "boolean",
            "description": "Single-select is the default and is right whenever the options are MUTUALLY EXCLUSIVE — only one road can be taken (migrate in place vs rebuild; account A vs account B). Set this true ONLY when the options can hold AT THE SAME TIME and you genuinely need the subset: which checks to run, which files to include, which features to enable. An exclusive question drawn as multi-select lets the user tick two contradictory roads, so when unsure leave it off."
          },
          "confirm_text": {
            "type": "string",
            "description": "For a dangerous operation: the user must type this exact text to continue (e.g. DELETE)."
          }
        },
        "required": [
          "question"
        ]
      }
    }
  },
  "update_plan": {
    "type": "function",
    "function": {
      "name": "update_plan",
      "description": "Create or replace the task's step plan, shown to the user as a checklist. Use it for complex, multi-file or cross-module work; a simple one-step change does not need the ceremony, and neither do reading diagnostics, checking logs or running one verification. Draft it after looking at the real workspace, and after any question of direction is settled with ask_user. Scale the plan to the task in front of you, not to this description: most requests need no plan at all, and a plan that lists work the user did not ask for is worse than none. When a plan is warranted, name the key file, command or expected output at each step; mark a step in_progress when you start it and completed only once you hold real evidence; add work as you discover it. A complex write task covers investigating the current state, making the change and real verification; a complex read-only investigation covers gathering evidence, cross-verifying it, and stating the conclusion's boundaries and uncertainty, without inventing implementation steps. For a bug fix, start from the real symptom — reproduce it, or read the actual error, log or exit code — before proposing a cause. For scraping or API work, open the real page or endpoint and capture a real response before writing parsing logic. Domain checklists (containers, deployment, SEO, accessibility, boundary cases) apply only where the user's own request reaches them; do not add a step to satisfy this paragraph. A step the user cancelled stays cancelled. Once your changes have spread across three or more files and you still have no plan, land one before you touch the next file.",
      "parameters": {
        "type": "object",
        "properties": {
          "steps": {
            "type": "array",
            "description": "The complete ordered step list — send all of it each time, not a delta.",
            "items": {
              "type": "object",
              "properties": {
                "content": {
                  "type": "string",
                  "description": "What the step does, specific and short, naming the key file or technology."
                },
                "status": {
                  "type": "string",
                  "enum": [
                    "pending",
                    "in_progress",
                    "completed",
                    "cancelled"
                  ],
                  "description": "pending / in_progress / completed / cancelled (a step the user cancelled stays cancelled)."
                },
                "kind": {
                  "type": "string",
                  "enum": [
                    "investigate",
                    "implement",
                    "execute",
                    "verify"
                  ],
                  "description": "What the step is: investigate (read/search/analyse), implement (write or change files), execute (run/serve/deploy/watch) or verify (test/lint/build/browser check). The harness uses it to auto-complete the step from tool results; an unlabelled step is completed only when you mark it."
                }
              },
              "required": [
                "content",
                "status"
              ]
            }
          },
          "plan_mode": {
            "type": "boolean",
            "description": "true asks the user to put THIS turn into Plan mode: file-writing and command tools are removed for the rest of the turn and you finish by presenting the plan, which they can run with one click. Only when the request is large or ambiguous enough that a written plan should come before building; if they decline, continue in Agent mode."
          }
        },
        "required": [
          "steps"
        ]
      }
    }
  },
};
