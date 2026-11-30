#!/bin/bash
set -e
cd /workspace/openlumind-brand
R="rsvg-convert"
# 01 icon PNGs
for t in light dark; do
  mkdir -p 01_icon/png 01_icon/macos/iconset-$t
  for s in 16 32 48 64 128 256 512 1024; do $R -w $s -h $s 01_icon/openlumind-icon-$t.svg -o 01_icon/png/openlumind-icon-$t-$s.png; done
  # macOS .icns from Apple-grid artwork
  rm -rf 01_icon/macos/iconset-$t
  $R -w 1024 -h 1024 01_icon/macos/openlumind-icon-$t-macos.svg -o 01_icon/macos/openlumind-icon-$t-macos-1024.png
  # Windows .ico: 16/24/32 use the hinted small-size mark, 48+ the full icon
  T=$(mktemp -d)
  $R -w 16 -h 16 02_small-size/openlumind-small-$t-16grid.svg -o $T/16.png
  $R -w 24 -h 24 02_small-size/openlumind-small-$t-32grid.svg -o $T/24.png
  $R -w 32 -h 32 02_small-size/openlumind-small-$t-32grid.svg -o $T/32.png
  for s in 48 64 128 256; do $R -w $s -h $s 01_icon/openlumind-icon-$t.svg -o $T/$s.png; done
  convert $T/16.png $T/24.png $T/32.png $T/48.png $T/64.png $T/128.png $T/256.png 01_icon/openlumind-icon-$t.ico
  rm -rf $T
done
# web favicons (light = default)
mkdir -p 01_icon/web
T=$(mktemp -d)
$R -w 16 -h 16 02_small-size/openlumind-small-light-16grid.svg -o $T/16.png
$R -w 32 -h 32 02_small-size/openlumind-small-light-32grid.svg -o $T/32.png
$R -w 48 -h 48 01_icon/openlumind-icon-light.svg -o $T/48.png
convert $T/16.png $T/32.png $T/48.png 01_icon/web/favicon.ico
cp $T/32.png 01_icon/web/favicon-32.png
cp 02_small-size/openlumind-small-light-32grid.svg 01_icon/web/favicon.svg
rm -rf $T
$R -w 180 -h 180 _src/apple-touch-light.svg -o 01_icon/web/apple-touch-icon.png
convert 01_icon/web/apple-touch-icon.png -alpha off 01_icon/web/apple-touch-icon.png
$R -w 180 -h 180 _src/apple-touch-dark.svg -o 01_icon/web/apple-touch-icon-dark.png
convert 01_icon/web/apple-touch-icon-dark.png -alpha off 01_icon/web/apple-touch-icon-dark.png
# 02 small-size PNGs
mkdir -p 02_small-size/png
for t in light dark; do
  $R -w 16 -h 16 02_small-size/openlumind-small-$t-16grid.svg -o 02_small-size/png/openlumind-small-$t-16.png
  for s in 20 24 32; do $R -w $s -h $s 02_small-size/openlumind-small-$t-32grid.svg -o 02_small-size/png/openlumind-small-$t-$s.png; done
done
# 03 lockups
mkdir -p 03_lockup/png
for f in 03_lockup/*.svg; do b=$(basename $f .svg)
  case $b in *horizontal*) $R -w 2400 $f -o 03_lockup/png/$b.png; $R -w 800 $f -o 03_lockup/png/$b-800w.png;; *) $R -h 1600 $f -o 03_lockup/png/$b.png;; esac
done
# 04 mono
mkdir -p 04_mono/png
for f in 04_mono/*.svg; do b=$(basename $f .svg)
  case $b in *lockup*) $R -w 2400 $f -o 04_mono/png/$b.png;; *symbol*) $R -h 1024 $f -o 04_mono/png/$b.png;; *) $R -w 1024 $f -o 04_mono/png/$b.png;; esac
done
# 05 palette
$R -w 1640 05_color/openlumind-palette.svg -o 05_color/openlumind-palette.png
python3 _src/mkicns.py
echo done
