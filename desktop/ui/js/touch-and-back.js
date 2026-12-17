(function () {
  "use strict";
  /* ==========================================================================
     GLOBAL BACK BUTTON + WINDOWS TOUCHSCREEN SUPPORT
     - Muestra un botón táctil "← Volver" siempre accesible en Detalle,
       Búsqueda, Ajustes y TV en vivo (sin necesitar la tecla ESC).
     - Habilita clases táctiles suaves para pantallas táctiles en Windows.
     ========================================================================== */

  var backBtn = null;

  function triggerBack() {
    /* Si hay un modal abierto de Multi-Servidor, cerrarlo primero */
    var spModal = document.getElementById("stv-sp-modal");
    if (spModal && spModal.parentNode) {
      spModal.parentNode.removeChild(spModal);
      return;
    }
    /* Si está abierto el diálogo de Subtítulos/Audio */
    var dpsDlg = document.getElementById("dialog-playsettings");
    if (dpsDlg && dpsDlg.classList.contains("is-open")) {
      var exitDps = document.getElementById("dps-btn-exit");
      if (exitDps) { exitDps.click(); return; }
    }
    /* Enviar evento Escape estándar que maneja app.js en todas las pantallas */
    var ev = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(ev);
  }

  function shouldShowGlobalBack() {
    var detail = document.getElementById("screen-detail");
    var search = document.getElementById("screen-search");
    var settings = document.getElementById("screen-settings");
    var player = document.getElementById("screen-player");

    if (detail && detail.classList.contains("is-active")) return true;
    if (search && search.classList.contains("is-active")) return true;
    if (settings && settings.classList.contains("is-active")) return true;

    /* En TV en vivo (cuando NO está el Google Player VOD que ya tiene su propio ← Salir) */
    if (player && player.classList.contains("is-active") && !document.body.classList.contains("gp-vod-active")) {
      return true;
    }
    return false;
  }

  function mountAdultToggleInSettings() {
    var settingsRight = document.getElementById("settings-right");
    if (!settingsRight || document.getElementById("stv-adult-card")) return;
    var isOn = false;
    try { isOn = localStorage.getItem("super_tv_show_adult") === "1"; } catch (_) {}

    var card = document.createElement("div");
    card.id = "stv-adult-card";
    card.className = "stv-adult-card";
    card.innerHTML =
      '<div class="stv-adult-info">' +
        '<div class="stv-adult-title">🔞 Contenido para adultos (+18)</div>' +
        '<div class="stv-adult-sub">Por defecto está oculto en todo el catálogo. Actívalo solo si deseas ver secciones +18 / XXX.</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">' +
        '<button type="button" class="stv-adult-switch" id="stv-open-guide-btn">📖 Ver guía</button>' +
        '<button type="button" class="stv-adult-switch' + (isOn ? ' is-on' : '') + '" id="stv-adult-switch">' +
          '<span class="stv-adult-dot"></span>' +
          '<span class="stv-adult-state">' + (isOn ? 'Activado' : 'Oculto') + '</span>' +
        '</button>' +
      '</div>';

    settingsRight.insertBefore(card, settingsRight.firstChild);

    var guideBtn = document.getElementById("stv-open-guide-btn");
    if (guideBtn) {
      guideBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (window.XuperOnboarding && typeof window.XuperOnboarding.open === "function") {
          window.XuperOnboarding.open();
        }
      });
    }

    var sw = document.getElementById("stv-adult-switch");
    sw.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var cur = false;
      try { cur = localStorage.getItem("super_tv_show_adult") === "1"; } catch (_) {}
      var next = !cur;
      try { localStorage.setItem("super_tv_show_adult", next ? "1" : "0"); } catch (_) {}
      window.location.reload();
    });

    /* Tarjeta de detección automática de Reproductor Nativo GPU (MPV / VLC) */
    if (!document.getElementById("stv-ext-player-card")) {
      var autoExt = false;
      try { autoExt = localStorage.getItem("super_tv_auto_external_player") === "1"; } catch (_) {}
      var extCard = document.createElement("div");
      extCard.id = "stv-ext-player-card";
      extCard.className = "stv-adult-card";
      extCard.style.marginTop = "10px";
      extCard.innerHTML =
        '<div class="stv-adult-info">' +
          '<div class="stv-adult-title">⚡ Reproductor Nativo GPU (MPV / VLC)</div>' +
          '<div class="stv-adult-sub" id="stv-ext-player-status">Detectando MPV / VLC en tu equipo…</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">' +
          '<button type="button" class="stv-adult-switch' + (autoExt ? ' is-on' : '') + '" id="stv-ext-player-switch">' +
            '<span class="stv-adult-dot"></span>' +
            '<span class="stv-adult-state" id="stv-ext-player-state">' + (autoExt ? 'Automático' : 'Manual') + '</span>' +
          '</button>' +
        '</div>';
      card.parentNode.insertBefore(extCard, card.nextSibling);

      var desk = window.xuperDesktopInfo;
      if (desk && typeof desk.getExternalPlayerInfo === "function") {
        desk.getExternalPlayerInfo().then(function (info) {
          var stEl = document.getElementById("stv-ext-player-status");
          if (!stEl) return;
          if (info && info.available) {
            stEl.textContent = "Detectado automáticamente: " + info.name + ". Activa 'Automático' o usa el botón ⚡ GPU / MPV en el reproductor.";
          } else {
            stEl.textContent = "No se detectó MPV ni VLC. Puedes instalar MPV gratis (mpv.io) para desentrelazado 60fps y decodificación 100% GPU.";
          }
        }).catch(function () {});
      }

      var extSw = document.getElementById("stv-ext-player-switch");
      if (extSw) {
        extSw.addEventListener("click", function (ev) {
          ev.stopPropagation();
          var cur2 = false;
          try { cur2 = localStorage.getItem("super_tv_auto_external_player") === "1"; } catch (_) {}
          var next2 = !cur2;
          try { localStorage.setItem("super_tv_auto_external_player", next2 ? "1" : "0"); } catch (_) {}
          extSw.classList.toggle("is-on", next2);
          var stTxt = document.getElementById("stv-ext-player-state");
          if (stTxt) stTxt.textContent = next2 ? "Automático" : "Manual";
        });
      }
    }
  }

  function syncBackButton() {
    if (!backBtn) return;
    var show = shouldShowGlobalBack();
    backBtn.classList.toggle("is-visible", show);
    var settings = document.getElementById("screen-settings");
    if (settings && settings.classList.contains("is-active")) {
      mountAdultToggleInSettings();
    }
  }

  function mount() {
    var app = document.getElementById("app") || document.body;
    if (!app || document.getElementById("stv-global-back")) return;

    /* Detectar soporte táctil en Windows y activar clase auxiliar */
    var hasTouch = ("ontouchstart" in window) || (navigator.maxTouchPoints > 0);
    if (hasTouch) document.body.classList.add("stv-touch-device");
    window.addEventListener("pointerdown", function (ev) {
      if (ev && ev.pointerType === "touch") {
        document.body.classList.add("stv-touch-device");
      }
    }, { passive: true });

    backBtn = document.createElement("button");
    backBtn.id = "stv-global-back";
    backBtn.type = "button";
    backBtn.className = "stv-global-back";
    backBtn.innerHTML = '<span class="stv-gb-arrow">←</span><span>Volver</span>';
    backBtn.title = "Volver atrás";
    backBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      triggerBack();
    });

    app.appendChild(backBtn);

    /* Arrastre horizontal con mouse y dedo en la barra de secciones (#home-tabs) y servidores (.stv-sp-rail) */
    function bindHorizontalDrag(selector) {
      var el = document.querySelector(selector);
      if (!el || el.dataset.stvDragBound === "1") return;
      el.dataset.stvDragBound = "1";
      var down = false, startX = 0, startLeft = 0, moved = false;
      el.addEventListener("pointerdown", function (ev) {
        if (ev.button !== 0 && ev.pointerType === "mouse") return;
        down = true; moved = false;
        startX = ev.clientX;
        startLeft = el.scrollLeft;
        el.style.cursor = "grabbing";
      });
      window.addEventListener("pointermove", function (ev) {
        if (!down) return;
        var dx = ev.clientX - startX;
        if (Math.abs(dx) > 6) moved = true;
        if (moved) el.scrollLeft = startLeft - dx;
      });
      window.addEventListener("pointerup", function () {
        if (!down) return;
        down = false;
        el.style.cursor = "";
      });
      el.addEventListener("click", function (ev) {
        if (moved) {
          ev.preventDefault();
          ev.stopPropagation();
          moved = false;
        }
      }, true);
      el.addEventListener("wheel", function (ev) {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          el.scrollLeft += ev.deltaY;
          ev.preventDefault();
        }
      }, { passive: false });
    }

    setInterval(function () {
      var sp = document.getElementById("screen-player");
      var isFullVideo = !!(sp && sp.classList.contains("is-active") && !sp.classList.contains("is-mini"));
      document.body.classList.toggle("stv-video-fullscreen", isFullVideo);
      if (isFullVideo) return;
      syncBackButton();
      bindHorizontalDrag("#home-tabs");
      bindHorizontalDrag(".stv-sp-rail");
    }, 300);
    syncBackButton();
    bindHorizontalDrag("#home-tabs");
    bindHorizontalDrag(".stv-sp-rail");
  }

  window.__xuperTriggerBack = triggerBack;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
