(function () {
  "use strict";
  /* ==========================================================================
     GOOGLE PLAYER (VOD Controller construido de cero para Super TV PC)
     - Dueño único de la barra VOD, tiempo real, seek y auto-avance de capítulos.
     - Funciona con Google Shaka Player (HLS/DASH), MP4 directo y Relay FFmpeg.
     - No interfiere con TV en vivo (#player-infobar) ni con #player-playsetting-view.
     ========================================================================== */

  var SPEEDS = [1, 1.25, 1.5, 1.75, 2];
  var mounted = false;
  var video = null;
  var screenPlayer = null;
  var overlay = null;
  var clickZone = null;
  var titleEl = null;
  var epBadgeEl = null;
  var engineBadgeEl = null;
  var toastEl = null;
  var seekWrap = null;
  var seekBuf = null;
  var seekFill = null;
  var seekThumb = null;
  var seekTooltip = null;
  var playBtn = null;
  var nextBtn = null;
  var curTimeEl = null;
  var totTimeEl = null;
  var muteBtn = null;
  var volSlider = null;
  var volPctEl = null;
  var audioBtn = null;
  var audioMenu = null;
  var qualBtn = null;
  var qualMenu = null;
  var speedBtn = null;
  var fsBtn = null;
  var audioCtx = null;
  var audioSrc = null;
  var gainNode = null;
  var lowFilter = null;
  var midFilter = null;
  var highFilter = null;
  var compNode = null;
  var audioFailed = false;
  var savedVolPct = 100;
  var savedPreset = "normal";
  var savedQuality = "auto";
  try {
    var sv = parseInt(localStorage.getItem("gp_audio_vol_pct") || "100", 10);
    if (isFinite(sv) && sv >= 0 && sv <= 200) savedVolPct = sv;
    var sp = String(localStorage.getItem("gp_audio_preset") || "normal");
    if (/^(normal|voice|cinema|night)$/.test(sp)) savedPreset = sp;
    var sq = String(localStorage.getItem("gp_quality_pref") || "auto");
    if (/^(auto|1080|720|480|360)$/.test(sq)) savedQuality = sq;
  } catch (_) {}

  var state = {
    active: false,
    phase: "LOADING", // "LOADING" | "PLAYING" | "ADVANCING"
    episodeUid: "",
    baseSrc: "",
    relayId: "",
    ignoredRelayId: "",
    offsetSec: 0,
    durationSec: 0,
    hasConfirmedDuration: false,
    maxPlayedSec: 0,
    realElapsedSec: 0,
    lastRawVideoTime: -1,
    scrubbing: false,
    scrubRatio: 0,
    speedIdx: 0,
    lastAutoAdvAt: 0,
    hideTimer: null,
    toastTimer: null,
    durPollTimer: null,
    tickTimer: null
  };

  function fmt(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var mm = (m < 10 ? "0" : "") + m;
    var ss = (s < 10 ? "0" : "") + s;
    if (h > 0) return (h < 10 ? "0" : "") + h + ":" + mm + ":" + ss;
    return "00:" + mm + ":" + ss;
  }

  function getAppBridge() {
    return window.__xuperPlayerBridge || null;
  }

  function getRawSrc() {
    if (!video) return "";
    return String(video.__xtRawSrc || video.src || "");
  }

  function parseRelayInfo(rawUrl) {
    var m = /127\.0\.0\.1:8795\/[st]\/([a-f0-9]+)/i.exec(rawUrl || "");
    if (!m) return { isRelay: false, id: "", start: 0, base: String(rawUrl || "").split("?")[0] };
    var startM = /[?&]start=(\d+)/i.exec(rawUrl || "");
    return {
      isRelay: true,
      id: m[1],
      start: startM ? parseInt(startM[1], 10) || 0 : 0,
      base: String(rawUrl || "").split("?")[0]
    };
  }

  function isVodScreenActive() {
    if (!screenPlayer || !screenPlayer.classList.contains("is-active")) return false;
    var bridge = getAppBridge();
    if (bridge && typeof bridge.getState === "function") {
      var st = bridge.getState();
      return st.screen === "player" && st.mode === "vod";
    }
    var liveBar = document.getElementById("player-infobar");
    if (liveBar && liveBar.classList.contains("is-active")) return false;
    return window.__xtExternalPlayerActive !== "iptv";
  }

  function isGrowingDuration() {
    var info = parseRelayInfo(getRawSrc());
    if (info.isRelay) return true;
    try {
      var eng = window.XuperDesktopMedia && window.XuperDesktopMedia.current && window.XuperDesktopMedia.current(video);
      if (eng && eng.kind === "shaka" && eng.instance && typeof eng.instance.isLive === "function") {
        if (eng.instance.isLive()) return true;
      }
      if (window.__xuperHls && window.__xuperHls.levels && window.__xuperHls.levels.length) {
        var idx = window.__xuperHls.currentLevel >= 0 ? window.__xuperHls.currentLevel : 0;
        var lvl = window.__xuperHls.levels[idx];
        if (lvl && lvl.details && lvl.details.live) return true;
      }
    } catch (_) {}
    return false;
  }

  function getCurrentSec() {
    if (!video) return 0;
    var rawCur = Number(video.currentTime || 0);
    if (!isFinite(rawCur) || rawCur < 0) rawCur = 0;
    var info = parseRelayInfo(getRawSrc());
    if (info.isRelay) {
      return Math.max(0, state.offsetSec + rawCur);
    }
    return rawCur;
  }

  function getFallbackDuration() {
    var bridge = getAppBridge();
    if (bridge && typeof bridge.getState === "function") {
      var st = bridge.getState();
      if (st.catalogDuration > 60 && st.catalogDuration < 86400) return st.catalogDuration;
      if (st.isAnimeOrKids) return 1440;
      if (st.isSeries) return 2700;
    }
    return 6300;
  }

  function getDisplayDuration() {
    if (state.durationSec > 60 && state.durationSec < 86400) return state.durationSec;
    if (!isGrowingDuration() && video && isFinite(video.duration) && video.duration > 60 && video.duration < 86400) {
      return video.duration;
    }
    var fb = getFallbackDuration();
    var cur = getCurrentSec();
    return cur > fb ? Math.round(cur + 15) : fb;
  }

  function showToast(msg, ms) {
    if (!toastEl) return;
    if (state.toastTimer) { clearTimeout(state.toastTimer); state.toastTimer = null; }
    if (!msg) {
      toastEl.classList.remove("is-shown");
      toastEl.textContent = "";
      return;
    }
    toastEl.textContent = msg;
    toastEl.classList.add("is-shown");
    if (ms !== 0) {
      state.toastTimer = setTimeout(function () {
        toastEl.classList.remove("is-shown");
      }, ms || 2600);
    }
  }

  function showControls() {
    if (!overlay || !state.active) return;
    overlay.classList.remove("gp-hidden");
    if (state.hideTimer) clearTimeout(state.hideTimer);
    if (video && !video.paused && !state.scrubbing) {
      state.hideTimer = setTimeout(function () {
        if (audioMenu && audioMenu.classList.contains("is-open")) return;
        if (qualMenu && qualMenu.classList.contains("is-open")) return;
        if (state.active && video && !video.paused && !state.scrubbing) {
          overlay.classList.add("gp-hidden");
        }
      }, 3200);
    }
  }

  function clearDurPoll() {
    if (state.durPollTimer) {
      clearTimeout(state.durPollTimer);
      state.durPollTimer = null;
    }
  }

  function pollRelayDuration(relayId, triesLeft) {
    clearDurPoll();
    if (!relayId || !state.active || relayId === state.ignoredRelayId) return;
    fetch("http://127.0.0.1:8795/dur/" + relayId)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (state.relayId !== relayId || !state.active || relayId === state.ignoredRelayId) return;
        var sec = Number(d && d.duration) || 0;
        if (sec > 60 && sec < 86400) {
          state.durationSec = sec;
          state.hasConfirmedDuration = true;
          window.__xuperStreamDuration = sec;
          renderBar();
        } else if (triesLeft > 0) {
          state.durPollTimer = setTimeout(function () {
            pollRelayDuration(relayId, triesLeft - 1);
          }, 1500);
        }
      })
      .catch(function () {
        if (state.relayId === relayId && triesLeft > 0 && state.active) {
          state.durPollTimer = setTimeout(function () {
            pollRelayDuration(relayId, triesLeft - 1);
          }, 1500);
        }
      });
  }

  function resetForNewEpisode(uid) {
    clearDurPoll();
    if (state.relayId) state.ignoredRelayId = state.relayId;
    state.phase = "LOADING";
    state.episodeUid = uid || "";
    state.baseSrc = "";
    state.relayId = "";
    state.offsetSec = 0;
    state.durationSec = 0;
    state.hasConfirmedDuration = false;
    state.maxPlayedSec = 0;
    state.realElapsedSec = 0;
    state.lastRawVideoTime = -1;
    state.scrubbing = false;
    state.speedIdx = 0;
    window.__xuperStreamDuration = 0;
    window.__xtLastValidVodTime = 0;
    if (video) {
      try { video.playbackRate = 1; } catch (_) {}
    }
    if (speedBtn) speedBtn.textContent = "1x";
    if (seekFill) seekFill.style.width = "0%";
    if (seekThumb) seekThumb.style.left = "0%";
    if (seekBuf) seekBuf.style.width = "0%";
    if (curTimeEl) curTimeEl.textContent = "00:00:00";
    if (totTimeEl) totTimeEl.textContent = "--:--";
    updateHeaderInfo();
    showControls();
  }

  function updateHeaderInfo() {
    var bridge = getAppBridge();
    if (!bridge || typeof bridge.getState !== "function") return;
    var st = bridge.getState();
    if (titleEl) titleEl.textContent = st.title || "Reproduciendo";
    if (epBadgeEl) {
      if (st.episodeLabel) {
        epBadgeEl.textContent = st.episodeLabel;
        epBadgeEl.classList.add("is-shown");
      } else {
        epBadgeEl.classList.remove("is-shown");
      }
    }
    if (nextBtn) {
      nextBtn.classList.toggle("is-shown", !!st.hasNextEpisode);
    }
    if (engineBadgeEl) {
      var eng = window.XuperDesktopMedia && window.XuperDesktopMedia.current && window.XuperDesktopMedia.current(video);
      var label = "Google Player";
      if (eng && eng.kind === "shaka") label = "Google Shaka";
      else if (parseRelayInfo(getRawSrc()).isRelay) label = "Google Player · HD";
      if (video && video.videoHeight > 0) label += " · " + video.videoHeight + "p";
      engineBadgeEl.textContent = label;
    }
  }

  function ensureAudioChain() {
    if (audioFailed || !video) return false;
    if (audioCtx && gainNode) {
      if (audioCtx.state === "suspended") {
        try { audioCtx.resume(); } catch (_) {}
      }
      return true;
    }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { audioFailed = true; return false; }
      audioCtx = new AC();
      audioSrc = audioCtx.createMediaElementSource(video);
      lowFilter = audioCtx.createBiquadFilter();
      lowFilter.type = "lowshelf";
      lowFilter.frequency.value = 100;
      midFilter = audioCtx.createBiquadFilter();
      midFilter.type = "peaking";
      midFilter.frequency.value = 2500;
      midFilter.Q.value = 1.0;
      highFilter = audioCtx.createBiquadFilter();
      highFilter.type = "highshelf";
      highFilter.frequency.value = 7500;
      compNode = audioCtx.createDynamicsCompressor();
      gainNode = audioCtx.createGain();
      audioSrc.connect(lowFilter);
      lowFilter.connect(midFilter);
      midFilter.connect(highFilter);
      highFilter.connect(compNode);
      compNode.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      return true;
    } catch (_) {
      audioFailed = true;
      return false;
    }
  }

  function applyAudioSettings(volPct, preset, silentToast) {
    savedVolPct = Math.max(0, Math.min(200, Math.round(Number(volPct) || 0)));
    if (preset && /^(normal|voice|cinema|night)$/.test(preset)) savedPreset = preset;
    try {
      localStorage.setItem("gp_audio_vol_pct", String(savedVolPct));
      localStorage.setItem("gp_audio_preset", savedPreset);
    } catch (_) {}

    var needWebAudio = savedVolPct > 100 || savedPreset !== "normal" || !!audioCtx;
    var hasChain = needWebAudio ? ensureAudioChain() : false;
    if (video) {
      video.muted = savedVolPct === 0;
      if (hasChain && gainNode) {
        video.volume = 1;
        gainNode.gain.value = savedVolPct / 100;
        if (savedPreset === "voice") {
          lowFilter.gain.value = -3;
          midFilter.gain.value = 5.5;
          highFilter.gain.value = 1.5;
          compNode.threshold.value = -20;
          compNode.ratio.value = 3;
        } else if (savedPreset === "cinema") {
          lowFilter.gain.value = 5.5;
          midFilter.gain.value = 0;
          highFilter.gain.value = 3.5;
          compNode.threshold.value = -16;
          compNode.ratio.value = 2;
        } else if (savedPreset === "night") {
          lowFilter.gain.value = -2;
          midFilter.gain.value = 3.5;
          highFilter.gain.value = 0;
          compNode.threshold.value = -32;
          compNode.ratio.value = 8;
        } else {
          lowFilter.gain.value = 0;
          midFilter.gain.value = 0;
          highFilter.gain.value = 0;
          compNode.threshold.value = -6;
          compNode.ratio.value = 1;
        }
      } else {
        video.volume = Math.min(1, savedVolPct / 100);
      }
    }
    if (volSlider) volSlider.value = String(savedVolPct);
    if (volPctEl) {
      volPctEl.textContent = savedVolPct + "%";
      volPctEl.classList.toggle("is-boost", savedVolPct > 100);
    }
    if (muteBtn) {
      muteBtn.textContent = savedVolPct === 0 ? "🔇" : (savedVolPct < 60 ? "🔉" : "🔊");
    }
    if (audioMenu) {
      var pBtns = audioMenu.querySelectorAll("[data-gp-preset]");
      for (var i = 0; i < pBtns.length; i++) {
        pBtns[i].classList.toggle("is-selected", pBtns[i].getAttribute("data-gp-preset") === savedPreset);
      }
      var vBtns = audioMenu.querySelectorAll("[data-gp-vol]");
      for (var j = 0; j < vBtns.length; j++) {
        vBtns[j].classList.toggle("is-selected", Number(vBtns[j].getAttribute("data-gp-vol")) === savedVolPct);
      }
    }
    if (!silentToast) {
      var names = { normal: "Normal", voice: "Voces claras", cinema: "Cine / Bajos", night: "Nocturno" };
      showToast("Sonido: " + (names[savedPreset] || "Normal") + " · " + savedVolPct + "%", 1600);
    }
  }

  function renderBar() {
    if (!state.active || !video) return;
    if (playBtn) playBtn.textContent = video.paused ? "▶" : "❚❚";
    if (muteBtn) muteBtn.textContent = (video.muted || savedVolPct === 0) ? "🔇" : (savedVolPct < 60 ? "🔉" : "🔊");
    if (volSlider) volSlider.value = String(video.muted ? 0 : savedVolPct);
    if (volPctEl) {
      var shownVol = video.muted ? 0 : savedVolPct;
      volPctEl.textContent = shownVol + "%";
      volPctEl.classList.toggle("is-boost", shownVol > 100);
    }

    if (state.phase === "ADVANCING") return;
    var dur = getDisplayDuration();
    var cur = (state.phase === "LOADING" && !state.scrubbing) ? 0 : (state.scrubbing ? (state.scrubRatio * dur) : getCurrentSec());
    if (!state.scrubbing && state.phase === "PLAYING" && cur > state.maxPlayedSec) {
      state.maxPlayedSec = cur;
      window.__xtLastValidVodTime = Math.max(Number(window.__xtLastValidVodTime) || 0, cur);
    }
    var clamped = dur > 0 ? Math.max(0, Math.min(dur, cur)) : cur;
    var pct = dur > 0 ? Math.max(0, Math.min(100, (clamped / dur) * 100)) : 0;

    if (seekFill) seekFill.style.width = pct.toFixed(2) + "%";
    if (seekThumb) seekThumb.style.left = pct.toFixed(2) + "%";
    if (curTimeEl) curTimeEl.textContent = fmt(clamped);
    if (totTimeEl) totTimeEl.textContent = dur > 0 ? fmt(dur) : "--:--";

    try {
      if (seekBuf && dur > 0 && video.buffered && video.buffered.length) {
        var bEnd = video.buffered.end(video.buffered.length - 1);
        var info = parseRelayInfo(getRawSrc());
        var absBuf = info.isRelay ? (state.offsetSec + bEnd) : bEnd;
        seekBuf.style.width = Math.max(0, Math.min(100, (absBuf / dur) * 100)).toFixed(2) + "%";
      }
    } catch (_) {}
  }

  function applyQualityPref(q, triggerReload) {
    savedQuality = /^(auto|1080|720|480|360)$/.test(String(q || "")) ? String(q) : "auto";
    try { localStorage.setItem("gp_quality_pref", savedQuality); } catch (_) {}
    var bridge = getAppBridge();
    if (bridge && typeof bridge.setQuality === "function") {
      bridge.setQuality(savedQuality);
    }
    if (qualBtn) {
      qualBtn.textContent = savedQuality === "auto" ? "⚙ Calidad" : ("⚙ " + savedQuality + "p");
    }
    if (qualMenu) {
      var opts = qualMenu.querySelectorAll("[data-gp-qual]");
      for (var i = 0; i < opts.length; i++) {
        opts[i].classList.toggle("is-selected", opts[i].getAttribute("data-gp-qual") === savedQuality);
      }
    }
    if (!triggerReload || !video) return;

    var maxH = savedQuality === "auto" ? Infinity : parseInt(savedQuality, 10);
    var eng = window.XuperDesktopMedia && window.XuperDesktopMedia.current && window.XuperDesktopMedia.current(video);
    var info = parseRelayInfo(getRawSrc());

    if (eng && eng.kind === "shaka" && eng.instance) {
      try {
        eng.instance.configure({
          abr: {
            enabled: true,
            restrictions: { maxHeight: isFinite(maxH) ? maxH : Infinity }
          }
        });
      } catch (_) {}
      showToast("Calidad: " + (savedQuality === "auto" ? "Auto" : savedQuality + "p"), 1800);
      return;
    }

    if (window.__xuperHls && Array.isArray(window.__xuperHls.levels) && window.__xuperHls.levels.length > 1) {
      var hls = window.__xuperHls;
      if (!isFinite(maxH)) {
        hls.autoLevelCapping = -1;
        hls.nextLevel = -1;
      } else {
        var best = 0;
        for (var li = 0; li < hls.levels.length; li++) {
          var lh = Number(hls.levels[li] && hls.levels[li].height || 0);
          if (lh > 0 && lh <= maxH) best = li;
        }
        hls.autoLevelCapping = best;
        hls.nextLevel = best;
      }
      showToast("Calidad: " + (savedQuality === "auto" ? "Auto" : savedQuality + "p"), 1800);
      return;
    }

    if (info.isRelay) {
      var cur = Math.floor(getCurrentSec());
      showToast("Ajustando a " + (savedQuality === "auto" ? "Auto" : savedQuality + "p") + "…", 2200);
      performSeek(cur);
      return;
    }

    showToast("Calidad guardada: " + (savedQuality === "auto" ? "Auto" : savedQuality + "p"), 1800);
  }

  function performSeek(targetSec) {
    if (!video || !state.active) return;
    var dur = getDisplayDuration();
    if (dur > 30) {
      targetSec = Math.max(0, Math.min(Math.floor(dur - 3), Math.floor(targetSec)));
    } else {
      targetSec = Math.max(0, Math.floor(targetSec));
    }
    var info = parseRelayInfo(getRawSrc());
    var qParam = /^(360|480|720)$/.test(savedQuality) ? savedQuality : "";
    if (info.isRelay) {
      state.offsetSec = targetSec;
      var bridge = getAppBridge();
      if (bridge && typeof bridge.seekRelay === "function") {
        bridge.seekRelay(targetSec, qParam);
      } else {
        var u = new URL(getRawSrc());
        u.searchParams.set("start", String(targetSec));
        if (qParam) u.searchParams.set("q", qParam);
        else u.searchParams.delete("q");
        video.src = u.toString();
        video.load();
        var p = video.play();
        if (p && p.catch) p.catch(function () {});
      }
    } else {
      try { video.currentTime = targetSec; } catch (_) {}
    }
    if (targetSec > state.maxPlayedSec) {
      state.maxPlayedSec = targetSec;
      window.__xtLastValidVodTime = Math.max(Number(window.__xtLastValidVodTime) || 0, targetSec);
    }
    renderBar();
    showControls();
  }

  function triggerNextEpisode(isManual) {
    var bridge = getAppBridge();
    if (!bridge || typeof bridge.nextEpisode !== "function") return;
    var st = bridge.getState ? bridge.getState() : {};
    if (!st.hasNextEpisode) return;
    var now = Date.now();
    var curNow = Math.max(getCurrentSec(), state.maxPlayedSec);
    if (!isManual) {
      if (state.phase !== "PLAYING") return;
      if (state.realElapsedSec < 2) return;
      if ((now - state.lastAutoAdvAt) < 4000) return;
      if (curNow < 15) return;
      /* Si tenemos la duración exacta confirmada (> 2 min) y todavía faltan más de 30s
         para terminar, NO es fin de capítulo: es un corte de red prematuro.
         Reconectamos el capítulo actual en lugar de saltarlo. */
      if (state.hasConfirmedDuration && state.durationSec > 120 && curNow < state.durationSec - 30) {
        if ((now - (state.lastPrematureReconnectAt || 0)) > 6000) {
          state.lastPrematureReconnectAt = now;
          showToast("Reconectando capítulo…", 2500);
          performSeek(Math.floor(curNow));
        }
        return;
      }
    }

    if (state.relayId) state.ignoredRelayId = state.relayId;
    state.phase = "ADVANCING";
    state.lastAutoAdvAt = now;
    window.__xtLastValidVodTime = Math.max(Number(window.__xtLastValidVodTime) || 0, state.maxPlayedSec, getCurrentSec(), 20);

    /* Reset visual inmediato al 00:00:00 (0%) antes de cargar el siguiente capítulo */
    if (seekFill) seekFill.style.width = "0%";
    if (seekThumb) seekThumb.style.left = "0%";
    if (seekBuf) seekBuf.style.width = "0%";
    if (curTimeEl) curTimeEl.textContent = "00:00:00";
    if (totTimeEl) totTimeEl.textContent = "--:--";
    showToast("Cargando siguiente capítulo…", 3500);

    bridge.nextEpisode(!!isManual);
  }

  function syncActiveState() {
    var shouldBeActive = isVodScreenActive();
    if (shouldBeActive !== state.active) {
      state.active = shouldBeActive;
      document.body.classList.toggle("gp-vod-active", shouldBeActive);
      if (overlay) overlay.classList.toggle("gp-active", shouldBeActive);
      if (shouldBeActive) {
        updateHeaderInfo();
        showControls();
      } else {
        clearDurPoll();
        showToast("", 0);
      }
    }
    if (!state.active) return;

    var bridge = getAppBridge();
    if (bridge && typeof bridge.getState === "function") {
      var st = bridge.getState();
      if (st.episodeUid && st.episodeUid !== state.episodeUid) {
        resetForNewEpisode(st.episodeUid);
      }
    }

    if (state.phase === "ADVANCING") return;

    /* Sincronizar fuente relay / offset / duración ignorando siempre el relayId del capítulo anterior */
    var raw = getRawSrc();
    if (raw) {
      var info = parseRelayInfo(raw);
      if (info.isRelay) {
        if (info.id !== state.ignoredRelayId) {
          if (info.id !== state.relayId) {
            state.relayId = info.id;
            state.durationSec = 0;
            state.hasConfirmedDuration = false;
            pollRelayDuration(info.id, 10);
          }
          state.offsetSec = info.start;
        }
      } else if (info.base && info.base !== state.baseSrc) {
        state.baseSrc = info.base;
        state.relayId = "";
        state.offsetSec = 0;
      }
    }

    if (!isGrowingDuration() && video && isFinite(video.duration) && video.duration > 60 && video.duration < 86400) {
      state.durationSec = video.duration;
      state.hasConfirmedDuration = true;
      window.__xuperStreamDuration = video.duration;
    }

    /* Detector de fin de capítulo solo cuando el capítulo actual está en PLAYING con duración confirmada */
    if (state.phase === "PLAYING" && !state.scrubbing && video && !video.paused && state.hasConfirmedDuration && state.durationSec > 60) {
      var cur = getCurrentSec();
      if (cur >= state.durationSec - 1.0 && state.realElapsedSec >= 2 && state.maxPlayedSec >= 15) {
        triggerNextEpisode(false);
        return;
      }
    }

    updateHeaderInfo();
    renderBar();
  }

  function mount() {
    if (mounted) return;
    video = document.getElementById("player-video");
    screenPlayer = document.getElementById("screen-player");
    if (!video || !screenPlayer) return;
    mounted = true;

    overlay = document.createElement("div");
    overlay.id = "gp-vod-overlay";
    overlay.innerHTML =
      '<div class="gp-click-zone" id="gp-click-zone"></div>' +
      '<div class="gp-top">' +
        '<button type="button" class="gp-back-btn" id="gp-btn-back">← Salir</button>' +
        '<div class="gp-title-wrap">' +
          '<div class="gp-title" id="gp-title"></div>' +
          '<span class="gp-ep-badge" id="gp-ep-badge"></span>' +
        '</div>' +
        '<span class="gp-engine-badge" id="gp-engine-badge">Google Player</span>' +
      '</div>' +
      '<div class="gp-toast" id="gp-toast"></div>' +
      '<div class="gp-bottom">' +
        '<div class="gp-seek-wrap" id="gp-seek-wrap">' +
          '<div class="gp-seek-tooltip" id="gp-seek-tooltip">00:00:00</div>' +
          '<div class="gp-seek-track">' +
            '<div class="gp-seek-buf" id="gp-seek-buf"></div>' +
            '<div class="gp-seek-fill" id="gp-seek-fill"></div>' +
            '<div class="gp-seek-thumb" id="gp-seek-thumb"></div>' +
          '</div>' +
        '</div>' +
        '<div class="gp-controls">' +
          '<div class="gp-group">' +
            '<button type="button" class="gp-btn gp-btn-primary" id="gp-btn-play" title="Reproducir / Pausar (Espacio)">▶</button>' +
            '<button type="button" class="gp-btn" id="gp-btn-rew" title="Retroceder 10s (←)">↺ 10s</button>' +
            '<button type="button" class="gp-btn" id="gp-btn-fwd" title="Adelantar 10s (→)">10s ↻</button>' +
            '<button type="button" class="gp-btn gp-btn-next" id="gp-btn-next" title="Siguiente capítulo (N)">⏭ Siguiente</button>' +
            '<div class="gp-time"><span id="gp-cur-time">00:00:00</span><span class="gp-time-sep">/</span><span id="gp-tot-time">--:--</span></div>' +
          '</div>' +
          '<div class="gp-group">' +
            '<button type="button" class="gp-btn" id="gp-btn-mute" title="Silenciar (M)">🔊</button>' +
            '<input type="range" class="gp-vol-slider" id="gp-vol-slider" min="0" max="200" step="5" value="100" title="Volumen hasta 200%" />' +
            '<span class="gp-vol-pct" id="gp-vol-pct">100%</span>' +
            '<div class="gp-audio-wrap">' +
              '<button type="button" class="gp-btn" id="gp-btn-audio" title="Opciones de sonido y amplificador">🎧 Sonido</button>' +
              '<div class="gp-audio-menu" id="gp-audio-menu">' +
                '<div class="gp-audio-title">Perfil de sonido</div>' +
                '<div class="gp-audio-grid">' +
                  '<button type="button" class="gp-audio-opt" data-gp-preset="normal">Normal</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-preset="voice">🗣 Voces</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-preset="cinema">🎬 Cine</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-preset="night">🌙 Nocturno</button>' +
                '</div>' +
                '<div class="gp-audio-title">Amplificador de volumen</div>' +
                '<div class="gp-audio-grid">' +
                  '<button type="button" class="gp-audio-opt" data-gp-vol="100">100%</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-vol="130">130%</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-vol="160">160%</button>' +
                  '<button type="button" class="gp-audio-opt" data-gp-vol="200">200%</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="gp-audio-wrap">' +
              '<button type="button" class="gp-btn" id="gp-btn-qual" title="Elegir calidad según tu internet">⚙ Calidad</button>' +
              '<div class="gp-audio-menu gp-qual-menu" id="gp-qual-menu">' +
                '<div class="gp-audio-title">Calidad de video</div>' +
                '<div class="gp-qual-list">' +
                  '<button type="button" class="gp-qual-opt" data-gp-qual="auto"><span>Auto</span><small>Mejor disponible</small></button>' +
                  '<button type="button" class="gp-qual-opt" data-gp-qual="1080"><span>1080p HD</span><small>Internet rápido</small></button>' +
                  '<button type="button" class="gp-qual-opt" data-gp-qual="720"><span>720p Normal</span><small>Internet medio</small></button>' +
                  '<button type="button" class="gp-qual-opt" data-gp-qual="480"><span>480p Ahorro</span><small>Internet lento</small></button>' +
                  '<button type="button" class="gp-qual-opt" data-gp-qual="360"><span>360p Ligero</span><small>Internet muy lento</small></button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<button type="button" class="gp-btn" id="gp-btn-speed" title="Velocidad">1x</button>' +
            '<div class="gp-audio-wrap">' +
              '<button type="button" class="gp-btn" id="gp-btn-cc" title="Subtítulos, .srt/.vtt y pistas de audio">CC / Subs</button>' +
              '<div class="gp-audio-menu gp-qual-menu" id="gp-cc-menu" style="min-width:250px;">' +
                '<div class="gp-audio-title">Subtítulos (CC)</div>' +
                '<div id="gp-cc-tracks" class="gp-qual-list"></div>' +
                '<div style="display:flex;gap:6px;margin-top:8px;">' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-size-sm" data-cc-size="22" style="flex:1;">A-</button>' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-size-md" data-cc-size="28" style="flex:1;">A</button>' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-size-lg" data-cc-size="36" style="flex:1;">A+</button>' +
                '</div>' +
                '<div style="display:flex;gap:6px;margin-top:6px;align-items:center;">' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-sync-minus" style="flex:1;">-0.5s</button>' +
                  '<span id="gp-cc-sync-val" style="font-size:11px;color:#94a3b8;min-width:44px;text-align:center;">0.0s</span>' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-sync-plus" style="flex:1;">+0.5s</button>' +
                '</div>' +
                '<div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-load-file">📂 Cargar .SRT / .VTT desde PC</button>' +
                  '<button type="button" class="gp-audio-opt" id="gp-cc-open-audio">🌐 Pistas de audio / Ajustes</button>' +
                '</div>' +
                '<input type="file" id="gp-cc-file-input" accept=".srt,.vtt,text/vtt" style="display:none;" />' +
              '</div>' +
            '</div>' +
            '<button type="button" class="gp-btn" id="gp-btn-ext" title="Abrir en reproductor nativo GPU (MPV / VLC)">⚡ GPU / MPV</button>' +
            '<button type="button" class="gp-btn" id="gp-btn-cast" title="Transmitir a tu TV (DLNA)">📺 Transmitir</button>' +
            '<button type="button" class="gp-btn" id="gp-btn-fs" title="Pantalla completa (F)">⛶</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    screenPlayer.appendChild(overlay);

    clickZone = document.getElementById("gp-click-zone");
    titleEl = document.getElementById("gp-title");
    epBadgeEl = document.getElementById("gp-ep-badge");
    engineBadgeEl = document.getElementById("gp-engine-badge");
    toastEl = document.getElementById("gp-toast");
    seekWrap = document.getElementById("gp-seek-wrap");
    seekBuf = document.getElementById("gp-seek-buf");
    seekFill = document.getElementById("gp-seek-fill");
    seekThumb = document.getElementById("gp-seek-thumb");
    seekTooltip = document.getElementById("gp-seek-tooltip");
    playBtn = document.getElementById("gp-btn-play");
    nextBtn = document.getElementById("gp-btn-next");
    curTimeEl = document.getElementById("gp-cur-time");
    totTimeEl = document.getElementById("gp-tot-time");
    muteBtn = document.getElementById("gp-btn-mute");
    volSlider = document.getElementById("gp-vol-slider");
    volPctEl = document.getElementById("gp-vol-pct");
    audioBtn = document.getElementById("gp-btn-audio");
    audioMenu = document.getElementById("gp-audio-menu");
    qualBtn = document.getElementById("gp-btn-qual");
    qualMenu = document.getElementById("gp-qual-menu");
    speedBtn = document.getElementById("gp-btn-speed");
    fsBtn = document.getElementById("gp-btn-fs");

    applyAudioSettings(savedVolPct, savedPreset, true);
    applyQualityPref(savedQuality, false);

    function togglePlay() {
      if (!video) return;
      if (audioCtx && audioCtx.state === "suspended") {
        try { audioCtx.resume(); } catch (_) {}
      }
      if (video.paused) {
        window.__xuperUserPaused = false;
        var info = parseRelayInfo(getRawSrc());
        var pausedMs = state.pausedAt ? (Date.now() - state.pausedAt) : 0;
        var resumeSec = Math.floor(state.pausedSec > 0 ? state.pausedSec : getCurrentSec());
        state.pausedAt = 0;
        if (info.isRelay && (video.readyState < 2 || video.ended || pausedMs > 5500)) {
          showToast("Reanudando…", 1600);
          performSeek(resumeSec);
          return;
        }
        var curBefore = Number(video.currentTime || 0);
        var p = video.play();
        if (p && p.catch) p.catch(function () {});
        if (info.isRelay) {
          setTimeout(function () {
            if (state.active && !window.__xuperUserPaused && video && !video.paused && Math.abs(Number(video.currentTime || 0) - curBefore) < 0.15) {
              performSeek(resumeSec);
            }
          }, 1300);
        }
      } else {
        window.__xuperUserPaused = true;
        state.pausedAt = Date.now();
        state.pausedSec = getCurrentSec();
        try { video.pause(); } catch (_) {}
        /* Protección anti-reanudación externa: garantizar que permanezca en pausa */
        setTimeout(function () {
          if (state.active && window.__xuperUserPaused && video && !video.paused) {
            try { video.pause(); } catch (_) {}
            renderBar();
          }
        }, 120);
      }
      renderBar();
      showControls();
    }
    window.__gpTogglePlay = togglePlay;

    function toggleFs() {
      try {
        if (!document.fullscreenElement) {
          (document.documentElement.requestFullscreen || screenPlayer.requestFullscreen).call(document.documentElement);
        } else {
          document.exitFullscreen();
        }
      } catch (_) {}
    }

    document.getElementById("gp-btn-back").addEventListener("click", function (ev) {
      ev.stopPropagation();
      var bridge = getAppBridge();
      if (bridge && typeof bridge.exitPlayer === "function") bridge.exitPlayer();
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
    });

    playBtn.addEventListener("click", function (ev) { ev.stopPropagation(); togglePlay(); });
    document.getElementById("gp-btn-rew").addEventListener("click", function (ev) { ev.stopPropagation(); performSeek(getCurrentSec() - 10); });
    document.getElementById("gp-btn-fwd").addEventListener("click", function (ev) { ev.stopPropagation(); performSeek(getCurrentSec() + 10); });
    nextBtn.addEventListener("click", function (ev) { ev.stopPropagation(); triggerNextEpisode(true); });

    muteBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (video.muted || savedVolPct === 0) {
        video.muted = false;
        applyAudioSettings(savedVolPct > 0 ? savedVolPct : 100, savedPreset, true);
      } else {
        video.muted = true;
        if (gainNode) gainNode.gain.value = 0;
      }
      renderBar();
    });

    volSlider.addEventListener("input", function (ev) {
      ev.stopPropagation();
      applyAudioSettings(Number(volSlider.value), savedPreset, true);
      renderBar();
    });

    if (audioBtn && audioMenu) {
      audioBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        audioMenu.classList.toggle("is-open");
        showControls();
      });
      audioMenu.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var t = ev.target;
        if (!t || !t.getAttribute) return;
        var pr = t.getAttribute("data-gp-preset");
        if (pr) {
          applyAudioSettings(savedVolPct, pr, false);
          return;
        }
        var vl = t.getAttribute("data-gp-vol");
        if (vl !== null) {
          applyAudioSettings(Number(vl), savedPreset, false);
        }
      });
      overlay.addEventListener("click", function () {
        audioMenu.classList.remove("is-open");
        if (qualMenu) qualMenu.classList.remove("is-open");
      });
    }

    if (qualBtn && qualMenu) {
      qualBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (audioMenu) audioMenu.classList.remove("is-open");
        qualMenu.classList.toggle("is-open");
        showControls();
      });
      qualMenu.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var t = ev.target && ev.target.closest ? ev.target.closest("[data-gp-qual]") : null;
        if (!t) return;
        qualMenu.classList.remove("is-open");
        applyQualityPref(t.getAttribute("data-gp-qual"), true);
      });
    }

    speedBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      state.speedIdx = (state.speedIdx + 1) % SPEEDS.length;
      var spd = SPEEDS[state.speedIdx];
      try { video.playbackRate = spd; } catch (_) {}
      speedBtn.textContent = spd + "x";
      showToast("Velocidad " + spd + "x", 1400);
    });

    var ccBtn = document.getElementById("gp-btn-cc");
    var ccMenu = document.getElementById("gp-cc-menu");
    var ccTracksEl = document.getElementById("gp-cc-tracks");
    var ccFileInput = document.getElementById("gp-cc-file-input");
    var ccSyncOffset = 0;

    function applySubSize(px) {
      var stTag = document.getElementById("gp-sub-size-style");
      if (!stTag) {
        stTag = document.createElement("style");
        stTag.id = "gp-sub-size-style";
        document.head.appendChild(stTag);
      }
      stTag.textContent = "#player-video::cue { font-size: " + px + "px !important; background: rgba(0,0,0,0.72) !important; color: #fff !important; text-shadow: 0 2px 4px #000 !important; }";
      try { localStorage.setItem("super_tv_sub_size", String(px)); } catch (_) {}
      showToast("Tamaño de subtítulos: " + px + "px", 1300);
    }

    function shiftActiveTrackCues(deltaSec) {
      if (!video || !video.textTracks) return;
      ccSyncOffset = Math.round((ccSyncOffset + deltaSec) * 10) / 10;
      var syncLbl = document.getElementById("gp-cc-sync-val");
      if (syncLbl) syncLbl.textContent = (ccSyncOffset > 0 ? "+" : "") + ccSyncOffset.toFixed(1) + "s";
      for (var i = 0; i < video.textTracks.length; i++) {
        var tr = video.textTracks[i];
        if (tr.mode !== "showing" || !tr.cues) continue;
        for (var j = 0; j < tr.cues.length; j++) {
          var cue = tr.cues[j];
          try {
            cue.startTime = Math.max(0, cue.startTime + deltaSec);
            cue.endTime = Math.max(cue.startTime + 0.1, cue.endTime + deltaSec);
          } catch (_) {}
        }
      }
      showToast("Sincronización subtítulos: " + (ccSyncOffset > 0 ? "+" : "") + ccSyncOffset.toFixed(1) + "s", 1400);
    }

    function srtToVtt(srtText) {
      var clean = String(srtText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      if (/^WEBVTT/i.test(clean.trim())) return clean;
      var converted = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2 --> $3.$4");
      return "WEBVTT\n\n" + converted;
    }

    function renderCcTracks() {
      if (!ccTracksEl || !video) return;
      var tracks = video.textTracks;
      var anyOn = false;
      for (var k = 0; tracks && k < tracks.length; k++) {
        if (tracks[k].mode === "showing") anyOn = true;
      }
      var html = '<button type="button" class="gp-qual-opt' + (!anyOn ? ' is-selected' : '') + '" data-cc-idx="-1"><span>Desactivados</span><small>Sin subtítulos</small></button>';
      if (tracks && tracks.length) {
        for (var i = 0; i < tracks.length; i++) {
          var tr = tracks[i];
          var lbl = String(tr.label || tr.language || ("Pista " + (i + 1)));
          var on = tr.mode === "showing";
          html += '<button type="button" class="gp-qual-opt' + (on ? ' is-selected' : '') + '" data-cc-idx="' + i + '"><span>' + lbl.replace(/</g, "&lt;") + '</span><small>' + (tr.language || "CC") + '</small></button>';
        }
      } else {
        html += '<div style="font-size:11.5px;color:#94a3b8;padding:4px 6px;">Este vídeo no trae subtítulos embebidos. Puedes cargar un .SRT / .VTT abajo.</div>';
      }
      ccTracksEl.innerHTML = html;
    }

    if (ccBtn && ccMenu) {
      ccBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (audioMenu) audioMenu.classList.remove("is-open");
        if (qualMenu) qualMenu.classList.remove("is-open");
        renderCcTracks();
        ccMenu.classList.toggle("is-open");
        showControls();
      });
      ccMenu.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var trBtn = ev.target && ev.target.closest ? ev.target.closest("[data-cc-idx]") : null;
        if (trBtn && video && video.textTracks) {
          var idx = parseInt(trBtn.getAttribute("data-cc-idx"), 10);
          for (var i = 0; i < video.textTracks.length; i++) {
            video.textTracks[i].mode = (i === idx) ? "showing" : "disabled";
          }
          renderCcTracks();
          ccMenu.classList.remove("is-open");
          showToast(idx < 0 ? "Subtítulos desactivados" : "Subtítulos activados", 1500);
          return;
        }
        var szBtn = ev.target && ev.target.closest ? ev.target.closest("[data-cc-size]") : null;
        if (szBtn) {
          applySubSize(parseInt(szBtn.getAttribute("data-cc-size"), 10) || 28);
          return;
        }
      });
      var minusBtn = document.getElementById("gp-cc-sync-minus");
      var plusBtn = document.getElementById("gp-cc-sync-plus");
      if (minusBtn) minusBtn.addEventListener("click", function (ev) { ev.stopPropagation(); shiftActiveTrackCues(-0.5); });
      if (plusBtn) plusBtn.addEventListener("click", function (ev) { ev.stopPropagation(); shiftActiveTrackCues(0.5); });

      var loadFileBtn = document.getElementById("gp-cc-load-file");
      if (loadFileBtn && ccFileInput) {
        loadFileBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          ccFileInput.value = "";
          ccFileInput.click();
        });
        ccFileInput.addEventListener("change", function () {
          var f = ccFileInput.files && ccFileInput.files[0];
          if (!f || !video) return;
          var reader = new FileReader();
          reader.onload = function () {
            try {
              var vtt = srtToVtt(reader.result || "");
              var blob = new Blob([vtt], { type: "text/vtt;charset=utf-8" });
              var blobUrl = URL.createObjectURL(blob);
              var oldCustom = video.querySelectorAll("track[data-gp-custom='1']");
              for (var oi = 0; oi < oldCustom.length; oi++) oldCustom[oi].remove();
              var trackEl = document.createElement("track");
              trackEl.kind = "subtitles";
              trackEl.label = f.name.replace(/\.(?:srt|vtt)$/i, "").slice(0, 28) || "Subtítulo PC";
              trackEl.srclang = "es";
              trackEl.src = blobUrl;
              trackEl.setAttribute("data-gp-custom", "1");
              trackEl.default = true;
              video.appendChild(trackEl);
              setTimeout(function () {
                if (video.textTracks) {
                  for (var ti = 0; ti < video.textTracks.length; ti++) {
                    video.textTracks[ti].mode = (ti === video.textTracks.length - 1) ? "showing" : "disabled";
                  }
                }
                ccSyncOffset = 0;
                var syncLbl = document.getElementById("gp-cc-sync-val");
                if (syncLbl) syncLbl.textContent = "0.0s";
                renderCcTracks();
                ccMenu.classList.remove("is-open");
                showToast("Subtítulo cargado: " + f.name, 2200);
              }, 120);
            } catch (_) {
              showToast("No se pudo cargar ese archivo de subtítulos.", 2200);
            }
          };
          reader.readAsText(f, "utf-8");
        });
      }

      var openAudioBtn = document.getElementById("gp-cc-open-audio");
      if (openAudioBtn) {
        openAudioBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          ccMenu.classList.remove("is-open");
          var cfgBtn = document.getElementById("psv-btn-config");
          if (cfgBtn) cfgBtn.click();
          else {
            var br = getAppBridge();
            if (br && typeof br.openSettings === "function") br.openSettings();
          }
        });
      }
      try {
        var savedSz = parseInt(localStorage.getItem("super_tv_sub_size") || "0", 10);
        if (savedSz >= 18 && savedSz <= 48) applySubSize(savedSz);
      } catch (_) {}
    }

    var extGpBtn = document.getElementById("gp-btn-ext");
    function launchExternalGpuPlayer(isAuto) {
      var raw = getRawSrc();
      if (!raw || !/^https?:\/\//i.test(raw)) {
        if (!isAuto) showToast("Espera a que cargue el enlace del vídeo…", 2000);
        return;
      }
      var desk = window.xuperDesktopInfo;
      if (!desk || typeof desk.openInExternalPlayer !== "function") {
        if (!isAuto) showToast("Disponible solo en la app de escritorio.", 2000);
        return;
      }
      var br = getAppBridge();
      var st = br && br.getState ? br.getState() : {};
      var fullTitle = (st.title || "Super TV") + (st.episodeLabel ? " · " + st.episodeLabel : "");
      desk.openInExternalPlayer({ url: raw, title: fullTitle }).then(function (res) {
        if (res && res.ok) {
          window.__xuperUserPaused = true;
          try { if (video && !video.paused) video.pause(); } catch (_) {}
          showToast("⚡ Abierto en " + (res.name || "MPV / VLC"), 2600);
        } else if (!isAuto) {
          showToast((res && res.error) || "Instala MPV (mpv.io) o VLC para modo GPU nativo.", 3600);
        }
      }).catch(function () {
        if (!isAuto) showToast("No se pudo abrir el reproductor nativo.", 2500);
      });
    }
    if (extGpBtn) {
      extGpBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (audioMenu) audioMenu.classList.remove("is-open");
        if (qualMenu) qualMenu.classList.remove("is-open");
        launchExternalGpuPlayer(false);
      });
    }

    var castGpBtn = document.getElementById("gp-btn-cast");
    if (castGpBtn) {
      castGpBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (audioMenu) audioMenu.classList.remove("is-open");
        if (qualMenu) qualMenu.classList.remove("is-open");
        var raw = getRawSrc();
        if (raw) {
          var br = getAppBridge();
          var st = br && br.getState ? br.getState() : {};
          window.__xuperDesktopPlayback = {
            url: raw,
            title: (st.title || "Super TV") + (st.episodeLabel ? " · " + st.episodeLabel : ""),
            isLive: false,
            isHls: /\.m3u8(?:$|[?#])/i.test(raw),
            updatedAt: Date.now()
          };
        }
        var origCast = document.getElementById("desktop-cast-btn") || document.querySelector(".desktop-cast-trigger");
        if (origCast) origCast.click();
        else showToast("Abre el panel de Transmitir desde el reproductor.", 2000);
      });
    }

    fsBtn.addEventListener("click", function (ev) { ev.stopPropagation(); toggleFs(); });

    /* Click / doble clic y gestos táctiles en el área de video */
    var clickDelay = null;
    var lastTapTime = 0;
    clickZone.addEventListener("touchend", function (ev) {
      if (!ev.changedTouches || !ev.changedTouches.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      var touch = ev.changedTouches[0];
      var now = Date.now();
      var rect = clickZone.getBoundingClientRect();
      var relX = rect.width > 0 ? (touch.clientX - rect.left) / rect.width : 0.5;
      if (now - lastTapTime < 300) {
        lastTapTime = 0;
        if (relX < 0.35) {
          performSeek(getCurrentSec() - 10);
          showToast("↺ -10s", 1000);
        } else if (relX > 0.65) {
          performSeek(getCurrentSec() + 10);
          showToast("+10s ↻", 1000);
        } else {
          toggleFs();
        }
        return;
      }
      lastTapTime = now;
      if (overlay.classList.contains("gp-hidden")) showControls();
      else overlay.classList.add("gp-hidden");
    }, { passive: false });

    clickZone.addEventListener("click", function (ev) {
      ev.stopPropagation();
      showControls();
      if (clickDelay) { clearTimeout(clickDelay); clickDelay = null; return; }
      clickDelay = setTimeout(function () {
        clickDelay = null;
        togglePlay();
      }, 200);
    });
    clickZone.addEventListener("dblclick", function (ev) {
      ev.stopPropagation();
      if (clickDelay) { clearTimeout(clickDelay); clickDelay = null; }
      toggleFs();
    });

    /* Seek con clic, arrastre y pantalla táctil + tooltip de tiempo */
    function ratioFromClientX(clientX) {
      var rect = seekWrap.getBoundingClientRect();
      if (!rect || rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    }
    function ratioFromEvent(ev) {
      var x = ev.touches && ev.touches.length ? ev.touches[0].clientX : (ev.changedTouches && ev.changedTouches.length ? ev.changedTouches[0].clientX : ev.clientX);
      return ratioFromClientX(x);
    }

    function updateTooltip(ratio) {
      var dur = getDisplayDuration();
      if (seekTooltip) {
        seekTooltip.textContent = fmt(ratio * dur);
        seekTooltip.style.left = (ratio * 100).toFixed(2) + "%";
      }
    }

    seekWrap.addEventListener("touchstart", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      state.scrubbing = true;
      state.scrubRatio = ratioFromEvent(ev);
      seekWrap.classList.add("is-scrubbing");
      updateTooltip(state.scrubRatio);
      renderBar();
    }, { passive: false });

    seekWrap.addEventListener("touchmove", function (ev) {
      if (!state.scrubbing) return;
      ev.preventDefault();
      ev.stopPropagation();
      state.scrubRatio = ratioFromEvent(ev);
      updateTooltip(state.scrubRatio);
      renderBar();
    }, { passive: false });

    seekWrap.addEventListener("touchend", function (ev) {
      if (!state.scrubbing) return;
      ev.preventDefault();
      ev.stopPropagation();
      state.scrubbing = false;
      seekWrap.classList.remove("is-scrubbing");
      var dur = getDisplayDuration();
      performSeek(Math.round(state.scrubRatio * dur));
    }, { passive: false });

    seekWrap.addEventListener("mousemove", function (ev) {
      var r = ratioFromEvent(ev);
      updateTooltip(r);
      if (state.scrubbing) {
        state.scrubRatio = r;
        renderBar();
      }
    });

    seekWrap.addEventListener("mousedown", function (ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      state.scrubbing = true;
      state.scrubRatio = ratioFromEvent(ev);
      seekWrap.classList.add("is-scrubbing");
      updateTooltip(state.scrubRatio);
      renderBar();
    });

    window.addEventListener("mousemove", function (ev) {
      if (!state.active) return;
      showControls();
      if (state.scrubbing) {
        state.scrubRatio = ratioFromEvent(ev);
        updateTooltip(state.scrubRatio);
        renderBar();
      }
    });

    window.addEventListener("mouseup", function (ev) {
      if (!state.scrubbing) return;
      state.scrubbing = false;
      seekWrap.classList.remove("is-scrubbing");
      var dur = getDisplayDuration();
      var target = Math.round(state.scrubRatio * dur);
      performSeek(target);
    });

    /* Eventos del elemento <video> */
    video.addEventListener("loadstart", function () {
      if (!state.active) return;
      var info = parseRelayInfo(getRawSrc());
      if (info.isRelay) {
        state.offsetSec = info.start;
        if (info.id !== state.relayId) {
          state.relayId = info.id;
          state.durationSec = 0;
          pollRelayDuration(info.id, 10);
        }
      }
      renderBar();
    });

    video.addEventListener("loadeddata", function () {
      if (!state.active) return;
      var info = parseRelayInfo(getRawSrc());
      if (info.isRelay && !(state.durationSec > 60)) {
        pollRelayDuration(info.id, 4);
      }
      try {
        if (localStorage.getItem("super_tv_auto_external_player") === "1" && state.autoExtUid !== state.episodeUid) {
          state.autoExtUid = state.episodeUid;
          launchExternalGpuPlayer(true);
        }
      } catch (_) {}
      updateHeaderInfo();
      renderBar();
    });

    video.addEventListener("playing", function () {
      if (!state.active) return;
      var info = parseRelayInfo(getRawSrc());
      if (info.isRelay && !(state.durationSec > 60)) {
        pollRelayDuration(info.id, 4);
      }
      try {
        if (localStorage.getItem("super_tv_auto_external_player") === "1" && state.autoExtUid !== state.episodeUid) {
          state.autoExtUid = state.episodeUid;
          launchExternalGpuPlayer(true);
        }
      } catch (_) {}
      updateHeaderInfo();
      renderBar();
      showControls();
    });

    video.addEventListener("pause", function () {
      if (!state.active) return;
      renderBar();
      showControls();
    });

    video.addEventListener("timeupdate", function () {
      if (!state.active || state.phase === "ADVANCING") return;
      var raw = getRawSrc();
      if (!raw) return;
      var info = parseRelayInfo(raw);
      if (info.isRelay && info.id === state.ignoredRelayId) return;
      var curRaw = Number(video.currentTime || 0);
      if (!video.paused && video.readyState >= 2) {
        if (state.lastRawVideoTime >= 0) {
          var dt = curRaw - state.lastRawVideoTime;
          if (dt > 0 && dt < 3) state.realElapsedSec += dt;
        }
        state.lastRawVideoTime = curRaw;
        if (state.phase === "LOADING" && (state.realElapsedSec >= 0.4 || curRaw >= 0.4)) {
          state.phase = "PLAYING";
        }
        /* Precarga silenciosa del siguiente capítulo cuando faltan <= 90s (cambio instantáneo) */
        if (state.phase === "PLAYING" && state.durationSec > 180 && state.preloadedUid !== state.episodeUid) {
          var remSec = state.durationSec - getCurrentSec();
          if (remSec > 5 && remSec <= 90) {
            state.preloadedUid = state.episodeUid;
            try {
              var br = getAppBridge();
              if (br && typeof br.preloadNext === "function") br.preloadNext();
            } catch (_) {}
          }
        }
      }
      /* Cero repintados DOM cuando el HUD está oculto durante reproducción fluida */
      if (overlay && overlay.classList.contains("is-hidden") && !video.paused && !state.dragging) return;
      renderBar();
    });

    video.addEventListener("ended", function () {
      if (!state.active) return;
      triggerNextEpisode(false);
    });

    /* Atajos de teclado cuando el Google Player VOD está activo */
    window.addEventListener("keydown", function (ev) {
      if (!state.active) return;
      var psView = document.getElementById("player-playsetting-view");
      if (psView && psView.classList.contains("is-active")) return;
      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      var k = String(ev.key || "");
      if (k === " " || k === "k" || k === "K") {
        ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
        togglePlay();
      } else if (k === "ArrowRight" || k === "l" || k === "L") {
        ev.preventDefault(); ev.stopPropagation();
        performSeek(getCurrentSec() + 10);
      } else if (k === "ArrowLeft" || k === "j" || k === "J") {
        ev.preventDefault(); ev.stopPropagation();
        performSeek(getCurrentSec() - 10);
      } else if (k === "m" || k === "M") {
        ev.preventDefault(); ev.stopPropagation();
        video.muted = !video.muted;
        renderBar();
      } else if (k === "f" || k === "F") {
        ev.preventDefault(); ev.stopPropagation();
        toggleFs();
      } else if (k === "n" || k === "N") {
        ev.preventDefault(); ev.stopPropagation();
        triggerNextEpisode(true);
      }
    }, true);

    state.tickTimer = setInterval(syncActiveState, 350);
  }

  window.XuperGooglePlayer = {
    resetEpisode: function () { window.__xuperUserPaused = false; return resetForNewEpisode.apply(this, arguments); },
    sync: syncActiveState,
    showToast: showToast,
    togglePlay: function () { if (typeof window.__gpTogglePlay === "function") window.__gpTogglePlay(); },
    isActive: function () { return state.active; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
