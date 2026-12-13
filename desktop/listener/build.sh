#!/bin/sh
# 듣기 프로그램을 빌드한다. Xcode 없이 swiftc 만 있으면 된다.
# Info.plist 를 실행 파일 안에 심어야 macOS 가 마이크·음성 인식 권한을 정상으로 내어 준다.
set -e
cd "$(dirname "$0")"
swiftc -O -o jarvis-listen main.swift \
  -framework Speech -framework AVFoundation -framework Foundation \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
echo "만들었습니다: $(pwd)/jarvis-listen"
