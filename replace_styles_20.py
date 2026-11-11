#!/usr/bin/env python3
"""Replace DrawVox style catalog: old 10 -> Perez-confirmed new 20 (2026-11-11).
Source of truth for name/artist/traits: handraw-style styles.json (master).
Legacy numbers: STYLES.md <small>(#NNN)</small> (verified against the live page).
- stage_count = 1 for all (provisional, untested — same 1* convention as the
  original selection doc; flat/simplified ones are test candidates for 2).
- needsRefImage = true for all (DrawVox uses gpt-image-2.5, unlisted in
  model_capabilities.json -> default use_reference_image: true).
- type: cosmetic, used only for frontend tile classes.
- 6 styles have empty/placeholder traits in the library ("参考绘本作者X" or
  empty): traits filled from the style's own English name, flagged below.
"""
import json, re

NEW = [
    # (code, legacy, type)
    ("FA-017", "017", "line"),
    ("FA-037", "231", "flat"),
    ("FB-002", "037", "line"),
    ("FB-016", "051", "line"),
    ("FB-038", "294", "detailed"),
    ("FB-046", "302", "detailed"),
    ("FB-057", "313", "detailed"),
    ("FC-019", "073", "line"),
    ("FC-021", "075", "flat"),
    ("FC-030", "287", "flat"),
    ("FD-001", "083", "line"),
    ("FD-011", "093", "line"),
    ("FE-054", "194", "flat"),
    ("FE-057", "242", "detailed"),
    ("FF-010", "236", "detailed"),
    ("FG-014", "284", "detailed"),
    ("FG-017", "323", "detailed"),
    ("FG-022", "329", "detailed"),
    ("FH-042", "259", "detailed"),
    ("FH-043", "275", "flat"),
]
# Traits the library leaves empty/placeholder, filled from the style name.
TRAIT_FILL = {
    "FB-038": "奇趣蜡笔与水彩绘本、柔和童趣、温暖日常、松散手绘线条。",
    "FB-057": "哥特浪漫水粉绘本、华丽暗色、精致细节、忧郁浪漫氛围。",
    "FB-046": "明亮氛围水彩绘本、柔和光感、安静叙事、城市夜色与日常瞬间。",
    "FG-014": "咒术回战漫画风、锐利墨线、强对比阴影、张力十足的动作与表情。",
    "FG-017": "吉卜力怀旧手绘赛璐璐动画、柔和水彩感、细腻风景、温暖日常。",
    "FG-022": "蜘蛛侠平行宇宙动画风、漫画网点、粗黑轮廓、高饱和撞色、动态漫画感。",
}
HANDRAW_BASE = "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual"

styles_json = json.load(open("/tmp/styles.json"))
by_code = {x["number"]: x for x in styles_json}

def build(code, legacy, typ):
    src = by_code[code]
    traits = src["traits"]
    filled = False
    if not traits or traits.startswith("参考绘本作者") or traits.startswith("参考吉卜力"):
        traits = TRAIT_FILL[code]
        filled = True
    return {
        "id": code,
        "legacy": legacy,
        "name_en": src["generation_name"],
        "artist": src["reference"],
        "group": code[:2],
        "type": typ,
        "stage_count": 1,
        "needsRefImage": True,
        "tested": None,
        "refImage": f"{HANDRAW_BASE}/{code[:2]}/{code}.webp",
        "traits": traits,
    }, filled

entries = []
filled_list = []
for code, legacy, typ in NEW:
    e, filled = build(code, legacy, typ)
    entries.append(e)
    if filled:
        filled_list.append(code)
assert len(entries) == 20
print("styles built:", len(entries), "| traits filled from name:", filled_list)

# --- 1. packages/shared/catalog.js (JS module, template-literal refImage) ---
p = "/home/hatch/workspace/drawvox/packages/shared/catalog.js"
src = open(p).read()
js_lines = ["export const STYLES = ["]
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
js_lines.append("];")
new_block = "\n".join(js_lines)
src2, n = re.subn(r"export const STYLES = \[.*?\n\];", new_block, src, count=1, flags=re.S)
assert n == 1, "STYLES block not found in catalog.js"
src2 = src2.replace(
    "// 画风与姿势已按《目录选定_姿势20_画风10.md》（2026-11-09）定版。",
    "// 画风 20 个（2026-11-11 Perez 确认，替换原 10 个）；姿势仍按《目录选定_姿势20_画风10.md》（2026-11-09）定版。\n// 段数全部为 1（未实测的暂定值，沿用原选定文档 1* 惯例；扁平/极简风是两段候选，待实测定）。",
    1,
)
open(p, "w").write(src2)
print("catalog.js updated")

# --- 2. apps/api/src/index.js (Worker inline CATALOG, plain JSON) ---
p2 = "/home/hatch/workspace/drawvox/apps/api/src/index.js"
src = open(p2).read()
json_lines = ['  "styles": [']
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
new_block2 = "\n".join(json_lines)
src2, n = re.subn(r'  "styles": \[.*?\n  \],', new_block2, src, count=1, flags=re.S)
assert n == 1, "styles array not found in index.js"
open(p2, "w").write(src2)
print("index.js updated")

# --- 3. sanity: both files agree on ids, and index.js still parses as JS-ish ---
import subprocess
r = subprocess.run(["node", "--check", p2], capture_output=True, text=True)
print("node --check index.js:", r.returncode, r.stderr.strip()[:200])
ids_js = re.findall(r'\{ id: "([A-Z]{2}-\d+)"', open(p).read())
ids_idx = re.findall(r'"id": "([A-Z]{2}-\d+)"', open(p2).read())[:20]
print("catalog.js ids:", ids_js)
print("index.js ids:  ", ids_idx)
assert ids_js == ids_idx == [c for c, _, _ in NEW]
print("SYNC OK")
