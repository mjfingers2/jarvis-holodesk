#!/bin/sh
# 앱이 꺼져 있어도 "자비스" 와 박수 두 번을 듣고 앱을 띄우는 배경 지킴이.
# launchd(LaunchAgent)가 로그인할 때 띄워 두고, 죽으면 다시 띄운다.
#
# 앱이 떠 있는 동안에는 귀를 닫는다 — 마이크를 앱과 동시에 붙잡지 않고,
# 같은 말에 두 번 반응하지도 않게.
set -u

APP_PATH="${JARVIS_APP:-/Applications/JARVIS Holodesk.app}"
LISTEN="$(dirname "$0")/jarvis-listen"
# 앱이 직접 띄우는 listener 와 구분하려고 붙이는 꼬리표 (binary 는 인자를 읽지 않는다)
TAG="jarvis-wake-agent"

app_running() {
  pgrep -f "JARVIS Holodesk.app/Contents/MacOS/JARVIS Holodesk" >/dev/null 2>&1
}

[ -x "$LISTEN" ] || exit 1

while :; do
  if app_running; then
    sleep 2
    continue
  fi

  "$LISTEN" "$TAG" 2>/dev/null | while IFS= read -r line; do
    # (아래 고리는 소리가 들어올 때만 돈다 — 조용할 때를 위해 따로 지킴이를 둔다)
    # 그 사이에 사용자가 직접 앱을 켰으면 마이크를 돌려준다
    if app_running; then
      pkill -f "jarvis-listen $TAG"
      break
    fi
    # 권한·마이크 상태만 기록에 남긴다 (알아들은 말은 남기지 않는다)
    case "$line" in
      *'"error"'*|*'"mic"'*|*'"ready"'*) echo "$line" >&2 ;;
    esac
    case "$line" in
      *'"clap":true'*) ;;
      *자비스*|*쟈비스*|*자비쓰*|*저비스*|*차비스*|*[Jj]arvis*) ;;
      *) continue ;;
    esac
    open -a "$APP_PATH" --args --woke-by-voice
    pkill -f "jarvis-listen $TAG"
    break
  done &
  loop=$!

  # 방이 조용하면 위 고리가 한 번도 안 도니까, 앱이 켜졌는지는 여기서 따로 지켜본다.
  # 앱이 뜨면 마이크를 바로 돌려준다 — 안 그러면 닫으려고 친 박수를 지킴이가 또 듣고 다시 켠다.
  while kill -0 "$loop" 2>/dev/null; do
    if app_running; then
      pkill -f "jarvis-listen $TAG"
      break
    fi
    sleep 1
  done
  wait "$loop" 2>/dev/null

  # 방금 띄웠으면 앱이 뜰 때까지 조금 기다렸다가 다시 본다
  sleep 4
done
