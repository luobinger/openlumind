# Editing code
Tabs, saving and Auto Save, undo and redo, find and replace, rewriting a selection with AI via ⌘K, AI completions and snippets, formatting, and which files the editor can open.

On this page - Tabs
- Saving and Auto Save
- Undo and redo
- Find and replace
- Rewrite code with AI: ⌘K
- Completions as you type
- Formatting
- Bookmarks
- Which files it can open
- Adjusting the editor
This page covers the everyday work of writing code: tabs, saving, find and replace, and asking the AI to rewrite a piece of code right in the editor, without opening a conversation.

## #Tabs

Click a file in the tree and it opens as a tab in the middle. A dot on a tab means unsaved changes; click the × (or press ⌘CtrlW) to close it; drag a tab to reorder; when there are many tabs, the mouse wheel scrolls the tab strip sideways.

Right-click a tab:

ItemWhat it doesClose / Close Others / Close to the Right / Close AllClose one or a batchPin Tab / Unpin TabPinned tabs are left alone by these Close commands; unpin one to close itReveal in ExplorerShows the file in Finder (File Explorer on Windows)Copy Path / Copy Relative PathThe full path, or the path relative to the project root
Closing a tab with unsaved changes saves it first. If saving fails, the tab stays open and a backup of its content is kept.

An interface you had the AI assemble into an editor tab (see [Settings](/en/docs/settings)) sits in the same row, and can be dragged, pinned and closed like a file tab. There's no file behind it, so its right-click menu only has **Close**, **Close Others** and **Pin Tab**, plus a last item, **Manage in Plugins**, which opens the plugin it belongs to in Settings.

**Two places side by side**: press ⌘Ctrl\ to open the current file a second time on the right (both sides are the same document); drag the divider to resize; press it again to close.

**Markdown preview**: with a `.md` file open, press ⌘. on macOS or Ctrl+Shift+V on Windows. The preview slides over from the right; drag its left edge to resize it, all the way to the left to cover the code completely. The × at its top right closes it (so does the shortcut again), and the width you dragged is remembered. A `.md` file the AI sends you opens straight away as a laid-out page.

## #Saving and Auto Save

- Save by hand with ⌘CtrlS; you'll see Saved and the file name.

- Auto Save is on by default: a file is saved about 0.8 seconds after you stop typing. Toggle it with Auto save under Settings → Editor → Automatic. If an automatic save fails you're told, and your changes stay in the editor.

- ~/.mrdayone/settings.json and the files in ~/.mrdayone/agents/ can be edited and saved in the editor too (from 0.14.27); settings.json isn't saved if it isn't valid JSON, and you're told what's wrong.

- When a file changes outside the editor (the terminal, git and the assistant all change files): tabs without unsaved changes switch to the new content on disk automatically. If you have changes too, saving shows a dialog titled "file changed on disk"; choose 覆盖磁盘 ("overwrite disk") to keep your version, or Cancel to hold on to your edits for now. If the file was deleted, the dialog says "file was deleted" and the button is 重新创建 ("re-create").

## #Undo and redo

⌘CtrlZ undoes, ⇧Shift⌘CtrlZ redoes; both are also in the **Edit** menu.

## #Find and replace

- Find in the current file: ⌘CtrlF (Edit → Find…).

- Replace: Edit → Replace… — ⌥⌘F on macOS, Ctrl+H on Windows.

- To search and replace across the whole project, see Search and navigation.

## #Rewrite code with AI: ⌘K

You can have the AI rewrite the code you've selected without opening a conversation.

- Select the codeWith nothing selected, it works on the line the cursor is on.
- Press ⌘CtrlKA small input box appears below the selection: "Describe the edit…  (Enter to run · Esc to cancel)". You can also right-click in the editor: the first item is AI: Edit (⌘K) (Ctrl+K on Windows).
- Say what to change and press ↩EnterThe box shows "Thinking…". Press Esc to cancel.
- Keep it or undo itThe new code replaces the old in place, the changed lines are shaded, and a small bar appears above them: ✓ Keep (⌘Ctrl↩Enter) keeps it, ✗ Undo (Esc) puts the original back.
It uses the model currently selected in the assistant and counts as usage; with one of the platform's models selected, you need to be signed in with credit available. With no file open, ⌘CtrlK asks you to open one first.

There's a similar entry point too: select code and press ⌘Ctrl↩Enter to open the **Inline Assistant** box; type what you want, press Enter, and it offers **Accept** and **Reject** once the change is in.

## #Completions as you type

- Language completions: JavaScript, TypeScript, JSON, CSS and HTML are handled by the editor's built-in language service; other languages need their language server installed — see Search and navigation. Files with no language service still get completions from words already in the file. ⌃CtrlSpace opens the list by hand.

- AI completions: pause while typing and a grey suggestion appears after the cursor; press ⇥Tab to accept it, or keep typing to ignore it. The code around the cursor is sent to your currently selected model. To turn this off, switch off Inline completion in the editor under Settings → Editor → Automatic.

- Built-in snippets: JavaScript, TypeScript, HTML, CSS, Python and Rust have a set of common snippets — type the prefix and pick it from the completion list. For example log in JavaScript gives console.log(), ! in HTML gives a full HTML5 page skeleton, and ifmain in Python gives if __name__ == "__main__":.

## #Formatting

⇧Shift⌥AltF formats the whole file. JavaScript, TypeScript, JSON, CSS and HTML have formatting built in; for other languages it depends on whether their language server supports it. Files are not formatted automatically on save.

## #Bookmarks

Press ⌘Ctrl⌥AltK on a line to add or remove a bookmark, ⌘Ctrl⌥AltN for the next one and ⌘Ctrl⌥AltP for the previous one (within the current file).

## #Which files it can open

- Text files up to 64 MB can be edited (the limit was 5 MB in 0.14.11). Besides UTF-8, UTF-16 with a byte-order mark and legacy encodings that read in and write back byte for byte (such as GBK, common on Chinese Windows) open too, and saving writes them back in the file's own encoding; if something you add can't be represented in that encoding (an emoji in a GBK file, say), that save is refused with the reason. This arrived in 0.14.28; earlier versions read UTF-8 only. The status bar's encoding item always reads "UTF-8", whatever the file's encoding.

- Files over 64 MB, binary files, or files in an encoding it can't recognize open as a read-only hex view; a line at the bottom says whether the preview is complete or cut short.

- Images, videos and PDFs open in their own viewers. CSV / TSV files appear as a table; to edit the text directly, click 以文本打开 ("open as text") above the table.

- Line endings: click "LF" / "CRLF" in the status bar to switch (undoable). Language mode: the status bar shows the current language; click it to choose another — for example, to give a script with no extension shell highlighting.

## #Adjusting the editor

Open Settings (⌘Ctrl,) and pick **Editor** in the left column. The page has four groups, and changes apply immediately:

- Font: font family, font size, line height.

- Display: word wrap, tab size, render whitespace, cursor animation, minimap, sticky scroll, bracket pair colorization.

- Automatic: Auto save, Auto-correct identifier typos, Auto-rename Chinese identifiers with AI, Inline completion in the editor. The middle two are off by default: the first can't tell a misspelled keyword from a short name you meant, and the second calls the model (and bills it) every time.

- Terminal: Scrollback lines, how far back you can scroll in a terminal — 1,000, 5,000, 10,000 (the default), 30,000 or 100,000 lines; a change applies to open terminals right away (before 0.14.27 it was fixed at 3,500 lines).

More in [Settings](/en/docs/settings).

[Search and navigation Quick Open, project search, go to definition](/en/docs/search-navigation)[Settings How the editor looks and behaves](/en/docs/settings)[Shortcuts Every key in one list](/en/docs/shortcuts)[Source control See changes and commit](/en/docs/git)
