---
name: explain-usage
description: "Explain where this session's context went: what's taking the space (conversation, tool results, files read, system prompt, skills), with one simple chart and plain-language advice on what to do next — start fresh, hand off, or read less. Use when the user asks where their tokens went, why a session got slow or expensive, or for a usage breakdown."
---

# Explain usage

1. **Get the numbers**: sessions (action usage) for this session — tokens used, window size, and the largest categories.
2. **Find what dominates** in the conversation itself: big tool results (whole files read, long command output, screenshots), the same file read several times, long pasted text.
3. **Draw one chart** with visualize: a horizontal bar per category, largest first, at most six bars, each labeled with its token count.
4. **Explain in plain language**, three to five sentences: what's largest and why, then one or two concrete next steps — for example start a new session with a short brief, hand the task off, or read files by line range instead of whole.

Report only what the numbers show. Don't guess at prices or bills.
