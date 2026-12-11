#!/usr/bin/env node
// Render a score (JSON) or a MIDI file to a WAV with real instrument samples: the GeneralUser GS sound bank
// (259 General MIDI instruments + 11 drum kits) played by spessasynth_core, a SoundFont synthesizer in plain JS.
//
//   node render.mjs score.json out.wav            a score you wrote (format below / in SKILL.md)
//   node render.mjs song.mid out.wav              any standard MIDI file
//   node render.mjs --list [filter]               instruments in the sound bank: bank, program, name
//
// Options: --sf2 <file> another sound bank (.sf2 / .sf3 / .dls) · --rate 48000 · --tail 2.5 (seconds of release / reverb
// after the last note) · --peak -1 (normalize the loudest sample to this dBFS; --no-normalize keeps the synth's own level,
// for stems that are mixed later) · --stems <dir> (also write one WAV per track, same length and gain as the mix).
//
// Why this exists (10-22): music written as code came out as bare sine waves (Python math.sin, 22 kHz, no envelope shaping,
// no room) — it reads as a ringtone, not as a score. The same notes through a sampled piano, strings and a real drum kit
// sound like an arrangement. Prints one `RENDER {json}` line at the end: duration, peak / RMS, gain applied, tracks.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve, extname, basename } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v ?? ""; };
const has = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const die = (msg) => { console.error(`render.mjs: ${msg}`); process.exit(1); };

const sf2Arg = flag("--sf2");
const rate = Number(flag("--rate") ?? 48000);
const tail = Number(flag("--tail") ?? 2.5);
const peakDb = Number(flag("--peak") ?? -1);
const stemsDir = flag("--stems");
const noNormalize = has("--no-normalize");
const listMode = has("--list");
if (!(rate >= 8000 && rate <= 192000)) die(`--rate ${rate} is not a sample rate`);

// The IDE installs spessasynth_core and generaluser into its own folder (~/.openlumind/skill-runtime/node/node_modules) when this
// skill is read; NODE_PATH entries are looked at first, so a project's own copy also works.
const roots = [...String(process.env.NODE_PATH || "").split(process.platform === "win32" ? ";" : ":").filter(Boolean),
  join(homedir(), ".openlumind", "skill-runtime", "node", "node_modules")];
function locate(spec) {
  for (const root of roots) {
    try { return createRequire(join(root, "noop.js")).resolve(spec); } catch {}
  }
  return "";
}
const corePath = locate("spessasynth_core");
if (!corePath) die(`spessasynth_core is not installed (looked in ${roots.join(", ")}). The IDE installs it when the audio skill is read.`);
const S = await import(pathToFileURL(corePath).href);

const bankPath = sf2Arg ? resolve(sf2Arg) : locate("generaluser/GeneralUser.sf2");
if (!bankPath || !existsSync(bankPath)) die(sf2Arg ? `sound bank not found: ${sf2Arg}` : "GeneralUser GS (npm package generaluser) is not installed; pass --sf2 <file> or re-read the audio skill.");
const bankBytes = readFileSync(bankPath);
const soundBank = S.SoundBankLoader.fromArrayBuffer(bankBytes.buffer.slice(bankBytes.byteOffset, bankBytes.byteOffset + bankBytes.byteLength));

if (listMode) {
  const needle = String(args[0] || "").toLowerCase();
  const rows = soundBank.presets
    .map((p) => ({ bank: p.isGMGSDrum ? 128 : p.bankMSB, program: p.program, name: String(p.name || "").trim() }))
    .filter((r) => !needle || r.name.toLowerCase().includes(needle))
    .sort((a, b) => a.bank - b.bank || a.program - b.program);
  for (const r of rows) console.log(`${r.bank === 128 ? "drums" : `bank ${r.bank}`}\t${r.program}\t${r.name}`);
  console.log(`${rows.length} presets in ${basename(bankPath)}${needle ? ` matching "${needle}"` : ""}. Bank 0 is General MIDI; the "drums" rows are drum kits, picked with "drums": true and "program".`);
  process.exit(0);
}

const [input, output] = args;
if (!input || !output) die("usage: node render.mjs <score.json | song.mid> <out.wav> [--sf2 file] [--rate 48000] [--tail 2.5] [--peak -1 | --no-normalize] [--stems dir]");

// ---------- score → timed events ----------
const NOTE_BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** "C4" = 60, "F#3", "Bb2", "c#5"; a number passes through. */
function pitchOf(p) {
  if (typeof p === "number" && Number.isFinite(p)) return Math.round(p);
  const m = /^\s*([A-Ga-g])([#b♯♭]*)(-?\d+)\s*$/.exec(String(p));
  if (!m) throw new Error(`not a pitch: ${JSON.stringify(p)} (use a MIDI number or a name like C4, F#3, Bb2)`);
  let n = NOTE_BASE[m[1].toLowerCase()] + (Number(m[3]) + 1) * 12;
  for (const ch of m[2]) n += ch === "#" || ch === "♯" ? 1 : -1;
  return n;
}

/** Beat → seconds through a tempo map [[beat, bpm], ...] (sorted, first at beat 0). */
function beatClock(tempos) {
  const map = tempos.map(([b, bpm]) => [Number(b), Number(bpm)]).sort((x, y) => x[0] - y[0]);
  if (!map.length || map[0][0] > 0) map.unshift([0, map[0]?.[1] ?? 120]);
  for (const [, bpm] of map) if (!(bpm > 0 && bpm < 1000)) throw new Error(`bad tempo ${bpm}`);
  return (beat) => {
    let t = 0;
    for (let i = 0; i < map.length; i++) {
      const [b0, bpm] = map[i];
      const b1 = i + 1 < map.length ? Math.min(map[i + 1][0], beat) : beat;
      if (b1 <= b0) break;
      t += (b1 - b0) * 60 / bpm;
    }
    return t;
  };
}

/** Small deterministic PRNG so "humanize" gives the same file every time. */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

function scoreEvents(score) {
  const seconds = score.unit === "seconds";
  const at = seconds ? (x) => Number(x) : beatClock(score.tempos || [[0, score.bpm ?? 120]]);
  const tracks = Array.isArray(score.tracks) ? score.tracks : [];
  if (!tracks.length) throw new Error("the score has no tracks");
  const events = [];
  const summary = [];
  let nextChannel = 0;
  const human = score.humanize || {};
  const rand = rng(Number(human.seed ?? 7));
  tracks.forEach((track, ti) => {
    const drums = !!track.drums;
    let channel = track.channel;
    if (channel == null) {
      if (drums) channel = 9;
      else { if (nextChannel === 9) nextChannel++; channel = nextChannel++; }
    }
    if (!(channel >= 0 && channel < 16)) throw new Error(`track ${ti} (${track.name || "unnamed"}): channel ${channel} out of 0–15 (more than 15 melodic tracks: share a channel between tracks that use the same instrument)`);
    if (drums && channel !== 9) throw new Error(`track ${ti}: drums play on channel 9`);
    const program = Number(track.program ?? 0);
    if (!(program >= 0 && program <= 127)) throw new Error(`track ${ti}: program ${program} out of 0–127`);
    const t0 = -1e-6;   // channel setup lands before any note at time 0
    if (track.bank != null) events.push({ t: t0, k: 0, fn: (s) => s.controllerChange(channel, 0, Number(track.bank)) });
    events.push({ t: t0, k: 0, fn: (s) => s.programChange(channel, program) });
    const cc = { 7: track.volume ?? 100, 10: track.pan ?? 64, 11: track.expression ?? 127, 91: track.reverb ?? 40, 93: track.chorus ?? 0 };
    for (const [num, val] of Object.entries(cc)) events.push({ t: t0, k: 0, fn: (s) => s.controllerChange(channel, Number(num), Math.max(0, Math.min(127, Math.round(val)))) });
    let count = 0;
    let end = 0;
    for (const n of track.notes || []) {
      const [start, pitch, dur, vel] = Array.isArray(n) ? n : [n.t ?? n.time ?? n.beat, n.p ?? n.pitch ?? n.note, n.d ?? n.dur ?? n.duration, n.v ?? n.vel ?? n.velocity];
      const pitches = Array.isArray(pitch) ? pitch : [pitch];
      const len = Number(dur ?? 1);
      if (!(len > 0)) throw new Error(`track ${ti}: note at ${start} has duration ${dur}`);
      for (const p of pitches) {
        const key = pitchOf(p);
        if (key < 0 || key > 127) throw new Error(`track ${ti}: pitch ${p} is outside MIDI 0–127`);
        const jitter = human.time ? (rand() * 2 - 1) * Number(human.time) / 1000 : 0;
        const on = Math.max(0, at(Number(start)) + jitter);
        const off = Math.max(on + 0.01, at(Number(start) + len) + jitter);
        const v = Math.max(1, Math.min(127, Math.round(Number(vel ?? 90) + (human.velocity ? (rand() * 2 - 1) * Number(human.velocity) : 0))));
        // Note-offs sort before note-ons at the same moment (k 1 < 2): a repeated note is released, then struck again —
        // the other order cuts the new note off the instant it starts.
        events.push({ t: on, k: 2, fn: (s) => s.noteOn(channel, key, v) });
        events.push({ t: off, k: 1, fn: (s) => s.noteOff(channel, key) });
        end = Math.max(end, off);
        count++;
      }
    }
    for (const [time, num, val] of track.cc || []) events.push({ t: at(Number(time)), k: 0, fn: (s) => s.controllerChange(channel, Number(num), Math.max(0, Math.min(127, Math.round(val)))) });
    for (const [time, val] of track.bend || []) events.push({ t: at(Number(time)), k: 0, fn: (s) => s.pitchWheel(channel, Math.max(0, Math.min(16383, 8192 + Math.round(val)))) });
    summary.push({ name: track.name || `track ${ti + 1}`, channel, program, drums, notes: count, ends: Math.round(end * 100) / 100 });
  });
  events.sort((a, b) => a.t - b.t || a.k - b.k);
  const last = events.reduce((m, e) => Math.max(m, e.t), 0);
  return { events, summary, duration: last };
}

// ---------- render ----------
async function makeSynth() {
  const synth = new S.SpessaSynthProcessor(rate, { eventsEnabled: false });
  synth.soundBankManager.addSoundBank(soundBank, "main");
  await synth.processorInitialized;
  synth.setSystemParameter("autoAllocateVoices", true);
  return synth;
}

const BLOCK = 128;   // spessasynth's own recommendation: modulators and LFOs update between blocks
async function renderScore(score, onlyChannel = null) {
  const { events, summary, duration } = scoreEvents(score);
  const synth = await makeSynth();
  const total = Math.ceil((duration + tail) * rate);
  const L = new Float32Array(total), R = new Float32Array(total);
  let ei = 0;
  for (let i = 0; i < total; i += BLOCK) {
    const now = i / rate;
    while (ei < events.length && events[ei].t <= now) {
      const e = events[ei++];
      e.fn(onlyChannel == null ? synth : muted(synth, onlyChannel));
    }
    synth.process(L, R, i, Math.min(BLOCK, total - i));
  }
  return { L, R, summary, duration };
}
/** For a stem: let through everything on one channel and the setup on all others, but no notes elsewhere. */
function muted(synth, keep) {
  return new Proxy(synth, { get(target, prop) {
    if (prop === "noteOn") return (ch, key, vel) => (ch === keep ? target.noteOn(ch, key, vel) : undefined);
    const v = target[prop];
    return typeof v === "function" ? v.bind(target) : v;
  } });
}

async function renderMidi(bytes) {
  const midi = S.BasicMIDI.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const synth = await makeSynth();
  const seq = new S.SpessaSynthSequencer(synth);
  seq.loadNewSongList([midi]);
  seq.play();
  const total = Math.ceil((midi.duration + tail) * rate);
  const L = new Float32Array(total), R = new Float32Array(total);
  for (let i = 0; i < total; i += BLOCK) {
    seq.processTick();
    synth.process(L, R, i, Math.min(BLOCK, total - i));
  }
  return { L, R, summary: [{ name: midi.name || basename(input), tracks: midi.tracks?.length ?? null }], duration: midi.duration };
}

const db = (x) => (x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : -Infinity);
function stats(L, R) {
  let peak = 0, sum = 0;
  for (let i = 0; i < L.length; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > peak) peak = a; if (b > peak) peak = b; sum += L[i] * L[i] + R[i] * R[i]; }
  return { peak, rms: Math.sqrt(sum / Math.max(1, 2 * L.length)) };
}
function writeWav(path, L, R, gain) {
  if (gain !== 1) for (let i = 0; i < L.length; i++) { L[i] *= gain; R[i] *= gain; }
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, Buffer.from(S.audioToWav([L, R], rate, { normalizeAudio: false })));
}

const ext = extname(input).toLowerCase();
const raw = readFileSync(input);
const t0 = Date.now();
let score = null;
let out;
if (ext === ".mid" || ext === ".midi" || ext === ".kar" || ext === ".rmi") out = await renderMidi(raw);
else {
  try { score = JSON.parse(raw.toString("utf8")); } catch (e) { die(`${input} is not JSON (${e.message}); pass a .mid file or a JSON score`); }
  try { out = await renderScore(score); } catch (e) { die(e.message); }
}
const { peak, rms } = stats(out.L, out.R);
if (peak === 0) die("the render is silent: no note sounded (check pitches, durations and that the tracks have notes)");
const gain = noNormalize ? 1 : Math.pow(10, peakDb / 20) / peak;
writeWav(output, out.L, out.R, gain);
const stems = [];
if (stemsDir && score) {
  for (const track of out.summary) {
    const one = await renderScore(score, track.channel);
    const file = join(stemsDir, `${String(track.name).replace(/[^\w.-]+/g, "_") || `ch${track.channel}`}.wav`);
    writeWav(file, one.L, one.R, gain);   // the mix's gain, so stems sum back to the mix
    stems.push(file);
  }
}
const result = {
  file: resolve(output), seconds: Math.round(out.L.length / rate * 100) / 100, rate, soundBank: basename(bankPath),
  peakDbfs: db(peak * gain), rmsDbfs: db(rms * gain), gainDb: Math.round(20 * Math.log10(gain) * 10) / 10,
  tracks: out.summary, ...(stems.length ? { stems } : {}), renderMs: Date.now() - t0,
};
console.log(`RENDER ${JSON.stringify(result)}`);
