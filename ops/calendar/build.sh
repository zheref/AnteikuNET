#!/bin/sh
# Build a local menu bar companion. Running the build never requests calendar access.
set -eu
cd "$(dirname "$0")/../.."
app="Reports/Kazoku Calendar.app"
mkdir -p "$app/Contents/MacOS"
cp ops/calendar/Info.plist "$app/Contents/"
swiftc -parse-as-library -swift-version 5 -O ops/calendar/KazokuCalendar.swift -o "$app/Contents/MacOS/KazokuCalendar"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
