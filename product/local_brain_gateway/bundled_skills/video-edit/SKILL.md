---
name: video-edit
description: "剪辑、处理已有的视频时读：「剪掉开头 / 拼几段」「加字幕 / 生成字幕」「改成竖屏发抖音」「卡点剪辑 / 挑精彩片段」「压缩一下」「配背景音乐」「做成 GIF」「提取音频 / 封面」。讲先探清楚原片再动手、无旁白原片按运动与清晰度挑高光片段、16:9 转 9:16 竖屏按主体轨迹平滑追踪构图（不生硬切正中间）、BGM 鼓点瞬态检测自动卡点与拟音转场、字幕从转写来再烧进画面、混音限幅，以及每一步抽帧亲眼看过再交付。从零做一段新视频（3D 产品大片、*.film.html 代码片场、介绍短片、拿生成的图做成片子）先读 animation。"
---

〔本机运行环境〕先用一下两条命令确认，再动手：`python3 -c "import imageio_ffmpeg, numpy, PIL"`（缺了就找一个装了的解释器，别往项目里 pip install）；`ffmpeg -version | head -1` 并确认带 libx264、drawtext、subtitles（`ffmpeg -filters | grep -E "subtitles|drawtext"`），PATH 上那份不一定带字幕和画字，功能不全就换成完整构建。脚本放草稿目录，不在用户项目里留中间文件。

〔智能精剪与无旁白配乐卡点工具箱〕除了手写 ffmpeg 命令，可用的精剪与配乐手段：① 配乐与拟音素材：用 audio 技能的 `music_fetch.py <url或参考视频> bgm.mp3 --window 15` 抽取配乐（自动拒掉 .ncm/.kgm 加密文件），或由用户提供素材；本机 `lookup` 当前没有 music / sfx 来源，若将来工具目录里出现这两个来源时再用 `lookup(source="music"|"sfx", query="cinematic electronic", commercial=true)` 加 `download_file` 落盘；② 无旁白挑高光 + 16:9→9:16 主体轨迹云台重构图 + 自动截 BGM 最燃副歌高潮 + 人声/重击侧链压低混音：`smart_edit.py <in.mp4...> <out.mp4> --aspect 9:16 --target-duration 15 [--bgm bgm.mp3 --bgm-start auto] [--keep-audio] [--title "..."] [--film edit.film.html]`（见 animation 技能的 scripts/）；③ 提取 BPM、底鼓重拍与最燃副歌窗（bestWindow）：`beat_detect.py <music> --window 15 --out beats.json`（见 audio 技能）；④ 大片拟音合成：`foley.py cues.json foley.wav`（见 audio 技能）；⑤ 成片出图 + 编码/黑屏/响度核验：`video_check.py <out.mp4> <sheet.png>`（见 animation 技能）。

# Editing video: cut, join, reframe, compress, subtitles, music

Use this when the user wants something done to video they already have — trim it, join clips, make a vertical version, shrink it, add subtitles, swap or mix music, turn it into a GIF, pull out the audio or a cover frame. A brand-new video is made in code instead: read the animation skill (Remotion, or frames drawn and piped to ffmpeg).

Work with ffmpeg through bash, always a build with the features you need: an ffmpeg found on PATH may be built without subtitles, drawtext or libvorbis. There may be no ffprobe; `<ffmpeg> -hide_banner -i in.mp4` prints the duration and the streams. Never overwrite the user's original: write new files next to it (`name.cut.mp4`, `name.9x16.mp4`) and put intermediates in the scratch folder. Run long encodes in the background and check the result when they finish.

## 1. Look before you cut
- `ffprobe -v error -show_entries format=duration,size,bit_rate:stream=index,codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels:stream_side_data=rotation -of json in.mp4`
- Note the duration, resolution, frame rate, whether there is an audio stream, and rotation — phone footage is often stored landscape with a rotation flag; ffmpeg applies it when it re-encodes, but `-c copy` keeps only the flag.
- For anything about content ("cut where he starts talking", "remove the boring part"), look first: single frames (`ffmpeg -ss 00:01:05 -i in.mp4 -frames:v 1 f.jpg`) or a contact sheet (`ffmpeg -i in.mp4 -vf "fps=1/10,scale=320:-1,tile=4x4" -frames:v 1 sheet.jpg`), then view_image. For speech, read_file on the video returns a transcript with `[mm:ss]` start times. Transcription is billed per minute; if the result says the platform has not enabled it, tell the user and work from times they give you.

## 2. Cut and join
- Fast, no re-encode — cuts land on the nearest keyframe and can be off by a second or two: `ffmpeg -ss 00:00:12 -to 00:01:30 -i in.mp4 -c copy -avoid_negative_ts make_zero out.mp4`.
- Frame-accurate, re-encoded: `ffmpeg -ss 00:00:12 -to 00:01:30 -i in.mp4 -c:v libx264 -crf 20 -preset medium -c:a aac -b:a 160k out.mp4`. Use this whenever the exact frame matters.
- Join clips with the same codec, size and frame rate: a list file (`file 'a.mp4'` per line) and `ffmpeg -f concat -safe 0 -i list.txt -c copy joined.mp4`. Mixed sources: first bring each to the same size (`scale` + `pad`), frame rate (`fps`), `setsar=1`, and audio (`aresample=48000`, same channel layout), or use the concat filter. A clip without sound needs a silent track (`anullsrc`) or the joined file loses audio.

## 3. Reframe for a platform
- Vertical 9:16 (抖音, 快手, 视频号, 小红书, Reels, Shorts): 1080×1920. Landscape 16:9 (B站, YouTube, 西瓜视频): 1920×1080. Square: 1080×1080.
- Landscape to vertical has two honest options — ask if the user did not say: crop the middle (`crop=ih*9/16:ih,scale=1080:1920`; it loses the sides, so check the subject stays in frame through the whole clip), or fit it over a blurred fill: `-filter_complex "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];[0:v]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1"`.
- Add `-pix_fmt yuv420p -movflags +faststart` so it plays everywhere and starts before the download finishes.

## 4. Make it smaller
- `ffmpeg -i in.mp4 -c:v libx264 -crf 23 -preset slow -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 128k out.mp4` (crf 18 is close to lossless, 28 looks soft). Lowering the resolution saves the most: `-vf scale=-2:1080` or `scale=-2:720`.
- For a target file size: video bitrate ≈ target bits ÷ seconds − audio bitrate, encoded in two passes (`-pass 1 -an -f null -`, then `-pass 2`).
- H.265 (`libx265`) is roughly a third smaller, but older phones and some upload pages handle it badly; use it only when the user wants the smallest file for themselves.

## 5. Subtitles
- The text comes from the transcript (read_file on the video) or from a script the user gives. Build an `.srt`: each cue runs from its start time to the next cue's start (at most about 6 seconds); split long lines at punctuation — about 16 Chinese or 42 Latin characters per line, two lines at most. Fix names and terms the transcription got wrong before you burn anything in; when accuracy matters, show the user the .srt first.
- Burned in (always visible; what short-video platforms need): `ffmpeg -i in.mp4 -vf "subtitles=subs.srt:force_style='FontName=PingFang SC,FontSize=18,Outline=2,MarginV=60'" -c:a copy out.mp4`. The font must exist on this machine and cover the language (macOS: PingFang SC; Windows: Microsoft YaHei). If the frames show empty boxes, ffmpeg cannot find the font: add `:fontsdir=<folder with the font file>` and use that font's family name. On vertical video keep subtitles clear of the bottom 15% or so, where the platform's buttons and captions sit.
- Soft subtitles (the viewer can switch them; mp4): `ffmpeg -i in.mp4 -i subs.srt -c copy -c:s mov_text out.mp4`.

## 6. Audio
- Replace the soundtrack: `ffmpeg -i in.mp4 -i music.m4a -map 0:v -map 1:a -c:v copy -c:a aac -shortest out.mp4`.
- Music under speech: `-filter_complex "[1:a]volume=0.15,afade=t=out:st=<end − 3>:d=3[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k`.
- Even loudness for social platforms: `-af loudnorm=I=-14:TP=-1.5:LRA=11`. Extract the audio: `-vn -c:a copy out.m4a`, or `-vn -c:a libmp3lame -q:a 2 out.mp3`.
- Music the user did not supply must be something they have the rights to use; the audio skill can write simple original music.

## 7. GIF, cover, speed
- GIF with a proper palette: `ffmpeg -i in.mp4 -vf "fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" out.gif` — keep it short; GIFs grow fast.
- Cover frame: `ffmpeg -ss 00:00:03 -i in.mp4 -frames:v 1 -q:v 2 cover.jpg`; pull a few candidates and pick a sharp one.
- Speed: `-filter_complex "[0:v]setpts=0.5*PTS[v];[0:a]atempo=2.0[a]" -map "[v]" -map "[a]"` (each atempo stage takes 0.5–2; chain stages for more).

## 8. Check every output before you hand it over
- ffprobe the result: duration, resolution, streams (is the audio still there?), size.
- Pull frames where it matters — the first and last second, each cut point, a few subtitle times — and look at them: framing right, subtitles present, readable, inside the safe area, words correct. You cannot listen, so measure: `ffmpeg -i out.mp4 -af volumedetect -f null -` (no silence where speech should be, max_volume below 0 dB).
- Send the final file with send_user_file and say in one line what changed: length before → after, size, resolution.
