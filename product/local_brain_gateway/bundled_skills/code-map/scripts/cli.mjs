#!/usr/bin/env node
import { handleEvent } from './engine.mjs';

export async function main() {
  try {
    let contents = '';
    for await (const chunk of process.stdin) {
      contents += chunk;
      if (Buffer.byteLength(contents) > 262144) throw new Error('code-map request exceeds 256 KiB');
    }
    const input = JSON.parse(contents);
    if (process.argv.includes('--check')) input.event = 'Check';
    const result = await handleEvent(input);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (!result.ok) process.exitCode = 2;
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, context: '', diagnostics: [{ code: 'code_map_error', message: error.message }], missing: [] }) + '\n');
    process.exitCode = 1;
  }
}

await main();
