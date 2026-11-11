/* Shared site-styled dialog for DrawVox (confirm / alert / prompt).
   Replaces the browser's native confirm()/alert()/prompt() everywhere:
   same warm styling as the rest of the site, and top-anchored — the card
   drops from near the top of the viewport instead of floating dead-center
   like the native popup. Promise-based; one dialog at a time.
   Loaded by dashboard.html and gallery.html before their own scripts. */
(function () {
  let overlay = null;
  let titleEl = null;
  let msgEl = null;
  let inputEl = null;
  let cancelBtn = null;
  let confirmBtn = null;
  let resolveFn = null;
  let mode = "alert";
  let prevOverflow = "";

  function cancelValue() {
    return mode === "prompt" ? null : mode === "confirm" ? false : undefined;
  }

  function close(value) {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.style.overflow = prevOverflow;
    const resolve = resolveFn;
    resolveFn = null;
    if (resolve) resolve(value);
  }

  function ensureDom() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "dv-overlay";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="dv-dialog" role="dialog" aria-modal="true">
        <div class="dv-title"></div>
        <div class="dv-msg"></div>
        <input class="dv-input" type="text" hidden>
        <div class="dv-actions">
          <button type="button" class="btn btn-ghost dv-cancel">Cancel</button>
          <button type="button" class="btn dv-ok">OK</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    titleEl = overlay.querySelector(".dv-title");
    msgEl = overlay.querySelector(".dv-msg");
    inputEl = overlay.querySelector(".dv-input");
    cancelBtn = overlay.querySelector(".dv-cancel");
    confirmBtn = overlay.querySelector(".dv-ok");
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(cancelValue()); });
    cancelBtn.addEventListener("click", () => close(cancelValue()));
    confirmBtn.addEventListener("click", () => close(mode === "prompt" ? inputEl.value : true));
    inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") close(inputEl.value); });
    document.addEventListener("keydown", (e) => {
      if (overlay && !overlay.hidden && e.key === "Escape") close(cancelValue());
    });
  }

  function open(kind, opts) {
    ensureDom();
    if (!overlay.hidden) close(cancelValue()); // one dialog at a time
    mode = kind;
    const { title, message, confirmLabel, cancelLabel, danger, placeholder, value } = opts || {};
    titleEl.textContent = title || "";
    titleEl.style.display = title ? "" : "none";
    msgEl.textContent = message || "";
    msgEl.style.display = message ? "" : "none";
    inputEl.hidden = kind !== "prompt";
    if (kind === "prompt") {
      inputEl.value = value || "";
      inputEl.placeholder = placeholder || "";
    }
    confirmBtn.textContent = confirmLabel || "OK";
    confirmBtn.className = danger ? "btn btn-danger dv-ok" : "btn dv-ok";
    cancelBtn.hidden = kind === "alert";
    if (cancelLabel) cancelBtn.textContent = cancelLabel;
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    overlay.hidden = false;
    if (kind === "prompt") inputEl.focus();
    else confirmBtn.focus();
    return new Promise((resolve) => { resolveFn = resolve; });
  }

  // confirm: resolves true (OK) / false (cancel). prompt: resolves the typed
  // string ("" when left empty) / null (cancel). alert: resolves undefined.
  window.showConfirm = (opts) => open("confirm", opts);
  window.showAlert = (opts) => open("alert", opts);
  window.showPrompt = (opts) => open("prompt", opts);
})();
