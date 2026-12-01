# Source control
Use the Git view on the left to see changes, stage and commit, switch branches, pull and push, and stash; read the repository's history and one file's timeline; use the branch in the Agents layout's top bar and its Git pane; see how the assistant uses Git and asks before pushing; and control the credit it adds to its commits and pull requests.

On this page - Open the Git view
- See what changed
- Stage and commit
- Switch branches
- Pull and push
- Stash
- History, timeline and blame
- Git in the Agents layout
- How the assistant uses Git
- Commit attribution
The **Git** tab in the sidebar is the project's source control: which files changed, what changed in each, committing, switching branches, pulling and pushing. It uses the Git installed on your computer, so Git has to be there first (on Windows, install Git for Windows).

## #Open the Git view

Click the **Git** tab at the top of the sidebar, or choose **View → Source Control** (⌃Ctrl⇧ShiftG).

The top row, from left to right: the current-branch button (it shows the branch name; click to switch), then four icon buttons — **Pull**, **Push**, **Stash** and **Refresh**.

- If the open folder isn't itself a Git repository but has repositories one level down (several projects kept in one folder, say), the Git view finds them and works on one, with a repository button at the top showing its name. With several, click it to switch; it starts with the one you picked last, then the one holding the file you're editing, then the first by name. It only looks one level down.

- If the open folder isn't a Git repository and has none one level down, the commit box, the branch button and Pull / Push / Stash are hidden, and the list shows a single Initialize Repository button, which runs git init in the project root. With New look turned off, the line This folder is not a Git repository. also appears above the button.

- With several folders in the workspace, the view shows the repository of the active folder — see Projects and workspaces.

## #See what changed

Changes are listed in two groups: **Staged Changes (N)** and **Changes (N)**. Each row shows the file name · its folder, with a letter at the far right:

LetterMeaningMModifiedAAdded to GitDDeletedRRenamedUA new file Git isn't tracking yet
Rest the pointer on a row to see the full status (such as Modified or Untracked) and the file's path.

**Click a row to see what changed in that file**: a comparison opens in the editor area, titled with the file's path and "HEAD ↔ Working Tree". The left side is the file as of the last commit (read-only), the right side is the file now; you can edit the right side directly, and it saves automatically. Click the × at the top right to close the comparison.

Also, when a file is open in the editor, coloured bars next to the line numbers mark what has changed since the last commit.

## #Stage and commit

- Click the + on the right of a row to stage it, or the − on a staged row to unstage it; the buttons on each group's header are Stage all and Unstage all.

- Write a message in the box ("Message (commit staged changes)") and click Commit. On success you see Committed and the commit hash.

- If nothing is staged when you click Commit, all changes are staged and committed together. To commit only some files, stage those first.

- With no message, you're told Enter a commit message first.

## #Switch branches

Click the branch button at the top to list all local branches, with a ✓ next to the current one. Click another branch to switch: open files without unsaved changes switch to that branch's content, and files that don't exist on the new branch are closed.

To create a branch, the dependable way is to run `git checkout -b new-branch-name` in the terminal, or ask the assistant to do it.

## #Pull and push

- Pull fetches changes from the remote and merges them (not rebases) into the current branch. When it's done you see Git's last line of output, such as "Already up to date."

- Push pushes the current branch. If the branch has no upstream yet, it pushes to origin (or to the only remote, when there's no origin but exactly one remote) and sets that as the default from then on. It can't push when you're on a detached HEAD (not on any branch).

Both buttons call the git on your computer, so they sign in to the remote the way your Git is already set up (an SSH key or saved credentials). When something fails, Git's own error message is shown.

## #Stash

The **Stash** button puts all current changes aside and leaves a clean working tree. Once something is stashed, a **Stashes (N)** section appears below the list, with three buttons on each entry: **Apply** (bring it back and keep the stash), **Pop** (bring it back and remove it from the list) and **Drop**. The command palette also has **Pop Latest Stash**.

## #History, timeline and blame

- History: the repository's last 60 commits across all branches, drawn with a branch graph; each row shows the hash, branch and tag names, the message, the author and the date. It starts collapsed — click the arrow next to History to open it.

- Timeline: the commits that touched the file open in the editor (up to 40, following renames). Click one to see, in the comparison view, what that commit changed in the file. With no file open it says Open a file to see its history; for a file that has never been committed, No commits yet.

- Git Blame: run Toggle Git Blame from the command palette and the end of the cursor's line shows who last changed it, when, and the commit; the status bar shows Blame: On (click it to turn it off). Files with unsaved changes don't show blame.

## #Git in the Agents layout

The Agents layout has no Git view on the left. When the open folder is a Git repository, a branch button sits next to the session name in the top bar: it shows the current branch, followed by a little status — an open PR's number with a dot for its checks; or how many lines are uncommitted (or "N changed"); or how many commits are waiting to be pushed (↑N). It isn't shown on the chat side or when no folder is open.

Click it and the right-hand panel turns into the Git pane (close it and your files and terminal are still there):

- Branch: the current branch → its base branch, with Copy branch name next to it. Below that, a status line such as "N commits to push", "Up to date with the remote", "Not on the remote yet" or "Uncommitted changes".

- Push: appears when there are commits to push, and pushes straight away with the Git on your computer. You clicked it yourself, so it doesn't go through the asking described below. When it can't push it says why — "This repository has no remote to push to.", "Nothing to push yet. Ask it to commit the changes first."

- Open PR ▾: appears once the branch is on the remote, differs from its base and has no PR yet. Clicking it hands the job to the assistant, which writes the title and description from the branch's commits; since you asked, it doesn't ask you a second time. The ▾ also has Open draft PR and Open it on the web. While a push in the conversation is waiting for you, there's no button here, just "A push in the conversation is waiting for you · Go to it".

- Pull request: the same as the PR card in the conversation, with Failed checks below, each with a Log link.

- Commits to push · N and Changes · N files: click a file to see what changed in it. With neither, it says "No uncommitted changes, nothing to push."

- At the bottom, When to ask you: this session's own Git level (see the next section), plus whatever you chose to Always allow, each with an × to undo it.

PRs and checks need the GitHub command-line tool `gh`, installed and signed in. Without it the pane says "GitHub CLI (gh) isn't installed, so PRs and checks can't be shown here."; signed out, "gh isn't signed in. Run gh auth login in a terminal to see PRs and checks."

## #How the assistant uses Git

The assistant has its own Git tool and doesn't go through this view. It can read status, diffs, history, blame and the contents of a commit; it can also commit, list, switch and create branches, push, pull, clone, stash, pop a stash, list stashes and look at merge conflicts. For other git operations it uses the command line.

- When it commits, it names the files to commit and stages only those, rather than sweeping up every change in the folder — so a half-finished file from another session working in the same folder doesn't end up in its commit. It stages everything first only when you say to commit all of it.

- In Plan and Ask modes, everything that changes the repository (commit, push, pull, stash, switching or creating a branch, clone) is blocked; read-only looks still work. See Agent modes.

- Whether it asks before pushing: the level is under Settings → Agent → While it works → Git: Ask every step, Ask before pushing or Don't ask (the default; 0.14.26 to 0.14.30 defaulted to Ask before pushing); one session can set its own at the bottom of the Git pane; with Approve before changes on, every step asks. With Ask before pushing, it commits, creates branches and pulls on this computer without asking, but before it pushes, opens or merges a PR, or replies on GitHub as you, it asks with a card in the conversation, such as "Push 3 commits to origin/fix-login?", with Push, Always allow ▾ and Deny; force-pushes, reset --hard and the like ask every time. Every button on the card, the line after a push and the PR card are in Approvals.

- If the GitHub command-line tool gh is installed and signed in on your computer, it can also open pull requests, turn on auto-merge for a PR (GitHub merges it once the required checks pass), check PRs and their CI checks, read GitHub Actions logs, and read and reply to review comments on a PR.

- It can also work in a separate Git worktree: another checkout on a new branch under the project's .mrdayone/worktrees/, so its edits stay off the copy you're working in. It moves in before editing when you ask it to, or when you've right-clicked the conversation tab and chosen Edit code in its own worktree. This helps when several sessions work at once — see Multiple sessions.

- There's no "clone repository" button in this view. To clone, run git clone in the terminal, or just ask the assistant. In v0.14.9 and earlier on Windows, having the assistant clone always failed — clone in the terminal instead.

For the assistant to reference your GitHub / GitLab repositories with `@`, connect those accounts in the web dashboard first — see [Integrations](/en/docs/integrations).

## #Commit attribution

When the assistant commits or opens a pull request for you, it credits Mr. Day One by default:

- Commit messages it writes end with a blank line and Co-authored-by: Mr. Day One <noreply@mrday.one>. GitHub then shows Mr. Day One as a co-author of the commit.

- Pull request descriptions it writes end with the line Generated with [Mr. Day One](https://mrday.one).

The switch is **Settings → Agent → While it works → Commit attribution**, on by default. Turn it off and neither line is added, and it won't credit any other tool or model instead; co-authors you name yourself are still added when you ask. **Commits you write yourself in the Git panel are never changed** — that path doesn't go through the assistant.

Worth knowing:

- This is an instruction to the assistant, not something that rewrites commits afterwards: the lines appear in the commits and pull requests it writes following that instruction. If you tell it otherwise in the conversation (leave them out this time, say), your instruction wins.

- It applies to commits and pull requests made in the main conversation in Agent mode. Sub-agents the assistant sends off to do work don't receive the instruction, so their commits may or may not carry the line.

[Integrations Connect GitHub and GitLab in the web dashboard](/en/docs/integrations)[Terminal Run git and other commands in the project](/en/docs/terminal)[Approvals The card before a push, the Git level and the PR card](/en/docs/approvals)[Agent modes Why Plan mode can't commit](/en/docs/agent-modes)
