#!/bin/sh
# Renders the timer alarms (compose.py) with the music-production skill and writes apps/display/public/sounds/<id>.mp3.
# Needs the skill's setup: ~/.music-skill/.venv and ~/.music-skill/local-config.studio.json (see
# .agents/skills/music-production/references/setup.md). Usage: npm run sounds [-- id ...]
set -eu
cd "$(dirname "$0")/../.."
SKILL=.agents/skills/music-production/scripts
PY="${MUSIC_PY:-$HOME/.music-skill/.venv/bin/python}"
CONFIG="${MUSIC_CONFIG:-$HOME/.music-skill/local-config.studio2.json}"
IDS="${*:-belltower sunrise steelpan arcade nightdrive jig vibes kalimba house rondo}"
REV=$(sed -n "s/^REV = '\(.*\)'/\1/p" tools/alarm-sounds/compose.py)

PYTHONPATH=$SKILL "$PY" tools/alarm-sounds/compose.py $IDS
mkdir -p apps/display/public/sounds
for id in $IDS; do
  out=tools/alarm-sounds/$id/final-$REV-$(date +%Y%m%d%H%M%S)
  "$PY" $SKILL/studio.py render tools/alarm-sounds/$id/song-$REV.json --config "$CONFIG" --output "$out"
  ffmpeg -loglevel error -y -i "$out/master.wav" -codec:a libmp3lame -b:a 128k apps/display/public/sounds/$id.mp3
  echo "apps/display/public/sounds/$id.mp3"
done
