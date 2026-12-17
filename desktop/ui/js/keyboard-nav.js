(function () {
  "use strict";
  /* ==========================================================================
     KEYBOARD NAVIGATION LAYER (Windows desktop)
     - Unifica navegación por teclado en toda la interfaz:
       * Tab / Shift+Tab: recorre todos los controles visibles de la pantalla.
       * Flechas: navegación espacial dentro de modales/overlays de escritorio.
       * Enter / Espacio: activa el elemento enfocado.
       * Escape: cierra overlay/modal o sale del campo de texto.
       * F1: muestra/oculta la ayuda de atajos de teclado.
     - Gestiona el foco de los modales añadidos para mouse (tutorial, catálogo,
       videoteca/IPTV/radio, multi-servidor, transmitir DLNA, menús popup).
     - Mantiene el sistema .is-focused de la app webOS y añade foco visible.
     ========================================================================== */

  var HELP_ID = "kb-help-overlay";
  var helpEl = null;
  var activeRoot = null;
  var activeInfo = null;
  var modalFocus = null;
  var lastFocusByRoot = [];
  var syncTimer = null;

  function isEditable(el) {
    if (!el) return false;
    var tag = String(el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || !!el.isContentEditable;
  }

  function isNativeFocusable(el) {
    if (!el) return false;
    var tag = String(el.tagName || "").toLowerCase();
    if (tag === "button" || tag === "input" || tag === "select" || tag === "textarea") return true;
    if (tag === "a" && el.hasAttribute("href")) return true;
    return false;
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled) return false;
    var style;
    try { style = window.getComputedStyle(el); } catch (_) { style = null; }
    if (style && (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse")) return false;
    if (el.closest && el.closest('[hidden], [aria-hidden="true"]')) return false;
    var rects = el.getClientRects();
    if (!rects || !rects.length) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  var CANDIDATE_SELECTOR =
    'button, input:not([type="hidden"]), select, textarea, a[href], [role="button"], ' +
    '[tabindex]:not([tabindex="-1"]), .focusable';

  function collect(root) {
    if (!root) return [];
    var raw = root.querySelectorAll(CANDIDATE_SELECTOR);
    var out = [];
    var seen = [];
    for (var i = 0; i < raw.length; i++) {
      var el = raw[i];
      if (seen.indexOf(el) !== -1) continue;
      if (!isVisible(el)) continue;
      // Los elementos .focusable de tipo div/span sin tabindex siguen siendo válidos.
      if (el.tabIndex === -1 && !el.classList.contains("focusable") && !isNativeFocusable(el)) continue;
      seen.push(el);
      out.push(el);
    }
    return out;
  }

  function rootContains(root, el) {
    return !!(root && el && root.contains(el));
  }

  function getActiveAppDialog() {
    try {
      if (window.DialogManager && typeof window.DialogManager.getActiveDialog === "function") {
        var d = window.DialogManager.getActiveDialog();
        if (d && d.el && isVisible(d.el)) return d.el;
      }
    } catch (_) {}
    return null;
  }

  function getModal() {
    if (helpEl && helpEl.classList.contains("is-open")) {
      return {
        root: helpEl,
        kind: "help",
        initial: function (root) { return root.querySelector(".kb-help-close") || collect(root)[0]; },
        close: function () { closeHelp(); }
      };
    }
    var ob = document.getElementById("stv-onboarding-bg");
    if (ob && isVisible(ob)) {
      return {
        root: ob,
        kind: "onboarding",
        initial: function (root) {
          return root.querySelector("#stv-ob-next") || root.querySelector(".stv-ob-btn-pri") || collect(root)[0];
        },
        close: function () {
          var skip = ob.querySelector("#stv-ob-skip");
          if (skip) skip.click();
        }
      };
    }
    var sp = document.getElementById("stv-sp-modal");
    if (sp && isVisible(sp)) {
      return {
        root: sp,
        kind: "modal",
        initial: function (root) {
          return root.querySelector("#stv-sp-name") || root.querySelector("#stv-sp-url") ||
            root.querySelector("#stv-sp-m3u-url") || root.querySelector("#stv-sp-json-url") ||
            root.querySelector("#stv-tv-done") || root.querySelector(".stv-sp-btn-pri") ||
            root.querySelector("#stv-sp-close") || collect(root)[0];
        },
        close: function () {
          var btn = sp.querySelector("#stv-sp-close");
          if (btn) btn.click(); else if (sp.parentNode) sp.parentNode.removeChild(sp);
        }
      };
    }
    var cat = document.getElementById("desktop-catalog-overlay");
    if (cat && cat.classList.contains("is-open")) {
      var drawer = document.getElementById("dcat-ep-drawer");
      if (drawer && drawer.classList.contains("is-open")) {
        return {
          root: drawer,
          kind: "drawer",
          initial: function (root) { return root.querySelector(".dcat-ep-card") || root.querySelector("#dcat-ep-back") || collect(root)[0]; },
          close: function () {
            var back = drawer.querySelector("#dcat-ep-back");
            if (back) back.click(); else drawer.classList.remove("is-open");
          }
        };
      }
      return {
        root: cat,
        kind: "catalog",
        initial: function (root) { return root.querySelector("#dcat-search") || collect(root)[0]; },
        close: function () {
          var btn = cat.querySelector("#dcat-close");
          if (btn) btn.click(); else cat.classList.remove("is-open");
        }
      };
    }
    var dvr = document.getElementById("dvr-overlay");
    if (dvr && dvr.classList.contains("is-open")) {
      return {
        root: dvr,
        kind: "dvr",
        initial: function (root) { return root.querySelector("#dvr-search") || collect(root)[0]; },
        close: function () {
          var btn = dvr.querySelector("#dvr-close");
          if (btn) btn.click(); else dvr.classList.remove("is-open");
        }
      };
    }
    var cast = document.getElementById("desktop-cast-overlay");
    if (cast && cast.classList.contains("is-open")) {
      return {
        root: cast,
        kind: "cast",
        initial: function (root) { return root.querySelector("#desktop-cast-close") || collect(root)[0]; },
        close: function () {
          var btn = cast.querySelector("#desktop-cast-close");
          if (btn) btn.click(); else cast.classList.remove("is-open");
        }
      };
    }
    var notice = document.querySelector(".win7-notice-overlay.is-open");
    if (notice && isVisible(notice)) {
      return {
        root: notice,
        kind: "modal",
        initial: function (root) { return root.querySelector("button") || collect(root)[0]; },
        close: function () {
          var btn = notice.querySelector("button");
          if (btn) btn.click(); else notice.classList.remove("is-open");
        }
      };
    }
    var popups = [
      "#dvr-theme-menu.is-open",
      "#dpb-speed-menu.is-open",
      "#gp-audio-menu.is-open",
      "#gp-qual-menu.is-open",
      "#gp-cc-menu.is-open"
    ];
    for (var p = 0; p < popups.length; p++) {
      var menu = document.querySelector(popups[p]);
      if (menu && isVisible(menu)) {
        return {
          root: menu,
          kind: "popup",
          initial: function (root) {
            return root.querySelector(".is-active") || root.querySelector("button, [role=button], .focusable") || collect(root)[0];
          },
          close: function () { menu.classList.remove("is-open"); }
        };
      }
    }
    return null;
  }

  function pickInitial(info) {
    if (!info) return null;
    var list = collect(info.root);
    if (!list.length) return null;
    try {
      if (typeof info.initial === "function") {
        var el = info.initial(info.root);
        if (el && list.indexOf(el) !== -1) return el;
      }
    } catch (_) {}
    return list[0];
  }

  function focusModalEl(el) {
    if (!el) return;
    if (modalFocus && modalFocus !== el) modalFocus.classList.remove("kb-focus");
    modalFocus = el;
    el.classList.add("kb-focus");
    if (!isNativeFocusable(el) && !el.hasAttribute("tabindex")) {
      try { el.setAttribute("tabindex", "-1"); } catch (_) {}
    }
    try { el.focus({ preventScroll: true }); } catch (_) { try { el.focus(); } catch (__) {} }
    try { el.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) {}
  }

  function rememberFocus(root, el) {
    if (!root || !el) return;
    for (var i = 0; i < lastFocusByRoot.length; i++) {
      if (lastFocusByRoot[i].root === root) { lastFocusByRoot[i].el = el; return; }
    }
    lastFocusByRoot.push({ root: root, el: el });
  }

  function getRememberedFocus(root) {
    for (var i = 0; i < lastFocusByRoot.length; i++) {
      if (lastFocusByRoot[i].root === root) {
        var el = lastFocusByRoot[i].el;
        if (el && el.isConnected && isVisible(el)) return el;
      }
    }
    return null;
  }

  function clearModalFocus() {
    if (modalFocus) {
      try { modalFocus.classList.remove("kb-focus"); } catch (_) {}
    }
    modalFocus = null;
  }

  function syncModal(forceInitial) {
    var info = getModal();
    if (!info) {
      if (activeRoot) {
        clearModalFocus();
        activeRoot = null;
        activeInfo = null;
      }
      return null;
    }
    activeInfo = info;
    if (activeRoot !== info.root || forceInitial) {
      if (activeRoot && modalFocus && activeRoot !== info.root) rememberFocus(activeRoot, modalFocus);
      if (modalFocus) modalFocus.classList.remove("kb-focus");
      activeRoot = info.root;
      var target = forceInitial ? null : getRememberedFocus(info.root);
      if (!target) target = pickInitial(info);
      modalFocus = null;
      if (target) focusModalEl(target);
    } else {
      if (!modalFocus || !modalFocus.isConnected || !isVisible(modalFocus)) {
        var t = null;
        var ae = document.activeElement;
        if (rootContains(info.root, ae) && isVisible(ae) && ae !== document.body) t = ae;
        if (!t) t = pickInitial(info);
        if (t) { modalFocus = null; focusModalEl(t); }
      }
    }
    return info;
  }

  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(function () {
      syncTimer = null;
      try { syncModal(); } catch (_) {}
    }, 40);
  }

  function modalCandidates(info) {
    return collect(info && info.root);
  }

  function spatialMove(info, dir) {
    var list = modalCandidates(info);
    if (!list.length) return;
    var from = modalFocus;
    if (!from || list.indexOf(from) === -1) {
      focusModalEl(list[0]);
      return;
    }
    var l = from.getBoundingClientRect();
    var sx = l.left + l.width / 2;
    var sy = l.top + l.height / 2;
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === from) continue;
      var r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      var x = r.left + r.width / 2;
      var y = r.top + r.height / 2;
      var dx = x - sx;
      var dy = y - sy;
      var gap = 0;
      var orth = 0;
      var overlap = true;
      if (dir === "left" || dir === "right") {
        if (dir === "left" && dx > -4) continue;
        if (dir === "right" && dx < 4) continue;
        gap = dir === "left" ? Math.max(0, l.left - r.right) : Math.max(0, r.left - l.right);
        orth = Math.abs(dy);
        overlap = r.bottom > l.top + 2 && r.top < l.bottom - 2;
        // Izquierda/derecha: solo controles en la misma fila visual (evita
        // saltos raros a botones de la cabecera/pie desde una cuadrícula).
        if (!overlap && orth > Math.max(18, Math.min(l.height, r.height) * 0.6)) continue;
      } else if (dir === "up") {
        if (dy > -4) continue;
        gap = Math.max(0, l.top - r.bottom);
        orth = Math.abs(dx);
        overlap = r.right > l.left + 2 && r.left < l.right - 2;
      } else {
        if (dy < 4) continue;
        gap = Math.max(0, r.top - l.bottom);
        orth = Math.abs(dx);
        overlap = r.right > l.left + 2 && r.left < l.right - 2;
      }
      var score = gap + 2 * orth + (overlap ? 0 : 320);
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) focusModalEl(best);
  }

  function linearMove(info, delta) {
    var list = modalCandidates(info);
    if (!list.length) return;
    var idx = modalFocus ? list.indexOf(modalFocus) : -1;
    if (idx === -1) idx = -1;
    var next = (idx + delta + list.length) % list.length;
    focusModalEl(list[next]);
  }

  function activateModalEl(el) {
    if (!el) return;
    if (typeof el.click === "function") {
      try { el.click(); } catch (_) {}
    }
  }

  function editableEnter(info, target) {
    var root = info.root;
    var tag = String(target.tagName || "").toLowerCase();
    if (tag !== "input") return null;
    var type = String(target.getAttribute("type") || "text").toLowerCase();
    if (type === "file" || type === "checkbox" || type === "radio" || type === "button" || type === "submit") return null;
    var primary = null;
    if (root.id === "dvr-overlay") {
      if (target.closest && target.closest("#dvr-xtream-cfg")) {
        if (target.id === "dvr-xt-link") primary = root.querySelector("#dvr-xt-link-save");
        else primary = root.querySelector("#dvr-xt-save") || root.querySelector("#dvr-xt-link-save");
      } else {
        primary = root.querySelector("#dvr-go");
      }
    } else if (root.id === "stv-sp-modal") {
      primary = root.querySelector("#stv-sp-save");
    } else if (root.id === "desktop-cast-overlay") {
      primary = root.querySelector("#desktop-cast-refresh");
    }
    if (primary && isVisible(primary) && !primary.disabled) return primary;
    return null;
  }

  function handleModalKey(ev, info) {
    var key = ev.key || "";
    var code = ev.keyCode || ev.which || 0;
    var target = ev.target;
    var editable = isEditable(target) && rootContains(info.root, target);

    if (key === "Tab" || code === 9) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      linearMove(info, ev.shiftKey ? -1 : 1);
      return true;
    }
    if (key === "Escape" || code === 27 || key === "Esc") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (info.close) { try { info.close(); } catch (_) {} }
      scheduleSync();
      return true;
    }
    if (editable) {
      if (key === "Enter" || code === 13) {
        var primary = editableEnter(info, target);
        if (primary) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          primary.click();
          scheduleSync();
          return true;
        }
      }
      // En inputs de una línea, ArrowUp/ArrowDown salen del campo hacia el
      // control anterior/siguiente del modal (p. ej. buscador -> resultados).
      var tagName = String(target.tagName || "").toLowerCase();
      var inputType = String(target.getAttribute("type") || "text").toLowerCase();
      if (tagName === "input" && inputType !== "checkbox" && inputType !== "radio" &&
          (key === "ArrowDown" || code === 40 || key === "ArrowUp" || code === 38)) {
        if (target !== modalFocus) { modalFocus = target; target.classList.add("kb-focus"); }
        var before = modalFocus;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        spatialMove(info, (key === "ArrowDown" || code === 40) ? "down" : "up");
        if (modalFocus && modalFocus !== before && isEditable(modalFocus)) {
          try { modalFocus.focus({ preventScroll: true }); } catch (_) {}
        } else if (modalFocus === before) {
          try { target.focus({ preventScroll: true }); } catch (_) {}
        }
        return true;
      }
      // En campos de texto se deja actuar al navegador (escribir, mover cursor,
      // seleccionar, desplegables). Los atajos globales de la app quedan
      // bloqueados por el guard de inputs de desktop-controls.js.
      return false;
    }

    // A partir de aquí el foco está en un control no editable dentro del modal:
    // bloqueamos cualquier atajo de la pantalla que queda detrás.
    ev.stopImmediatePropagation();

    if (key === "ArrowLeft" || code === 37) { ev.preventDefault(); spatialMove(info, "left"); return true; }
    if (key === "ArrowUp" || code === 38) { ev.preventDefault(); spatialMove(info, "up"); return true; }
    if (key === "ArrowRight" || code === 39) { ev.preventDefault(); spatialMove(info, "right"); return true; }
    if (key === "ArrowDown" || code === 40) { ev.preventDefault(); spatialMove(info, "down"); return true; }
    if (key === "Enter" || code === 13 || key === " " || code === 32) {
      ev.preventDefault();
      if (!modalFocus) syncModal(true);
      activateModalEl(modalFocus);
      scheduleSync();
      return true;
    }
    if (key === "Home" || code === 36) {
      ev.preventDefault();
      var first = modalCandidates(info)[0];
      if (first) focusModalEl(first);
      return true;
    }
    if (key === "End" || code === 35) {
      ev.preventDefault();
      var all = modalCandidates(info);
      if (all.length) focusModalEl(all[all.length - 1]);
      return true;
    }
    return true;
  }

  function setAppFocus(el) {
    if (!el) return;
    try {
      if (window.__xuper && typeof window.__xuper.focus === "function") {
        window.__xuper.focus(el);
      } else {
        var prev = document.querySelector(".is-focused");
        if (prev && prev !== el) prev.classList.remove("is-focused");
        el.classList.add("is-focused");
      }
    } catch (_) {
      var old = document.querySelector(".is-focused");
      if (old && old !== el) old.classList.remove("is-focused");
      el.classList.add("is-focused");
    }
    try { el.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) {}
  }

  function ensureActivatable(el) {
    if (!el || el._activate) return;
    if (isEditable(el)) return;
    try {
      el._activate = function () { if (typeof el.click === "function") el.click(); };
    } catch (_) {}
  }

  function getTabScope() {
    var dlg = getActiveAppDialog();
    if (dlg) return dlg;
    var active = document.querySelector(".screen.is-active");
    if (active) return active;
    return document.body;
  }

  function handleTab(ev) {
    var scope = getTabScope();
    var list = collect(scope);
    if (!list.length) return;
    var current = document.querySelector(".is-focused");
    var idx = current ? list.indexOf(current) : -1;
    if (idx === -1) {
      var ae = document.activeElement;
      if (ae && list.indexOf(ae) !== -1) idx = list.indexOf(ae);
    }
    var next = (idx + (ev.shiftKey ? -1 : 1) + list.length) % list.length;
    if (idx === -1) next = ev.shiftKey ? list.length - 1 : 0;
    var target = list[next];
    if (isEditable(document.activeElement) && document.activeElement !== target) {
      try { document.activeElement.blur(); } catch (_) {}
    }
    if (isEditable(target)) {
      try { target.focus({ preventScroll: true }); } catch (_) { try { target.focus(); } catch (__) {} }
      try { target.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) {}
      setAppFocus(target);
    } else {
      ensureActivatable(target);
      setAppFocus(target);
    }
  }

  function closeHelp() {
    if (!helpEl) return;
    helpEl.classList.remove("is-open");
  }

  function openHelp() {
    if (!helpEl) buildHelp();
    helpEl.classList.add("is-open");
    scheduleSync();
  }

  function buildHelp() {
    helpEl = document.createElement("div");
    helpEl.id = HELP_ID;
    helpEl.className = "kb-help-overlay";
    helpEl.setAttribute("role", "dialog");
    helpEl.setAttribute("aria-modal", "true");
    helpEl.setAttribute("aria-label", "Atajos de teclado");
    helpEl.innerHTML =
      '<div class="kb-help-panel">' +
        '<div class="kb-help-head">' +
          '<div>' +
            '<div class="kb-help-kicker">SUPER TV PC</div>' +
            '<div class="kb-help-title">Atajos de teclado</div>' +
          '</div>' +
          '<button type="button" class="kb-help-close" aria-label="Cerrar ayuda">Cerrar (Esc)</button>' +
        '</div>' +
        '<div class="kb-help-grid">' +
          '<div class="kb-help-group">' +
            '<div class="kb-help-group-title">Navegación general</div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>Flechas</kbd><kbd>Tab</kbd></span><span>Moverse entre controles</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>Shift</kbd>+<kbd>Tab</kbd></span><span>Moverse hacia atrás</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>Enter</kbd><kbd>Espacio</kbd></span><span>Activar / seleccionar</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>Esc</kbd></span><span>Cerrar ventana, menú o volver</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>F1</kbd></span><span>Mostrar u ocultar esta ayuda</span></div>' +
          '</div>' +
          '<div class="kb-help-group">' +
            '<div class="kb-help-group-title">Reproductor</div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>Espacio</kbd><kbd>K</kbd></span><span>Pausa / reproducir</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>J</kbd><kbd>L</kbd> / <kbd>←</kbd><kbd>→</kbd></span><span>Retroceder / avanzar 10 s</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>M</kbd></span><span>Silenciar / activar sonido</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>F</kbd> / <kbd>F11</kbd></span><span>Pantalla completa</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>[</kbd><kbd>]</kbd></span><span>Bajar / subir velocidad</span></div>' +
            '<div class="kb-help-row"><span class="kb-keys"><kbd>N</kbd></span><span>Siguiente episodio</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="kb-help-foot">Consejo: en el buscador y en los campos de texto puedes escribir directamente con el teclado.</div>' +
      '</div>';
    helpEl.addEventListener("click", function (ev) {
      if (ev.target === helpEl) closeHelp();
    });
    var closeBtn = helpEl.querySelector(".kb-help-close");
    if (closeBtn) closeBtn.addEventListener("click", closeHelp);
    document.body.appendChild(helpEl);
  }

  function onKeyDown(ev) {
    // F1 siempre disponible
    if (ev.key === "F1" || ev.keyCode === 112) {
      if (helpEl && helpEl.classList.contains("is-open")) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        closeHelp();
        scheduleSync();
        return;
      }
      if (!getModal()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        openHelp();
        return;
      }
    }

    var info = syncModal();
    if (info) {
      handleModalKey(ev, info);
      return;
    }

    var target = ev.target;
    if (isEditable(target)) {
      // Tab en campos de texto: sale del input hacia el siguiente control
      if (ev.key === "Tab" || ev.keyCode === 9) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        handleTab(ev);
        return;
      }
      // Buscador de canales del reproductor en vivo: app.js usa _onMove para
      // bajar a los resultados / cerrar con izquierda-arriba, pero el input
      // detiene la propagación. Lo puenteamos con la API de teclas de la app.
      var isLiveChannelSearch = target.classList && target.classList.contains("pc-search-input");
      if (isLiveChannelSearch && window.__xuper && typeof window.__xuper.key === "function") {
        var kk = ev.key || "";
        var kc = ev.keyCode || ev.which || 0;
        if (kk === "ArrowDown" || kc === 40) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          try { window.__xuper.key(40); } catch (_) {}
          try { target.blur(); } catch (_) {}
          return;
        }
        if (kk === "ArrowUp" || kc === 38 || kk === "ArrowLeft" || kc === 37) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          try { window.__xuper.key(kk === "ArrowUp" || kc === 38 ? 38 : 37); } catch (_) {}
          return;
        }
        if (kk === "Enter" || kc === 13) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          try { window.__xuper.key(13); } catch (_) {}
          return;
        }
      }
      // Escape y el resto de teclas se dejan a los manejadores propios del
      // input/pantalla (ej. el buscador de canales en vivo cierra con Escape).
      return;
    }

    if (ev.key === "Tab" || ev.keyCode === 9) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      handleTab(ev);
      return;
    }
  }

  function swallowIfModal(ev) {
    var info = getModal();
    if (!info) return;
    var target = ev.target;
    if (isEditable(target) && rootContains(info.root, target)) return;
    ev.stopImmediatePropagation();
  }

  var started = false;
  function start() {
    if (started) return;
    started = true;
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", swallowIfModal, true);
    window.addEventListener("keypress", swallowIfModal, true);

    document.addEventListener("focusin", function (ev) {
      var info = getModal();
      if (!info) return;
      var t = ev.target;
      if (rootContains(info.root, t) && isVisible(t) && t !== document.body) {
        if (modalFocus && modalFocus !== t) modalFocus.classList.remove("kb-focus");
        modalFocus = t;
        t.classList.add("kb-focus");
      }
    }, true);

    document.addEventListener("mousedown", function (ev) {
      var info = getModal();
      if (!info) return;
      var t = ev.target && ev.target.closest ? ev.target.closest(CANDIDATE_SELECTOR) : null;
      if (t && rootContains(info.root, t)) {
        scheduleSync();
      }
    }, true);

    try {
      if (typeof MutationObserver !== "undefined") {
        var obs = new MutationObserver(function () { scheduleSync(); });
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
      }
    } catch (_) {}
    setInterval(function () { try { syncModal(); } catch (_) {} }, 300);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }

  window.XuperKeyboard = {
    openHelp: openHelp,
    closeHelp: closeHelp,
    sync: function () { return syncModal(true); }
  };
})();
