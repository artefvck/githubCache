#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="build/firefox"
OUT_ZIP="${OUT_DIR}/githubCache-firefox.zip"

mkdir -p "${OUT_DIR}"
rm -f "${OUT_ZIP}"

python3 -c '
import json, pathlib, zipfile

mf_path = pathlib.Path("manifest.json")
mf = json.loads(mf_path.read_text(encoding="utf-8"))
mf.setdefault("browser_specific_settings", {
    "gecko": {
        "id": "{f3b83ae5-66b8-445b-874f-186752b9fc72}",
        "strict_min_version": "109.0"
    }
})
mf_path.write_text(json.dumps(mf, indent=2) + "\n", encoding="utf-8")

with zipfile.ZipFile("build/firefox/githubCache-firefox.zip", "w", zipfile.ZIP_DEFLATED) as zf:
    for f in ["manifest.json", "popup.html", "popup.js"]:
        zf.write(f)
'

echo "Paket Firefox siap: ${OUT_ZIP}"
echo "Upload ke AMO (On your own) atau jalankan: web-ext sign --channel=unlisted --artifacts-dir=${OUT_DIR}"
