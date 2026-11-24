/* Shared share / download helpers for DrawVox (public gallery + My Gallery).
   Loaded by gallery.html and dashboard.html after modal.js.
   - downloadImage: fetch the file (CORS + credentials, /api/files sends
     Access-Control-Allow-Origin for drawvox.com/www) -> blob -> save via
     a[download]. The plain download attribute on a link would NOT work
     here: the file lives cross-origin on api.drawvox.com and the Worker
     serves it Content-Disposition: inline.
   - openShareMenu: X-style popover anchored to a button (Copy link /
     Copy photo link / Share on X / native Share / Download).
   - bindImageMenu: custom right-click / mobile long-press menu on a detail
     image (Copy photo link / Download / Open in new tab). Grid images are
     NOT bound, so the browser's native "Copy image address / Save image"
     still works there; detail images are real <img src="direct file URL">
     too, so the address is always reachable.
   showAlert comes from modal.js (loaded before this file). */
(function () {
  const API = "https://api.drawvox.com";

  function photoUrl(fileUrl) {
    return fileUrl && fileUrl.indexOf("http") === 0 ? fileUrl : API + fileUrl;
  }
  function extFromType(ct) {
    if (ct === "image/jpeg") return "jpg";
    if (ct === "image/webp") return "webp";
    if (ct === "image/gif") return "gif";
    return "png";
  }
  async function fetchBlob(fileUrl) {
    const url = photoUrl(fileUrl);
    // cache: "no-store" is the fix for a real browser bug (2026-11-12):
    // the file was already cached by the <img> load WITHOUT any CORS
    // headers (no Origin on an <img> request, so the Worker sends none),
    // and a normal fetch() then reuses that cached copy and fails the
    // CORS check instead of going to the network. Bypassing the cache
    // entirely makes the download always fetch a fresh CORS-valid
    // response; the bytes are being saved to disk anyway, so skipping
    // the read cache costs nothing.
    // First try with the session cookie (needed for your own unpublished
    // images). If that fails, retry once without credentials — published
    // images need no auth, and this also sidesteps cookie/CORS problems
    // (stale session, blocked third-party cookies, transient network blip).
    let r = null;
    let firstErr = null;
    try { r = await fetch(url, { credentials: "include", cache: "no-store" }); }
    catch (err) { firstErr = err; }
    if (!r || !r.ok) {
      try {
        const r2 = await fetch(url, { cache: "no-store" });
        if (r2.ok) r = r2;
        else if (!r) { const e = new Error("fetch_failed:" + r2.status); e.status = r2.status; throw e; }
        // else: keep the first failure; thrown below
      } catch (err) { if (!r) throw err; /* else fall through to first failure */ }
    }
    if (!r || !r.ok) {
      if (r) { const e = new Error("fetch_failed:" + r.status); e.status = r.status; throw e; }
      throw firstErr || new Error("fetch_failed:network");
    }
    return { blob: await r.blob(), type: r.headers.get("content-type") || "image/png" };
  }
  // Specific failure reason for download errors (replaces the one generic
  // "Couldn't download" message, so a real failure can be diagnosed).
  function downloadErrorMessage(err) {
    const s = err && err.status;
    if (s === 401) return "Please sign in again, then try downloading.";
    if (s === 403) return "This image isn't available for download right now.";
    if (s === 404) return "This image file is missing — it may have been removed.";
    return "Couldn't download that image. Check your connection and try again.";
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (err) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0;";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch (err2) { return false; }
    }
  }

  let toastEl = null;
  let toastTimer = null;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "dv-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1800);
  }

  let openedAt = 0;
  function closeMenu() {
    document.querySelectorAll(".dv-share-menu").forEach((m) => m.remove());
    document.removeEventListener("click", onDocClick, true);
    document.removeEventListener("keydown", onDocKey, true);
  }
  // Ignore the click that (long-)pressed the image open: on touch the
  // touchend click lands right after the menu opens and would close it.
  function onDocClick(e) {
    if (Date.now() - openedAt < 350) return;
    if (!e.target.closest(".dv-share-menu")) closeMenu();
  }
  function onDocKey(e) { if (e.key === "Escape") closeMenu(); }

  function showMenu(items, x, y) {
    closeMenu();
    const menu = document.createElement("div");
    menu.className = "dv-share-menu";
    menu.setAttribute("role", "menu");
    for (const it of items) {
      if (it.hint) {
        const h = document.createElement("div");
        h.className = "dv-share-hint";
        h.textContent = it.hint;
        menu.appendChild(h);
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dv-share-item";
      b.setAttribute("role", "menuitem");
      const ic = document.createElement("span");
      ic.className = "dv-share-ic";
      ic.textContent = it.icon || "";
      const lb = document.createElement("span");
      lb.textContent = it.label;
      b.appendChild(ic);
      b.appendChild(lb);
      b.addEventListener("click", async () => {
        closeMenu();
        try { await it.onClick(); } catch (err) { console.error(err); }
      });
      menu.appendChild(b);
    }
    document.body.appendChild(menu);
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + "px";
    openedAt = Date.now();
    document.addEventListener("click", onDocClick, true);
    document.addEventListener("keydown", onDocKey, true);
    return menu;
  }

  async function downloadImage(fileUrl, filenameBase) {
    const { blob, type } = await fetchBlob(fileUrl);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filenameBase + "." + extFromType(type);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // opts: { title, text, deepLink|null, photoUrl, fileUrl, filenameBase, unpublished }
  // deepLink is null for unpublished images: there is no public page for
  // them, so Copy link / Share on X are left out (the photo link itself
  // still works for the owner while signed in — the hint says so).
  function openShareMenu(anchorEl, opts) {
    const items = [];
    if (opts.unpublished) {
      items.push({ hint: "Not published yet — the photo link below only works for you while signed in. Share it to the gallery to get a public link." });
    }
    if (opts.deepLink) {
      items.push({
        label: "Copy link", icon: "🔗",
        onClick: async () => {
          if (await copyText(opts.deepLink)) toast("Link copied");
          else showAlert({ message: "Couldn't copy the link." });
        },
      });
    }
    items.push({
      label: "Copy photo link", icon: "🖼",
      onClick: async () => {
        if (await copyText(opts.photoUrl)) toast("Photo link copied");
        else showAlert({ message: "Couldn't copy the photo link." });
      },
    });
    if (opts.deepLink) {
      items.push({
        label: "Share on X", icon: "𝕏",
        onClick: () => {
          window.open(
            "https://twitter.com/intent/tweet?text=" + encodeURIComponent(opts.text || opts.title || "Made with DrawVox") +
            "&url=" + encodeURIComponent(opts.photoUrl),
            "_blank", "noopener");
        },
      });
    }
    if (navigator.share) {
      items.push({
        label: "Share…", icon: "↗",
        onClick: async () => {
          try {
            const { blob, type } = await fetchBlob(opts.fileUrl);
            const file = new File([blob], opts.filenameBase + "." + extFromType(type), { type });
            if (navigator.canShare && !navigator.canShare({ files: [file] })) throw new Error("cant_share_files");
            await navigator.share({ files: [file], title: opts.title || "DrawVox", text: opts.text || "" });
          } catch (err) {
            if (err && err.name === "AbortError") return; // user dismissed the sheet
            if (opts.deepLink && (await copyText(opts.deepLink))) toast("Sharing isn't available here — link copied instead");
            else showAlert({ message: "Sharing isn't available here." });
          }
        },
      });
    }
    items.push({
      label: "Download image", icon: "↓",
      onClick: async () => {
        try { await downloadImage(opts.fileUrl, opts.filenameBase); }
        catch (err) {
          showAlert({ message: downloadErrorMessage(err) });
        }
      },
    });
    const r = anchorEl.getBoundingClientRect();
    showMenu(items, r.left, r.bottom + 8);
  }

  // Custom right-click / mobile long-press menu on a detail-view <img>.
  // opts are stored on the element and read at event time, so one persistent
  // image (dashboard lightbox) can be rebound for each new output.
  // opts: { photoUrl, fileUrl, filenameBase }
  function bindImageMenu(imgEl, opts) {
    if (!imgEl) return;
    imgEl._dvMenuOpts = opts;
    if (imgEl.dataset.dvMenuBound) return;
    imgEl.dataset.dvMenuBound = "1";
    const itemsFor = (o) => ([
      {
        label: "Copy photo link", icon: "🖼",
        onClick: async () => {
          if (await copyText(o.photoUrl)) toast("Photo link copied");
          else showAlert({ message: "Couldn't copy the photo link." });
        },
      },
      {
        label: "Download image", icon: "↓",
        onClick: async () => {
          try { await downloadImage(o.fileUrl, o.filenameBase); }
          catch (err) { showAlert({ message: downloadErrorMessage(err) }); }
        },
      },
      {
        label: "Open image in new tab", icon: "↗",
        onClick: () => window.open(o.photoUrl, "_blank", "noopener"),
      },
    ]);
    imgEl.addEventListener("contextmenu", (e) => {
      const o = imgEl._dvMenuOpts;
      if (!o) return;
      e.preventDefault();
      showMenu(itemsFor(o), e.clientX, e.clientY);
    });
    // Mobile long-press (~550 ms, no move): open the same menu at the touch point.
    let timer = null;
    let sx = 0;
    let sy = 0;
    imgEl.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      sx = t.clientX;
      sy = t.clientY;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const o = imgEl._dvMenuOpts;
        if (!o) return;
        showMenu(itemsFor(o), sx, sy);
      }, 550);
    }, { passive: true });
    const cancel = () => clearTimeout(timer);
    imgEl.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) cancel();
    }, { passive: true });
    imgEl.addEventListener("touchend", cancel);
    imgEl.addEventListener("touchcancel", cancel);
  }

  window.DVShare = { photoUrl, downloadImage, downloadErrorMessage, openShareMenu, bindImageMenu, copyText, toast, closeMenu };
})();
