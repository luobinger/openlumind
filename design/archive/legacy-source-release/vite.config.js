import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// 候选发布入口从源码构建，不能把输出写进正在使用的正式 dist。
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  publicDir: false,
  build: { outDir: '../dist-release-source', emptyOutDir: true },
});
