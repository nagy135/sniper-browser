#!/bin/bash
# Unpack every downloaded archive into its own x/ directory. Run inside .cache/audio/src
shopt -s nullglob
for a in */*.zip */*.7z; do d=$(dirname "$a"); [ -d "$d/x" ] && [ -n "$(ls -A "$d/x")" ] && continue; mkdir -p "$d/x"; bsdtar -xf "$a" -C "$d/x" 2>&1 | head -1; done
for d in */x; do echo "## $d: $(find "$d" -type f \( -iname '*.wav' -o -iname '*.ogg' -o -iname '*.flac' -o -iname '*.mp3' \) -not -path '*__MACOSX*' | sed "s|$d/||" | sort | tr '\n' ' ')"; done
for f in */*.ogg */*.mp3 */*.wav */*.flac; do echo "$f $(ffprobe -v error -show_entries stream=duration,sample_rate,channels -of csv=p=0 "$f" 2>&1 | head -1)"; done
