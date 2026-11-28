rm -rf $(pwd)/build $(pwd)/.xmake && \
xmake f -c && xmake -y && \
APP_PATH="$(pwd)/build/macosx/$(uname -m)/release/githubCache.app" && \
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R -trusted "$APP_PATH" && \
pluginkit -a "$APP_PATH/Contents/PlugIns/githubCacheHandler.appex" && \
pluginkit -mAvvv -p com.apple.Safari.web-extension