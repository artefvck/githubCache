add_rules("mode.debug", "mode.release")

target("githubCacheHandler")
    set_kind("binary")
    add_files("extension/SafariWebExtensionHandler.m")
    add_frameworks("Foundation", "SafariServices")
    add_ldflags("-e", "_NSExtensionMain", "-fapplication-extension", {force = true})

target("githubCache")
    set_kind("binary")
    add_deps("githubCacheHandler")
    add_files("app/main.m")
    add_frameworks("Cocoa", "SafariServices")
    after_build(function (target)
        local out = target:targetdir()
        local app = out .. "/githubCache.app"
        local app_contents = app .. "/Contents"
        local appex = app_contents .. "/PlugIns/githubCacheHandler.appex"
        local appex_contents = appex .. "/Contents"

        os.rm(app)
        os.mkdir(app_contents .. "/MacOS")
        os.mkdir(appex_contents .. "/MacOS")
        os.mkdir(appex_contents .. "/Resources")

        os.cp(target:targetfile(), app_contents .. "/MacOS/githubCache")
        os.cp("app/Info.plist", app_contents .. "/Info.plist")

        os.cp(out .. "/githubCacheHandler", appex_contents .. "/MacOS/githubCacheHandler")
        os.cp("extension/Info.plist", appex_contents .. "/Info.plist")
        for _, f in ipairs({"popup.html", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js", "manifest.json"}) do
            os.cp(f, appex_contents .. "/Resources/")
        end
        os.mkdir(appex_contents .. "/Resources/locale")
        for _, f in ipairs({"en.js", "id.js"}) do
            os.cp("locale/" .. f, appex_contents .. "/Resources/locale/" .. f)
        end

        os.execv("xattr", {"-cr", app})
        os.execv("codesign", {"--force", "--sign", "-", "--entitlements", "extension/ext.entitlements", appex})
        os.execv("codesign", {"--force", "--sign", "-", "--entitlements", "app/app.entitlements", app})
    end)
