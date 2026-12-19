import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  buildChatContentParts,
  compressImageDataUrl,
  estimateDataUrlBytes,
  extractFileName,
  extractPlainTextFromContent,
  formatAttachmentSize,
  inferMimeType,
  isImageMimeOrName,
  isTextLikeAttachment,
  loadAttachmentFromPath,
  loadAttachmentsFromPaths,
  validateAttachmentBatch,
} = await import("../src-next/features/chat/ui/attachments.ts");

describe("chat attachments pipeline", () => {
  test("1. infers mime types, file kinds, and formats human-readable sizes", () => {
    assert.equal(inferMimeType("/tmp/shot.PNG"), "image/png");
    assert.equal(inferMimeType("notes.md"), "text/markdown");
    assert.equal(inferMimeType("data.unknown", "text/plain"), "text/plain");
    assert.equal(isImageMimeOrName("image/jpeg", "photo"), true);
    assert.equal(isImageMimeOrName("application/octet-stream", "diagram.webp"), true);
    assert.equal(isImageMimeOrName("text/plain", "readme.md"), false);
    assert.equal(isTextLikeAttachment("application/json", "config.json"), true);
    assert.equal(isTextLikeAttachment("application/octet-stream", "main.rs"), true);
    assert.equal(extractFileName("C:\\Users\\a\\pic.png"), "pic.png");
    assert.equal(formatAttachmentSize(512), "512 B");
    assert.equal(formatAttachmentSize(2048), "2.0 KB");
    assert.equal(formatAttachmentSize(1_500_000), "1.4 MB");
  });

  test("2. estimates data URL byte length accurately and validates batch count/size limits", () => {
    const raw = Buffer.from("hello-openlumind-image-bytes").toString("base64");
    const dataUrl = `data:image/png;base64,${raw}`;
    assert.equal(estimateDataUrlBytes(dataUrl), Buffer.from("hello-openlumind-image-bytes").length);

    const tooMany = Array.from({ length: MAX_ATTACHMENT_COUNT + 1 }, (_, i) => ({
      id: `a${i}`,
      kind: "file",
      name: `f${i}.txt`,
      mimeType: "text/plain",
      sizeBytes: 10,
      textContent: "hi",
    }));
    const countRes = validateAttachmentBatch([], tooMany);
    assert.equal(countRes.ok, false);

    const oversized = [
      {
        id: "big",
        kind: "image",
        name: "huge.png",
        mimeType: "image/png",
        sizeBytes: MAX_TOTAL_ATTACHMENTS_BYTES + 100,
        dataUrl: `data:image/png;base64,${Buffer.alloc(MAX_TOTAL_ATTACHMENTS_BYTES + 100, 1).toString("base64")}`,
      },
    ];
    const sizeRes = validateAttachmentBatch([], oversized);
    assert.equal(sizeRes.ok, false);
    assert.match(sizeRes.reason, /快照安全上限/);
  });

  test("3. loadAttachmentFromPath routes images to readFileDataUrl and text files to readTextFile", async () => {
    const calls = [];
    const pngBase64 = Buffer.from("fake-png-bytes").toString("base64");
    const port = {
      async readFileDataUrl(path) {
        calls.push(["dataUrl", path]);
        return `data:image/png;base64,${pngBase64}`;
      },
      async readTextFile(path) {
        calls.push(["text", path]);
        return "export const answer = 42;";
      },
    };

    const [imgAtt, txtAtt] = await loadAttachmentsFromPaths(
      ["/workspace/ui.png", "/workspace/index.ts"],
      port,
    );

    assert.deepEqual(calls, [
      ["dataUrl", "/workspace/ui.png"],
      ["text", "/workspace/index.ts"],
    ]);
    assert.equal(imgAtt.kind, "image");
    assert.equal(imgAtt.name, "ui.png");
    assert.equal(imgAtt.dataUrl, `data:image/png;base64,${pngBase64}`);
    assert.equal(imgAtt.path, "/workspace/ui.png");

    assert.equal(txtAtt.kind, "file");
    assert.equal(txtAtt.name, "index.ts");
    assert.equal(txtAtt.textContent, "export const answer = 42;");

    await assert.rejects(() => loadAttachmentFromPath("   ", port), /为空/);
  });

  test("4. compressImageDataUrl skips small/svg images and falls back safely without DOM", async () => {
    const small = `data:image/png;base64,${Buffer.from("tiny").toString("base64")}`;
    const smallRes = await compressImageDataUrl(small, { maxBytes: 1024 });
    assert.equal(smallRes.compressed, false);
    assert.equal(smallRes.dataUrl, small);

    const svg = "data:image/svg+xml;base64," + Buffer.from("<svg/>".repeat(200)).toString("base64");
    const svgRes = await compressImageDataUrl(svg, { maxBytes: 10 });
    assert.equal(svgRes.compressed, false);
  });

  test("5. buildChatContentParts outputs plain string without images and multimodal array with images", () => {
    assert.equal(buildChatContentParts("你好  ", []), "你好");

    const fileOnly = buildChatContentParts("请审查", [
      {
        id: "f1",
        kind: "file",
        name: "app.ts",
        mimeType: "text/typescript",
        sizeBytes: 20,
        textContent: "const x = 1;",
      },
    ]);
    assert.equal(typeof fileOnly, "string");
    assert.match(fileOnly, /\[附件: app\.ts\]/);
    assert.match(fileOnly, /const x = 1;/);

    const imgUrl = "data:image/jpeg;base64,/9j/4AAQ";
    const multimodal = buildChatContentParts("看看这张图", [
      {
        id: "i1",
        kind: "image",
        name: "screen.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 120,
        dataUrl: imgUrl,
      },
      {
        id: "f2",
        kind: "file",
        name: "log.txt",
        mimeType: "text/plain",
        sizeBytes: 8,
        textContent: "ERR 500",
      },
    ]);
    assert.ok(Array.isArray(multimodal));
    assert.equal(multimodal.length, 2);
    assert.equal(multimodal[0].type, "text");
    assert.match(multimodal[0].text, /看看这张图/);
    assert.match(multimodal[0].text, /ERR 500/);
    assert.deepEqual(multimodal[1], {
      type: "image_url",
      image_url: { url: imgUrl },
    });
    assert.match(extractPlainTextFromContent(multimodal), /看看这张图/);
  });
});
