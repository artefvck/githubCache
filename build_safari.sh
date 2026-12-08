#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

rm -rf -- "$ROOT/build" "$ROOT/.xmake"
xmake f -c
xmake -y
APP_PATH="$ROOT/build/macosx/$(uname -m)/release/githubCache.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R -trusted "$APP_PATH"
pluginkit -a "$APP_PATH/Contents/PlugIns/githubCacheHandler.appex"
pluginkit -mAvvv -p com.apple.Safari.web-extension

DMG_PATH="$ROOT/build/githubCache-safari.dmg"
hdiutil create -volname "githubCache" -srcfolder "$APP_PATH" -ov -format UDZO "$DMG_PATH"
echo "DMG siap: $DMG_PATH"
