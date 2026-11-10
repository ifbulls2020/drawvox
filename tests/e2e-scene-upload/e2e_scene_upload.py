#!/usr/bin/env python3
"""DrawVox scene-upload e2e (no-crop v1): uploads two scene photos through
POST /api/scenes, runs one one-stage + one two-stage job with scene_upload_id,
and checks the negatives (conflicting scene, unknown/cross-user upload,
bad ratio, bad size). Same transport notes as the 2c harness: GETs retry;
POSTs are never blind-retried (reconciled via D1). No secrets in this script."""
import hashlib
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = "https://api.drawvox.com"
ACCT = "d415c627a9fa14e3626dbe26118f30e0"
DB = "eb348ff7-689e-4a81-9d39-c5c062b73976"
CF = os.path.expanduser("~/workspace/custom-connectors/custom.cloudflare/bin/cf.py")
EMAIL1 = "scene-upload-test@drawvox.dev"
EMAIL2 = "scene-upload-test2@drawvox.dev"
CODE = "123456"
FRONT = os.path.expanduser("~/workspace/apimart-test/out_084_girl.png")
SIDE = os.path.expanduser("~/workspace/apimart-test/out_108_girl.png")
BEACH = os.path.expanduser("~/workspace/drawvox/apps/web/scenes/beach.jpg")
OUTDIR = os.path.expanduser("~/workspace/drawvox-scene-upload-test")

COOKIE = None  # set by login(); swapped when switching users


def call(method, path, body=None, headers=None, raw=None, content_type=None):
    url = BASE + path
    data = raw
    hdrs = dict(headers or {})
    hdrs.setdefault(
        "User-Agent",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    )
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    elif content_type:
        hdrs["Content-Type"] = content_type
    if COOKIE:
        hdrs["Cookie"] = COOKIE
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    attempts = 3 if method == "GET" else 1
    last_exc = None
    for attempt in range(attempts):
        try:
            with urllib.request.build_opener().open(req, timeout=120) as resp:
                return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers
        except Exception as e:
            last_exc = e
            print(f"transport {method} {path} attempt {attempt + 1}: {type(e).__name__}", flush=True)
            time.sleep(5)
    raise last_exc


def jbody(raw):
    try:
        return json.loads(raw.decode())
    except Exception:
        return {"_raw": raw[:300].decode(errors="replace")}


def expect(name, cond, detail=""):
    print(f"[{'OK ' if cond else 'FAIL'}] {name} {detail}", flush=True)
    if not cond:
        raise SystemExit(f"FAILED: {name} {detail}")


def d1(sql, params=None):
    body = json.dumps({"sql": sql, "params": params or []})
    out = subprocess.run(
        ["python3", CF, "POST",
         f"/accounts/{ACCT}/d1/database/{DB}/query", body],
        capture_output=True, text=True, timeout=120)
    text = out.stdout
    d = json.loads(text[text.find("{"):])
    if not d.get("success"):
        raise RuntimeError(f"D1 failed: {sql[:120]} -> {d}")
    return d["result"][0]


def d1_rows(sql, params=None):
    return d1(sql, params).get("results", [])


def plant_code(email):
    d1("DELETE FROM auth_codes WHERE email = ? AND consumed_at IS NULL", [email])
    code_hash = hashlib.sha256(f"{CODE}:{email}".encode()).hexdigest()
    now = int(time.time() * 1000)
    d1("INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at) "
       "VALUES (?, ?, ?, '127.0.0.1', ?, ?)",
       [str(uuid.uuid4()), email, code_hash, now, now + 10 * 60 * 1000])


def login(email):
    global COOKIE
    for attempt in range(6):
        plant_code(email)
        try:
            s, raw, hdrs = call("POST", "/api/auth/verify", {"email": email, "code": CODE})
        except Exception as e:
            print(f"login verify transport error, re-planting (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(10)
            continue
        d = jbody(raw)
        expect(f"verify {email} 200", s == 200, f"status={s} {d}")
        set_cookie = hdrs.get("Set-Cookie", "") if hasattr(hdrs, "get") else ""
        COOKIE = set_cookie.split(";")[0] if "dv_session=" in set_cookie else COOKIE
        expect("session cookie set", COOKIE and COOKIE.startswith("dv_session="))
        return d["user"]["id"], COOKIE
    raise SystemExit(f"FAILED: verify {email} after 6 attempts")


def post_or_reconcile(path, body, table, where_sql, where_params, label):
    try:
        s, raw, _ = call("POST", path, body)
        return s, jbody(raw)
    except Exception as e:
        print(f"{label}: transport error on POST, reconciling via D1: {e}", flush=True)
    rows = d1_rows(where_sql, where_params)
    if rows:
        print(f"{label}: found already-created row in D1: {rows[0]}", flush=True)
        if table == "jobs":
            s, raw, _ = call("GET", f"/api/jobs/{rows[0]['id']}")
            d = jbody(raw)
            s2, raw2, _ = call("GET", "/api/billing/balance")
            bal = jbody(raw2).get("balance")
            return 201, {"job": d.get("job"), "balance": bal}
        if table == "characters":
            s, raw, _ = call("GET", "/api/billing/balance")
            d = jbody(raw)
            return 201, {"character": {"id": rows[0]["id"]}, "balance": d.get("balance")}
    s, raw, _ = call("POST", path, body)
    return s, jbody(raw)


def post_expect_error(path, body, label):
    last = None
    for attempt in range(3):
        try:
            s, raw, _ = call("POST", path, body)
            return s, jbody(raw)
        except Exception as e:
            last = e
            print(f"{label}: transport error, retrying (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(5)
    raise last


def multipart(path, field="file", filename=None, extra=None):
    boundary = "----e2e" + uuid.uuid4().hex
    filename = filename or os.path.basename(path)
    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    with open(path, "rb") as fh:
        content = fh.read()
    parts = []
    for k, v in (extra or {}).items():
        parts.append(("--" + boundary).encode())
        parts.append(f'Content-Disposition: form-data; name="{k}"'.encode())
        parts.append(b"")
        parts.append(v.encode())
    parts.append(("--" + boundary).encode())
    parts.append(
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"'.encode()
    )
    parts.append(f"Content-Type: {mime}".encode())
    parts.append(b"")
    parts.append(content)
    parts.append(("--" + boundary + "--").encode())
    return b"\r\n".join(parts), f"multipart/form-data; boundary={boundary}"


def upload_photo(char_id, slot, path):
    """Photo upload with reconcile: the endpoint upserts by slot, so a
    transport drop after the server already stored the file is harmless —
    re-check D1 before retrying."""
    for attempt in range(3):
        body, ct = multipart(path, field="file", extra={"slot": slot})
        try:
            s, raw, _ = call("POST", f"/api/characters/{char_id}/photos", raw=body, content_type=ct)
            return s, jbody(raw)
        except Exception as e:
            print(f"upload {slot} transport error (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(5)
            rows = d1_rows("SELECT id FROM photos WHERE character_id = ? AND slot = ?",
                           [char_id, slot])
            if rows:
                print(f"upload {slot}: already stored (D1 reconcile)", flush=True)
                return 201, {"photo": {"id": rows[0]["id"]}}
    raise RuntimeError(f"upload {slot} failed after 3 attempts")


def upload_scene(path, width, height):
    """Scene upload with retry on transport drops. A retry after a
    dropped-but-stored upload leaves an orphan row; cleanup removes all
    test-user scene_uploads, so this is safe."""
    last = None
    for attempt in range(3):
        body, ct = multipart(path, field="file",
                             extra={"width": str(width), "height": str(height)})
        try:
            s, raw, _ = call("POST", "/api/scenes", raw=body, content_type=ct)
            return s, jbody(raw)
        except Exception as e:
            last = e
            print(f"upload scene transport error (attempt {attempt + 1}): {e}", flush=True)
            time.sleep(5)
    raise last


def curl_download(path, out_file):
    for attempt in range(3):
        r = subprocess.run(
            ["curl", "-s", "-S", "--retry", "3", "--retry-all-errors",
             "--retry-delay", "5", "-o", out_file, "-w", "%{http_code} %{size_download}",
             "-H", f"Cookie: {COOKIE}",
             "-H", "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
             BASE + path],
            capture_output=True, text=True, timeout=300)
        print(f"curl {path} attempt {attempt + 1}: {r.stdout.strip()} err={r.stderr.strip()[:200]}",
              flush=True)
        if r.returncode == 0:
            code, size = r.stdout.strip().split()
            if code == "200" and int(size) > 10000:
                with open(out_file, "rb") as fh:
                    head = fh.read(8)
                if head == b"\x89PNG\r\n\x1a\n":
                    return int(size)
        time.sleep(5)
    raise RuntimeError(f"curl download failed: {path}")


def poll_job(job_id, timeout_min=12):
    deadline = time.time() + timeout_min * 60
    while time.time() < deadline:
        s, raw, _ = call("GET", f"/api/jobs/{job_id}")
        d = jbody(raw)
        job = d.get("job", {})
        print(f"poll {job_id[:8]} status={job.get('status')} stage={job.get('stage')} "
              f"error={job.get('error')}", flush=True)
        if job.get("status") in ("done", "failed"):
            return job
        time.sleep(30)
    raise SystemExit(f"FAILED: job {job_id} did not finish in {timeout_min} min")


def balance():
    s, raw, _ = call("GET", "/api/billing/balance")
    expect("balance 200", s == 200, f"status={s}")
    return jbody(raw).get("balance")


def main():
    global COOKIE
    os.makedirs(OUTDIR, exist_ok=True)
    # Test images for the server-side guards: 1200x300 (4:1) and 100x100.
    from PIL import Image
    wide = "/tmp/scu_wide.jpg"
    tiny = "/tmp/scu_tiny.jpg"
    Image.open(BEACH).resize((1200, 300)).save(wide, "JPEG", quality=85)
    Image.new("RGB", (100, 100), (200, 100, 80)).save(tiny, "JPEG", quality=85)

    uid1, cookie1 = login(EMAIL1)
    uid2, cookie2 = login(EMAIL2)
    print(f"user1={uid1} user2={uid2}")
    COOKIE = cookie1
    expect("fresh balance 30", balance() == 30, f"got {balance()}")

    # Character (10 pts) + front/side photos.
    s, d = post_or_reconcile(
        "/api/characters", {"name": "SceneUp"}, "characters",
        "SELECT id FROM characters WHERE user_id = ? AND name = ? AND deleted_at IS NULL",
        [uid1, "SceneUp"], "create character")
    expect("create character 201", s == 201, f"status={s} {d}")
    char_id = d["character"]["id"]
    expect("balance 20 after character", d.get("balance") == 20, f"got {d.get('balance')}")
    for slot, path in (("front", FRONT), ("side", SIDE)):
        s, d = upload_photo(char_id, slot, path)
        expect(f"upload {slot} 201", s == 201, f"status={s} {d}")

    # Upload scene A (beach 480x640) and B (girl portrait 768x1024).
    s, d = upload_scene(BEACH, 480, 640)
    expect("upload scene A 201", s == 201, f"status={s} {d}")
    scene_a = d["scene_upload"]["id"]
    expect("scene A preview url", d["scene_upload"]["preview_url"].startswith("/api/files/users/"))
    s, d = upload_scene(SIDE, 768, 1024)
    expect("upload scene B 201", s == 201, f"status={s} {d}")
    scene_b = d["scene_upload"]["id"]

    # Server-side guards.
    s, d = upload_scene(wide, 1200, 300)
    expect("4:1 photo rejected", s == 400 and d.get("error") == "bad_scene_ratio",
           f"status={s} {d}")
    s, d = upload_scene(tiny, 100, 100)
    expect("100px photo rejected", s == 400 and d.get("error") == "bad_scene_size",
           f"status={s} {d}")

    # Job negatives.
    base_job = {"character_id": char_id, "style_id": "FD-010", "pose_id": "P015",
                "outfit_id": "own-clothes", "tier": "standard", "framing": "full", "ratio": "3:4"}
    s, d = post_expect_error("/api/jobs", {**base_job, "scene_id": "beach", "scene_upload_id": scene_a},
                             "conflicting scene")
    expect("scene_id + scene_upload_id -> 400 conflicting_scene",
           s == 400 and d.get("error") == "conflicting_scene", f"status={s} {d}")
    s, d = post_expect_error("/api/jobs", {**base_job, "scene_upload_id": str(uuid.uuid4())},
                             "unknown upload")
    expect("unknown upload -> 400 invalid_scene_upload",
           s == 400 and d.get("error") == "invalid_scene_upload", f"status={s} {d}")
    COOKIE = cookie2
    s, d = post_expect_error("/api/jobs", {**base_job, "scene_upload_id": scene_a},
                             "cross-user upload")
    expect("other user's upload -> 400 invalid_scene_upload (user2 has no character, "
           "but scene validation runs first)", s == 400 and d.get("error") == "invalid_scene_upload",
           f"status={s} {d}")
    COOKIE = cookie1

    # Job A: one-stage, beach scene, 9:16 output (beach is 3:4 portrait -> recompose).
    s, d = post_or_reconcile(
        "/api/jobs",
        {**base_job, "ratio": "9:16", "scene_upload_id": scene_a},
        "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND scene_upload_id = ? AND status IN ('queued','running','done')",
        [uid1, scene_a], "job A")
    expect("job A 201", s == 201, f"status={s} {d}")
    job_a = d["job"]
    expect("job A cost 2", job_a["points_cost"] == 2, f"got {job_a['points_cost']}")
    recipe_a = d1_rows("SELECT recipe_version FROM jobs WHERE id = ?", [job_a["id"]])[0]["recipe_version"]
    expect("job A recipe ends -scu-v1", recipe_a.endswith("-scu-v1"), f"got {recipe_a}")
    expect("job A carries scene_upload_id", job_a.get("scene_upload_id") == scene_a)
    expect("balance 18 after job A", d.get("balance") == 18, f"got {d.get('balance')}")
    job_a = poll_job(job_a["id"])
    expect("job A done", job_a["status"] == "done", f"status={job_a['status']} error={job_a.get('error')}")
    size = curl_download(job_a["output"]["file_url"], os.path.join(OUTDIR, "jobA_beach_9x16.png"))
    print(f"job A output: {size} bytes")

    # Job B: two-stage, girl-portrait scene (people-line stress), 3:4.
    s, d = post_or_reconcile(
        "/api/jobs",
        {"character_id": char_id, "style_id": "FD-026", "pose_id": "P030",
         "outfit_id": "own-clothes", "tier": "standard", "framing": "full",
         "ratio": "3:4", "scene_upload_id": scene_b},
        "jobs",
        "SELECT id FROM jobs WHERE user_id = ? AND scene_upload_id = ? AND status IN ('queued','running','done')",
        [uid1, scene_b], "job B")
    expect("job B 201", s == 201, f"status={s} {d}")
    job_b = d["job"]
    expect("job B cost 4", job_b["points_cost"] == 4, f"got {job_b['points_cost']}")
    recipe_b = d1_rows("SELECT recipe_version FROM jobs WHERE id = ?", [job_b["id"]])[0]["recipe_version"]
    expect("job B recipe ends -scu-v1", recipe_b.endswith("-scu-v1"), f"got {recipe_b}")
    expect("balance 14 after job B", d.get("balance") == 14, f"got {d.get('balance')}")
    job_b = poll_job(job_b["id"])
    expect("job B done", job_b["status"] == "done", f"status={job_b['status']} error={job_b.get('error')}")
    size = curl_download(job_b["output"]["file_url"], os.path.join(OUTDIR, "jobB_girlscene_3x4.png"))
    print(f"job B output: {size} bytes")
    # Stage-1 anchor must be white-bg (scene never enters stage 1).
    rows = d1_rows("SELECT stage_ref FROM jobs WHERE id = ?", [job_b["id"]])
    anchor_key = rows[0]["stage_ref"] if rows else None
    expect("job B has a stage-1 anchor", bool(anchor_key), f"stage_ref={anchor_key}")
    size = curl_download(f"/api/files/{anchor_key}", os.path.join(OUTDIR, "jobB_anchor.png"))
    print(f"job B anchor: {size} bytes")

    # Gallery still empty (uploads never publish anything).
    s, raw, _ = call("GET", "/api/gallery?limit=24")
    expect("gallery still empty", s == 200 and jbody(raw).get("total") == 0,
           f"status={s} {jbody(raw).get('total')}")
    print(f"E2E_SCENE_UPLOAD_ALL_OK user1={uid1} jobA={job_a['id']} jobB={job_b['id']}")


if __name__ == "__main__":
    main()
