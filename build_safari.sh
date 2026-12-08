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
DMG_STAGE="$ROOT/build/.dmg-staging"
rm -rf "$DMG_STAGE"
mkdir -p "$DMG_STAGE"
ditto "$APP_PATH" "$DMG_STAGE/githubCache.app"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create -volname "githubCache" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH"
rm -rf "$DMG_STAGE"
echo "DMG siap: $DMG_PATH"
