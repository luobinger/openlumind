# Personal Assistant (retired)
Personal Assistant is gone in the new version — where the things on its page went, how what it remembered about you was carried over if you had it on, and what handles long-running work now.

On this page - Where the things on its page went
- If you had it turned on
- Related
Earlier versions had a Settings → Personal Assistant page: turned on, it had its own conversation and a few files, came up with suggestions, moved long-running goals forward, and worked out what it knew about you every night. The new version removes it: its own page, its buttons in the left column and title bar, its name, avatar and personality, daily suggestions, long-running goals and the nightly pass are all gone. Memory stays, and **Remember after each conversation** is still on by default.

## #Where the things on its page went

On the Personal Assistant pageNowMemories about youKept and used in every conversation; no longer listed in SettingsRemember after each conversationSettings → **Personalization**, at the top of **Memory**; on by defaultYour rules (Hard rules, Usual habits)Settings → **Personalization** → **Your rules**What it can do with your connectionsSettings → **Agent** → **What it can do with your connections**Keeping an eye on (daily reminder card, work left halfway, scheduled tasks)Settings → **Agent** → **Keeping an eye on**Long-running goalsAutonomous mode (the computer icon to the right of the session name, switched to **Autonomous**)

## #If you had it turned on

The first time you open the new version, it carries over what existed only in its own files, once, and then shows a notice:

- lines you wrote yourself in its Memory.md, and lines you edited, become memories about you, one each;

- what it worked out about who you are, how you want things done, and what you mean by certain words is carried over too; a "how you want things done" item that came from a single project keeps a note of that project, so other projects don't treat it as a rule you want everywhere;

- what it worked out about what you've been working on lately is not carried over: only the nightly pass kept it current, and without it that would only go stale;

- lines you added to or changed in its Soul.md (its personality) are appended to Usual habits; the default lines are not.

Everything carried over is in `~/.mrdayone/memory/` and used in every conversation; to drop one, tell it "forget …" in a conversation, or edit that folder as described in [Memory](/en/docs/memory). Its folder (`~/.mrdayone/assistant/`) stays on your computer untouched. Your conversations with it stay in the left column under a folder called `assistant`; right-click it and choose **Remove from sidebar** if you don't want to see it.

## #Related

- Memory how About you, This project and Your rules are used

- Settings the Personalization and Agent pages
