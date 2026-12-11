#!/bin/sh
# 듣기 프로그램을 빌드한다. Xcode 없이 swiftc 만 있으면 된다.
set -e
cd "$(dirname "$0")"
swiftc -O -o jarvis-listen main.swift \
  -framework Speech -framework AVFoundation -framework Foundation
echo "만들었습니다: $(pwd)/jarvis-listen"
