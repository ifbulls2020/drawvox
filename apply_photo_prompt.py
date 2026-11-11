#!/usr/bin/env python3
"""Add the photo prompt branch to DrawVox generation prompts (2026-11-11).
FI styles (group "FI") use photographic language; FA-FH styles keep the
existing drawing language. Applied identically to:
  - packages/shared/prompt-template.js (buildGenerationRequest)
  - apps/api/src/index.js (Worker buildGenerationCall)
Each file keeps its own return statement and line order; only the shared
prompt lines change. Run from ~/workspace/drawvox.
"""
import subprocess

FILES = [
    "/home/hatch/workspace/drawvox/packages/shared/prompt-template.js",
    "/home/hatch/workspace/drawvox/apps/api/src/index.js",
]

PHOTO_BLOCK = """  // Photo styles (group FI): same recipe, photographic language instead of
  // drawing language. Marker is the style id prefix (group "FI").
  const isPhoto = style.group === "FI" || style.id.startsWith("FI-");
  const drawVerb = isPhoto ? "Photograph" : "Draw";
  const drawVerbLow = isPhoto ? "photograph" : "draw";
  const styleNoun = isPhoto ? "photographic style" : "drawing style";
  const styleKind = isPhoto ? "photographic style" : "hand-drawn style";
  const styleOnly = isPhoto ? "photographic look" : "drawing language";
"""

# (old, new, expected occurrences per file)
REPLACEMENTS = [
    (
        'const resolution = tier === "hd" ? "2k" : "1k";',
        'const resolution = tier === "hd" ? "2k" : "1k";\n\n' + PHOTO_BLOCK.rstrip("\n"),
        1,
    ),
    (
        " = TARGET STYLE only (hand-drawn style ${style.id}, ${style.name_en}): ${style.traits} Do not copy ${styleRef}'s subject, hairstyle, clothing, hand pose or composition — only its drawing language.",
        " = TARGET STYLE only (${styleKind} ${style.id}, ${style.name_en}): ${style.traits} Do not copy ${styleRef}'s subject, hairstyle, clothing, hand pose or composition — only its ${styleOnly}.",
        1,
    ),
    (
        "TARGET STYLE (hand-drawn style ${style.id}, ${style.name_en}): ${style.traits}",
        "TARGET STYLE (${styleKind} ${style.id}, ${style.name_en}): ${style.traits}",
        1,
    ),
    (
        "Draw this person as a hand-drawn character illustration in the ${style.id} style.",
        '${isPhoto ? "Photograph this person in the photographic style of " + style.id : "Draw this person as a hand-drawn character illustration in the " + style.id + " style"}.',
        1,
    ),
    (
        "Do NOT draw the mannequin itself: no joint circles, no blank cross face, no doll body — draw a real person with a face and hair.",
        'Do NOT ${isPhoto ? "include" : "draw"} the mannequin itself: no joint circles, no blank cross face, no doll body — ${drawVerbLow} a real person with a face and hair.',
        2,
    ),
    (
        'Redraw the person from ${rangeLabel(identityNos)} completely in the drawing style of ${styleRef}. STYLE IS THE TOP PRIORITY in this redraw.${fullBody ? (pose ? " Draw them full body in that exact pose, in the style of " + styleRef + "." : " Draw them full body, in the style of " + styleRef + ".") : " Draw them as an upper-body portrait, in the style of " + styleRef + "."}',
        '${isPhoto ? "Photograph the person from " + rangeLabel(identityNos) + " again, completely in the photographic style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this shot." : "Redraw the person from " + rangeLabel(identityNos) + " completely in the drawing style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this redraw."}${fullBody ? (pose ? " " + drawVerb + " them full body in that exact pose, in the style of " + styleRef + "." : " " + drawVerb + " them full body, in the style of " + styleRef + ".") : " " + drawVerb + " them as an upper-body portrait, in the style of " + styleRef + "."}',
        1,
    ),
    (
        'Draw the person from ${rangeLabel(identityNos)}${fullBody ? (pose ? " full body in that exact pose" : " full body") : " as an upper-body portrait"} in the drawing style of ${styleRef}. STYLE IS THE TOP PRIORITY.',
        '${drawVerb} the person from ${rangeLabel(identityNos)}${fullBody ? (pose ? " full body in that exact pose" : " full body") : " as an upper-body portrait"} in the ${styleNoun} of ${styleRef}. ${isPhoto ? "Photorealistic. " : ""}STYLE IS THE TOP PRIORITY.',
        1,
    ),
    (
        "Paint the background as: ${scene.fragment}, in the same hand-drawn style as the person,",
        '${isPhoto ? "Render" : "Paint"} the background as: ${scene.fragment}, in the same ${styleNoun} as the person,',
        1,
    ),
    (
        "Background: ${scene.fragment}, painted in the same hand-drawn style as the person.",
        'Background: ${scene.fragment}, ${isPhoto ? "shot" : "painted"} in the same ${styleNoun} as the person.',
        1,
    ),
    (
        "repainted in the same hand-drawn style as the person, recomposed to fill the whole frame",
        '${isPhoto ? "re-shot" : "repainted"} in the same ${styleNoun} as the person, recomposed to fill the whole frame',
        1,
    ),
    (
        "Paint the background from Image ${sceneUploadNo}, in the same hand-drawn style as the person,",
        '${isPhoto ? "Render" : "Paint"} the background from Image ${sceneUploadNo}, in the same ${styleNoun} as the person,',
        1,
    ),
]

for path in FILES:
    src = open(path).read()
    for old, new, expected in REPLACEMENTS:
        n = src.count(old)
        assert n == expected, f"{path}: expected {expected}x {old[:60]!r}, found {n}x"
        src = src.replace(old, new)
    open(path, "w").write(src)
    r = subprocess.run(["node", "--check", path], capture_output=True, text=True)
    print("node --check", path.split("/")[-1], ":", r.returncode, r.stderr.strip()[:200])
    assert r.returncode == 0

print("photo prompt branch applied to both files")

# --- sync check: the two function bodies must still agree except the
# known differences (fullBody placement + return statement) ---
import re

def extract(path, fname):
    src = open(path).read()
    start = src.index(f"function {fname}(")
    paren = src.index(")", src.index("(", start))
    i = src.index("{", paren)
    depth = 0
    j = i
    while True:
        ch = src[j]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return src[start:j + 1]
        j += 1

a = extract(FILES[0], "buildGenerationRequest").replace("buildGenerationRequest", "FN")
b = extract(FILES[1], "buildGenerationCall").replace("buildGenerationCall", "FN")
# normalize the two known drift spots: drop the fullBody line (placement
# differs) and collapse the return statement (shape differs) in both.
a = a.replace('  const fullBody = !!pose || framing === "full";\n', "")
b = b.replace('  const fullBody = !!pose || framing === "full";\n', "")
a = a[: a.index("  return")] + "  return { /* file-specific */ };\n}"
b = b[: b.index("  return")] + "  return { /* file-specific */ };\n}"
print("bodies in sync (modulo known drift):", a == b)
assert a == b
print("SYNC OK")
