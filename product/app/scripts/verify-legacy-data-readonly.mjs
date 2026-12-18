import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { register } from "tsx/esm/api";

register();

const {
  prepareSnapshotForSave,
  slimStreamDraftPayload,
} = await import("../src-next/core/storage/index.ts");

const {
  replayTranscriptToMessages,
} = await import("../src-next/features/chat/engine/index.ts");

const {
  scanCredentialBeforePersist,
} = await import("../src-next/features/context/index.ts");

const {
  normalizeReadingPreferences,
} = await import("../src-next/features/preferences/index.ts");

const MAX_SAMPLES = 5;

function snapshotDirEntries(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  return entries
    .map((entry) => {
      const full = path.join(dirPath, entry.name);
      const stat = fs.lstatSync(full);
      return {
        name: entry.name,
        isFile: entry.isFile(),
        isDirectory: entry.isDirectory(),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function captureDirectoryFingerprint(rootDir) {
  const uiLangPath = path.join(rootDir, "ui-language.json");
  const uiLangStat = fs.existsSync(uiLangPath) ? fs.lstatSync(uiLangPath) : null;
  return {
    chatMirror: snapshotDirEntries(path.join(rootDir, "chat-mirror")),
    sessions: snapshotDirEntries(path.join(rootDir, "sessions")),
    memory: snapshotDirEntries(path.join(rootDir, "memory")),
    uiLanguage: uiLangStat
      ? { size: uiLangStat.size, mtimeMs: uiLangStat.mtimeMs }
      : null,
  };
}

function collectFilesRecursive(dirPath, predicate, limit) {
  const found = [];
  if (!fs.existsSync(dirPath)) {
    return found;
  }
  const stack = [dirPath];
  while (stack.length > 0 && found.length < limit) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (found.length >= limit) break;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && predicate(entry.name)) {
        found.push(full);
      }
    }
  }
  return found;
}

async function main() {
  const openlumindDir = path.join(os.homedir(), ".openlumind");
  if (!fs.existsSync(openlumindDir)) {
    console.log("SKIP: no local ~/.openlumind directory");
    process.exit(0);
  }

  const beforeFingerprint = captureDirectoryFingerprint(openlumindDir);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ol-readonly-check-"));

  let chatMirrorSamples = 0;
  let sessionMetaSamples = 0;
  let memorySamples = 0;
  let replayedMessagesTotal = 0;
  let memoryCredHits = 0;
  let errors = 0;

  try {
    // 1. 抽样复制 chat-mirror/*.json.gz 到临时目录并只读核验
    const mirrorFiles = collectFilesRecursive(
      path.join(openlumindDir, "chat-mirror"),
      (name) => name.endsWith(".json.gz"),
      MAX_SAMPLES,
    );
    const mirrorTmpDir = path.join(tmpRoot, "chat-mirror");
    fs.mkdirSync(mirrorTmpDir, { recursive: true });

    for (let i = 0; i < mirrorFiles.length; i += 1) {
      const dst = path.join(mirrorTmpDir, `sample-${i}.json.gz`);
      fs.copyFileSync(mirrorFiles[i], dst);
      chatMirrorSamples += 1;

      const compressed = fs.readFileSync(dst);
      const rawJson = zlib.gunzipSync(compressed).toString("utf8");
      const parsed = JSON.parse(rawJson);

      let candidateMessages = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.messages)
          ? parsed.messages
          : Array.isArray(parsed?.events)
            ? parsed.events
            : [];

      if (candidateMessages.length === 0 && parsed && typeof parsed === "object") {
        const sessionBuckets = [
          ...(Array.isArray(parsed.sessions) ? parsed.sessions : []),
          ...(Array.isArray(parsed.closedSessions) ? parsed.closedSessions : []),
        ];
        for (const sess of sessionBuckets) {
          const msgs = Array.isArray(sess?.memory?.recent)
            ? sess.memory.recent
            : Array.isArray(sess?.messages)
              ? sess.messages
              : Array.isArray(sess?.history)
                ? sess.history
                : [];
          if (msgs.length > 0) {
            candidateMessages = candidateMessages.concat(msgs);
          }
        }
      }

      if (candidateMessages.length > 0) {
        const replayed = await replayTranscriptToMessages(candidateMessages);
        replayedMessagesTotal += replayed.length;
      }

      const slimmed = slimStreamDraftPayload(
        typeof parsed === "object" && parsed !== null ? parsed : { raw: rawJson },
      );
      assert.equal(typeof slimmed, "string");
      assert.ok(slimmed.length > 0);

      const prepared = prepareSnapshotForSave({
        sessions: [
          {
            id: `readonly-sample-${i}`,
            messages: candidateMessages.slice(0, 20),
          },
        ],
      });
      assert.ok(prepared);
    }

    // 2. 抽样复制 sessions/*.json metadata（若存在）
    const sessionFiles = collectFilesRecursive(
      path.join(openlumindDir, "sessions"),
      (name) => name.endsWith(".json"),
      MAX_SAMPLES,
    );
    const sessionTmpDir = path.join(tmpRoot, "sessions");
    fs.mkdirSync(sessionTmpDir, { recursive: true });

    for (let i = 0; i < sessionFiles.length; i += 1) {
      const dst = path.join(sessionTmpDir, `session-${i}.json`);
      fs.copyFileSync(sessionFiles[i], dst);
      sessionMetaSamples += 1;
      const parsed = JSON.parse(fs.readFileSync(dst, "utf8"));
      assert.equal(typeof parsed, "object");
    }

    // 3. 抽样复制 memory/* 并通过 credentialScanner 只读扫描
    const memoryFiles = collectFilesRecursive(
      path.join(openlumindDir, "memory"),
      (name) => name.endsWith(".md") || name.endsWith(".json") || name.endsWith(".txt"),
      MAX_SAMPLES,
    );
    const memoryTmpDir = path.join(tmpRoot, "memory");
    fs.mkdirSync(memoryTmpDir, { recursive: true });

    for (let i = 0; i < memoryFiles.length; i += 1) {
      const ext = path.extname(memoryFiles[i]) || ".txt";
      const dst = path.join(memoryTmpDir, `mem-${i}${ext}`);
      fs.copyFileSync(memoryFiles[i], dst);
      memorySamples += 1;
      const text = fs.readFileSync(dst, "utf8");
      const scan = scanCredentialBeforePersist(text);
      assert.equal(typeof scan.blocked, "boolean");
      if (scan.blocked) {
        memoryCredHits += 1;
      }
    }

    // 4. 校验 ui-language.json 与 openlumind.reading.v1 迁移归一化
    const uiLangSrc = path.join(openlumindDir, "ui-language.json");
    if (fs.existsSync(uiLangSrc)) {
      const uiLangDst = path.join(tmpRoot, "ui-language.json");
      fs.copyFileSync(uiLangSrc, uiLangDst);
      const parsedLang = JSON.parse(fs.readFileSync(uiLangDst, "utf8"));
      assert.equal(typeof parsedLang, "object");
    }

    const migratedReading = normalizeReadingPreferences({
      font: "sans",
      fontSize: 16,
      width: 720,
      leading: 1.75,
      gap: 14,
      palette: "paper",
      code: "github",
    });
    assert.ok(migratedReading.font);
    assert.ok(Number.isFinite(migratedReading.size));
    const defaultReading = normalizeReadingPreferences(null);
    assert.ok(defaultReading.font);
  } catch (err) {
    errors += 1;
    console.error("Read-only verification failed:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const afterFingerprint = captureDirectoryFingerprint(openlumindDir);
  assert.deepEqual(
    afterFingerprint,
    beforeFingerprint,
    "~/.openlumind/ must remain 100% untouched (0 bytes / 0 mtime changes)",
  );

  const summary = {
    samples_checked: chatMirrorSamples + sessionMetaSamples + memorySamples,
    chat_mirror_samples: chatMirrorSamples,
    session_meta_samples: sessionMetaSamples,
    memory_samples: memorySamples,
    replayed_messages_total: replayedMessagesTotal,
    memory_scan_alerts: memoryCredHits,
    errors,
    original_dir_untouched: true,
  };
  console.log(JSON.stringify(summary));
}

await main();
