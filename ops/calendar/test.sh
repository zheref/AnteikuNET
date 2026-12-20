#!/bin/sh
# Foundation only. No EventKit, Apple account, or Calendar permission required.
set -eu
cd "$(dirname "$0")"
binary=$(mktemp "${TMPDIR:-/tmp}/kazoku-snapshot.XXXXXX")
trap 'unlink "$binary"' EXIT
swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macos14.0" \
    Snapshot.swift CalendarControl.swift CalendarSocket.swift SnapshotTests.swift CalendarControlTests.swift -o "$binary"
"$binary"
