(function () {
  "use strict";
  /* One-time migration: ensure PC starts in Modo Fluido + 1080p (never 4K) */
  try {
    if (!localStorage.getItem("xuper_pc_defaults_smooth_1080_v1")) {
      localStorage.setItem("xuper_pc_defaults_smooth_1080_v1", "1");
      var gp = JSON.parse(localStorage.getItem("xuper_global_playback_v1") || "{}");
      gp.streamMode = "smooth";
      gp.quality = "1080";
      localStorage.setItem("xuper_global_playback_v1", JSON.stringify(gp));
      var lp = JSON.parse(localStorage.getItem("xuper_local_profile_v1") || "{}");
      if (lp && typeof lp === "object") {
        lp.playback = Object.assign({}, lp.playback || {}, { streamMode: "smooth", quality: "1080" });
        localStorage.setItem("xuper_local_profile_v1", JSON.stringify(lp));
      }
      if (window.X) {
        window.X.streamMode = "smooth";
        if (window.X.playback) {
          window.X.playback.streamMode = "smooth";
          window.X.playback.quality = "1080";
        }
      }
    }
  } catch (_) {}
  var api = window.xuperDesktopInfo || null;
  var overlay = document.getElementById("desktop-cast-overlay");
  var openButton = document.getElementById("desktop-cast-open");
  var closeButton = document.getElementById("desktop-cast-close");
  var refreshButton = document.getElementById("desktop-cast-refresh");
  var stopButton = document.getElementById("desktop-cast-stop");
  var fullButton = document.getElementById("desktop-fullscreen");
  var aspectButton = document.getElementById("desktop-aspect");
  var list = document.getElementById("desktop-cast-list");
  var status = document.getElementById("desktop-cast-status");
  var busy = false;

  function playerIsActive() {
    var player = document.getElementById("screen-player");
    return !!(player && player.classList.contains("is-active"));
  }
  function isTextEntry(target) {
    if (!target) return false;
    var tag = String(target.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
  }
  /* CRITICAL: Prevent app.js TV-remote global handlers (Backspace = BACK, arrows, Space)
     from firing when the user is typing or deleting inside any PC text input! */
  ["keydown", "keyup", "keypress"].forEach(function (evName) {
    window.addEventListener(evName, function (ev) {
      if (isTextEntry(ev.target) && ev.key !== "Escape") {
        ev.stopPropagation();
      }
    }, true);
  });
  function playback() {
    var value = window.__xuperDesktopPlayback;
    if (!value || !value.url) return null;
    if (Date.now() - Number(value.updatedAt || 0) > 8 * 60 * 60 * 1000) return null;
    return value;
  }
  function setStatus(message) {
    if (status) status.textContent = String(message || "");
  }
  function setBusy(value) {
    busy = !!value;
    if (refreshButton) refreshButton.disabled = busy;
    if (stopButton) stopButton.disabled = busy;
  }
  function clearList() {
    if (list) while (list.firstChild) list.removeChild(list.firstChild);
  }
  function emptyMessage(message) {
    clearList();
    var node = document.createElement("div");
    node.className = "desktop-cast-empty";
    node.textContent = message;
    list.appendChild(node);
  }
  function closeDialog() {
    if (!overlay) return;
    overlay.classList.remove("is-open");
  }
  function openDialog() {
    if (!api || !overlay) {
      setStatus("La transmisión no está disponible en esta versión.");
      return;
    }
    if (!playerIsActive() || !playback()) {
      setStatus("Primero inicia un canal, película o capítulo de Xuper TV.");
      return;
    }
    overlay.classList.add("is-open");
    if (closeButton && closeButton.focus) closeButton.focus();
    refreshDevices();
  }
  async function castTo(deviceId, deviceName) {
    var current = playback();
    if (!current) {
      setStatus("No hay una reproducción activa de Xuper TV.");
      return;
    }
    setBusy(true);
    setStatus("Conectando con " + (deviceName || "el televisor") + "…");
    try {
      var result = await api.castToDlnaDevice({ deviceId: deviceId, playback: current });
      setStatus("Transmitiendo en " + (result.device || deviceName || "el televisor") + ". Puedes seguir usando la PC.");
    } catch (err) {
      setStatus((err && err.message) || "No se pudo iniciar la transmisión.");
    } finally {
      setBusy(false);
    }
  }
  async function refreshDevices() {
    if (!api || busy) return;
    setBusy(true);
    setStatus("Buscando televisores y reproductores DLNA/UPnP…");
    emptyMessage("Buscando dispositivos en la red local…");
    try {
      var devices = await api.discoverDlnaDevices();
      clearList();
      if (!devices || !devices.length) {
        emptyMessage("No se encontraron reproductores DLNA. Comprueba que el televisor esté encendido, en la misma red y que UPnP esté habilitado.");
        setStatus("Búsqueda terminada: no se encontraron dispositivos compatibles.");
        return;
      }
      devices.forEach(function (device) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "desktop-cast-device focusable";
        var copy = document.createElement("span");
        var name = document.createElement("span");
        name.className = "desktop-cast-device-name";
        name.textContent = device.name || "Televisor DLNA";
        var detail = document.createElement("span");
        detail.className = "desktop-cast-device-detail";
        detail.textContent = [device.manufacturer, device.model, device.address].filter(Boolean).join(" · ") || "DLNA / UPnP";
        copy.appendChild(name);
        copy.appendChild(detail);
        var action = document.createElement("span");
        action.className = "desktop-cast-device-action";
        action.textContent = "Transmitir";
        button.appendChild(copy);
        button.appendChild(action);
        button._activate = function () { castTo(device.id, device.name); };
        button.addEventListener("click", function () { castTo(device.id, device.name); });
        list.appendChild(button);
      });
      setStatus(devices.length + (devices.length === 1 ? " dispositivo compatible encontrado." : " dispositivos compatibles encontrados."));
    } catch (err) {
      emptyMessage("No se pudo explorar la red local.");
      setStatus((err && err.message) || "Error al buscar dispositivos DLNA.");
    } finally {
      setBusy(false);
    }
  }
  async function stopCasting() {
    if (!api || busy) return;
    setBusy(true);
    setStatus("Deteniendo la transmisión…");
    try {
      await api.stopDlnaCasting();
      setStatus("Transmisión detenida.");
    } catch (err) {
      setStatus((err && err.message) || "No se pudo detener la transmisión.");
    } finally {
      setBusy(false);
    }
  }
  var lastFsToggleAt = 0;
  async function toggleFullscreen(ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    var now = Date.now();
    if (now - lastFsToggleAt < 300) return;
    lastFsToggleAt = now;
    try {
      var isFs = false;
      if (api && typeof api.toggleFullscreen === "function") {
        isFs = !!(await api.toggleFullscreen());
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        isFs = false;
      } else {
        await document.documentElement.requestFullscreen();
        isFs = true;
      }
      if (fullButton) fullButton.textContent = isFs ? "✕ Salir pantalla completa" : "⛶ Pantalla completa";
    } catch (err) {
      setStatus("No se pudo cambiar a pantalla completa.");
    }
  }
  var aspectModes = [
    { key: "cover", label: "Pantalla completa" },
    { key: "contain", label: "Normal" },
    { key: "16-9", label: "Estirar 16:9" },
    { key: "4-3", label: "4:3" }
  ];
  function readAspectIndex() {
    try {
      var stored = JSON.parse(localStorage.getItem("xuper_global_playback_v1") || "{}");
      var index = Number(stored.screen);
      return index >= 0 && index < aspectModes.length ? index : 0;
    } catch (_) { return 0; }
  }
  var aspectIndex = readAspectIndex();
  function updateAspectButton() {
    if (!aspectButton) return;
    var label = aspectModes[aspectIndex].label;
    aspectButton.textContent = "▣ Formato: " + label;
    aspectButton.title = "Formato actual: " + label + ". Clic para cambiar.";
  }
  function cycleAspect() {
    aspectIndex = (aspectIndex + 1) % aspectModes.length;
    try {
      window.dispatchEvent(new CustomEvent("xuper-pc-aspect-change", { detail: aspectModes[aspectIndex].key }));
    } catch (_) {}
    updateAspectButton();
  }
  if (aspectButton) {
    aspectButton._activate = cycleAspect;
    aspectButton.addEventListener("click", cycleAspect);
    updateAspectButton();
  }
  var fixVideoButton = document.getElementById("desktop-fix-video");
  function fixKey() {
    var base = String(window.xuperDesktopInfo && window.xuperDesktopInfo.serviceUrl || "");
    return base.slice(base.lastIndexOf("/") + 1);
  }
  function isFixUrl(u) {
    return /(?:[?&]h264=1(?:&|$)|\/fix\?)/i.test(String(u || ""));
  }
  var autoCodecTimer = null;
  var autoCodecTriedUrl = "";
  function clearAutoCodecTimer() {
    if (autoCodecTimer) { clearTimeout(autoCodecTimer); autoCodecTimer = null; }
  }
  function syncFixVideoButton() {
    if (!fixVideoButton) return;
    var v = document.getElementById("player-video");
    var cur = (v && (v.__xtRawSrc || v.currentSrc || v.src)) || "";
    var active = !!window.__xtFixVideoActive || isFixUrl(cur);
    fixVideoButton.textContent = active ? "🔧 Reparar vídeo (H.264)" : "🔧 Reparar vídeo";
    fixVideoButton.style.display = "";
    fixVideoButton.style.background = active ? "rgba(0, 168, 255, 0.34)" : "";
    fixVideoButton.style.borderColor = active ? "rgba(56, 189, 248, 0.92)" : "";
    fixVideoButton.title = active
      ? "Codificador H.264 activo — clic para volver al codificador normal"
      : "Cambiar a codificador H.264 compatible (si no arranca o se ve mal)";
  }
  function switchVideoCodec(forceH264, isAuto) {
    var v = document.getElementById("player-video");
    if (!v) return;
    var pb = playback();
    var rawUrl = (v.__xtRawSrc && !/^blob:/i.test(v.__xtRawSrc) ? v.__xtRawSrc : "") ||
                 (pb && pb.url ? pb.url : "") ||
                 (v.currentSrc && !/^blob:/i.test(v.currentSrc) ? v.currentSrc : "");
    if (!rawUrl) return;
    var currentlyH264 = !!window.__xtFixVideoActive || isFixUrl(rawUrl);
    var wantH264 = typeof forceH264 === "boolean" ? forceH264 : !currentlyH264;
    var existingStart = 0;
    try {
      var parsed = new URL(rawUrl);
      existingStart = Math.max(0, Number(parsed.searchParams.get("start") || 0));
    } catch (_) {}
    var totEl = document.getElementById("vod-time-total");
    var totM = String(totEl && totEl.textContent || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    var maxDur = totM ? (totM[3] != null ? (Number(totM[1]) * 3600 + Number(totM[2]) * 60 + Number(totM[3])) : (Number(totM[1]) * 60 + Number(totM[2]))) : 0;
    var pos = Math.max(0, Math.floor(existingStart + (Number(v.currentTime) || 0)));
    if (maxDur > 180 && pos >= maxDur - 15) pos = 0;

    var nextUrl = "";
    if (wantH264) {
      window.__xtFixVideoActive = true;
      if (!isFixUrl(rawUrl)) v.__xtPreFixUrl = rawUrl;
      if (/^http:\/\/127\.0\.0\.1:8795\/s\//i.test(rawUrl)) {
        try {
          var uOn = new URL(rawUrl);
          uOn.searchParams.set("h264", "1");
          if (pos > 0) uOn.searchParams.set("start", String(pos));
          else uOn.searchParams.delete("start");
          uOn.searchParams.set("_r", String(Date.now()));
          nextUrl = uOn.toString();
        } catch (_) {}
      }
      if (!nextUrl) {
        var origSrc = rawUrl;
        if (/^http:\/\/127\.0\.0\.1:8795\/fix\?/i.test(rawUrl)) {
          try { origSrc = new URL(rawUrl).searchParams.get("src") || rawUrl; } catch (_) {}
        }
        nextUrl = "http://127.0.0.1:8795/fix?k=" + encodeURIComponent(fixKey()) + "&src=" + encodeURIComponent(origSrc) + (pos > 0 ? "&start=" + pos : "") + "&_r=" + Date.now();
      }
    } else {
      window.__xtFixVideoActive = false;
      var baseBack = v.__xtPreFixUrl || rawUrl;
      if (/^http:\/\/127\.0\.0\.1:8795\/s\//i.test(baseBack)) {
        try {
          var uOff = new URL(baseBack);
          uOff.searchParams.delete("h264");
          if (pos > 0) uOff.searchParams.set("start", String(pos));
          else uOff.searchParams.delete("start");
          uOff.searchParams.set("_r", String(Date.now()));
          nextUrl = uOff.toString();
        } catch (_) {}
      } else if (/^http:\/\/127\.0\.0\.1:8795\/fix\?/i.test(baseBack)) {
        try { nextUrl = new URL(baseBack).searchParams.get("src") || ""; } catch (_) {}
      } else {
        nextUrl = baseBack;
      }
    }
    if (!nextUrl) return;
    clearAutoCodecTimer();
    var stEl = document.getElementById("player-status");
    if (stEl) {
      stEl.textContent = wantH264
        ? (isAuto ? "Cambiando automáticamente a codificador H.264…" : "Cambiando a codificador H.264…")
        : "Cambiando a codificador normal…";
      stEl.classList.add("is-active");
    }
    try {
      v.pause();
      if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(v);
      v.removeAttribute("src");
      v.load();
    } catch (_) {}
    setTimeout(function () {
      try {
        window.__xtFixVideoActive = wantH264;
        v.src = nextUrl;
        v.load();
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      } catch (_) {}
      syncFixVideoButton();
    }, 60);
    syncFixVideoButton();
  }
  function toggleFixVideo(ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    switchVideoCodec(undefined, false);
  }
  function armAutoCodecFallback() {
    clearAutoCodecTimer();
    var v = document.getElementById("player-video");
    if (!v || !playerIsActive()) return;
    var cur = String(v.__xtRawSrc || v.src || "");
    if (!cur || isFixUrl(cur) || window.__xtFixVideoActive) return;
    if (!/:8795\/s\//.test(cur)) return;
    var baseKey = cur.split("?")[0];
    if (autoCodecTriedUrl === baseKey) return;
    var waited = 6500;
    autoCodecTimer = setTimeout(function check() {
      autoCodecTimer = null;
      if (!playerIsActive() || window.__xtFixVideoActive) return;
      if (Number(v.videoWidth || 0) > 0) return;
      // Solo convertir si el vídeo llegó y no tiene imagen; si aún no llega nada, el lento es el servidor.
      if (v.readyState >= 1) {
        autoCodecTriedUrl = baseKey;
        switchVideoCodec(true, true);
      } else if (waited < 24000) {
        waited += 1000;
        autoCodecTimer = setTimeout(check, 1000);
      }
    }, waited);
  }
  if (fixVideoButton) {
    fixVideoButton._activate = toggleFixVideo;
    fixVideoButton.addEventListener("click", toggleFixVideo);
    var pv = document.getElementById("player-video");
    if (pv) {
      pv.addEventListener("loadstart", function () { syncFixVideoButton(); armAutoCodecFallback(); });
      pv.addEventListener("playing", clearAutoCodecTimer);
      pv.addEventListener("canplay", function () {
        if (Number(pv.videoWidth || 0) > 0) clearAutoCodecTimer();
      });
    }
    syncFixVideoButton();
  }
  window.addEventListener("xuper-pc-aspect-sync", function (event) {
    var index = aspectModes.map(function (item) { return item.key; }).indexOf(event && event.detail);
    if (index >= 0) {
      aspectIndex = index;
      updateAspectButton();
    }
  });

  if (openButton) { openButton._activate = openDialog; openButton.addEventListener("click", openDialog); }
  if (closeButton) { closeButton._activate = closeDialog; closeButton.addEventListener("click", closeDialog); }
  if (refreshButton) { refreshButton._activate = refreshDevices; refreshButton.addEventListener("click", refreshDevices); }
  if (stopButton) { stopButton._activate = stopCasting; stopButton.addEventListener("click", stopCasting); }
  if (fullButton) { fullButton._activate = toggleFullscreen; fullButton.addEventListener("click", toggleFullscreen); }

  /* =========================================================================
     PC MOUSE PLAYER BAR (Seek, Play/Pause, -10s/+10s, Volume, HD Quality)
     ========================================================================= */
  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return "00:00:00";
    var s = Math.floor(sec);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    return pad(h) + ":" + pad(m) + ":" + pad(r);
  }

  function mountDesktopPlayerBar() {
    var screenPlayer = document.getElementById("screen-player");
    var video = document.getElementById("player-video");
    var vodBar = document.getElementById("player-vod-infobar");
    var liveBar = document.getElementById("player-infobar");
    var track = document.getElementById("vod-seekbar");
    var bufferedEl = document.getElementById("vod-seek-buffered");
    var playedEl = document.getElementById("vod-seek-progress");
    var thumbEl = document.getElementById("vod-seek-thumb");
    var curTimeEl = document.getElementById("vod-time-current");
    var totTimeEl = document.getElementById("vod-time-total");
    var bottomRow = vodBar && vodBar.querySelector(".vod-bottom-row");
    var topTools = screenPlayer && screenPlayer.querySelector(".desktop-player-tools");
    if (!screenPlayer || !video || !vodBar || !track || !bottomRow || document.getElementById("dpb-native-controls")) return;

    var hoverTimeEl = document.createElement("div");
    hoverTimeEl.id = "dpb-hover-time";
    hoverTimeEl.className = "dpb-hover-time";
    hoverTimeEl.textContent = "00:00:00";
    track.appendChild(hoverTimeEl);

    var oldTips = bottomRow.querySelector(".vod-infobar-tips");
    if (oldTips) oldTips.style.display = "none";

    var controls = document.createElement("div");
    controls.id = "dpb-native-controls";
    controls.className = "dpb-native-controls";
    controls.innerHTML =
      '<button type="button" class="dpb-btn dpb-exit" id="dpb-exit" title="Volver (Esc)">← Salir</button>' +
      '<button type="button" class="dpb-btn" id="dpb-back" title="Retroceder 10s (←)">↺ -10s</button>' +
      '<button type="button" class="dpb-btn dpb-play" id="dpb-play" title="Pausa / Reproducir (Espacio)">❚❚</button>' +
      '<button type="button" class="dpb-btn" id="dpb-fwd" title="Adelantar 10s (→)">+10s ↻</button>' +
      '<button type="button" class="dpb-btn dpb-subs" id="dpb-subs" title="Subtítulos en español (CC)">CC Español</button>' +
      '<div class="dpb-speed-wrap" id="dpb-speed-wrap">' +
        '<button type="button" class="dpb-btn dpb-speed" id="dpb-speed" title="Elegir velocidad de reproducción ([ / ])">⚡ 1× ▾</button>' +
        '<div class="dpb-speed-menu" id="dpb-speed-menu">' +
          '<button type="button" class="dpb-speed-opt" data-rate="0.75">0.75×</button>' +
          '<button type="button" class="dpb-speed-opt is-active" data-rate="1">1× (Normal)</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="1.25">1.25×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="1.5">1.5×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="1.75">1.75×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="2">2×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="2.5">2.5×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="3">3×</button>' +
          '<button type="button" class="dpb-speed-opt" data-rate="4">4×</button>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="dpb-btn dpb-quality" id="dpb-quality" title="Cambiar calidad de video">HD</button>' +
      '<button type="button" class="dpb-btn dpb-mute" id="dpb-mute" title="Silenciar (M)">🔊</button>' +
      '<input type="range" class="dpb-vol" id="dpb-vol" min="0" max="100" value="100" aria-label="Volumen">';
    bottomRow.appendChild(controls);

    if (topTools && !document.getElementById("dpb-live-exit")) {
      var liveExit = document.createElement("button");
      liveExit.type = "button";
      liveExit.id = "dpb-live-exit";
      liveExit.className = "desktop-tool-button desktop-tool-secondary dpb-live-only";
      liveExit.textContent = "← Salir";
      liveExit.title = "Volver (Esc)";
      liveExit.addEventListener("click", function (ev) {
        ev.stopPropagation();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, which: 27, bubbles: true }));
      });
      var liveQual = document.createElement("button");
      liveQual.type = "button";
      liveQual.id = "dpb-live-quality";
      liveQual.className = "desktop-tool-button dpb-quality dpb-live-only";
      liveQual.textContent = "HD";
      var liveMute = document.createElement("button");
      liveMute.type = "button";
      liveMute.id = "dpb-live-mute";
      liveMute.className = "desktop-tool-button desktop-tool-secondary dpb-live-only";
      liveMute.textContent = "🔊";
      liveMute.title = "Silenciar (M)";
      liveMute.addEventListener("click", function (ev) {
        ev.stopPropagation();
        video.muted = !video.muted;
        updateBarState();
      });
      topTools.insertBefore(liveMute, topTools.firstChild);
      topTools.insertBefore(liveQual, topTools.firstChild);
      topTools.insertBefore(liveExit, topTools.firstChild);
    }

    var exitBtn = document.getElementById("dpb-exit");
    var backBtn = document.getElementById("dpb-back");
    var playBtn = document.getElementById("dpb-play");
    var fwdBtn = document.getElementById("dpb-fwd");
    var subsBtn = document.getElementById("dpb-subs");
    var speedBtn = document.getElementById("dpb-speed");
    var speedMenu = document.getElementById("dpb-speed-menu");
    var qualityBtn = document.getElementById("dpb-quality");
    var liveQualityBtn = document.getElementById("dpb-live-quality");
    var liveMuteBtn = document.getElementById("dpb-live-mute");
    var muteBtn = document.getElementById("dpb-mute");
    var volRange = document.getElementById("dpb-vol");
    var speeds = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
    var speedIdx = 1;

    function applySpeed(idx) {
      speedIdx = ((idx % speeds.length) + speeds.length) % speeds.length;
      var r = speeds[speedIdx];
      try { video.preservesPitch = true; video.playbackRate = r; } catch (_) {}
      if (speedBtn) speedBtn.textContent = "⚡ " + r + "× ▾";
      if (speedMenu) {
        var opts = speedMenu.querySelectorAll(".dpb-speed-opt");
        for (var i = 0; i < opts.length; i++) {
          opts[i].classList.toggle("is-active", Number(opts[i].getAttribute("data-rate")) === r);
        }
      }
    }
    if (speedBtn && speedMenu) {
      speedBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        speedMenu.classList.toggle("is-open");
        showBar();
      });
      speedMenu.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var opt = ev.target && ev.target.closest && ev.target.closest(".dpb-speed-opt");
        if (!opt) return;
        var rate = Number(opt.getAttribute("data-rate"));
        var found = speeds.indexOf(rate);
        if (found >= 0) applySpeed(found);
        speedMenu.classList.remove("is-open");
        showBar();
      });
      document.addEventListener("click", function () {
        speedMenu.classList.remove("is-open");
      });
    }

    function updateSubsButton() {
      if (!subsBtn) return;
      var tracks = video.textTracks;
      var anyShowing = false;
      if (tracks && tracks.length) {
        for (var i = 0; i < tracks.length; i++) {
          if (tracks[i].mode === "showing") { anyShowing = true; break; }
        }
      }
      var appSubSwitch = document.getElementById("dps-sub-switch");
      var appSubOn = !!(appSubSwitch && appSubSwitch.classList.contains("is-on"));
      subsBtn.classList.toggle("is-on", anyShowing || appSubOn);
      subsBtn.textContent = (anyShowing || appSubOn) ? "CC Español ✓" : "CC Español";
    }
    if (subsBtn) {
      subsBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var tracks = video.textTracks;
        if (tracks && tracks.length) {
          var esIdx = -1, anyOn = false;
          for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].mode === "showing") anyOn = true;
            if (esIdx < 0 && /^es|spa|espa/i.test(String(tracks[i].language || tracks[i].label || ""))) esIdx = i;
          }
          if (esIdx < 0) esIdx = 0;
          for (var j = 0; j < tracks.length; j++) {
            tracks[j].mode = (!anyOn && j === esIdx) ? "showing" : "disabled";
          }
          updateSubsButton();
          showBar();
          return;
        }
        var cfgBtn = document.getElementById("psv-btn-config");
        var dpsDlg = document.getElementById("dialog-playsettings");
        if (dpsDlg && dpsDlg.classList.contains("is-open")) {
          var exitDps = document.getElementById("dps-btn-exit");
          if (exitDps) exitDps.click();
        } else if (cfgBtn) {
          cfgBtn.click();
        } else if (dpsDlg) {
          dpsDlg.classList.add("is-open");
        }
        updateSubsButton();
        showBar();
      });
    }

    var hideTimer = null;
    var hoveringBar = false;
    var scrubbing = false;
    var hlsLevels = [];
    var currentHlsLevel = -1;

    function parseClockSec(text) {
      var m = String(text || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (!m) return 0;
      return m[3] != null ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : (Number(m[1]) * 60 + Number(m[2]));
    }
    function isRelayVod() {
      var u = String(video.__xtRawSrc || video.src || (playback() && playback().url) || "");
      return /:8795\/(?:[st]\/|fix\?)/.test(u);
    }
    function getRelayStartOffset() {
      var u = String(video.__xtRawSrc || video.src || "");
      var m = /[?&]start=(\d+)/.exec(u);
      var st = m ? Math.max(0, parseInt(m[1], 10) || 0) : 0;
      var dur = getEffectiveDuration();
      if (dur > 180 && st >= dur - 5) return 0;
      return st;
    }
    var subOverlayEl = document.getElementById("player-subtitles");
    var statusOverlayEl = document.getElementById("player-status");
    var audioHeldByLoader = false;
    var userMutedBeforeHold = false;
    function holdAudioWhileLoading(shouldHold) {
      if (shouldHold) {
        if (!audioHeldByLoader) {
          userMutedBeforeHold = !!video.muted;
          audioHeldByLoader = true;
          video.muted = true;
        }
      } else if (audioHeldByLoader) {
        audioHeldByLoader = false;
        video.muted = userMutedBeforeHold;
      }
    }
    function clearSubtitlesDuringSeek() {
      if (!subOverlayEl) subOverlayEl = document.getElementById("player-subtitles");
      if (subOverlayEl) {
        subOverlayEl.classList.add("dpb-subs-hidden");
        subOverlayEl.textContent = "";
      }
      holdAudioWhileLoading(true);
    }
    function syncVideoOverlayAndSubs() {
      if (!playerIsActive()) return;
      if (!subOverlayEl) subOverlayEl = document.getElementById("player-subtitles");
      if (!statusOverlayEl) statusOverlayEl = document.getElementById("player-status");
      var hasFrame = video.readyState >= 2 && Number(video.videoWidth || 0) > 0 && !video.seeking && pendingDebounceTarget === null;
      if (hasFrame) {
        video.classList.add("is-active");
        if (statusOverlayEl && statusOverlayEl.classList.contains("is-active")) {
          statusOverlayEl.classList.remove("is-active");
          statusOverlayEl.textContent = "";
        }
        if (subOverlayEl) subOverlayEl.classList.remove("dpb-subs-hidden");
        holdAudioWhileLoading(false);
      } else if (video.seeking || video.readyState < 2 || Number(video.videoWidth || 0) === 0 || pendingDebounceTarget !== null) {
        if (subOverlayEl) subOverlayEl.classList.add("dpb-subs-hidden");
        holdAudioWhileLoading(true);
      }
    }
    function isGrowingMediaDuration() {
      if (isRelayVod()) return true;
      try {
        var hls = window.__xuperHls;
        if (hls && hls.levels && hls.levels.length) {
          var lvl = hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : 0];
          if (lvl && lvl.details && lvl.details.live) return true;
        }
      } catch (_) {}
      return false;
    }
    function resetVodBarVisual() {
      pendingDebounceTarget = null;
      scrubbing = false;
      window.__xuperStreamDuration = 0;
      if (curTimeEl) curTimeEl.textContent = "00:00";
      if (totTimeEl) totTimeEl.textContent = "--:--";
      if (playedEl) playedEl.style.width = "0%";
      if (thumbEl) thumbEl.style.left = "0%";
      if (bufferedEl) bufferedEl.style.width = "0%";
    }
    window.__xuperResetVodBar = resetVodBarVisual;
    function getEffectiveDuration() {
      var currentPlayback = playback();
      if ((liveBar && liveBar.classList.contains("is-active") && !isRelayVod()) ||
          (currentPlayback && currentPlayback.isLive)) return 0;
      var media = window.XuperDesktopMedia;
      var safeVideoDur = isGrowingMediaDuration() ? 0 : video.duration;
      if (media && typeof media.effectiveDuration === "function") {
        return media.effectiveDuration(
          currentPlayback && currentPlayback.duration,
          safeVideoDur,
          window.__xuperStreamDuration,
          parseClockSec(totTimeEl && totTimeEl.textContent)
        );
      }
      if (isFinite(safeVideoDur) && safeVideoDur > 180 && safeVideoDur < 86400) return safeVideoDur;
      var parsed = parseClockSec(totTimeEl && totTimeEl.textContent);
      return (parsed > 180 && parsed < 86400) ? parsed : 0;
    }
    function isSeekableVod() {
      if (isRelayVod()) return true;
      if (vodBar && vodBar.classList.contains("is-active")) return true;
      if (liveBar && liveBar.classList.contains("is-active")) return false;
      var u = String(video.__xtRawSrc || video.src || (playback() && playback().url) || "");
      if (/\.m3u8(?:$|[?#])|\/liveTs\?|stream\.m3u8/i.test(u)) return false;
      if (playback() && playback().isLive) return false;
      return getEffectiveDuration() > 180;
    }

    function showBar() {
      if (!playerIsActive()) return;
      var isVod = isSeekableVod();
      if (isVod) {
        if (liveBar) liveBar.classList.remove("dpb-mouse-visible");
        vodBar.classList.add("is-visible", "dpb-mouse-visible");
      } else if (liveBar) {
        vodBar.classList.remove("dpb-mouse-visible");
        liveBar.classList.add("dpb-mouse-visible");
      }
      if (topTools) topTools.classList.add("is-visible");
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (!hoveringBar && !scrubbing && !video.paused && !(speedMenu && speedMenu.classList.contains("is-open"))) {
          vodBar.classList.remove("dpb-mouse-visible");
          if (liveBar) liveBar.classList.remove("dpb-mouse-visible");
          if (topTools) topTools.classList.remove("is-visible");
        }
      }, 3600);
    }

    var lastKnownVideoW = 0;
    var lastKnownVideoH = 0;
    function applyQualityToButton(btn) {
      if (!btn) return;
      var hNow = Number(video.videoHeight || 0);
      var wNow = Number(video.videoWidth || 0);
      if (hNow > 0) { lastKnownVideoH = hNow; lastKnownVideoW = wNow; }
      var h = hNow > 0 ? hNow : lastKnownVideoH;
      var w = wNow > 0 ? wNow : lastKnownVideoW;
      var videoLevels = hlsLevels.filter(function (l) { return l.isVideo; });
      if (videoLevels.length > 1) {
        var active = videoLevels.find(function (l) { return l.index === currentHlsLevel; });
        var labelH = (active && active.height) || h;
        btn.textContent = (labelH >= 720 ? ("HD " + labelH + "p") : (labelH ? (labelH + "p") : "Calidad")) + " ▾";
        btn.title = "Clic para cambiar entre " + videoLevels.map(function (l) { return l.height + "p"; }).join(" / ");
        btn.disabled = false;
        btn.classList.remove("is-fixed");
        btn.style.display = "";
      } else if (h > 0) {
        btn.textContent = (h >= 720 ? "HD " : "") + h + "p (única)";
        btn.title = "Esta señal solo emite en " + w + "×" + h + " desde el servidor";
        btn.disabled = true;
        btn.classList.add("is-fixed");
        btn.style.display = "";
      } else {
        btn.style.display = "none";
      }
    }
    function updateQualityLabel() {
      applyQualityToButton(qualityBtn);
      applyQualityToButton(liveQualityBtn);
    }

    var debounceSeekTimer = null;
    var pendingDebounceTarget = null;
    function actualizarProgreso(tiempoActual, duracionTotal, fromExternal) {
      if (fromExternal && (scrubbing || pendingDebounceTarget !== null)) return pendingDebounceTarget || 0;
      if (fromExternal) {
        var currentPlayback = playback();
        var media = window.XuperDesktopMedia;
        if (media && typeof media.effectiveDuration === "function") {
          var resolvedDuration = media.effectiveDuration(
            currentPlayback && currentPlayback.duration,
            isGrowingMediaDuration() ? 0 : video.duration,
            window.__xuperStreamDuration,
            duracionTotal
          );
          if (resolvedDuration > 0) duracionTotal = resolvedDuration;
        }
      }
      if (!isFinite(duracionTotal) || duracionTotal <= 0) return 0;
      var clamped = Math.max(0, Math.min(duracionTotal, Math.round(Number(tiempoActual) || 0)));
      var porcentaje = ((clamped / duracionTotal) * 100).toFixed(2) + "%";
      playedEl.style.width = porcentaje;
      thumbEl.style.left = porcentaje;
      if (curTimeEl) curTimeEl.textContent = fmtTime(clamped);
      if (totTimeEl) totTimeEl.textContent = fmtTime(duracionTotal);
      return clamped;
    }
    window.__xuperActualizarProgreso = actualizarProgreso;
    function scheduleDebouncedSeek(targetSec, dur, lastClientX) {
      if (!isFinite(dur) || dur <= 180) return;
      var clamped = Math.max(0, Math.min(dur - 2, Math.round(targetSec)));
      pendingDebounceTarget = clamped;
      clearSubtitlesDuringSeek();
      actualizarProgreso(clamped, dur);
      if (!statusOverlayEl) statusOverlayEl = document.getElementById("player-status");
      if (statusOverlayEl) {
        statusOverlayEl.textContent = "Buscando " + fmtTime(clamped) + "…";
        statusOverlayEl.classList.add("is-active");
      }
      showBar();
      if (debounceSeekTimer) clearTimeout(debounceSeekTimer);
      debounceSeekTimer = setTimeout(function () {
        debounceSeekTimer = null;
        var finalTarget = pendingDebounceTarget;
        pendingDebounceTarget = null;
        if (finalTarget !== null) {
          commitSeekRatio(finalTarget / dur, lastClientX);
        }
      }, 350);
    }

    function updateBarState() {
      if (document.body.classList.contains("gp-vod-active")) return;
      if (!playerIsActive()) return;
      var seekable = isSeekableVod();
      var isLiveMode = !!((liveBar && liveBar.classList.contains("is-active") && !isRelayVod()) || window.__xtExternalPlayerActive === "iptv");
      var liveOnlyEls = screenPlayer.querySelectorAll(".dpb-live-only");
      for (var li = 0; li < liveOnlyEls.length; li++) {
        liveOnlyEls[li].style.display = isLiveMode ? "" : "none";
      }
      playBtn.textContent = video.paused ? "▶" : "❚❚";
      var volIcon = (video.muted || video.volume === 0) ? "🔇" : (video.volume < 0.5 ? "🔉" : "🔊");
      muteBtn.textContent = volIcon;
      if (liveMuteBtn) liveMuteBtn.textContent = volIcon;
      if (!scrubbing && volRange) volRange.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
      if (!seekable && video.playbackRate !== 1) applySpeed(1);
      if (seekable) updateSubsButton();

      var dur = getEffectiveDuration();
      if (seekable && !scrubbing && dur > 30) {
        if (pendingDebounceTarget !== null) {
          actualizarProgreso(pendingDebounceTarget, dur);
        } else if (!video.seeking) {
          var rawCur = Number(video.currentTime || 0);
          var cur = isRelayVod() ? (getRelayStartOffset() + rawCur) : rawCur;
          actualizarProgreso(cur, dur);
        }
        try {
          if (video.buffered && video.buffered.length) {
            var bEnd = video.buffered.end(video.buffered.length - 1);
            var bAbs = isRelayVod() ? (getRelayStartOffset() + bEnd) : bEnd;
            bufferedEl.style.width = Math.min(100, (bAbs / dur) * 100).toFixed(2) + "%";
          }
        } catch (_) {}
      }
      syncVideoOverlayAndSubs();
      updateQualityLabel();
    }

    function ratioFromEvent(ev) {
      var rect = track.getBoundingClientRect();
      if (!rect || rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    }
    var pendingSeekRatio = null;
    function previewSeekRatio(r, dur) {
      return actualizarProgreso(Math.max(0, Math.min(dur - 1, Math.round(r * dur))), dur);
    }
    var seekWatchTimer = null;
    function commitSeekRatio(r, lastClientX) {
      var dur = getEffectiveDuration();
      if (dur <= 180) return;
      clearSubtitlesDuringSeek();
      // In fMP4 relay (:8795/s/ or /fix?), reload the relay URL directly with ?start=<targetSec>!
      // Calling app.js's track._activate -> Ur() sets Fe.currentTime on an unbuffered fMP4 stream,
      // which jumps the blue bar to 100% and then snaps back to 0%.
      if (isRelayVod()) {
        var targetSec = actualizarProgreso(Math.max(0, Math.min(dur - 2, Math.round(r * dur))), dur);
        var curUrl = String(video.__xtRawSrc || video.src || (playback() && playback().url) || "");
        if (curUrl && /:8795\/(?:[st]\/|fix\?)/.test(curUrl)) {
          try {
            var u = new URL(curUrl);
            u.searchParams.set("start", String(targetSec));
            if (window.__xtFixVideoActive && /^\/s\//.test(u.pathname)) {
              u.searchParams.set("h264", "1");
            }
            if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(video);
            video.src = u.toString();
            video.load();
            var pr = video.play();
            if (pr && pr.catch) pr.catch(function () {});
          } catch (_) {}
        }
        showBar();
        return;
      }
      var target = Math.max(0, Math.min(dur - 1, r * dur));
      var wasPaused = video.paused;
      var engine = window.XuperDesktopMedia && window.XuperDesktopMedia.current ? window.XuperDesktopMedia.current(video) : null;
      if (engine && engine.kind === "mpegts") {
        var maxBuf = 0;
        try { if (video.buffered && video.buffered.length) maxBuf = video.buffered.end(video.buffered.length - 1); } catch (_) {}
        if (maxBuf <= 4 || target > maxBuf - 2) return;
      }
      if (seekWatchTimer) { clearTimeout(seekWatchTimer); seekWatchTimer = null; }
      try { video.currentTime = target; } catch (_) {}
      if (!wasPaused) {
        try { var p = video.play(); if (p && p.catch) p.catch(function () {}); } catch (_) {}
        // Safety watchdog: if seek stalls on a PTS gap after 2.2s, snap to nearest buffered keyframe
        seekWatchTimer = setTimeout(function () {
          seekWatchTimer = null;
          if (!playerIsActive() || video.paused) return;
          if (video.seeking || video.readyState < 3) {
            try {
              var cur = video.currentTime || target;
              if (video.buffered && video.buffered.length) {
                for (var bi = 0; bi < video.buffered.length; bi++) {
                  var bs = video.buffered.start(bi), be = video.buffered.end(bi);
                  if (bs >= cur - 0.5 && bs <= cur + 5.0) {
                    video.currentTime = bs + 0.05;
                    break;
                  }
                  if (cur >= bs && cur < be - 0.3) {
                    video.currentTime = cur + 0.2;
                    break;
                  }
                }
              }
              if (window.__xuperHls && window.__xuperMediaActiveVideo === video) {
                window.__xuperHls.startLoad(video.currentTime || target);
              }
              var p2 = video.play();
              if (p2 && p2.catch) p2.catch(function () {});
            } catch (_) {}
          }
        }, 2200);
      }
      previewSeekRatio(r, dur);
      showBar();
    }

    track.addEventListener("mousedown", function (ev) {
      var dur = getEffectiveDuration();
      if (dur <= 180) return;
      ev.preventDefault();
      ev.stopPropagation();
      scrubbing = true;
      track.classList.add("is-scrubbing");
      pendingSeekRatio = ratioFromEvent(ev);
      previewSeekRatio(pendingSeekRatio, dur);
    }, true);
    track.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }, true);
    if (track.parentNode) {
      track.parentNode.addEventListener("click", function (ev) {
        if (ev.target === track || track.contains(ev.target)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
      }, true);
    }
    window.addEventListener("mousemove", function (ev) {
      if (scrubbing) {
        var dur = getEffectiveDuration();
        if (dur > 180) {
          pendingSeekRatio = ratioFromEvent(ev);
          previewSeekRatio(pendingSeekRatio, dur);
        }
      }
    });
    window.addEventListener("mouseup", function (ev) {
      if (scrubbing) {
        scrubbing = false;
        track.classList.remove("is-scrubbing");
        if (pendingSeekRatio !== null) {
          var r = pendingSeekRatio;
          pendingSeekRatio = null;
          var dur = getEffectiveDuration();
          if (dur > 180) {
            scheduleDebouncedSeek(r * dur, dur, ev && ev.clientX);
          }
        }
        showBar();
      }
    });
    track.addEventListener("mousemove", function (ev) {
      var dur = getEffectiveDuration();
      if (dur <= 180) return;
      var r = ratioFromEvent(ev);
      hoverTimeEl.textContent = fmtTime(r * dur);
      hoverTimeEl.style.left = (r * 100).toFixed(2) + "%";
      hoverTimeEl.style.display = "block";
    });
    track.addEventListener("mouseleave", function () {
      hoverTimeEl.style.display = "none";
    });

    vodBar.addEventListener("mouseenter", function () { hoveringBar = true; showBar(); });
    vodBar.addEventListener("mouseleave", function () { hoveringBar = false; showBar(); });
    controls.addEventListener("click", function (ev) { ev.stopPropagation(); });

    exitBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, which: 27, bubbles: true }));
    });
    backBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var dur = getEffectiveDuration();
      if (dur > 180) {
        var baseCur = pendingDebounceTarget !== null
          ? pendingDebounceTarget
          : (isRelayVod() ? (getRelayStartOffset() + Number(video.currentTime || 0)) : Number(video.currentTime || 0));
        scheduleDebouncedSeek(Math.max(0, baseCur - 10), dur);
      }
    });
    fwdBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var dur = getEffectiveDuration();
      if (dur > 180) {
        var baseCur = pendingDebounceTarget !== null
          ? pendingDebounceTarget
          : (isRelayVod() ? (getRelayStartOffset() + Number(video.currentTime || 0)) : Number(video.currentTime || 0));
        scheduleDebouncedSeek(Math.min(dur - 2, baseCur + 10), dur);
      }
    });
    function toggleVodPlayPause() {
      var wasPaused = video.paused;
      window.__xuperUserPaused = !wasPaused;
      var stage = document.getElementById("player-stage");
      if (stage && typeof stage._activate === "function") {
        try { stage._activate(); } catch (_) {}
      }
      if (video.paused === wasPaused) {
        if (wasPaused) {
          var p = video.play();
          if (p && p.catch) p.catch(function () {});
        } else {
          try { video.pause(); } catch (_) {}
        }
      }
      if (wasPaused) {
        if (!isRelayVod()) {
          try {
            if (window.__xuperHls && window.__xuperMediaActiveVideo === video && video.readyState < 2) {
              window.__xuperHls.startLoad();
            }
            var p = video.play();
            if (p && p.catch) p.catch(function () {});
          } catch (_) {}
        } else {
          // Safety net: if Modo Fluido (:8795/s/) didn't resume (e.g. closed HTTP stream), reload from current second
          var curBefore = parseClockSec(curTimeEl && curTimeEl.textContent);
          var durBefore = getEffectiveDuration();
          setTimeout(function () {
            if (!playerIsActive() || !isRelayVod()) return;
            if (video.paused || video.ended || video.readyState < 2) {
              if (durBefore > 180) {
                commitSeekRatio(Math.max(0, Math.min(durBefore - 2, curBefore)) / durBefore);
              }
            }
          }, 450);
        }
      }
      updateBarState();
      showBar();
    }
    playBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      toggleVodPlayPause();
    });
    muteBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      video.muted = !video.muted;
      updateBarState(); showBar();
    });
    volRange.addEventListener("input", function (ev) {
      ev.stopPropagation();
      var v = Math.max(0, Math.min(1, Number(volRange.value) / 100));
      video.volume = v; video.muted = v === 0;
      updateBarState(); showBar();
    });
    function cycleQuality(ev) {
      ev.stopPropagation();
      var hls = window.__xuperHls;
      var videoLevels = hlsLevels.filter(function (l) { return l.isVideo; });
      if (!hls || videoLevels.length <= 1) return;
      videoLevels.sort(function (a, b) { return b.height - a.height || b.bitrate - a.bitrate; });
      var pos = videoLevels.findIndex(function (l) { return l.index === currentHlsLevel; });
      var next = videoLevels[(pos + 1) % videoLevels.length];
      if (next) {
        currentHlsLevel = next.index;
        try { hls.nextLevel = next.index; hls.loadLevel = next.index; } catch (_) {}
        updateQualityLabel();
      }
      showBar();
    }
    if (qualityBtn) qualityBtn.addEventListener("click", cycleQuality);
    if (liveQualityBtn) liveQualityBtn.addEventListener("click", cycleQuality);

    var clickTimer = null;
    video.addEventListener("click", function (ev) {
      if (document.body.classList.contains("gp-vod-active")) return;
      if (!playerIsActive()) return;
      var chDrawer = document.getElementById("player-channels");
      var psView = document.getElementById("player-playsetting-view");
      if ((chDrawer && chDrawer.classList.contains("is-open")) || (psView && psView.classList.contains("is-open"))) return;
      ev.stopPropagation();
      showBar();
      if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; return; }
      clickTimer = setTimeout(function () {
        clickTimer = null;
        if (isSeekableVod()) {
          toggleVodPlayPause();
        }
      }, 210);
    });
    video.addEventListener("dblclick", function (ev) {
      if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
      ev.preventDefault(); ev.stopPropagation();
      toggleFullscreen();
    });

    screenPlayer.addEventListener("mousemove", showBar);
    function fetchRelayDurationNow(tries) {
      if (document.body.classList.contains("gp-vod-active")) return;
      var raw = String(video.__xtRawSrc || video.src || "");
      var relM = /127\.0\.0\.1:8795\/[st]\/([a-f0-9]+)/i.exec(raw);
      if (!relM || !relM[1]) {
        if (isFinite(video.duration) && video.duration > 60 && video.duration < 86400) {
          window.__xuperStreamDuration = video.duration;
          updateBarState();
        }
        return;
      }
      var rid = relM[1];
      fetch("http://127.0.0.1:8795/dur/" + rid)
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (String(video.__xtRawSrc || video.src || "").indexOf(rid) < 0) return;
          if (d && Number(d.duration) > 60 && Number(d.duration) < 86400) {
            window.__xuperStreamDuration = Number(d.duration);
            updateBarState();
          } else if (tries > 0) {
            setTimeout(function () { fetchRelayDurationNow(tries - 1); }, 1500);
          }
        })
        .catch(function () {
          if (tries > 0) setTimeout(function () { fetchRelayDurationNow(tries - 1); }, 1500);
        });
    }
    var lastBaseSrc = "";
    video.addEventListener("loadstart", function () {
      clearSubtitlesDuringSeek();
      var base = String(video.__xtRawSrc || video.src || "").split("?")[0];
      if (base && base !== lastBaseSrc) {
        lastBaseSrc = base;
        lastKnownVideoW = 0;
        lastKnownVideoH = 0;
        window.__xuperStreamDuration = 0;
        if (totTimeEl) totTimeEl.textContent = "--:--";
        if (curTimeEl) curTimeEl.textContent = "00:00";
        if (playedEl) playedEl.style.width = "0%";
        if (thumbEl) thumbEl.style.left = "0%";
        if (bufferedEl) bufferedEl.style.width = "0%";
        applySpeed(1);
        setTimeout(function () { fetchRelayDurationNow(8); }, 800);
      }
    });
    video.addEventListener("seeking", clearSubtitlesDuringSeek);
    video.addEventListener("waiting", clearSubtitlesDuringSeek);
    video.addEventListener("stalled", syncVideoOverlayAndSubs);
    video.addEventListener("loadeddata", function () {
      syncVideoOverlayAndSubs();
      if (!(window.__xuperStreamDuration > 60)) fetchRelayDurationNow(3);
    });
    video.addEventListener("playing", function () {
      syncVideoOverlayAndSubs();
      if (!(window.__xuperStreamDuration > 60)) fetchRelayDurationNow(3);
      updateBarState();
    });
    var lastBarTick = 0;
    video.addEventListener("timeupdate", function () {
      syncVideoOverlayAndSubs();
      var now = Date.now();
      if (now - lastBarTick < 150) return;
      lastBarTick = now;
      if (vodBar.classList.contains("dpb-mouse-visible") || vodBar.classList.contains("is-visible") || (liveBar && liveBar.classList.contains("dpb-mouse-visible"))) {
        updateBarState();
      }
    });
    var lastProgTick = 0;
    video.addEventListener("progress", function () {
      var now = Date.now();
      if (now - lastProgTick < 200) return;
      lastProgTick = now;
      updateBarState();
    });
    video.addEventListener("durationchange", function () {
      if (document.body.classList.contains("gp-vod-active")) return;
      if (!isGrowingMediaDuration() && isFinite(video.duration) && video.duration > 60 && video.duration < 86400) {
        window.__xuperStreamDuration = video.duration;
      }
      updateBarState();
    });
    video.addEventListener("ended", function () {
      updateBarState();
      showBar();
    });
    video.addEventListener("canplay", function () {
      syncVideoOverlayAndSubs();
      if (playerIsActive() && !video.paused && video.readyState >= 2) {
        try { var cp = video.play(); if (cp && cp.catch) cp.catch(function () {}); } catch (_) {}
      }
      updateBarState();
    });
    video.addEventListener("loadedmetadata", function () {
      if (isSeekableVod() && speedIdx !== 1) applySpeed(speedIdx);
      updateBarState();
      showBar();
    });
    video.addEventListener("play", updateBarState);
    video.addEventListener("pause", function () { updateBarState(); showBar(); });
    window.addEventListener("xuper-hls-levels", function (ev) {
      var d = ev && ev.detail || {};
      hlsLevels = Array.isArray(d.levels) ? d.levels : [];
      currentHlsLevel = typeof d.current === "number" ? d.current : -1;
      updateQualityLabel();
    });
  }

  /* =========================================================================
     CRISP SVG CHANNEL BADGE FALLBACK (ZERO BLANK BOXES IN LIVE TV)
     ========================================================================= */
  function makeChannelBadgeSvg(name) {
    var clean = String(name || "TV").trim();
    var u = clean.toUpperCase();
    var bg1 = "#1e293b", bg2 = "#0f172a", fg = "#ffffff", line1 = "", line2 = "";

    if (/ESPN\s*PREMIUM/i.test(clean)) {
      bg1 = "#c8102e"; bg2 = "#6b0617"; line1 = "ESPN"; line2 = "PREMIUM";
    } else if (/ESPN\s*([2-7])\s*M[EÉ]XICO/i.test(clean)) {
      var m1 = clean.match(/ESPN\s*([2-7])/i);
      bg1 = "#b91c1c"; bg2 = "#450a0a"; line1 = "ESPN " + m1[1]; line2 = "MX";
    } else if (/ESPN\s*M[EÉ]XICO/i.test(clean)) {
      bg1 = "#b91c1c"; bg2 = "#450a0a"; line1 = "ESPN"; line2 = "MX";
    } else if (/ESPN\s*([2-7])/i.test(clean)) {
      var m2 = clean.match(/ESPN\s*([2-7])/i);
      bg1 = "#dc2626"; bg2 = "#7f1d1d"; line1 = "ESPN"; line2 = m2[1];
    } else if (/ESPN/i.test(clean)) {
      bg1 = "#dc2626"; bg2 = "#7f1d1d"; line1 = "ESPN"; line2 = "HD";
    } else if (/DSPORTS\s*\+|DIRECTV.*PLUS/i.test(clean)) {
      bg1 = "#0284c7"; bg2 = "#0c4a6e"; line1 = "DSPORTS"; line2 = "+";
    } else if (/DSPORTS\s*2|DIRECTV.*2/i.test(clean)) {
      bg1 = "#0369a1"; bg2 = "#082f49"; line1 = "DSPORTS"; line2 = "2";
    } else if (/DSPORTS|DIRECTV/i.test(clean)) {
      bg1 = "#0284c7"; bg2 = "#0c4a6e"; line1 = "DSPORTS"; line2 = "HD";
    } else if (/TYC/i.test(clean)) {
      bg1 = "#1d4ed8"; bg2 = "#1e3a8a"; line1 = "TyC"; line2 = "SPORTS";
    } else if (/FOX\s*SPORTS/i.test(clean)) {
      bg1 = "#0f172a"; bg2 = "#1e3a8a"; line1 = "FOX"; line2 = "SPORTS";
    } else if (/TUDN/i.test(clean)) {
      bg1 = "#16a34a"; bg2 = "#14532d"; line1 = "TUDN"; line2 = "HD";
    } else if (/SKY\s*SPORTS/i.test(clean)) {
      bg1 = "#1d4ed8"; bg2 = "#7f1d1d"; line1 = "SKY"; line2 = "LALIGA";
    } else if (/MOVISTAR/i.test(clean)) {
      bg1 = "#0284c7"; bg2 = "#075985"; line1 = "M+"; line2 = "UCL";
    } else if (/LIGA\s*1\s*MAX/i.test(clean)) {
      bg1 = "#ea580c"; bg2 = "#7c2d12"; line1 = "LIGA 1"; line2 = "MAX";
    } else if (/LIGA\s*1/i.test(clean)) {
      bg1 = "#dc2626"; bg2 = "#7f1d1d"; line1 = "LIGA 1"; line2 = "TV";
    } else if (/AZTECA/i.test(clean)) {
      bg1 = "#7c3aed"; bg2 = "#4c1d95"; line1 = "AZTECA"; line2 = "DEP";
    } else if (/BEIN/i.test(clean)) {
      bg1 = "#6d28d9"; bg2 = "#3b0764"; line1 = "beIN"; line2 = "XTRA";
    } else if (/TELEFE/i.test(clean)) {
      bg1 = "#2563eb"; bg2 = "#1e40af"; line1 = "TELEFE"; line2 = "AR";
    } else if (/EL\s*TRECE|ELTRECE/i.test(clean)) {
      bg1 = "#f59e0b"; bg2 = "#b45309"; line1 = "EL 13"; line2 = "HD";
    } else if (/\bTN\b|TODO NOTICIAS/i.test(clean)) {
      bg1 = "#dc2626"; bg2 = "#1e3a8a"; line1 = "TN"; line2 = "VIVO";
    } else if (/C5N/i.test(clean)) {
      bg1 = "#b91c1c"; bg2 = "#1f2937"; line1 = "C5N"; line2 = "VIVO";
    } else if (/A24/i.test(clean)) {
      bg1 = "#0284c7"; bg2 = "#0f172a"; line1 = "A24"; line2 = "HD";
    } else if (/LN\+|LA NACI/i.test(clean)) {
      bg1 = "#1e40af"; bg2 = "#0f172a"; line1 = "LN+"; line2 = "HD";
    } else if (/CR[OÓ]NICA/i.test(clean)) {
      bg1 = "#dc2626"; bg2 = "#991b1b"; line1 = "CRÓNICA"; line2 = "TV";
    } else {
      var words = u.replace(/[^A-Z0-9ÁÉÍÓÚÑ\s]/g, " ").trim().split(/\s+/).filter(Boolean);
      line1 = (words[0] || "TV").slice(0, 6);
      line2 = words[1] ? words[1].slice(0, 6) : "LIVE";
      var hash = 0;
      for (var i = 0; i < u.length; i++) hash = ((hash << 5) - hash) + u.charCodeAt(i);
      var palettes = [
        ["#2563eb", "#1e3a8a"], ["#0891b2", "#164e63"], ["#059669", "#064e3b"],
        ["#d97706", "#78350f"], ["#9333ea", "#4c1d95"], ["#e11d48", "#881337"]
      ];
      var pal = palettes[Math.abs(hash) % palettes.length];
      bg1 = pal[0]; bg2 = pal[1];
    }

    var esc = function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64" viewBox="0 0 96 64">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="' + bg1 + '"/><stop offset="100%" stop-color="' + bg2 + '"/>' +
      '</linearGradient></defs>' +
      '<rect width="96" height="64" rx="10" fill="url(#g)"/>' +
      '<text x="48" y="' + (line2 ? "31" : "39") + '" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="900" font-size="' + (line1.length > 5 ? "16" : "20") + '" fill="' + fg + '">' + esc(line1) + '</text>' +
      (line2 ? '<text x="48" y="49" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="800" font-size="13" fill="rgba(255,255,255,0.88)">' + esc(line2) + '</text>' : '') +
      '</svg>';
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function makeChannelBadgeBase64(name) {
    var uri = makeChannelBadgeSvg(name);
    try {
      var raw = decodeURIComponent(uri.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
      return "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(raw)));
    } catch (_) {
      return uri;
    }
  }

  function fixChannelLogos() {
    var rows = document.querySelectorAll(".live-row, .pc-row, .live-recent-chip");
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var logoBox = row.querySelector(".row-icon, .ic, .rc-logo");
      if (!logoBox || logoBox.__xtLogoChecked) continue;
      var chName = "";
      var nameNode = row.querySelector(".row-name, .pc-name, .rc-name");
      if (nameNode) chName = nameNode.textContent.trim();
      if (!chName) chName = row.textContent.replace(/[★☆●]/g, "").trim();
      var bg = logoBox.style.backgroundImage || "";
      if (!bg || bg === "none") {
        logoBox.__xtLogoChecked = true;
        logoBox.style.backgroundImage = "url(" + makeChannelBadgeBase64(chName) + ")";
        logoBox.style.backgroundSize = "contain";
        logoBox.style.backgroundRepeat = "no-repeat";
        logoBox.style.backgroundPosition = "center";
        continue;
      }
      var m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
      var url = m && m[1];
      if (url && /^https?:/i.test(url)) {
        logoBox.__xtLogoChecked = true;
        (function (box, srcUrl, nm) {
          var probe = new Image();
          probe.onerror = function () {
            box.style.backgroundImage = "url(" + makeChannelBadgeBase64(nm) + ")";
            box.style.backgroundSize = "contain";
            box.style.backgroundRepeat = "no-repeat";
            box.style.backgroundPosition = "center";
          };
          probe.src = srcUrl;
        })(logoBox, url, chName);
      } else {
        logoBox.__xtLogoChecked = true;
      }
    }
  }

  window.addEventListener("keydown", function (event) {
    if (overlay && overlay.classList.contains("is-open")) {
      var modalButtons = Array.prototype.slice.call(overlay.querySelectorAll("button.focusable:not(:disabled)"));
      var activeIndex = modalButtons.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeDialog();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "ArrowLeft") {
        if (modalButtons.length) {
          event.preventDefault();
          event.stopImmediatePropagation();
          var delta = (event.key === "ArrowDown" || event.key === "ArrowRight") ? 1 : -1;
          var next = (activeIndex + delta + modalButtons.length) % modalButtons.length;
          modalButtons[next].focus();
        }
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (activeIndex >= 0 && modalButtons[activeIndex]._activate) modalButtons[activeIndex]._activate();
        else if (activeIndex >= 0) modalButtons[activeIndex].click();
        return;
      }
    }
    if (event.altKey || event.metaKey || isTextEntry(event.target)) return;
    if ((event.ctrlKey && String(event.key).toLowerCase() === "d") && playerIsActive()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      openDialog();
      return;
    }
    if (!playerIsActive() || event.ctrlKey || event.shiftKey) return;
    var key = String(event.key || "").toLowerCase();
    var video = document.getElementById("player-video");
    if (key === "f") {
      event.preventDefault();
      event.stopImmediatePropagation();
      toggleFullscreen();
    } else if (key === "m" && video) {
      event.preventDefault();
      event.stopImmediatePropagation();
      video.muted = !video.muted;
    } else if ((key === " " || key === "k") && video) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (document.body.classList.contains("gp-vod-active") && window.XuperGooglePlayer && typeof window.XuperGooglePlayer.togglePlay === "function") {
        window.XuperGooglePlayer.togglePlay();
      } else if (video.paused) {
        window.__xuperUserPaused = false;
        video.play().catch(function () {});
      } else {
        window.__xuperUserPaused = true;
        video.pause();
      }
    } else if ((key === "j" || key === "l") && video && isFinite(video.duration) && video.duration > 30) {
      event.preventDefault();
      event.stopImmediatePropagation();
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + (key === "l" ? 10 : -10)));
    } else if ((key === "[" || key === "]") && video && isFinite(video.duration) && video.duration > 180) {
      event.preventDefault();
      event.stopImmediatePropagation();
      var rates = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];
      var curIdx = rates.indexOf(video.playbackRate);
      if (curIdx < 0) curIdx = 0;
      var nextIdx = Math.max(0, Math.min(rates.length - 1, curIdx + (key === "]" ? 1 : -1)));
      video.preservesPitch = true;
      video.playbackRate = rates[nextIdx];
      var sb = document.getElementById("dpb-speed");
      if (sb) sb.textContent = "⚡ " + rates[nextIdx] + "×";
    }
  }, true);

  if (overlay) overlay.addEventListener("click", function (event) {
    if (event.target === overlay) closeDialog();
  });

  /* =========================================================================
     COMPLETE 9,800+ TITLE PAGINATED CATALOG BROWSER
     ========================================================================= */
  function mountFullCatalogBrowser() {
    var homeScreen = document.getElementById("screen-home");
    var appRoot = document.getElementById("app");
    if (!homeScreen || !appRoot || document.getElementById("desktop-catalog-fab")) return;

    var svcBase = (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || "http://127.0.0.1:8915";
    var fab = document.createElement("button");
    fab.type = "button";
    fab.id = "desktop-catalog-fab";
    fab.className = "desktop-catalog-fab";
    fab.textContent = "📚 Catálogo Completo (9.800+)";
    fab.title = "Explorar todas las películas, series, animes y novelas disponibles";
    homeScreen.appendChild(fab);

    var modal = document.createElement("div");
    modal.id = "desktop-catalog-overlay";
    modal.className = "desktop-catalog-overlay";
    modal.innerHTML =
      '<div class="dcat-shell">' +
        '<div class="dcat-header">' +
          '<div class="dcat-title-wrap">' +
            '<div class="dcat-title">Catálogo Completo</div>' +
            '<div class="dcat-count" id="dcat-count">Cargando biblioteca completa…</div>' +
          '</div>' +
          '<div class="dcat-tabs" id="dcat-tabs">' +
            '<button type="button" class="dcat-tab is-active" data-pt="movies">🎬 Películas</button>' +
            '<button type="button" class="dcat-tab" data-pt="tvshows">📺 Series</button>' +
            '<button type="button" class="dcat-tab" data-pt="animes">⛩ Anime</button>' +
            '<button type="button" class="dcat-tab" data-pt="kids">🧒 Kids</button>' +
            '<button type="button" class="dcat-tab" data-pt="novels">❤ Novelas</button>' +
          '</div>' +
          '<div class="dcat-controls">' +
            '<select id="dcat-sort" class="dcat-select" aria-label="Ordenar">' +
              '<option value="ID">Más recientes</option>' +
              '<option value="views">Más populares</option>' +
              '<option value="rating">Mejor valoradas</option>' +
            '</select>' +
            '<input type="search" id="dcat-search" class="dcat-search" placeholder="Buscar entre 9.800+ títulos…" autocomplete="off">' +
            '<button type="button" id="dcat-close" class="dcat-close" title="Cerrar (Esc)">×</button>' +
          '</div>' +
        '</div>' +
        '<div class="dcat-body" id="dcat-body">' +
          '<div class="dcat-grid" id="dcat-grid"></div>' +
          '<div class="dcat-footer">' +
            '<button type="button" class="dcat-page-btn" id="dcat-prev">‹ Anterior</button>' +
            '<span class="dcat-page-info" id="dcat-page-info">Página 1</span>' +
            '<button type="button" class="dcat-page-btn dcat-more-btn" id="dcat-more">+ Cargar más</button>' +
            '<button type="button" class="dcat-page-btn" id="dcat-next">Siguiente ›</button>' +
          '</div>' +
        '</div>' +
        '<div class="dcat-ep-drawer" id="dcat-ep-drawer">' +
          '<div class="dcat-ep-head">' +
            '<button type="button" class="dcat-page-btn" id="dcat-ep-back">‹ Volver al catálogo</button>' +
            '<div class="dcat-ep-title" id="dcat-ep-title"></div>' +
          '</div>' +
          '<div class="dcat-ep-seasons" id="dcat-ep-seasons"></div>' +
          '<div class="dcat-ep-list" id="dcat-ep-list"></div>' +
        '</div>' +
      '</div>';
    appRoot.appendChild(modal);

    var grid = document.getElementById("dcat-grid");
    var bodyEl = document.getElementById("dcat-body");
    var countEl = document.getElementById("dcat-count");
    var pageInfoEl = document.getElementById("dcat-page-info");
    var sortEl = document.getElementById("dcat-sort");
    var searchEl = document.getElementById("dcat-search");
    var prevBtn = document.getElementById("dcat-prev");
    var nextBtn = document.getElementById("dcat-next");
    var moreBtn = document.getElementById("dcat-more");
    var closeBtn = document.getElementById("dcat-close");
    var tabsEl = document.getElementById("dcat-tabs");
    var epDrawer = document.getElementById("dcat-ep-drawer");
    var epBack = document.getElementById("dcat-ep-back");
    var epTitle = document.getElementById("dcat-ep-title");
    var epSeasons = document.getElementById("dcat-ep-seasons");
    var epList = document.getElementById("dcat-ep-list");

    var state = { postType: "movies", orderBy: "ID", page: 1, lastPage: 1, total: 0, query: "", loading: false };
    var customPlayerActive = false;

    function closeCatalog() {
      epDrawer.classList.remove("is-open");
      modal.classList.remove("is-open");
    }

    function detectActiveHomeSection() {
      var sel = document.querySelector(".home-tabs .tab-item.is-selected .tab-title");
      var txt = (sel && sel.textContent || "").trim().toUpperCase();
      if (txt.indexOf("SERIE") !== -1) return { pt: "tvshows", label: "📚 Ver las 1.188 Series →" };
      if (txt.indexOf("ANIME") !== -1) return { pt: "animes", label: "📚 Ver los 987 Animes →" };
      if (txt.indexOf("KIDS") !== -1 || txt.indexOf("INFANT") !== -1) return { pt: "kids", label: "📚 Ver todo Kids y Animación →" };
      if (txt.indexOf("NOVELA") !== -1) return { pt: "novels", label: "📚 Ver las 47 Novelas →" };
      if (txt.indexOf("PEL") !== -1) return { pt: "movies", label: "📚 Ver las 7.565 Películas →" };
      return { pt: "movies", label: "📚 Catálogo Completo (9.800+)" };
    }

    function syncFabLabel() {
      var sec = detectActiveHomeSection();
      fab.textContent = sec.label;
    }

    function selectCatalogTab(pt) {
      var all = tabsEl.querySelectorAll(".dcat-tab");
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle("is-active", all[i].getAttribute("data-pt") === pt);
      }
      state.postType = pt;
      state.query = "";
      searchEl.value = "";
      epDrawer.classList.remove("is-open");
      loadPage(1, false);
    }

    function openCatalog(forcedPt) {
      modal.classList.add("is-open");
      var targetPt = (typeof forcedPt === "string" && forcedPt) ? forcedPt : detectActiveHomeSection().pt;
      if (targetPt !== state.postType || !grid.children.length) {
        selectCatalogTab(targetPt);
      }
    }

    syncFabLabel();
    var homeTabsEl = document.getElementById("home-tabs");
    if (homeTabsEl && typeof MutationObserver !== "undefined") {
      new MutationObserver(syncFabLabel).observe(homeTabsEl, { attributes: true, subtree: true, attributeFilter: ["class"] });
    }

    function stopCustomPlayback() {
      if (!customPlayerActive) return;
      customPlayerActive = false;
      var screenPlayer = document.getElementById("screen-player");
      var video = document.getElementById("player-video");
      var statusEl = document.getElementById("player-status");
      if (video) {
        try { video.pause(); } catch (_) {}
        if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(video);
        video.removeAttribute("src");
      }
      if (statusEl) statusEl.textContent = "";
      if (screenPlayer) screenPlayer.classList.remove("is-active");
      homeScreen.classList.add("is-active");
    }

    function playCatalogItem(contentId, title, poster, episodeDuration) {
      var screenPlayer = document.getElementById("screen-player");
      var video = document.getElementById("player-video");
      var statusEl = document.getElementById("player-status");
      var titleEl = document.getElementById("vod-infobar-title");
      var posterEl = document.getElementById("vod-infobar-poster");
      if (!screenPlayer || !video) return;

      closeCatalog();
      customPlayerActive = true;
      var screens = document.querySelectorAll(".screen");
      for (var i = 0; i < screens.length; i++) screens[i].classList.remove("is-active");
      screenPlayer.classList.add("is-active");
      if (titleEl) titleEl.textContent = title || "";
      if (posterEl && poster) posterEl.src = poster;
      if (statusEl) {
        statusEl.style.display = "block";
        statusEl.textContent = "Cargando " + (title || "video") + "…";
      }

      fetch(svcBase + "/resolve?contentId=" + encodeURIComponent(contentId) + "&title=" + encodeURIComponent(title || ""))
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (!customPlayerActive) return;
          if (!res || !res.returnValue || !(res.proxyPath || res.url)) {
            if (statusEl) statusEl.textContent = "No se pudo reproducir: " + ((res && res.errorText) || "servidor no disponible");
            return;
          }
          var streamUrl = res.proxyPath || res.url;
          if (statusEl) statusEl.textContent = "";
          var media = window.XuperDesktopMedia;
          var catalogDuration = media && typeof media.durationSeconds === "function"
            ? media.durationSeconds(episodeDuration)
            : 0;
          var resolvedDuration = media && typeof media.durationSeconds === "function"
            ? media.durationSeconds(res.duration)
            : 0;
          window.__xuperStreamDuration = 0;
          window.__xuperDesktopPlayback = {
            url: streamUrl,
            title: title || "XuperTV 3.1.96",
            isLive: false,
            isHls: /\.m3u8/i.test(streamUrl) || !!res.isHls,
            duration: resolvedDuration || catalogDuration,
            updatedAt: Date.now()
          };
          if (window.XuperDesktopMedia) {
            window.XuperDesktopMedia.load(video, streamUrl, {
              isHls: /\.m3u8/i.test(streamUrl) || !!res.isHls,
              isLive: false,
              onError: function (msg) {
                if (statusEl) statusEl.textContent = msg;
              }
            });
          } else {
            video.src = streamUrl;
            video.load();
            video.play().catch(function () {});
          }
          // Attach Spanish (.vtt) subtitles automatically when available from MovieZone
          if (Array.isArray(res.subtitles) && res.subtitles.length) {
            var esSub = res.subtitles.find(function (s) { return s && s.url && /^es/i.test(String(s.lang || "")); }) || res.subtitles[0];
            res.subtitles.forEach(function (sub) {
              if (!sub || !sub.url) return;
              var tr = document.createElement("track");
              tr.kind = "subtitles";
              tr.srclang = sub.lang || "es";
              tr.label = /^es/i.test(String(sub.lang || "")) ? "Español" : (sub.lang || "Subtítulos");
              tr.src = sub.url;
              if (sub === esSub) tr.default = true;
              video.appendChild(tr);
            });
            setTimeout(function () {
              try {
                if (video.textTracks && video.textTracks.length) {
                  for (var ti = 0; ti < video.textTracks.length; ti++) {
                    video.textTracks[ti].mode = (ti === 0) ? "showing" : "disabled";
                  }
                }
              } catch (_) {}
            }, 300);
          }
        })
        .catch(function (err) {
          if (statusEl) statusEl.textContent = "Error al cargar: " + (err && err.message || err);
        });
    }

    function openEpisodes(item) {
      epTitle.textContent = item.title || "Episodios";
      epSeasons.innerHTML = "";
      epList.innerHTML = '<div class="dcat-loading">Cargando episodios…</div>';
      epDrawer.classList.add("is-open");

      function loadSeason(seasonNum) {
        epList.innerHTML = '<div class="dcat-loading">Cargando temporada ' + seasonNum + '…</div>';
        fetch(svcBase + "/catalogEpisodes?contentId=" + encodeURIComponent(item.id) + "&season=" + encodeURIComponent(seasonNum))
          .then(function (r) { return r.json(); })
          .then(function (data) {
            var seasons = (data && data.seasons) || [1];
            var eps = (data && data.episodes) || [];
            epSeasons.innerHTML = "";
            seasons.forEach(function (sn) {
              var b = document.createElement("button");
              b.type = "button";
              b.className = "dcat-tab" + (Number(sn) === Number(seasonNum) ? " is-active" : "");
              b.textContent = "Temporada " + sn;
              b.addEventListener("click", function () { loadSeason(sn); });
              epSeasons.appendChild(b);
            });
            epList.innerHTML = "";
            if (!eps.length) {
              epList.innerHTML = '<div class="dcat-loading">No se encontraron episodios para esta temporada.</div>';
              return;
            }
            eps.forEach(function (ep) {
              var card = document.createElement("button");
              card.type = "button";
              card.className = "dcat-ep-card";
              card.innerHTML =
                '<span class="dcat-ep-num">T' + seasonNum + ' · E' + ep.number + '</span>' +
                '<span class="dcat-ep-name">' + (ep.title || ("Episodio " + ep.number)).replace(/</g, "&lt;") + '</span>' +
                (ep.duration ? '<span class="dcat-ep-dur">' + ep.duration + '</span>' : '');
              card.addEventListener("click", function () {
                playCatalogItem(ep.id, (item.title || "") + " - T" + seasonNum + "E" + ep.number, item.poster, ep.duration);
              });
              epList.appendChild(card);
            });
          })
          .catch(function () {
            epList.innerHTML = '<div class="dcat-loading">Error cargando episodios.</div>';
          });
      }
      loadSeason(1);
    }

    function renderCards(items, append) {
      if (!append) grid.innerHTML = "";
      if (!items.length && !append) {
        grid.innerHTML = '<div class="dcat-loading">No se encontraron títulos.</div>';
        return;
      }
      var frag = document.createDocumentFragment();
      items.forEach(function (item, idx) {
        var card = document.createElement("button");
        card.type = "button";
        card.className = "dcat-card";
        var posterSrc = item.poster || item.landscape || "assets/original/common/bg_placehoder_vertical.png";
        var prio = (!append && idx < 12) ? ' fetchpriority="high" loading="eager"' : ' loading="lazy"';
        card.innerHTML =
          '<div class="dcat-poster-wrap">' +
            '<img class="dcat-poster" decoding="async"' + prio + ' alt="" src="' + posterSrc.replace(/"/g, "&quot;") + '">' +
            (item.score && item.score !== "—" ? '<span class="dcat-badge">★ ' + String(item.score).replace(/</g, "") + '</span>' : '') +
            (item.year && item.year !== "—" ? '<span class="dcat-year">' + String(item.year).replace(/</g, "") + '</span>' : '') +
          '</div>' +
          '<div class="dcat-card-title">' + String(item.title || "").replace(/</g, "&lt;") + '</div>';
        card.addEventListener("click", function () {
          if (item.kind === "serie" || item.type === "teleplay") openEpisodes(item);
          else playCatalogItem(item.id, item.title, posterSrc);
        });
        frag.appendChild(card);
      });
      grid.appendChild(frag);
    }

    function loadPage(pageNum, append) {
      if (state.loading) return;
      state.loading = true;
      if (!append) {
        grid.innerHTML = '<div class="dcat-loading">Cargando títulos…</div>';
        bodyEl.scrollTop = 0;
      } else {
        moreBtn.textContent = "Cargando…";
      }
      var qs = "postType=" + encodeURIComponent(state.postType) +
        "&orderBy=" + encodeURIComponent(state.orderBy) +
        "&page=" + encodeURIComponent(pageNum) +
        "&perPage=36" +
        (state.query ? "&query=" + encodeURIComponent(state.query) : "");
      fetch(svcBase + "/catalogPage?" + qs)
        .then(function (r) { return r.json(); })
        .then(function (res) {
          state.loading = false;
          moreBtn.textContent = "+ Cargar más";
          if (!res || !res.returnValue) {
            if (!append) grid.innerHTML = '<div class="dcat-loading">No se pudo cargar esta página.</div>';
            return;
          }
          state.page = Number(res.page || pageNum);
          state.lastPage = Number(res.lastPage || state.page);
          state.total = Number(res.total || (res.items || []).length);
          renderCards(res.items || [], append);
          countEl.textContent = state.total.toLocaleString("es-AR") + " títulos disponibles en esta sección";
          pageInfoEl.textContent = "Página " + state.page + " de " + state.lastPage;
          prevBtn.disabled = state.page <= 1;
          nextBtn.disabled = state.page >= state.lastPage;
          moreBtn.style.display = state.page < state.lastPage ? "" : "none";
        })
        .catch(function () {
          state.loading = false;
          moreBtn.textContent = "+ Cargar más";
          if (!append) grid.innerHTML = '<div class="dcat-loading">Error de conexión con el catálogo.</div>';
        });
    }

    fab.addEventListener("click", function (ev) {
      ev.stopPropagation();
      openCatalog();
    });
    closeBtn.addEventListener("click", closeCatalog);
    epBack.addEventListener("click", function () { epDrawer.classList.remove("is-open"); });
    tabsEl.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest && ev.target.closest(".dcat-tab");
      if (!btn) return;
      var all = tabsEl.querySelectorAll(".dcat-tab");
      for (var i = 0; i < all.length; i++) all[i].classList.remove("is-active");
      btn.classList.add("is-active");
      state.postType = btn.getAttribute("data-pt") || "movies";
      state.query = "";
      searchEl.value = "";
      epDrawer.classList.remove("is-open");
      loadPage(1, false);
    });
    sortEl.addEventListener("change", function () {
      state.orderBy = sortEl.value || "ID";
      loadPage(1, false);
    });
    var searchTimer = null;
    searchEl.addEventListener("input", function () {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.query = String(searchEl.value || "").trim();
        loadPage(1, false);
      }, 420);
    });
    prevBtn.addEventListener("click", function () { if (state.page > 1) loadPage(state.page - 1, false); });
    nextBtn.addEventListener("click", function () { if (state.page < state.lastPage) loadPage(state.page + 1, false); });
    moreBtn.addEventListener("click", function () { if (state.page < state.lastPage) loadPage(state.page + 1, true); });
    bodyEl.addEventListener("scroll", function () {
      if (!state.loading && state.page < state.lastPage && (bodyEl.scrollTop + bodyEl.clientHeight >= bodyEl.scrollHeight - 260)) {
        loadPage(state.page + 1, true);
      }
    });

    window.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        if (customPlayerActive) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          stopCustomPlayback();
          openCatalog();
          return;
        }
        if (epDrawer.classList.contains("is-open")) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          epDrawer.classList.remove("is-open");
          return;
        }
        if (modal.classList.contains("is-open")) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          closeCatalog();
        }
      }
    }, true);

    var dpbExit = document.getElementById("dpb-exit");
    if (dpbExit) {
      dpbExit.addEventListener("click", function () {
        if (customPlayerActive) {
          stopCustomPlayback();
          openCatalog();
        }
      }, true);
    }
  }

  function mountCustomSourcesManager() {
    var svcBase = (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || "http://127.0.0.1:8915";

    function callSvc(method, payload) {
      var url = svcBase + "/" + method + (payload ? "?q=" + encodeURIComponent(JSON.stringify(payload)) : "");
      return fetch(url).then(function (r) { return r.json(); });
    }

    function enhanceAddonsPanel() {
      // Shortcut button inside "Mi cuenta" to jump straight to "Agregar API / M3U"
      var accActions = document.querySelector("#screen-settings .account-actions");
      if (accActions && !accActions.querySelector(".csrc-quick-btn")) {
        var qBtn = document.createElement("button");
        qBtn.type = "button";
        qBtn.className = "account-action-btn focusable csrc-quick-btn";
        qBtn.innerHTML = '<span>+ Agregar API / M3U</span>';
        qBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (typeof window.openSettingsCategory === "function") {
            window.openSettingsCategory("addons", true);
          }
        });
        accActions.appendChild(qBtn);

        var gpuBtn = document.createElement("button");
        gpuBtn.type = "button";
        gpuBtn.className = "account-action-btn focusable gpu-quick-btn";
        gpuBtn.innerHTML = '<span>Gráfica y Rendimiento PC</span>';
        gpuBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (typeof window.openSettingsCategory === "function") {
            window.openSettingsCategory("display", true);
          }
        });
        accActions.appendChild(gpuBtn);
      }

      var panel = document.querySelector("#screen-settings .addons-panel");
      if (!panel || panel.dataset.customSrcMounted === "1") return;
      panel.dataset.customSrcMounted = "1";

      var box = document.createElement("div");
      box.className = "custom-src-box";
      box.innerHTML =
        '<div class="custom-src-heading">Agregar mi propia API, lista M3U o enlace</div>' +
        '<div class="custom-src-sub">Soporta listas M3U / M3U8, enlaces Xtream (get.php), APIs JSON de canales o un enlace directo (.m3u8 / .ts / .mp4). Se guarda con respaldo local y aparece en <b>Categorías de TV</b> sin borrar tus canales.</div>' +
        '<div class="custom-src-row">' +
          '<input id="csrc-name" class="custom-src-input" type="text" placeholder="Nombre (ej: Mi Lista, Deportes, API...)"/>' +
          '<input id="csrc-url" class="custom-src-input is-url" type="text" placeholder="https://... (pegar con Ctrl+V)"/>' +
          '<button id="csrc-add" class="custom-src-btn" type="button">+ Agregar</button>' +
        '</div>' +
        '<div id="csrc-status" class="custom-src-status"></div>' +
        '<div id="csrc-list" class="custom-src-list"></div>';

      var actionBtn = panel.querySelector(".account-action-btn");
      if (actionBtn) panel.insertBefore(box, actionBtn);
      else panel.appendChild(box);

      var nameEl = box.querySelector("#csrc-name");
      var urlEl = box.querySelector("#csrc-url");
      var addBtn = box.querySelector("#csrc-add");
      var statusEl = box.querySelector("#csrc-status");
      var listEl = box.querySelector("#csrc-list");

      function guardInputKeys(inp) {
        inp.addEventListener("keydown", function (ev) {
          var k = ev.keyCode || ev.which;
          if (k === 13) { ev.preventDefault(); ev.stopPropagation(); addBtn.click(); return; }
          if (k !== 27) ev.stopPropagation();
        });
        inp.addEventListener("click", function (ev) { ev.stopPropagation(); inp.focus(); });
      }
      guardInputKeys(nameEl);
      guardInputKeys(urlEl);

      function renderList(sources) {
        listEl.innerHTML = "";
        if (!Array.isArray(sources) || !sources.length) {
          listEl.innerHTML = '<div class="custom-src-sub">Todavía no agregaste fuentes propias.</div>';
          return;
        }
        sources.forEach(function (src) {
          var item = document.createElement("div");
          item.className = "custom-src-item";
          var info = document.createElement("div");
          info.className = "custom-src-item-info";
          var nm = document.createElement("div");
          nm.className = "custom-src-item-name";
          nm.textContent = "★ " + (src.name || "Mi Lista") + (src.count ? " (" + src.count + " canales)" : "");
          var ur = document.createElement("div");
          ur.className = "custom-src-item-url";
          ur.textContent = src.url || "";
          info.appendChild(nm);
          info.appendChild(ur);
          var del = document.createElement("button");
          del.type = "button";
          del.className = "custom-src-del";
          del.textContent = "Quitar";
          del.addEventListener("click", function (ev) {
            ev.stopPropagation();
            del.disabled = true;
            callSvc("customSourcesRemove", { id: src.id }).then(function (res) {
              if (window.__xuper && window.__xuper.resetLiveCats) window.__xuper.resetLiveCats();
              statusEl.className = "custom-src-status ok";
              statusEl.textContent = "Fuente eliminada.";
              renderList(res && res.sources ? res.sources : []);
            }).catch(function () { del.disabled = false; });
          });
          item.appendChild(info);
          item.appendChild(del);
          listEl.appendChild(item);
        });
      }

      addBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var n = (nameEl.value || "").trim();
        var u = (urlEl.value || "").trim();
        if (!u) {
          statusEl.className = "custom-src-status err";
          statusEl.textContent = "Pegá una URL (M3U, M3U8, API JSON o enlace de stream).";
          urlEl.focus();
          return;
        }
        addBtn.disabled = true;
        statusEl.className = "custom-src-status";
        statusEl.textContent = "Descargando y validando canales...";
        callSvc("customSourcesAdd", { name: n || "Mi Lista", url: u }).then(function (res) {
          addBtn.disabled = false;
          if (!res || !res.returnValue) {
            statusEl.className = "custom-src-status err";
            statusEl.textContent = (res && res.errorText) || "No se pudo cargar esa URL.";
            return;
          }
          nameEl.value = "";
          urlEl.value = "";
          if (window.__xuper && window.__xuper.resetLiveCats) window.__xuper.resetLiveCats();
          statusEl.className = "custom-src-status ok";
          statusEl.textContent = "✓ Agregado: " + res.count + " canales listos en Categorías de TV (★ " + (res.source && res.source.name || "Mi Lista") + ").";
          renderList(res.sources || []);
        }).catch(function (err) {
          addBtn.disabled = false;
          statusEl.className = "custom-src-status err";
          statusEl.textContent = "Error al conectar: " + (err && err.message || err);
        });
      });

      callSvc("customSourcesList").then(function (res) {
        renderList(res && res.sources ? res.sources : []);
      }).catch(function () { renderList([]); });
    }

    enhanceAddonsPanel();
    if (typeof MutationObserver !== "undefined") {
      var settingsEl = document.getElementById("screen-settings");
      if (settingsEl) {
        new MutationObserver(function () { enhanceAddonsPanel(); }).observe(settingsEl, { childList: true, subtree: true });
      }
    }
  }

  function mountVideoProfileManager() {
    var api = window.xuperDesktopInfo;
    if (!api || typeof api.getVideoProfile !== "function") return;

    var PROFILES = [
      {
        id: "auto",
        name: "Automático (Equilibrado)",
        desc: "D3D11 + MediaFoundation sin forzar GPUs bloqueadas. Recomendado para PCs de gama media."
      },
      {
        id: "nvidia",
        name: "NVIDIA / Gama Alta (NVDEC)",
        desc: "Aceleración completa por hardware para tarjetas NVIDIA (GT/GTX/RTX) y videos 1080p/4K/HEVC."
      },
      {
        id: "amd_intel",
        name: "AMD Radeon / Intel Integrada",
        desc: "D3D11 estable sin DirectComposition NV12. Evita pantallas negras o verdes en gráficas AMD e Intel."
      },
      {
        id: "opengl",
        name: "OpenGL Compatibilidad",
        desc: "Motor OpenGL para PCs o drivers de video antiguos donde Direct3D 11 da pantalla negra."
      },
      {
        id: "low_end",
        name: "PC Básica / Sin Gráfica (Ligero)",
        desc: "Decodificación por software y sin animaciones/sombras pesadas. Máxima compatibilidad en PCs humildes."
      }
    ];

    // Apply low_end lightweight CSS class immediately on boot if active
    api.getVideoProfile().then(function (st) {
      if (st && st.active === "low_end") document.body.classList.add("perf-low-end");
    }).catch(function () {});

    function findDisplayPanel() {
      var panels = document.querySelectorAll("#screen-settings .settings-panel");
      for (var i = 0; i < panels.length; i++) {
        var t = panels[i].querySelector(".sp-title");
        if (t && /pantalla|compatibilidad/i.test(t.textContent || "")) return panels[i];
      }
      return null;
    }

    function enhanceDisplayPanel() {
      var panel = findDisplayPanel();
      if (!panel || panel.dataset.gpuProfMounted === "1") return;
      panel.dataset.gpuProfMounted = "1";

      var box = document.createElement("div");
      box.className = "gpu-prof-box";
      box.innerHTML =
        '<div class="gpu-prof-title">Gráfica y Rendimiento de Video (PC)</div>' +
        '<div class="gpu-prof-sub">Elegí el perfil que mejor se adapte a tu PC (NVIDIA, AMD, Intel o sin tarjeta gráfica). Si algún video sale en negro o con tirones, cambiá de perfil y reiniciá la app.</div>' +
        '<div class="gpu-prof-grid"></div>' +
        '<div class="gpu-prof-footer">' +
          '<div class="gpu-prof-status">Cargando perfil actual...</div>' +
          '<button type="button" class="gpu-prof-relaunch">Reiniciar ahora para aplicar</button>' +
        '</div>';

      panel.appendChild(box);
      var grid = box.querySelector(".gpu-prof-grid");
      var statusEl = box.querySelector(".gpu-prof-status");
      var relaunchBtn = box.querySelector(".gpu-prof-relaunch");

      relaunchBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        api.relaunchApp().catch(function () {});
      });

      function renderState(st) {
        var active = (st && st.active) || "nvidia";
        var saved = (st && st.saved) || active;
        grid.innerHTML = "";
        PROFILES.forEach(function (p) {
          var card = document.createElement("button");
          card.type = "button";
          card.className = "gpu-prof-card" + (p.id === saved ? " is-selected" : "");
          var badge = p.id === active ? '<span class="gpu-prof-badge">ACTIVO</span>' : (p.id === saved ? '<span class="gpu-prof-badge">ELEGIDO</span>' : "");
          card.innerHTML =
            '<div class="gpu-prof-card-head"><span class="gpu-prof-card-name">' + p.name + '</span>' + badge + '</div>' +
            '<div class="gpu-prof-card-desc">' + p.desc + '</div>';
          card.addEventListener("click", function (ev) {
            ev.stopPropagation();
            api.setVideoProfile({ profile: p.id }).then(function (res) {
              document.body.classList.toggle("perf-low-end", p.id === "low_end");
              renderState(res);
              if (res && res.needsRestart) {
                statusEl.textContent = "Perfil guardado: " + p.name + ". Reiniciá la app para activar el motor de video.";
                relaunchBtn.classList.add("is-visible");
              } else {
                statusEl.textContent = "Perfil activo: " + p.name + ".";
                relaunchBtn.classList.remove("is-visible");
              }
            }).catch(function () {});
          });
          grid.appendChild(card);
        });
        var activeObj = PROFILES.find(function (x) { return x.id === active; }) || PROFILES[0];
        if (saved !== active) {
          var savedObj = PROFILES.find(function (x) { return x.id === saved; }) || activeObj;
          statusEl.textContent = "Activo: " + activeObj.name + " · Elegido al reiniciar: " + savedObj.name;
          relaunchBtn.classList.add("is-visible");
        } else {
          statusEl.textContent = "Perfil activo actualmente: " + activeObj.name;
          relaunchBtn.classList.remove("is-visible");
        }
      }

      api.getVideoProfile().then(renderState).catch(function () {});
    }

    enhanceDisplayPanel();
    if (typeof MutationObserver !== "undefined") {
      var settingsEl = document.getElementById("screen-settings");
      if (settingsEl) {
        new MutationObserver(function () { enhanceDisplayPanel(); }).observe(settingsEl, { childList: true, subtree: true });
      }
    }
  }

  function mountVideotecaAndRadio() {
    var homeScreen = document.getElementById("screen-home");
    if (!homeScreen || document.getElementById("dvr-open-btn")) return;
    var svcBase = (window.xuperDesktopInfo && window.xuperDesktopInfo.serviceUrl) || (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || "http://127.0.0.1:8915";

    var openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.id = "dvr-open-btn";
    openBtn.className = "dvr-open-btn";
    openBtn.textContent = "🎬 Videoteca · 📺 IPTV · 📻 Radio";
    openBtn.title = "Videoteca (Internet Archive), TV Mundial (IPTV-Org + Free-TV) y Radio en vivo";
    homeScreen.appendChild(openBtn);

    var overlay = document.createElement("div");
    overlay.id = "dvr-overlay";
    overlay.className = "dvr-overlay";
    overlay.innerHTML =
      '<div class="dvr-panel">' +
        '<div class="dvr-header">' +
          '<div class="dvr-tabs">' +
            '<button type="button" class="dvr-tab is-active" data-tab="videoteca">🎬 Videoteca</button>' +
            '<button type="button" class="dvr-tab" data-tab="xtream">📡 Xtream TV</button>' +
            '<button type="button" class="dvr-tab" data-tab="iptv">🌍 TV Mundial</button>' +
            '<button type="button" class="dvr-tab" data-tab="radio">📻 Radio</button>' +
          '</div>' +
          '<button type="button" class="dvr-close" id="dvr-close" aria-label="Cerrar">×</button>' +
        '</div>' +
        '<div class="dvr-toolbar">' +
          '<input type="search" id="dvr-search" class="dvr-search" placeholder="Buscar películas, canales o emisoras...">' +
          '<select id="dvr-country" class="dvr-country" style="display:none">' +
            '<option value="AR">🇦🇷 Argentina</option>' +
            '<option value="PE">🇵🇪 Perú</option>' +
            '<option value="MX">🇲🇽 México</option>' +
            '<option value="ES">🇪🇸 España</option>' +
            '<option value="CO">🇨🇴 Colombia</option>' +
            '<option value="CL">🇨🇱 Chile</option>' +
            '<option value="UY">🇺🇾 Uruguay</option>' +
            '<option value="BR">🇧🇷 Brasil</option>' +
            '<option value="US">🇺🇸 Estados Unidos</option>' +
          '</select>' +
          '<select id="dvr-iptv-source" class="dvr-country" style="display:none">' +
            '<option value="ALL">🌐 Todas (IPTV-Org + Free-TV)</option>' +
            '<option value="iptv-org">📡 IPTV-Org</option>' +
            '<option value="free-tv">🆓 Free-TV</option>' +
          '</select>' +
          '<select id="dvr-iptv-country" class="dvr-country" style="display:none">' +
            '<option value="LATAM">🌎 LatAm y España</option>' +
            '<option value="ALL">🌍 Todo el mundo</option>' +
            '<option value="AR">🇦🇷 Argentina</option>' +
            '<option value="MX">🇲🇽 México</option>' +
            '<option value="ES">🇪🇸 España</option>' +
            '<option value="PE">🇵🇪 Perú</option>' +
            '<option value="CO">🇨🇴 Colombia</option>' +
            '<option value="CL">🇨🇱 Chile</option>' +
            '<option value="UY">🇺🇾 Uruguay</option>' +
            '<option value="US">🇺🇸 Estados Unidos</option>' +
            '<option value="BR">🇧🇷 Brasil</option>' +
            '<option value="GB">🇬🇧 Reino Unido</option>' +
            '<option value="FR">🇫🇷 Francia</option>' +
            '<option value="IT">🇮🇹 Italia</option>' +
            '<option value="DE">🇩🇪 Alemania</option>' +
            '<option value="JP">🇯🇵 Japón</option>' +
          '</select>' +
          '<select id="dvr-iptv-cat" class="dvr-country" style="display:none">' +
            '<option value="ALL">Todas las categorías</option>' +
            '<option value="Sports">⚽ Deportes</option>' +
            '<option value="Movies">🎬 Películas</option>' +
            '<option value="News">📰 Noticias</option>' +
            '<option value="Entertainment">🎭 Entretenimiento</option>' +
            '<option value="Music">🎵 Música</option>' +
            '<option value="Kids">🧸 Infantil</option>' +
            '<option value="Animation">🍥 Animación / Anime</option>' +
            '<option value="Documentary">🌍 Documentales</option>' +
            '<option value="General">📺 General</option>' +
          '</select>' +
          '<select id="dvr-xtream-kind" class="dvr-country" style="display:none">' +
            '<option value="live">📺 TV en Vivo</option>' +
            '<option value="vod">🎬 Películas</option>' +
            '<option value="series">🎞️ Series</option>' +
          '</select>' +
          '<select id="dvr-xtream-cat" class="dvr-country" style="display:none">' +
            '<option value="ALL">Todas las categorías</option>' +
          '</select>' +
          '<button type="button" id="dvr-xtream-cfg-btn" class="dvr-country" style="display:none;cursor:pointer">⚙️ Servidor</button>' +
          '<button type="button" id="dvr-go" class="dvr-go">Buscar</button>' +
        '</div>' +
        '<div id="dvr-xtream-cfg" class="dvr-xtream-cfg" style="display:none;flex-direction:column;gap:12px;">' +
          '<div style="width:100%;padding:12px;border-radius:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.09);display:flex;flex-direction:column;gap:8px;">' +
            '<div style="font-size:12px;font-weight:700;color:#cbd5e1;letter-spacing:.3px;">1. PEGAR ENLACE XTREAM O LISTA M3U</div>' +
            '<textarea id="dvr-xt-link" class="dvr-search" style="width:100%;min-height:70px;resize:vertical;box-sizing:border-box;" placeholder="Pega un enlace Xtream/M3U o el texto completo de una lista M3U (#EXTM3U…)"></textarea>' +
            '<div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">' +
              '<button type="button" id="dvr-xt-clear" class="dvr-country" style="cursor:pointer;">Borrar guardado</button>' +
              '<button type="button" id="dvr-xt-link-save" class="dvr-go">Guardar fuente</button>' +
            '</div>' +
          '</div>' +
          '<div style="width:100%;padding:12px;border-radius:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.09);display:flex;flex-direction:column;gap:8px;">' +
            '<div style="font-size:12px;font-weight:700;color:#cbd5e1;letter-spacing:.3px;">2. CONEXIÓN MANUAL SERVIDOR XTREAM</div>' +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">' +
              '<input type="text" id="dvr-xt-name" class="dvr-search" style="width:100%;box-sizing:border-box;" placeholder="Nombre (ej. Mi TV)">' +
              '<input type="text" id="dvr-xt-server" class="dvr-search" style="width:100%;box-sizing:border-box;" placeholder="Servidor (ej. http://servidor.com:8080)">' +
              '<input type="text" id="dvr-xt-user" class="dvr-search" style="width:100%;box-sizing:border-box;" placeholder="Usuario">' +
              '<input type="password" id="dvr-xt-pass" class="dvr-search" style="width:100%;box-sizing:border-box;" placeholder="Contraseña">' +
            '</div>' +
            '<div style="display:flex;justify-content:flex-end;">' +
              '<button type="button" id="dvr-xt-save" class="dvr-go" style="min-width:140px;">Conectar</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="dvr-status" id="dvr-status">Listo</div>' +
        '<div class="dvr-body" id="dvr-body"></div>' +
      '</div>';
    document.body.appendChild(overlay);

    var radioAudio = document.createElement("audio");
    radioAudio.id = "dvr-radio-audio";
    radioAudio.preload = "none";
    document.body.appendChild(radioAudio);

    var radioBar = document.createElement("div");
    radioBar.id = "dvr-radio-bar";
    radioBar.className = "dvr-radio-bar";
    radioBar.innerHTML =
      '<span class="dvr-radio-dot">●</span>' +
      '<span class="dvr-radio-now" id="dvr-radio-now">Radio</span>' +
      '<button type="button" class="dvr-radio-btn" id="dvr-radio-toggle">❚❚</button>' +
      '<button type="button" class="dvr-radio-btn" id="dvr-radio-stop">✕</button>';
    document.body.appendChild(radioBar);

    var bodyEl = document.getElementById("dvr-body");
    var statusEl = document.getElementById("dvr-status");
    var searchEl = document.getElementById("dvr-search");
    var countryEl = document.getElementById("dvr-country");
    var iptvSourceEl = document.getElementById("dvr-iptv-source");
    var iptvCountryEl = document.getElementById("dvr-iptv-country");
    var iptvCatEl = document.getElementById("dvr-iptv-cat");
    var xtKindEl = document.getElementById("dvr-xtream-kind");
    var xtCatEl = document.getElementById("dvr-xtream-cat");
    var xtCfgBtn = document.getElementById("dvr-xtream-cfg-btn");
    var xtCfgBox = document.getElementById("dvr-xtream-cfg");
    var xtNameEl = document.getElementById("dvr-xt-name");
    var xtServerEl = document.getElementById("dvr-xt-server");
    var xtUserEl = document.getElementById("dvr-xt-user");
    var xtPassEl = document.getElementById("dvr-xt-pass");
    var xtLinkEl = document.getElementById("dvr-xt-link");
    var xtLinkSaveBtn = document.getElementById("dvr-xt-link-save");
    var xtSaveBtn = document.getElementById("dvr-xt-save");
    var xtClearBtn = document.getElementById("dvr-xt-clear");
    var goBtn = document.getElementById("dvr-go");
    var closeBtn = document.getElementById("dvr-close");
    var radioNowEl = document.getElementById("dvr-radio-now");
    var radioToggleBtn = document.getElementById("dvr-radio-toggle");
    var radioStopBtn = document.getElementById("dvr-radio-stop");
    var activeTab = "videoteca";
    var loadedVt = false;
    var iptvOffset = 0;
    var xtOffset = 0;
    var xtCatsLoadedFor = "";
    var reloadHomeCatalogAfterSourceSave = false;

    function reloadHomeCatalog() {
      if (!reloadHomeCatalogAfterSourceSave) return false;
      reloadHomeCatalogAfterSourceSave = false;
      statusEl.textContent = "Fuente conectada. Actualizando el catálogo de Inicio…";
      window.setTimeout(function () { window.location.reload(); }, 250);
      return true;
    }

    function getXtreamProfile() {
      var def = { name: "", server: "", username: "", password: "" };
      try {
        var raw = localStorage.getItem("dvr_viewer_xtream_profile") || localStorage.getItem("super_tv_xtream_profile");
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.server && parsed.username) return parsed;
        }
      } catch (_) {}
      return def;
    }
    function syncXtreamInputs() {
      var p = getXtreamProfile();
      if (xtNameEl) xtNameEl.value = p.name || "";
      if (xtServerEl) xtServerEl.value = p.server || "";
      if (xtUserEl) xtUserEl.value = p.username || "";
      if (xtPassEl) xtPassEl.value = p.password || "";
    }
    syncXtreamInputs();

    function stopRadio() {
      try { radioAudio.pause(); radioAudio.removeAttribute("src"); radioAudio.load(); } catch (_) {}
      radioBar.classList.remove("is-open");
    }
    var mainVideo = document.getElementById("player-video");
    if (mainVideo) mainVideo.addEventListener("play", stopRadio);
    radioToggleBtn.addEventListener("click", function () {
      if (radioAudio.paused) { radioAudio.play().catch(function () {}); radioToggleBtn.textContent = "❚❚"; }
      else { radioAudio.pause(); radioToggleBtn.textContent = "▶"; }
    });
    radioStopBtn.addEventListener("click", stopRadio);

    function svcCall(method, payload) {
      var u = svcBase + "/" + method + "?q=" + encodeURIComponent(JSON.stringify(payload || {}));
      return fetch(u).then(function (r) {
        return r.text().then(function (text) {
          var data;
          try { data = text ? JSON.parse(text) : {}; }
          catch (_) { throw new Error("El servicio local devolvió una respuesta inválida (HTTP " + r.status + ")."); }
          if (!r.ok && !data.errorText) data.errorText = "HTTP " + r.status;
          return data;
        });
      });
    }

    function playVideotecaItem(item) {
      if (!item || !item.id) return;
      statusEl.textContent = "Abriendo " + (item.title || "película") + "…";
      svcCall("videotecaPlay", { id: item.id }).then(function (res) {
        if (!res || !res.returnValue || !res.url) {
          statusEl.textContent = (res && res.errorText) || "No se pudo obtener el enlace de video.";
          return;
        }
        stopRadio();
        overlay.classList.remove("is-open");
        var v = document.getElementById("player-video");
        var sp = document.getElementById("screen-player");
        var vodBar = document.getElementById("player-vod-infobar");
        var titleEl = document.getElementById("vod-infobar-title");
        var posterEl = document.getElementById("vod-infobar-poster");
        if (sp) {
          document.querySelectorAll(".screen.is-active").forEach(function (s) { s.classList.remove("is-active"); });
          sp.classList.add("is-active");
        }
        if (vodBar) vodBar.classList.add("is-active", "is-visible", "dpb-mouse-visible");
        if (titleEl) titleEl.textContent = item.title || "Videoteca";
        if (posterEl && item.poster) posterEl.src = item.poster;
        window.__xtExternalPlayerActive = "videoteca";
        if (v) {
          if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(v);
          v.src = res.url;
          v.classList.add("is-active");
          v.load();
          v.play().catch(function () {});
        }
      }).catch(function (err) {
        statusEl.textContent = "Error al reproducir: " + (err && err.message || err);
      });
    }

    function renderVideotecaRows(rows) {
      bodyEl.innerHTML = "";
      if (!rows || !rows.length) { statusEl.textContent = "Sin resultados en Videoteca."; return; }
      rows.forEach(function (row) {
        var items = Array.isArray(row.items) ? row.items : (Array.isArray(row.titles) ? row.titles : []);
        if (!items.length) return;
        var sec = document.createElement("div");
        sec.className = "dvr-section";
        var h = document.createElement("div");
        h.className = "dvr-section-title";
        h.textContent = row.title || "Colección";
        sec.appendChild(h);
        var grid = document.createElement("div");
        grid.className = "dvr-grid";
        items.slice(0, 18).forEach(function (it) {
          var card = document.createElement("button");
          card.type = "button";
          card.className = "dvr-card";
          card.innerHTML =
            '<img class="dvr-poster" loading="lazy" src="' + (it.poster || "") + '" alt="">' +
            '<div class="dvr-card-title"></div>' +
            '<div class="dvr-card-meta"></div>';
          card.querySelector(".dvr-card-title").textContent = it.title || "Sin título";
          card.querySelector(".dvr-card-meta").textContent = it.year ? String(it.year) : "Internet Archive";
          card.addEventListener("click", function () { playVideotecaItem(it); });
          grid.appendChild(card);
        });
        sec.appendChild(grid);
        bodyEl.appendChild(sec);
      });
    }

    function loadVideoteca(query) {
      statusEl.textContent = query ? ("Buscando \"" + query + "\" en Videoteca…") : "Cargando colecciones de Videoteca…";
      var call = query ? svcCall("videotecaSearch", { query: query, q: query }) : svcCall("videotecaHome", {});
      call.then(function (res) {
        if (!res || !res.returnValue) {
          statusEl.textContent = (res && res.errorText) || "No se pudo cargar Videoteca.";
          return;
        }
        if (query) {
          var items = res.items || res.titles || res.results || [];
          statusEl.textContent = items.length + " resultados encontrados.";
          renderVideotecaRows([{ title: 'Resultados para "' + query + '"', items: items }]);
        } else {
          loadedVt = true;
          var rows = res.rows || res.collections || [];
          statusEl.textContent = "Videoteca lista (" + rows.length + " colecciones de dominio público).";
          renderVideotecaRows(rows);
        }
      }).catch(function (err) {
        statusEl.textContent = "Error: " + (err && err.message || err);
      });
    }

    function loadRadio(query) {
      var cc = countryEl.value || "AR";
      statusEl.textContent = "Cargando emisoras de radio (" + cc + ")…";
      svcCall("radioStations", { country: cc, query: query || "", limit: 40 }).then(function (res) {
        bodyEl.innerHTML = "";
        var list = (res && (res.stations || res.items)) || [];
        if (!list.length) { statusEl.textContent = "No se encontraron emisoras."; return; }
        statusEl.textContent = list.length + " emisoras disponibles.";
        var wrap = document.createElement("div");
        wrap.className = "dvr-radio-list";
        list.forEach(function (st) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "dvr-radio-item";
          btn.innerHTML = '<span class="dvr-radio-name"></span><span class="dvr-radio-tags"></span>';
          btn.querySelector(".dvr-radio-name").textContent = "📻 " + (st.name || "Emisora");
          btn.querySelector(".dvr-radio-tags").textContent = [st.country || cc, st.tags || st.codec || ""].filter(Boolean).join(" · ").slice(0, 48);
          btn.addEventListener("click", function () {
            var u = st.url || st.url_resolved || st.streamUrl;
            if (!u) return;
            radioAudio.src = u;
            radioAudio.play().catch(function () {});
            radioNowEl.textContent = "Escuchando: " + (st.name || "Radio");
            radioToggleBtn.textContent = "❚❚";
            radioBar.classList.add("is-open");
          });
          wrap.appendChild(btn);
        });
        bodyEl.appendChild(wrap);
      }).catch(function (err) {
        statusEl.textContent = "Error cargando radios: " + (err && err.message || err);
      });
    }

    function playIptvChannel(ch) {
      if (!ch || !ch.url) return;
      statusEl.textContent = "⏳ Verificando señal de " + (ch.name || "canal") + "…";
      svcCall("iptvOrgPlay", {
        url: ch.url,
        userAgent: ch.userAgent || "",
        referrer: ch.referrer || ""
      }).then(function (res) {
        if (!res || !res.returnValue || !res.url) {
          statusEl.textContent = "⚠️ " + ((res && res.errorText) || "Este canal no respondió. Prueba otro.");
          return;
        }
        statusEl.textContent = "▶ Reproduciendo " + (ch.name || "canal");
        stopRadio();
        overlay.classList.remove("is-open");
        var v = document.getElementById("player-video");
        var sp = document.getElementById("screen-player");
        var liveBar = document.getElementById("player-infobar");
        var vodBar = document.getElementById("player-vod-infobar");
        var liveName = document.querySelector(".live-info-name");
        if (sp) {
          document.querySelectorAll(".screen.is-active").forEach(function (s) { s.classList.remove("is-active"); });
          sp.classList.add("is-active");
        }
        if (vodBar) vodBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible");
        if (liveBar) { liveBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible"); liveBar.innerHTML = ""; }
        if (liveName) liveName.textContent = (ch.name || "TV Mundial") + (ch.country ? " (" + ch.country + ")" : "");
        var pStatus = document.getElementById("player-status");
        if (pStatus) { pStatus.textContent = "Conectando con " + (ch.name || "canal") + "…"; pStatus.style.display = "block"; }
        window.__xtExternalPlayerActive = "iptv";
        if (window.__xtIptvWatchdog) { clearTimeout(window.__xtIptvWatchdog); window.__xtIptvWatchdog = null; }
        if (v) {
          v.classList.add("is-active");
          v.style.background = "#000";
          var onReady = function () {
            if (window.__xtIptvWatchdog) { clearTimeout(window.__xtIptvWatchdog); window.__xtIptvWatchdog = null; }
            if (pStatus) { pStatus.textContent = ""; pStatus.style.display = ""; }
            v.removeEventListener("playing", onReady);
            v.removeEventListener("loadeddata", onReady);
          };
          v.addEventListener("playing", onReady);
          v.addEventListener("loadeddata", onReady);
          window.__xtIptvWatchdog = setTimeout(function () {
            window.__xtIptvWatchdog = null;
            if (window.__xtExternalPlayerActive === "iptv" && v.readyState < 2) {
              v.removeEventListener("playing", onReady);
              v.removeEventListener("loadeddata", onReady);
              if (pStatus) { pStatus.textContent = ""; pStatus.style.display = ""; }
              exitExternalPlayer();
              statusEl.textContent = "⚠️ " + (ch.name || "El canal") + " no cargó video a tiempo. Prueba otro canal.";
            }
          }, 10000);
          if (window.XuperDesktopMedia) {
            window.XuperDesktopMedia.load(v, res.proxyPath || res.url, {
              isHls: !!res.isHls || /\.m3u8(?:$|[?#])/i.test(res.proxyPath || res.url),
              isLive: true,
              mime: res.mime || "",
              onError: function (message) {
                if (pStatus) {
                  pStatus.textContent = "⚠️ " + message;
                  pStatus.style.display = "block";
                }
              }
            });
          } else {
            v.src = res.url;
            v.load();
            v.play().catch(function () {});
          }
        }
      }).catch(function (err) {
        statusEl.textContent = "⚠️ Error al verificar canal: " + (err && err.message || err);
      });
    }

    function loadIptv(query, append) {
      if (!append) {
        iptvOffset = 0;
        statusEl.textContent = "Cargando canales de TV Mundial (IPTV-Org + Free-TV)…";
      } else {
        statusEl.textContent = "Cargando más canales…";
      }
      var reqPayload = {
        query: query || "",
        source: iptvSourceEl ? iptvSourceEl.value : "ALL",
        country: iptvCountryEl ? iptvCountryEl.value : "LATAM",
        category: iptvCatEl ? iptvCatEl.value : "ALL",
        offset: iptvOffset,
        limit: 60
      };
      svcCall("iptvOrgChannels", reqPayload).then(function (res) {
        if (!res || !res.returnValue) {
          statusEl.textContent = (res && res.errorText) || "No se pudo cargar la lista IPTV.";
          return;
        }
        var list = res.channels || [];
        var wrap;
        if (!append) {
          bodyEl.innerHTML = "";
          wrap = document.createElement("div");
          wrap.className = "dvr-iptv-grid";
          wrap.id = "dvr-iptv-grid";
          bodyEl.appendChild(wrap);
        } else {
          wrap = document.getElementById("dvr-iptv-grid");
          if (!wrap) {
            wrap = document.createElement("div");
            wrap.className = "dvr-iptv-grid";
            wrap.id = "dvr-iptv-grid";
            bodyEl.appendChild(wrap);
          }
          var oldMore = document.getElementById("dvr-iptv-more");
          if (oldMore) oldMore.remove();
        }
        if (!list.length && !append) {
          statusEl.textContent = "Sin canales para ese filtro. Prueba cambiar país a 'Todo el mundo' o quitar la categoría.";
          return;
        }
        iptvOffset += list.length;
        var sc = res.sourceCounts || {};
        statusEl.textContent =
          "Mostrando " + iptvOffset + " de " + (res.total || iptvOffset) + " canales " +
          "(Total global: " + (res.totalAll || 0) + " · IPTV-Org: " + (sc["iptv-org"] || 0) + " · Free-TV: " + (sc["free-tv"] || 0) + ")";

        list.forEach(function (ch) {
          var card = document.createElement("button");
          card.type = "button";
          card.className = "dvr-iptv-card";
          var logoHtml = ch.logo
            ? '<img class="dvr-iptv-logo" loading="lazy" src="' + ch.logo.replace(/"/g, "&quot;") + '" alt="" onerror="this.style.display=\'none\'">'
            : '<div class="dvr-iptv-logo-fallback">📺</div>';
          card.innerHTML =
            '<div class="dvr-iptv-logo-wrap">' + logoHtml + '</div>' +
            '<div class="dvr-iptv-info">' +
              '<div class="dvr-iptv-name"></div>' +
              '<div class="dvr-iptv-meta"></div>' +
            '</div>';
          card.querySelector(".dvr-iptv-name").textContent = ch.name || "Canal IPTV";
          var srcBadge = ch.source === "free-tv" ? "Free-TV" : "IPTV-Org";
          card.querySelector(".dvr-iptv-meta").textContent =
            [ch.country || "INT", (ch.group || "General").split(";")[0], srcBadge].filter(Boolean).join(" · ");
          card.addEventListener("click", function () { playIptvChannel(ch); });
          wrap.appendChild(card);
        });

        if (res.hasMore) {
          var moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.id = "dvr-iptv-more";
          moreBtn.className = "dvr-iptv-more";
          moreBtn.textContent = "Cargar más canales (" + (res.total - iptvOffset) + " restantes)";
          moreBtn.addEventListener("click", function () { loadIptv(searchEl.value.trim(), true); });
          bodyEl.appendChild(moreBtn);
        }
      }).catch(function (err) {
        statusEl.textContent = "Error cargando IPTV: " + (err && err.message || err);
      });
    }

    function playXtreamItem(kind, item) {
      if (!item || !item.id) return;
      var prof = getXtreamProfile();
      statusEl.textContent = "⏳ Conectando con " + (item.name || item.title || "contenido") + "…";
      svcCall("xtreamPlay", {
        server: prof.server,
        username: prof.username,
        password: prof.password,
        kind: kind,
        streamId: item.id,
        ext: item.ext || (kind === "live" ? "m3u8" : "mp4"),
        directSource: item.directSource || item.direct_source || item.url || "",
        name: item.name || item.title || ""
      }).then(function (res) {
        if (!res || !res.returnValue || !res.url) {
          statusEl.textContent = "⚠️ " + ((res && res.errorText) || "No se pudo reproducir este contenido.");
          return;
        }
        statusEl.textContent = "▶ Reproduciendo " + (item.name || item.title || "Xtream");
        stopRadio();
        overlay.classList.remove("is-open");
        var streamUrl = kind === "live" ? (res.proxyPath || res.url) : res.url;
        var v = document.getElementById("player-video");
        var sp = document.getElementById("screen-player");
        var liveBar = document.getElementById("player-infobar");
        var vodBar = document.getElementById("player-vod-infobar");
        var titleEl = document.getElementById("vod-infobar-title");
        var posterEl = document.getElementById("vod-infobar-poster");
        if (sp) {
          document.querySelectorAll(".screen.is-active").forEach(function (s) { s.classList.remove("is-active"); });
          sp.classList.add("is-active");
        }
        if (kind === "live") {
          if (vodBar) vodBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible");
          if (liveBar) { liveBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible"); liveBar.innerHTML = ""; }
          window.__xtExternalPlayerActive = "iptv";
        } else {
          if (liveBar) { liveBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible"); liveBar.innerHTML = ""; }
          if (vodBar) vodBar.classList.add("is-active", "is-visible", "dpb-mouse-visible");
          if (titleEl) titleEl.textContent = item.name || item.title || "Xtream";
          if (posterEl && item.logo) posterEl.src = item.logo;
          window.__xtExternalPlayerActive = "videoteca";
        }
        if (v) {
          v.classList.add("is-active");
          v.style.background = "#000";
          if (kind === "live" && window.XuperDesktopMedia) {
            window.XuperDesktopMedia.load(v, streamUrl, {
              isHls: !!res.isHls || /\.m3u8(?:$|[?#])/i.test(streamUrl),
              isLive: true,
              mime: res.mime || "",
              onError: function (message) { statusEl.textContent = "⚠️ " + message; }
            });
          } else {
            if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(v);
            v.src = streamUrl;
            v.load();
            v.play().catch(function () {});
          }
        }
        var media = window.XuperDesktopMedia;
        var catalogDuration = media && typeof media.durationSeconds === "function"
          ? media.durationSeconds(item.duration)
          : 0;
        var resolvedDuration = media && typeof media.durationSeconds === "function"
          ? media.durationSeconds(res.duration)
          : 0;
        window.__xuperStreamDuration = 0;
        window.__xuperDesktopPlayback = {
          url: streamUrl,
          title: item.name || item.title || "Xtream",
          isLive: kind === "live",
          isHls: !!res.isHls || /\.m3u8(?:$|[?#])/i.test(streamUrl),
          duration: kind === "live" ? 0 : (resolvedDuration || catalogDuration),
          updatedAt: Date.now()
        };
      }).catch(function (err) {
        statusEl.textContent = "⚠️ Error al reproducir: " + (err && err.message || err);
      });
    }

    function openXtreamSeries(item) {
      var prof = getXtreamProfile();
      statusEl.textContent = "Cargando capítulos de " + (item.name || "serie") + "…";
      svcCall("xtreamSeriesInfo", {
        server: prof.server,
        username: prof.username,
        password: prof.password,
        seriesId: item.id
      }).then(function (res) {
        if (!res || !res.returnValue) {
          statusEl.textContent = "⚠️ " + ((res && res.errorText) || "No se pudieron cargar los capítulos.");
          return;
        }
        var seasons = res.seasons || [];
        bodyEl.innerHTML = "";
        var backBtn = document.createElement("button");
        backBtn.type = "button";
        backBtn.className = "dvr-go";
        backBtn.style.marginBottom = "14px";
        backBtn.textContent = "← Volver a Series";
        backBtn.addEventListener("click", function () { loadXtream(searchEl.value.trim(), false); });
        bodyEl.appendChild(backBtn);
        if (!seasons.length) {
          statusEl.textContent = "Esta serie no tiene capítulos listados.";
          return;
        }
        statusEl.textContent = (item.name || "Serie") + " · " + seasons.length + " temporada(s)";
        seasons.forEach(function (sea) {
          var sec = document.createElement("div");
          sec.className = "dvr-section";
          var h = document.createElement("div");
          h.className = "dvr-section-title";
          h.textContent = "Temporada " + sea.season;
          sec.appendChild(h);
          var listEl = document.createElement("div");
          listEl.className = "dvr-iptv-grid";
          (sea.episodes || []).forEach(function (ep) {
            var card = document.createElement("button");
            card.type = "button";
            card.className = "dvr-iptv-card";
            card.innerHTML =
              '<div class="dvr-iptv-logo-wrap"><div class="dvr-iptv-logo-fallback">▶</div></div>' +
              '<div class="dvr-iptv-info"><div class="dvr-iptv-name"></div><div class="dvr-iptv-meta"></div></div>';
            card.querySelector(".dvr-iptv-name").textContent = ep.title || ("Capítulo " + ep.episodeNum);
            card.querySelector(".dvr-iptv-meta").textContent = "T" + sea.season + " · E" + (ep.episodeNum || "?") + " · " + (ep.ext || "mp4").toUpperCase();
            card.addEventListener("click", function () {
              playXtreamItem("series", { id: ep.id, name: (item.name || "Serie") + " - " + (ep.title || ("Cap " + ep.episodeNum)), ext: ep.ext, directSource: ep.directSource || ep.direct_source || ep.url || "", logo: ep.logo || item.logo, duration: ep.duration });
            });
            listEl.appendChild(card);
          });
          sec.appendChild(listEl);
          bodyEl.appendChild(sec);
        });
      }).catch(function (err) {
        statusEl.textContent = "⚠️ Error cargando serie: " + (err && err.message || err);
      });
    }

    function getCustomM3uUrl() {
      try {
        if (localStorage.getItem("dvr_viewer_active_source") !== "m3u") return "";
        return localStorage.getItem("dvr_viewer_custom_m3u") || "";
      } catch (_) { return ""; }
    }
    function hasSavedCustomM3u() {
      try {
        return localStorage.getItem("dvr_viewer_active_source") === "m3u" &&
          localStorage.getItem("dvr_viewer_custom_m3u_mode") === "saved";
      } catch (_) { return false; }
    }

    /* Acepta enlaces Xtream/M3U y texto M3U pegado directamente. */
    function parseUserLink(raw) {
      var text = String(raw || "").trim();
      if (/^#EXTM3U\b/i.test(text.replace(/^\uFEFF?\s*/, ""))) {
        if (!/#EXTINF:/i.test(text)) return { error: "La lista pegada no contiene entradas #EXTINF." };
        if (text.length > 5 * 1024 * 1024) return { error: "La lista pegada supera el límite de 5 MB." };
        return { type: "m3u-content", content: text };
      }
      if (!/^https?:\/\//i.test(text)) return { error: "El enlace debe empezar con http:// o https://" };
      var u;
      try { u = new URL(text); } catch (_) { return { error: "El enlace no es válido." }; }
      var user = u.searchParams.get("username");
      var pass = u.searchParams.get("password");
      if (user && pass && /\/(?:get|player_api)\.php$/i.test(u.pathname)) {
        return { type: "xtream", profile: { name: u.hostname, server: u.origin, username: user, password: pass } };
      }
      return { type: "m3u", url: text };
    }

    function loadCustomM3u(query, append) {
      var listUrl = getCustomM3uUrl();
      var source = hasSavedCustomM3u() ? { saved: true } : { url: listUrl };
      if (!append) {
        iptvOffset = 0;
        statusEl.textContent = "Leyendo tu lista guardada…";
      }
      svcCall("iptvCustomChannels", Object.assign(source, { query: query || "", offset: iptvOffset, limit: 60 })).then(function (res) {
        if (!res || !res.returnValue) {
          reloadHomeCatalogAfterSourceSave = false;
          statusEl.textContent = "⚠️ " + ((res && res.errorText) || "No se pudo leer la lista.");
          return;
        }
        if (reloadHomeCatalog()) return;
        var list = res.channels || [];
        var wrap = append ? document.getElementById("dvr-custom-grid") : null;
        if (!wrap) {
          bodyEl.innerHTML = "";
          wrap = document.createElement("div");
          wrap.className = "dvr-iptv-grid";
          wrap.id = "dvr-custom-grid";
          bodyEl.appendChild(wrap);
        }
        var oldMore = document.getElementById("dvr-custom-more");
        if (oldMore) oldMore.remove();
        if (!list.length && !append) { statusEl.textContent = "Sin canales para esa búsqueda."; return; }
        iptvOffset += list.length;
        statusEl.textContent = "Mi lista · " + iptvOffset + " de " + (res.total || iptvOffset) + " canales (total " + (res.totalAll || 0) + ")";
        list.forEach(function (ch) {
          var card = document.createElement("button");
          card.type = "button";
          card.className = "dvr-iptv-card";
          var logoHtml = ch.logo
            ? '<img class="dvr-iptv-logo" loading="lazy" src="' + ch.logo.replace(/"/g, "&quot;") + '" alt="" onerror="this.style.display=\'none\'">'
            : '<div class="dvr-iptv-logo-fallback">📺</div>';
          card.innerHTML = '<div class="dvr-iptv-logo-wrap">' + logoHtml + '</div><div class="dvr-iptv-info"><div class="dvr-iptv-name"></div><div class="dvr-iptv-meta"></div></div>';
          card.querySelector(".dvr-iptv-name").textContent = ch.name || "Canal";
          card.querySelector(".dvr-iptv-meta").textContent = (ch.group || "General").split(";")[0];
          card.addEventListener("click", function () { playIptvChannel(ch); });
          wrap.appendChild(card);
        });
        if (res.hasMore) {
          var more = document.createElement("button");
          more.type = "button";
          more.id = "dvr-custom-more";
          more.className = "dvr-iptv-more";
          more.textContent = "Cargar más (" + (res.total - iptvOffset) + " restantes)";
          more.addEventListener("click", function () { loadCustomM3u(searchEl.value.trim(), true); });
          bodyEl.appendChild(more);
        }
      }).catch(function (err) {
        reloadHomeCatalogAfterSourceSave = false;
        statusEl.textContent = "⚠️ Error leyendo la lista: " + (err && err.message || err);
      });
    }

    function loadXtream(query, append) {
      if (getCustomM3uUrl() || hasSavedCustomM3u()) { loadCustomM3u(query, append); return; }
      var prof = getXtreamProfile();
      if (!prof.server || !prof.username || !prof.password) {
        if (xtCfgBox) xtCfgBox.style.display = "";
        bodyEl.innerHTML = "";
        statusEl.textContent = "Ingresa los datos de tu servidor Xtream Codes estándar arriba y presiona Conectar.";
        return;
      }
      var kind = xtKindEl ? xtKindEl.value : "live";
      var catId = xtCatEl ? xtCatEl.value : "ALL";
      if (!append) {
        xtOffset = 0;
        statusEl.textContent = "Conectando con " + (prof.name || prof.server) + "…";
      } else {
        statusEl.textContent = "Cargando más contenido…";
      }
      try {
        console.warn("[xtream] svcBase=" + String(svcBase).replace(/(https?:\/\/[^/]+)\/.*$/, "$1/<token>") + " server=" + prof.server + " kind=" + kind + " cat=" + catId);
      } catch (_) {}
      svcCall("xtreamCatalog", {
        server: prof.server,
        username: prof.username,
        password: prof.password,
        kind: kind,
        categoryId: catId,
        query: query || "",
        offset: xtOffset,
        limit: 60
      }).then(function (res) {
        try { console.warn("[xtream] respuesta", res && res.returnValue, res && res.errorText, res && res.total); } catch (_) {}
        if (!res || !res.returnValue) {
          reloadHomeCatalogAfterSourceSave = false;
          statusEl.textContent = "⚠️ " + ((res && res.errorText) || "No se pudo conectar con el servidor Xtream.");
          return;
        }
        if (reloadHomeCatalog()) return;
        var catKey = prof.server + "|" + prof.username + "|" + kind;
        if (xtCatEl && xtCatsLoadedFor !== catKey && Array.isArray(res.categories)) {
          xtCatsLoadedFor = catKey;
          xtCatEl.innerHTML = '<option value="ALL">Todas las categorías (' + res.categories.length + ')</option>';
          res.categories.forEach(function (c) {
            var opt = document.createElement("option");
            opt.value = c.id;
            opt.textContent = kind === "live"
              ? c.name
              : String(c.name || "").replace(/^[\s★☆⭐️]+/, "").trim();
            xtCatEl.appendChild(opt);
          });
          xtCatEl.value = catId || "ALL";
        }
        var list = res.items || [];
        var wrap;
        var isPosterGrid = (kind === "vod" || kind === "series");
        if (!append) {
          bodyEl.innerHTML = "";
          wrap = document.createElement("div");
          wrap.className = isPosterGrid ? "dvr-grid" : "dvr-iptv-grid";
          wrap.id = "dvr-xt-grid";
          bodyEl.appendChild(wrap);
        } else {
          wrap = document.getElementById("dvr-xt-grid");
          if (!wrap) {
            wrap = document.createElement("div");
            wrap.className = isPosterGrid ? "dvr-grid" : "dvr-iptv-grid";
            wrap.id = "dvr-xt-grid";
            bodyEl.appendChild(wrap);
          }
          var oldMore = document.getElementById("dvr-xt-more");
          if (oldMore) oldMore.remove();
        }
        if (!list.length && !append) {
          statusEl.textContent = "Sin resultados en " + (prof.name || prof.server) + ".";
          return;
        }
        xtOffset += list.length;
        var labelKind = kind === "vod" ? "películas" : (kind === "series" ? "series" : "canales en vivo");
        statusEl.textContent = (prof.name || prof.server) + " · Mostrando " + xtOffset + " de " + (res.total || xtOffset) + " " + labelKind + " (Total: " + (res.totalAll || 0) + ")";

        list.forEach(function (it) {
          if (isPosterGrid) {
            var card = document.createElement("button");
            card.type = "button";
            card.className = "dvr-card";
            card.innerHTML =
              '<img class="dvr-poster" loading="lazy" src="' + (it.logo || "").replace(/"/g, "&quot;") + '" alt="" onerror="this.style.opacity=\'0.2\'">' +
              '<div class="dvr-card-title"></div>' +
              '<div class="dvr-card-meta"></div>';
            card.querySelector(".dvr-card-title").textContent = it.name || "Sin título";
            card.querySelector(".dvr-card-meta").textContent = it.categoryName || (kind === "series" ? "Serie" : "Película");
            card.addEventListener("click", function () {
              if (kind === "series") openXtreamSeries(it);
              else playXtreamItem("vod", it);
            });
            wrap.appendChild(card);
          } else {
            var chCard = document.createElement("button");
            chCard.type = "button";
            chCard.className = "dvr-iptv-card";
            var logoHtml = it.logo
              ? '<img class="dvr-iptv-logo" loading="lazy" src="' + it.logo.replace(/"/g, "&quot;") + '" alt="" onerror="this.style.display=\'none\'">'
              : '<div class="dvr-iptv-logo-fallback">📺</div>';
            chCard.innerHTML =
              '<div class="dvr-iptv-logo-wrap">' + logoHtml + '</div>' +
              '<div class="dvr-iptv-info"><div class="dvr-iptv-name"></div><div class="dvr-iptv-meta"></div></div>';
            chCard.querySelector(".dvr-iptv-name").textContent = it.name || "Canal";
            chCard.querySelector(".dvr-iptv-meta").textContent = (it.categoryName || "En vivo") + (it.directSource ? " · ▶" : "");
            chCard.addEventListener("click", function () { playXtreamItem("live", it); });
            wrap.appendChild(chCard);
          }
        });

        if (res.hasMore) {
          var moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.id = "dvr-xt-more";
          moreBtn.className = "dvr-iptv-more";
          moreBtn.textContent = "Cargar más (" + (res.total - xtOffset) + " restantes)";
          moreBtn.addEventListener("click", function () { loadXtream(searchEl.value.trim(), true); });
          bodyEl.appendChild(moreBtn);
        }
      }).catch(function (err) {
        reloadHomeCatalogAfterSourceSave = false;
        statusEl.textContent = "⚠️ Error conectando con Xtream: " + (err && err.message || err);
      });
    }

    function switchTab(tab) {
      activeTab = tab;
      overlay.querySelectorAll(".dvr-tab").forEach(function (b) {
        b.classList.toggle("is-active", b.getAttribute("data-tab") === tab);
      });
      countryEl.style.display = tab === "radio" ? "" : "none";
      if (iptvSourceEl) iptvSourceEl.style.display = tab === "iptv" ? "" : "none";
      if (iptvCountryEl) iptvCountryEl.style.display = tab === "iptv" ? "" : "none";
      if (iptvCatEl) iptvCatEl.style.display = tab === "iptv" ? "" : "none";
      if (xtKindEl) xtKindEl.style.display = tab === "xtream" ? "" : "none";
      if (xtCatEl) xtCatEl.style.display = tab === "xtream" ? "" : "none";
      if (xtCfgBtn) xtCfgBtn.style.display = tab === "xtream" ? "" : "none";
      if (xtCfgBox && tab !== "xtream") xtCfgBox.style.display = "none";
      searchEl.placeholder =
        tab === "radio" ? "Buscar emisora (rock, noticias, cumbia...)" :
        tab === "iptv" ? "Buscar canal (ESPN, noticias, cine, anime, música...)" :
        tab === "xtream" ? "Buscar en tu servidor Xtream (canales, películas, series...)" :
        "Buscar película clásica o en español...";
      if (tab === "radio") loadRadio(searchEl.value.trim());
      else if (tab === "iptv") loadIptv(searchEl.value.trim(), false);
      else if (tab === "xtream") loadXtream(searchEl.value.trim(), false);
      else if (!loadedVt || searchEl.value.trim()) loadVideoteca(searchEl.value.trim());
    }

    overlay.querySelectorAll(".dvr-tab").forEach(function (b) {
      b.addEventListener("click", function () { switchTab(b.getAttribute("data-tab")); });
    });
    goBtn.addEventListener("click", function () {
      if (activeTab === "radio") loadRadio(searchEl.value.trim());
      else if (activeTab === "iptv") loadIptv(searchEl.value.trim(), false);
      else if (activeTab === "xtream") loadXtream(searchEl.value.trim(), false);
      else loadVideoteca(searchEl.value.trim());
    });
    countryEl.addEventListener("change", function () { if (activeTab === "radio") loadRadio(searchEl.value.trim()); });
    if (iptvSourceEl) iptvSourceEl.addEventListener("change", function () { if (activeTab === "iptv") loadIptv(searchEl.value.trim(), false); });
    if (iptvCountryEl) iptvCountryEl.addEventListener("change", function () { if (activeTab === "iptv") loadIptv(searchEl.value.trim(), false); });
    if (iptvCatEl) iptvCatEl.addEventListener("change", function () { if (activeTab === "iptv") loadIptv(searchEl.value.trim(), false); });
    if (xtKindEl) xtKindEl.addEventListener("change", function () {
      if (xtCatEl) xtCatEl.value = "ALL";
      xtCatsLoadedFor = "";
      if (activeTab === "xtream") loadXtream(searchEl.value.trim(), false);
    });
    if (xtCatEl) xtCatEl.addEventListener("change", function () { if (activeTab === "xtream") loadXtream(searchEl.value.trim(), false); });
    if (xtCfgBtn && xtCfgBox) xtCfgBtn.addEventListener("click", function () {
      xtCfgBox.style.display = xtCfgBox.style.display === "none" ? "" : "none";
    });
    if (xtLinkSaveBtn) xtLinkSaveBtn.addEventListener("click", function () {
      var parsed = parseUserLink(xtLinkEl && xtLinkEl.value);
      if (parsed.error) { statusEl.textContent = "⚠️ " + parsed.error; return; }
      if (parsed.type === "m3u-content") {
        var savePlaylist = desktop.saveCustomM3uPlaylist;
        if (typeof savePlaylist !== "function") {
          statusEl.textContent = "⚠️ No se pudo guardar la lista en este equipo.";
          return;
        }
        statusEl.textContent = "Guardando lista M3U en este PC…";
        savePlaylist(parsed.content).then(function () {
          try {
            localStorage.removeItem("dvr_viewer_custom_m3u");
            localStorage.setItem("dvr_viewer_custom_m3u_mode", "saved");
            localStorage.setItem("dvr_viewer_active_source", "m3u");
          } catch (err) {
            statusEl.textContent = "⚠️ No se pudo guardar la selección de la lista: " + (err && err.message || err);
            return;
          }
          syncXtreamInputs();
          if (xtLinkEl) xtLinkEl.value = "";
          xtCatsLoadedFor = "";
          if (xtCatEl) xtCatEl.value = "ALL";
          if (xtCfgBox) xtCfgBox.style.display = "none";
          statusEl.textContent = "✅ Lista M3U lista para ver aquí (no modifica el catálogo principal).";
          loadXtream(searchEl.value.trim(), false);
        }).catch(function (err) {
          statusEl.textContent = "⚠️ No se pudo guardar la lista: " + (err && err.message || err);
        });
        return;
      }
      try {
        if (parsed.type === "xtream") {
          localStorage.setItem("dvr_viewer_xtream_profile", JSON.stringify(parsed.profile));
          localStorage.setItem("dvr_viewer_active_source", "xtream");
        } else {
          localStorage.setItem("dvr_viewer_custom_m3u", parsed.url);
          localStorage.removeItem("dvr_viewer_custom_m3u_mode");
          localStorage.setItem("dvr_viewer_active_source", "m3u");
        }
      } catch (err) {
        statusEl.textContent = "⚠️ No se pudo guardar el enlace: " + (err && err.message || err);
        return;
      }
      syncXtreamInputs();
      if (xtLinkEl) xtLinkEl.value = "";
      xtCatsLoadedFor = "";
      if (xtCatEl) xtCatEl.value = "ALL";
      if (xtCfgBox) xtCfgBox.style.display = "none";
      statusEl.textContent = parsed.type === "xtream" ? "✅ Servidor listo para ver aquí (" + parsed.profile.server + ")." : "✅ Lista M3U lista para ver aquí.";
      loadXtream(searchEl.value.trim(), false);
    });
    if (xtClearBtn) xtClearBtn.addEventListener("click", function () {
      var clearPlaylist = desktop.clearCustomM3uPlaylist;
      var cleared = typeof clearPlaylist === "function" ? clearPlaylist() : Promise.reject(new Error("No se pudo borrar el archivo M3U guardado."));
      cleared.then(function () {
        try {
          localStorage.removeItem("dvr_viewer_xtream_profile");
          localStorage.removeItem("dvr_viewer_custom_m3u");
          localStorage.removeItem("dvr_viewer_custom_m3u_mode");
          localStorage.removeItem("dvr_viewer_active_source");
        } catch (err) {
          statusEl.textContent = "⚠️ No se pudo borrar la configuración: " + (err && err.message || err);
          return;
        }
        syncXtreamInputs();
        xtCatsLoadedFor = "";
        bodyEl.innerHTML = "";
        statusEl.textContent = "Datos del visor borrados (el catálogo principal no se modificó).";
      }).catch(function (err) {
        statusEl.textContent = "⚠️ No se pudo borrar la lista guardada: " + (err && err.message || err);
      });
    });
    if (xtSaveBtn) xtSaveBtn.addEventListener("click", function () {
      var nextProf = {
        name: (xtNameEl && xtNameEl.value.trim()) || "Mi Servidor TV",
        server: (xtServerEl && xtServerEl.value.trim()) || "",
        username: (xtUserEl && xtUserEl.value.trim()) || "",
        password: (xtPassEl && xtPassEl.value.trim()) || ""
      };
      if (!nextProf.server || !nextProf.username || !nextProf.password) {
        statusEl.textContent = "⚠️ Completa servidor, usuario y contraseña.";
        return;
      }
      try { localStorage.setItem("dvr_viewer_xtream_profile", JSON.stringify(nextProf)); localStorage.setItem("dvr_viewer_active_source", "xtream"); } catch (err) {
        statusEl.textContent = "⚠️ No se pudo guardar el perfil: " + (err && err.message || err);
        return;
      }
      xtCatsLoadedFor = "";
      if (xtCatEl) xtCatEl.value = "ALL";
      if (xtCfgBox) xtCfgBox.style.display = "none";
      loadXtream(searchEl.value.trim(), false);
    });
    searchEl.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); goBtn.click(); }
    });
    openBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      overlay.classList.add("is-open");
      if (!loadedVt && activeTab === "videoteca") loadVideoteca("");
    });
    closeBtn.addEventListener("click", function () { overlay.classList.remove("is-open"); });
    overlay.addEventListener("click", function (ev) { if (ev.target === overlay) overlay.classList.remove("is-open"); });

    function exitExternalPlayer() {
      if (!window.__xtExternalPlayerActive) return false;
      if (window.__xtIptvWatchdog) { clearTimeout(window.__xtIptvWatchdog); window.__xtIptvWatchdog = null; }
      var pStatus = document.getElementById("player-status");
      if (pStatus) { pStatus.textContent = ""; pStatus.style.display = ""; }
      var prevMode = window.__xtExternalPlayerActive;
      window.__xtExternalPlayerActive = "";
      var v = document.getElementById("player-video");
      if (v) {
        try { if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(v); } catch (_) {}
        try { v.pause(); } catch (_) {}
        try { v.removeAttribute("src"); v.load(); } catch (_) {}
        v.classList.remove("is-active");
      }
      var vodBar = document.getElementById("player-vod-infobar");
      var liveBar = document.getElementById("player-infobar");
      if (vodBar) vodBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible");
      if (liveBar) liveBar.classList.remove("is-active", "is-visible", "dpb-mouse-visible");
      var sp = document.getElementById("screen-player");
      var hs = document.getElementById("screen-home");
      if (sp) sp.classList.remove("is-active");
      if (hs) hs.classList.add("is-active");
      if (window.xuperDesktopInfo && window.xuperDesktopInfo.getFullscreenState && window.xuperDesktopInfo.toggleFullscreen) {
        window.xuperDesktopInfo.getFullscreenState().then(function (isFs) {
          if (isFs) window.xuperDesktopInfo.toggleFullscreen();
        }).catch(function () {});
      }
      if (prevMode === "iptv" || prevMode === "videoteca") {
        overlay.classList.add("is-open");
      }
      return true;
    }

    window.addEventListener("keydown", function (ev) {
      var isEsc = ev.key === "Escape" || ev.keyCode === 27;
      var isBack = ev.key === "Backspace" || ev.keyCode === 8 || ev.keyCode === 461;
      if (isEsc || isBack) {
        if (window.__xtExternalPlayerActive) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          exitExternalPlayer();
          return;
        }
        if (isEsc && overlay.classList.contains("is-open")) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          overlay.classList.remove("is-open");
        }
      }
    }, true);
  }

  function mountThemeSwitcher() {
    var homeScreen = document.getElementById("screen-home");
    var THEMES = [
      { id: "gold", label: "✨ Dorado Premium", swatch: "linear-gradient(135deg,#fae29c,#b37a16)" },
      { id: "sapphire", label: "💎 Zafiro Disney+", swatch: "linear-gradient(135deg,#00b8ff,#0072d2)" },
      { id: "titanium", label: "🪩 Cristal Titanio", swatch: "linear-gradient(135deg,#ffffff,#64748b)" }
    ];
    function applyTheme(id) {
      var safe = THEMES.some(function (t) { return t.id === id; }) ? id : "gold";
      document.body.classList.remove("theme-gold", "theme-sapphire", "theme-titanium");
      document.body.classList.add("theme-" + safe);
      try { localStorage.setItem("xuper_ui_theme_v1", safe); } catch (_) {}
      var btn = document.getElementById("dvr-theme-btn");
      var found = THEMES.find(function (t) { return t.id === safe; }) || THEMES[0];
      if (btn) btn.textContent = "🎨 " + found.label.replace(/^[^\s]+\s/, "");
      document.querySelectorAll(".dvr-theme-opt").forEach(function (opt) {
        opt.classList.toggle("is-active", opt.getAttribute("data-theme") === safe);
      });
    }
    var saved = "gold";
    try { saved = localStorage.getItem("xuper_ui_theme_v1") || "gold"; } catch (_) {}
    applyTheme(saved);

    if (!homeScreen || document.getElementById("dvr-theme-wrap")) return;
    var wrap = document.createElement("div");
    wrap.id = "dvr-theme-wrap";
    wrap.className = "dvr-theme-wrap";
    wrap.innerHTML =
      '<button type="button" id="dvr-theme-btn" class="dvr-theme-btn" title="Cambiar diseño visual (Dorado, Zafiro o Titanio)">🎨 Dorado Premium</button>' +
      '<div class="dvr-theme-menu" id="dvr-theme-menu"></div>';
    homeScreen.appendChild(wrap);

    var btn = document.getElementById("dvr-theme-btn");
    var menu = document.getElementById("dvr-theme-menu");
    THEMES.forEach(function (t) {
      var opt = document.createElement("button");
      opt.type = "button";
      opt.className = "dvr-theme-opt";
      opt.setAttribute("data-theme", t.id);
      opt.innerHTML = '<span>' + t.label + '</span><span class="dvr-theme-swatch" style="background:' + t.swatch + '"></span>';
      opt.addEventListener("click", function (ev) {
        ev.stopPropagation();
        applyTheme(t.id);
        menu.classList.remove("is-open");
      });
      menu.appendChild(opt);
    });
    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      menu.classList.toggle("is-open");
    });
    document.addEventListener("click", function () { menu.classList.remove("is-open"); });
    applyTheme(saved);
  }

  function optimizePosterLoading() {
    var imgs = document.querySelectorAll(".poster img, .p-img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.__goldOpt) continue;
      img.__goldOpt = true;
      try {
        img.decoding = "async";
        if (i < 16) {
          img.loading = "eager";
          img.fetchPriority = "high";
        } else {
          img.loading = "lazy";
          img.fetchPriority = "low";
        }
        var card = img.closest && img.closest(".poster");
        if (card) {
          if (img.complete && img.naturalWidth > 0) {
            card.classList.add("is-loaded");
          } else {
            img.addEventListener("load", function () {
              var c = this.closest && this.closest(".poster");
              if (c) c.classList.add("is-loaded");
            }, { once: true });
          }
        }
      } catch (_) {}
    }
  }

  function mountRailDragScroll() {
    if (window.__stvRailDragMounted) return;
    window.__stvRailDragMounted = true;
    var drag = null;
    var suppressClickUntil = 0;

    document.addEventListener("dragstart", function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest(".catalog-rail")) {
        ev.preventDefault();
      }
    }, true);

    document.addEventListener("pointerdown", function (ev) {
      if (ev.button && ev.button !== 0) return;
      var rail = ev.target && ev.target.closest ? ev.target.closest(".catalog-rail") : null;
      if (!rail) return;
      drag = { el: rail, id: ev.pointerId, startX: ev.clientX, startScroll: rail.scrollLeft, moved: false };
    }, true);

    window.addEventListener("pointermove", function (ev) {
      if (!drag || (drag.id != null && ev.pointerId !== drag.id)) return;
      var dx = ev.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) > 5) {
        drag.moved = true;
        drag.el.classList.add("is-dragging");
      }
      if (drag.moved) {
        drag.el.scrollLeft = drag.startScroll - dx;
      }
    }, true);

    function endDrag() {
      if (!drag) return;
      var el = drag.el;
      if (drag.moved) {
        suppressClickUntil = Date.now() + 180;
        try { el.dispatchEvent(new Event("scroll")); } catch (_) {}
      }
      el.classList.remove("is-dragging");
      drag = null;
    }
    window.addEventListener("pointerup", endDrag, true);
    window.addEventListener("pointercancel", endDrag, true);

    document.addEventListener("click", function (ev) {
      if (Date.now() < suppressClickUntil) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    }, true);
  }

  function initDesktopEnhancements() {
    mountDesktopPlayerBar();
    mountFullCatalogBrowser();
    mountCustomSourcesManager();
    mountVideoProfileManager();
    mountVideotecaAndRadio();
    mountRailDragScroll();
    fixChannelLogos();
    optimizePosterLoading();
    if (typeof MutationObserver !== "undefined") {
      var logoTimer = null;
      var obs = new MutationObserver(function () {
        var ch = document.getElementById("player-channels");
        if (playerIsActive() && !(ch && ch.classList.contains("is-open"))) return;
        if (logoTimer) return;
        logoTimer = setTimeout(function () { logoTimer = null; fixChannelLogos(); optimizePosterLoading(); }, 250);
      });
      var chDrawerEl = document.getElementById("player-channels");
      var homeEl = document.getElementById("screen-home");
      if (chDrawerEl) obs.observe(chDrawerEl, { childList: true, subtree: true });
      if (homeEl) obs.observe(homeEl, { childList: true, subtree: true });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initDesktopEnhancements, { once: true });
  else initDesktopEnhancements();
})();
