#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="build/firefox"
OUT_ZIP="${OUT_DIR}/githubCache-firefox.zip"

mkdir -p "${OUT_DIR}"
rm -f "${OUT_ZIP}"

# Gecko settings apply only to the in-zip copy; source manifest.json is never modified.
python3 -c '
import json, pathlib, zipfile

mf = json.loads(pathlib.Path("manifest.json").read_text(encoding="utf-8"))
mf.setdefault("browser_specific_settings", {
    "gecko": {
        "id": "{f3b83ae5-66b8-445b-874f-186752b9fc72}",
        "strict_min_version": "109.0"
    }
})

with zipfile.ZipFile("build/firefox/githubCache-firefox.zip", "w", zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("manifest.json", (json.dumps(mf, indent=2) + "\n").encode("utf-8"))
    for f in ["popup.html", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js", "locale/en.js", "locale/id.js"]:
        zf.write(f, arcname=f)
'

echo "Paket Firefox siap: ${OUT_ZIP}"
echo "Upload ke AMO (On your own) atau jalankan: web-ext sign --channel=unlisted --artifacts-dir=${OUT_DIR}"
