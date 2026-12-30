#!/bin/bash
# usage: encode.sh FIELDS.npy BLACK_MARBLE.png FONTDIR OUT.mp4 WORKDIR  -- 4 parallel segments, joined losslessly
set -e; D=$(dirname "$(readlink -f "$0")"); mkdir -p "$5"; : > "$5/list.txt"; pids=()
for k in 0 1 2 3; do a=$((k*360)); b=$((a+360))
  NUMBA_NUM_THREADS=1 python3 "$D/render.py" "$1" "$2" "$3" "$5/seg$k.mp4" --range $a:$b --crf 15 > "$5/seg$k.log" 2>&1 & pids+=($!)
  echo "file 'seg$k.mp4'" >> "$5/list.txt"; done
for p in "${pids[@]}"; do wait "$p"; done
ffmpeg -y -v error -f concat -safe 0 -i "$5/list.txt" -c copy -movflags +faststart "$4"
