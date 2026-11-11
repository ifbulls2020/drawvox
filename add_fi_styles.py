#!/usr/bin/env python3
"""Add DrawVox FI photo styles: 18 of 34 (Perez-confirmed 2026-11-11).
Appends to the existing 20 hand-drawn styles (does NOT replace them).
Source of truth for name/traits: handraw-style styles.json (master).
Legacy numbers: STYLES.md <small>(#NNN)</small>.
- type "photo" for all FI (tile tag + CSS class hook).
- stage_count = 1 for all (photo styles are detailed by nature).
- needsRefImage = true for all (gpt-image-2.5 unlisted -> default ref fallback).
- FI-032 traits empty in the library: filled from the style name.
"""
import json, re, subprocess

FI = [
    ("FI-005", "336"),
    ("FI-007", "338"),
    ("FI-008", "339"),
    ("FI-010", "341"),
    ("FI-011", "342"),
    ("FI-013", "344"),
    ("FI-016", "347"),
    ("FI-017", "348"),
    ("FI-019", "350"),
    ("FI-020", "351"),
    ("FI-021", "352"),
    ("FI-023", "354"),
    ("FI-024", "355"),
    ("FI-025", "356"),
    ("FI-027", "358"),
    ("FI-028", "359"),
    ("FI-029", "360"),
    ("FI-032", "363"),
]
TRAIT_FILL = {
    "FI-032": "手机随手拍、自然光、生活感、真实不修饰、抓拍瞬间。",
}
HANDRAW_BASE = "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual"

styles_json = json.load(open("/tmp/styles.json"))
by_code = {x["number"]: x for x in styles_json}

def build(code, legacy):
    src = by_code[code]
    traits = src["traits"]
    if not traits:
        traits = TRAIT_FILL[code]
    return {
        "id": code,
        "legacy": legacy,
        "name_en": src["generation_name"],
        "artist": src["reference"],
        "group": "FI",
        "type": "photo",
        "stage_count": 1,
        "needsRefImage": True,
        "tested": None,
        "refImage": f"{HANDRAW_BASE}/FI/{code}.webp",
        "traits": traits,
    }

entries = [build(c, l) for c, l in FI]
assert len(entries) == 18
print("FI entries built:", len(entries), "| traits filled:", list(TRAIT_FILL))

# --- 1. packages/shared/catalog.js: append before the STYLES closing "];" ---
p = "/home/hatch/workspace/drawvox/packages/shared/catalog.js"
src = open(p).read()
js_lines = []
for e in entries:
    js_lines.append(
        '  { id: %s, legacy: %s, name_en: %s, artist: %s, group: %s, type: %s, stage_count: %d, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/%s/%s.webp`, traits: %s },'
        % (
            json.dumps(e["id"], ensure_ascii=False),
            json.dumps(e["legacy"], ensure_ascii=False),
            json.dumps(e["name_en"], ensure_ascii=False),
            json.dumps(e["artist"], ensure_ascii=False),
            json.dumps(e["group"], ensure_ascii=False),
            json.dumps(e["type"], ensure_ascii=False),
            e["stage_count"],
            e["group"],
            e["id"],
            json.dumps(e["traits"], ensure_ascii=False),
        )
    )
# anchor: the closing of the STYLES array (first "];" after the export)
m = re.search(r"export const STYLES = \[.*?\n\];", src, flags=re.S)
assert m, "STYLES block not found in catalog.js"
block = m.group(0)
new_block = block[: -len("];")] + "\n".join(js_lines) + "\n];"
src2 = src[: m.start()] + new_block + src[m.end() :]
src2 = src2.replace(
    "// 画风 20 个（2026-11-11 Perez 确认，替换原 10 个）；姿势仍按《目录选定_姿势20_画风10.md》（2026-11-09）定版。",
    "// 画风 20 个手绘（2026-11-11 Perez 确认，替换原 10 个）+ 18 个写实摄影 FI（2026-11-11 Perez 确认）；姿势仍按《目录选定_姿势20_画风10.md》（2026-11-09）定版。",
    1,
)
open(p, "w").write(src2)
print("catalog.js updated")

# --- 2. apps/api/src/index.js: append to the inline "styles" array ---
p2 = "/home/hatch/workspace/drawvox/apps/api/src/index.js"
src = open(p2).read()
m = re.search(r'  "styles": \[.*?\n  \],', src, flags=re.S)
assert m, "styles array not found in index.js"
block = m.group(0)
# the last hand-drawn entry (FH-043) closes without a comma; add one, then FI entries
assert block.rstrip().endswith("    }\n  ],"), "unexpected styles block ending"
json_lines = ["    },"]
for i, e in enumerate(entries):
    comma = "," if i < len(entries) - 1 else ""
    json_lines.append("    {")
    json_lines.append(f'      "id": {json.dumps(e["id"], ensure_ascii=False)},')
    json_lines.append(f'      "legacy": {json.dumps(e["legacy"], ensure_ascii=False)},')
    json_lines.append(f'      "name_en": {json.dumps(e["name_en"], ensure_ascii=False)},')
    json_lines.append(f'      "artist": {json.dumps(e["artist"], ensure_ascii=False)},')
    json_lines.append(f'      "group": {json.dumps(e["group"], ensure_ascii=False)},')
    json_lines.append(f'      "type": {json.dumps(e["type"], ensure_ascii=False)},')
    json_lines.append(f'      "stage_count": {e["stage_count"]},')
    json_lines.append('      "needsRefImage": true,')
    json_lines.append('      "tested": null,')
    json_lines.append(f'      "refImage": {json.dumps(e["refImage"], ensure_ascii=False)},')
    json_lines.append(f'      "traits": {json.dumps(e["traits"], ensure_ascii=False)}')
    json_lines.append(f"    }}{comma}")
json_lines.append("  ],")
new_block2 = block[: -len("    }\n  ],")] + "\n".join(json_lines)
src2 = src[: m.start()] + new_block2 + src[m.end() :]
open(p2, "w").write(src2)
print("index.js updated")

# --- 3. sanity: node --check both files (catalog.js is ESM, --check handles it) ---
for f in (p, p2):
    r = subprocess.run(["node", "--check", f], capture_output=True, text=True)
    print("node --check", f.split("/")[-1], ":", r.returncode, r.stderr.strip()[:200])
    assert r.returncode == 0, f"syntax error in {f}"

ids_js = re.findall(r'\{ id: "([A-Z]{2}-\d+)"', open(p).read())
ids_idx = re.findall(r'"id": "([A-Z]{2}-\d+)"', open(p2).read())
expected = ["FA-017", "FA-037", "FB-002", "FB-016", "FB-038", "FB-046", "FB-057",
            "FC-019", "FC-021", "FC-030", "FD-001", "FD-011", "FE-054", "FE-057",
            "FF-010", "FG-014", "FG-017", "FG-022", "FH-042", "FH-043"] + [c for c, _ in FI]
print("catalog.js styles:", len(ids_js), "| index.js styles:", len(ids_idx))
assert ids_js == ids_idx == expected, "ID mismatch between catalog.js and index.js"
print("SYNC OK — 20 hand-drawn + 18 photo = 38 styles")
