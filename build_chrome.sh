#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="build/chrome"
rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}"

python3 -c '
import json, pathlib, shutil

out = pathlib.Path("build/chrome")
mf = json.loads(pathlib.Path("manifest.json").read_text(encoding="utf-8"))
mf.pop("browser_specific_settings", None)
(out / "manifest.json").write_text(json.dumps(mf, indent=2) + "\n", encoding="utf-8")

for f in ["popup.html", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js"]:
    shutil.copy2(f, out / f)
shutil.copytree("locale", out / "locale")
'

echo "Folder Chrome siap: ${OUT_DIR}/"
echo "Buka chrome://extensions -> aktifkan Developer Mode -> Load unpacked -> pilih folder ${OUT_DIR}"
