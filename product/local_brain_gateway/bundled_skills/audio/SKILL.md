---
name: audio
description: Sound for anything you make — a game's music and sound effects, a video's score, UI sounds — with real instruments instead of sine-wave beeps. Write music as a score and render it with a General MIDI sound bank (GeneralUser GS — 259 sampled instruments and 11 drum kits), mix and master it to the loudness its destination expects, and check the result by numbers (loudness, peaks, clipping, silence, audio vs picture length), since nobody here can hear it. Read before adding music or sound effects to a game, a video or an animation.
---

# Sound in code

Reading this skill makes the renderer and ffmpeg available (the IDE installs them in its own folder); the note at the top says which Node, Python and ffmpeg to use.

## Where each sound comes from
- **Music** — compose it as a score and render it with real instruments (`scripts/render.mjs`, below). A song the user names is someone's recording: use the audio file they give you, or ask for it; you cannot recreate a copyrighted song or its lyrics — say so and offer an original piece in the same mood (tempo, key, instruments).
- **Sound effects** — free CC0 libraries first: the game-asset search (`lookup` with source game_assets) has Kenney's audio packs — Interface Sounds, UI Audio, Impact Sounds, RPG Audio, Digital Audio, Sci-fi Sounds, Casino Audio, Music Jingles, Voiceover — download with `download_file` (unpack=true) and keep only what you use. Anything else, retro / arcade blips included: synthesize it with the recipes below — layered, never a lone sine. There is no sound or music generator: `generate` makes images only.
- **The user's own recordings** win over anything generated.

## Music that sounds composed
- **Parts with jobs.** Bass on the roots (one or two notes a bar, octave 1–2); a harmony bed in the middle (piano, pad or strings, close voicings between C3 and C5, inner voices moving by step); rhythm (drums, or an arpeggio / strum when there are no drums); one melody above the bed, with rests between phrases. More parts is not more music: four that each do one thing beat eight that double each other.
- **Form.** Intro 2–4 bars, then sections of 8 bars, each changing something — instrument, density, register, drums in or out — and an ending that resolves (or, for a game loop, ends exactly where it began: same chord, same tempo, render with `--tail 0`).
- **Tempo and feel by mood.** Calm / sentimental 60–80 BPM; walking, warm 90–110; upbeat 115–135; action 140–170. Major keys and IV–V–I motion read bright; minor keys, suspended chords and slow pads read sad or tense.
- **Instruments by mood** (GM program numbers; `node render.mjs --list` shows all, `--list strings` filters):
  calm / acoustic: 0 grand piano, 24 nylon guitar, 25 steel guitar, 49 slow strings, 89 warm pad, 73 flute, 46 harp ·
  epic / film: 48 strings, 60 French horns, 61 brass section, 47 timpani, 52 choir, drums program 48 (orchestral) ·
  cute / casual game: 12 marimba, 10 music box, 11 vibraphone, 45 pizzicato strings, 108 kalimba, 9 glockenspiel ·
  retro / chiptune: 80 square lead, 81 saw lead, 38 synth bass, drums program 25 (808/909) ·
  Chinese / East Asian colour: 107 koto, 106 shamisen, 77 shakuhachi, 75 pan flute, 110 fiddle, 116 taiko ·
  tension / horror: 44 tremolo strings, 95 sweep pad, 92 bowed glass, 47 timpani, 119 reverse cymbal ·
  rock / pop: 29 overdrive guitar, 30 distortion guitar, 33 finger bass, 4 electric piano, drums program 16 (power) or 0 (standard).
- **Play like a person.** Velocities 55–110 with accents on strong beats, not one value everywhere; `"humanize": {"time": 8, "velocity": 6}` nudges every note a few milliseconds and velocity steps; swell pads and strings with CC 11 (expression) instead of re-striking.
- **Space.** Reverb send per part (`"reverb"`: drums 20–35, piano 40–55, strings and pads 60–80); pan parts apart (guitar 40, strings 88, keep bass and kick at 64).

## The score format (`render.mjs`)
```json
{
  "bpm": 76,
  "humanize": { "time": 8, "velocity": 6 },
  "tracks": [
    { "name": "piano", "program": 0, "volume": 105, "reverb": 50,
      "notes": [ { "t": 0, "p": ["G3", "B3", "D4"], "d": 3.8, "v": 62 }, [0, "B4", 1.5, 88], [1.5, "A4", 0.5, 76] ] },
    { "name": "strings", "program": 49, "volume": 70, "pan": 88, "reverb": 70,
      "notes": [ { "t": 0, "p": ["G4", "B4", "D5"], "d": 4, "v": 52 } ], "cc": [[0, 11, 70], [3, 11, 110]] },
    { "name": "bass", "program": 33, "notes": [[0, "G2", 1.8, 92], [2, "G2", 1.4, 80]] },
    { "name": "drums", "drums": true, "program": 40, "volume": 80,
      "notes": [[0, 36, 0.4, 90], [1, 38, 0.4, 70], [0, 42, 0.2, 55], [0.5, 42, 0.2, 45]] }
  ]
}
```
- A note is `[start, pitch, length, velocity]` or `{ "t", "p", "d", "v" }`; times and lengths are in beats (`"unit": "seconds"` switches the whole score to seconds — handy for hitting moments in a video). Pitch is a MIDI number or a name (`C4` = 60, `F#3`, `Bb2`); an array of pitches is a chord.
- Track fields: `program` (0–127), `bank` (GeneralUser GS has variations of many instruments in banks 1–16 and 120 — `--list` shows them), `drums: true` (channel 9; `program` picks the kit), `volume` (CC 7, default 100), `pan` (CC 10, 64 = centre), `expression` (CC 11), `reverb` (CC 91, default 40), `chorus` (CC 93), `cc: [[beat, controller, value]]`, `bend: [[beat, -8192…8191]]`.
- Tempo changes: `"tempos": [[0, 76], [32, 84]]` instead of `bpm`.
- Drum keys (GM): 36 kick, 38 snare, 37 side stick, 39 clap, 42 closed hat, 44 pedal hat, 46 open hat, 49 crash, 51 ride, 53 ride bell, 41/45/48/50 toms low→high, 54 tambourine, 56 cowbell, 60/61 bongos, 62–64 congas, 70 maracas, 75 claves, 81 triangle.

Write the score with a short script (a loop over bars and a chord progression) rather than by hand, then render:
```
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs score.json build/music.wav
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs score.json build/music.wav --stems build/stems   # also one WAV per part, same gain as the mix
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs song.mid build/song.wav                          # any MIDI file
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs --list koto
```
The mix is normalized so its loudest sample is -1 dBFS (`--peak`, or `--no-normalize` to keep the synth's own level for parts you mix later); `--tail` is how much release and reverb follows the last note (default 2.5 s). It prints `RENDER {…}` with length, peak, RMS and the tracks. Rendering takes about a second per minute of music.

## Sound effects that do not sound like beeps
Every effect is layers with their own envelopes: a click or noise transient (1–10 ms), a pitched body, a tail. Attack fast (1–5 ms), decay short; vary pitch ±5 % and volume ±2 dB on every play so repeats do not sound like a machine.
- **Jump** — a square or triangle tone sweeping up an octave in 120–180 ms, short noise puff at the start.
- **Coin / pickup** — two quick notes a fourth or fifth apart (e.g. B5 then E6), bright (square + a little reverb).
- **Hit / punch** — 20–40 ms noise burst through a low-pass sweeping 4 kHz → 300 Hz, under it a 60–90 Hz sine thump decaying in 120 ms.
- **Explosion** — brown/low-passed noise, 0.6–1.2 s, low-pass sweeping down; a sub thump (40–60 Hz) at the start; reverb tail.
- **UI click / hover** — 2–8 ms filtered click, quiet; confirm = a rising two-note chime, cancel = falling.
- **Laser / magic** — a fast downward (laser) or upward-with-vibrato (magic) frequency sweep, with a sparkle of high noise.
In a web page synthesize with the Web Audio API (oscillators, a noise buffer, BiquadFilter sweeps, gain envelopes, a ConvolverNode reverb, a DynamicsCompressor on the master); for music in a page Tone.js with a Sampler of real samples beats raw oscillators. In an engine, import the WAV / OGG files and route them through buses (the game-craft skill's audio-design part).

## Mix, master, deliver
- **Loudness targets** — a video or web page: -14 LUFS integrated, true peak ≤ -1 dBTP. A game's music bed: -16 to -18 LUFS so effects and voice sit on top; each sound effect peaks around -6 to -1 dBFS and the game's buses set the balance. Voice-over: -16 LUFS.
- **ffmpeg recipes** (use the ffmpeg the note names):
  - loudness to target: `ffmpeg -i mix.wav -af loudnorm=I=-14:TP=-1:LRA=11 -ar 48000 master.wav`
  - mix parts with levels: `ffmpeg -i music.wav -i sfx.wav -filter_complex "[0]volume=0.8[a];[1]volume=1.0[b];[a][b]amix=inputs=2:normalize=0" mix.wav`
  - duck music (input 0) under voice (input 1): `-filter_complex "[1]asplit=2[sc][v];[0][sc]sidechaincompress=threshold=0.05:ratio=8:attack=10:release=400[m];[m][v]amix=inputs=2:normalize=0"`
  - fades: `afade=t=in:d=1.5,afade=t=out:st=43:d=2`; trim an effect's silent start: `silenceremove=start_periods=1:start_threshold=-60dB`
  - formats: OGG Vorbis for Godot and the web (`-c:a libvorbis -q:a 5`), MP3 (`-c:a libmp3lame -q:a 2`), AAC inside MP4.
- **Sync to picture.** Decide the cuts and hits in seconds first; write the music in `"unit": "seconds"` (or convert: seconds = beats × 60 / bpm) so phrases start on cuts and accents land on visual impacts; then mux: `ffmpeg -i video.mp4 -i master.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest out.mp4`.
- **Check by numbers before calling it done:**
  ```
  <python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py build/master.wav
  <python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py out.mp4                 # a video's soundtrack + audio vs picture length
  <python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py sfx/jump.wav --kind sfx
  <python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py bgm.ogg --target -16    # a game's music bed
  ```
  It prints loudness, true peak, clipping, silent spans, stereo, the tone balance (how far the energy above 2 kHz sits below the whole — a mix of real instruments sits 10–25 dB below; sine-wave beeps 50 dB or more) and a list of problems with the fix for each. Fix what it lists and check again; it cannot judge whether the music is good — that part is still yours.
- **Deliver** with `send_user_file`: the IDE plays audio and video in the editor area.
