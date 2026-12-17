(function () {
  "use strict";
  var engines = typeof WeakMap === "function" ? new WeakMap() : null;
  function remember(video, engine) {
    if (engines) engines.set(video, engine);
    video.__xuperMediaEngine = engine;
    if (engine && engine.kind === "hls") {
      window.__xuperHls = engine.instance;
      window.__xuperMediaActiveVideo = video;
    } else if (window.__xuperMediaActiveVideo === video) {
      window.__xuperHls = null;
      window.__xuperMediaActiveVideo = null;
    }
  }
  function current(video) {
    return (engines && engines.get(video)) || video.__xuperMediaEngine || null;
  }
  function emitLevels(hls) {
    try {
      var levels = (hls && Array.isArray(hls.levels) ? hls.levels : []).map(function (lv, idx) {
        return {
          index: idx,
          width: Number(lv.width || 0),
          height: Number(lv.height || 0),
          bitrate: Number(lv.bitrate || 0),
          isVideo: Number(lv.height || 0) > 0 || Number(lv.width || 0) > 0
        };
      });
      window.dispatchEvent(new CustomEvent("xuper-hls-levels", {
        detail: { levels: levels, current: hls ? hls.currentLevel : -1 }
      }));
    } catch (_) {}
  }
  function pickHighestVideoLevel(hls) {
    if (!hls || !Array.isArray(hls.levels) || !hls.levels.length) return -1;
    var bestIdx1080 = -1, bestScore1080 = -1;
    var bestIdxAny = -1, bestScoreAny = -1;
    for (var i = 0; i < hls.levels.length; i++) {
      var lv = hls.levels[i];
      var h = Number(lv && lv.height || 0);
      var w = Number(lv && lv.width || 0);
      var br = Number(lv && lv.bitrate || 0);
      if (h === 0 && w === 0) continue;
      var score = (h * 1000000) + (w * 1000) + Math.round(br / 1000);
      if (h <= 1088 && score > bestScore1080) {
        bestScore1080 = score;
        bestIdx1080 = i;
      }
      if (score > bestScoreAny) {
        bestScoreAny = score;
        bestIdxAny = i;
      }
    }
    return bestIdx1080 >= 0 ? bestIdx1080 : bestIdxAny;
  }
  function isBlobUrl(url) {
    return /^blob:/i.test(String(url || ""));
  }
  function durationSeconds(value) {
    if (typeof value === "number") {
      return isFinite(value) && value > 0 ? (value > 100000 ? value / 1000 : value) : 0;
    }
    var raw = String(value == null ? "" : value).trim().toLowerCase().replace(/,/g, ".");
    if (!raw) return 0;
    if (/^\d+(?:\.\d+)?$/.test(raw)) return durationSeconds(Number(raw));
    var clock = /^(\d+):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?$/.exec(raw);
    if (clock) {
      var first = Number(clock[1]), middle = Number(clock[2]);
      var last = clock[3] == null ? 0 : Number(clock[3]);
      if (middle >= 60 || last >= 60) return 0;
      return clock[3] == null ? first * 60 + middle : first * 3600 + middle * 60 + last;
    }
    var total = 0, found = false;
    var unit = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?![a-z])/g;
    var match;
    while ((match = unit.exec(raw))) {
      var label = match[2];
      total += Number(match[1]) * (label.charAt(0) === "h" ? 3600 : label.charAt(0) === "m" ? 60 : 1);
      found = true;
    }
    return found && isFinite(total) ? total : 0;
  }
  function effectiveDuration(catalog, media, stream, fallback) {
    /* Priorizar SIEMPRE la duración real medida del stream (FFmpeg /dur/<id> o media no-relay)
       antes que video.duration (que en fMP4 fragmentado crece con el buffer) y antes que el catálogo. */
    var values = [stream, media, catalog, fallback];
    for (var i = 0; i < values.length; i++) {
      var seconds = durationSeconds(values[i]);
      if (seconds > 60 && seconds < 86400) return seconds;
    }
    return 0;
  }
  var shakaPolyfilled = false;
  function ensureShakaReady() {
    if (!window.shaka || !window.shaka.Player) return false;
    if (!shakaPolyfilled) {
      shakaPolyfilled = true;
      try { if (window.shaka.polyfill) window.shaka.polyfill.installAll(); } catch (_) {}
    }
    try { return !!window.shaka.Player.isBrowserSupported(); } catch (_) { return false; }
  }
  function destroyEngine(engine) {
    if (!engine || !engine.instance) return;
    engine.dead = true;
    var instance = engine.instance;
    if (engine.kind === "shaka") {
      try { instance.destroy(); } catch (e) {}
    } else if (engine.kind === "hls") {
      try { if (typeof instance.stopLoad === "function") instance.stopLoad(); } catch (e) {}
      try { if (typeof instance.detachMedia === "function") instance.detachMedia(); } catch (e) {}
      try { instance.destroy(); } catch (e) {}
    } else if (engine.kind === "mpegts") {
      try { instance.pause(); } catch (e) {}
      /* NativePlayer.destroy() unloads and detaches its media element itself. */
      try { instance.destroy(); } catch (e) {}
    }
  }
  function stop(video) {
    if (!video) return;
    video.__xuperHomeRequest = (video.__xuperHomeRequest || 0) + 1;
    video.__xtPendingUrl = "";
    var engine = current(video);
    remember(video, null);
    emitLevels(null);
    if (typeof video.__xuperMediaCleanup === "function") {
      try { video.__xuperMediaCleanup(); } catch (e) {}
      video.__xuperMediaCleanup = null;
    }
    destroyEngine(engine);
  }
  function play(video) {
    try {
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }
  function reportHomeError(options, message) {
    if (typeof options.onError === "function") {
      options.onError(message);
      return;
    }
    var status = document.getElementById("player-status");
    if (status) {
      status.textContent = message;
      status.style.display = "block";
    }
  }
  function resolveHomeMedia(video, url, options, requestId) {
    var prefix = "xuper-home://play/";
    var encoded = String(url || "").slice(prefix.length).replace(/\.m3u8(?:[?#].*)?$/i, "");
    var payload;
    try { payload = JSON.parse(decodeURIComponent(encoded)); }
    catch (_) {
      reportHomeError(options, "La fuente del catálogo no es válida.");
      return;
    }

    var serviceUrl = String(
      (window.xuperDesktopInfo && window.xuperDesktopInfo.serviceUrl) ||
      (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || ""
    ).replace(/\/+$/, "");
    if (!serviceUrl) {
      reportHomeError(options, "El servicio local de reproducción no está disponible.");
      return;
    }

    if (payload && payload.type === "addon" && payload.id) {
      var candidateBases = [];
      var pushBase = function (u) {
        var b = String(u || "").trim().replace(/^stremio:\/\//i, "https://").replace(/\/manifest\.json(?:[?#].*)?$/i, "").replace(/\/+$/, "");
        if (b && /^https?:\/\//i.test(b) && candidateBases.indexOf(b) === -1) candidateBases.push(b);
      };
      pushBase(payload.baseUrl);
      try {
        var savedPages = JSON.parse(localStorage.getItem("super_tv_xtream_servers") || "[]");
        if (Array.isArray(savedPages)) {
          for (var si = 0; si < savedPages.length; si++) {
            if (savedPages[si] && savedPages[si].type === "addon" && savedPages[si].url) {
              pushBase(savedPages[si].url);
            }
          }
        }
      } catch (_) {}

      var mType = String(payload.mediaType || "movie");
      var mId = String(payload.id || "");
      var sawTorrent = false;

      var tryXtreamFallback = function () {
        var xt = null;
        try {
          var p0 = JSON.parse(localStorage.getItem("super_tv_xtream_profile") || "null");
          if (p0 && p0.server && p0.username && p0.password) xt = p0;
        } catch (_) {}
        if (!xt) {
          try {
            var allS = JSON.parse(localStorage.getItem("super_tv_xtream_servers") || "[]");
            if (Array.isArray(allS)) {
              for (var xi = 0; xi < allS.length; xi++) {
                var sx = allS[xi];
                if (sx && (!sx.type || sx.type === "xtream") && sx.server && sx.username && sx.password) {
                  xt = { server: sx.server, username: sx.username, password: sx.password };
                  break;
                }
              }
            }
          } catch (_) {}
        }
        var rawTitle = String(payload.name || "").trim();
        var epMatch = /\s*-\s*T(\d+)E(\d+)\s*$/i.exec(rawTitle);
        var wantSeason = epMatch ? parseInt(epMatch[1], 10) : 1;
        var wantEp = epMatch ? parseInt(epMatch[2], 10) : 1;
        var baseTitle = rawTitle.replace(/\s*-\s*T\d+E\d+\s*$/i, "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
        if (!xt || !baseTitle) {
          reportHomeError(
            options,
            sawTorrent
              ? "Este plugin devolvió un enlace torrent (infoHash). Instala un plugin con streams HTTP/HLS/MP4 directos."
              : "Ningún plugin instalado devolvió un stream reproducible para este título."
          );
          return;
        }
        var isSer = mType === "series" || mType === "anime" || !!epMatch;
        var stEl = document.getElementById("player-status");
        if (stEl) { stEl.textContent = "Buscando stream en tu servidor Xtream…"; stEl.style.display = "block"; }
        var catReq = {
          server: xt.server,
          username: xt.username,
          password: xt.password,
          kind: isSer ? "series" : "vod",
          query: baseTitle,
          offset: 0,
          limit: 25
        };
        fetch(serviceUrl + "/xtreamCatalog?q=" + encodeURIComponent(JSON.stringify(catReq)))
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (video.__xuperHomeRequest !== requestId) return;
            var items = res && res.returnValue && Array.isArray(res.items) ? res.items : [];
            if (!items.length) throw new Error("Sin coincidencia");
            var norm = function (v) {
              return String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
            };
            var wantNorm = norm(baseTitle);
            var hit = items.find(function (it) { return norm(it && it.name) === wantNorm; }) ||
                      items.find(function (it) { return norm(it && it.name).indexOf(wantNorm) >= 0; }) ||
                      items[0];
            if (!hit || !hit.id) throw new Error("Sin coincidencia");
            if (!isSer) {
              return fetch(serviceUrl + "/xtreamPlay?q=" + encodeURIComponent(JSON.stringify({
                server: xt.server, username: xt.username, password: xt.password,
                kind: "vod", streamId: hit.id, ext: hit.ext || "mp4", name: hit.name || baseTitle, directSource: hit.directSource || ""
              }))).then(function (r2) { return r2.json(); });
            }
            return fetch(serviceUrl + "/xtreamSeriesInfo?q=" + encodeURIComponent(JSON.stringify({
              server: xt.server, username: xt.username, password: xt.password, seriesId: String(hit.id)
            }))).then(function (r2) { return r2.json(); }).then(function (sRes) {
              var seasons = sRes && sRes.returnValue && Array.isArray(sRes.seasons) ? sRes.seasons : [];
              var sPick = seasons.find(function (ss) { return parseInt(ss.season, 10) === wantSeason; }) || seasons[0];
              var eps = sPick && Array.isArray(sPick.episodes) ? sPick.episodes : [];
              var ePick = eps.find(function (ep) { return parseInt(ep.episodeNum, 10) === wantEp; }) || eps[wantEp - 1] || eps[0];
              if (!ePick || !ePick.id) throw new Error("Sin capítulos");
              return fetch(serviceUrl + "/xtreamPlay?q=" + encodeURIComponent(JSON.stringify({
                server: xt.server, username: xt.username, password: xt.password,
                kind: "series", streamId: String(ePick.id), ext: String(ePick.ext || "mp4").replace(/^\./, "") || "mp4", name: hit.name || baseTitle
              }))).then(function (r3) { return r3.json(); });
            });
          })
          .then(function (result) {
            if (!result || video.__xuperHomeRequest !== requestId) return;
            if (!result.returnValue || !(result.proxyPath || result.url)) throw new Error("No se pudo abrir");
            var sEl = document.getElementById("player-status");
            if (sEl) { sEl.textContent = ""; sEl.style.display = ""; }
            load(video, result.proxyPath || result.url, {
              isHls: !!result.isHls,
              isLive: false,
              mime: result.mime || "",
              onError: options.onError
            });
          })
          .catch(function () {
            if (video.__xuperHomeRequest !== requestId) return;
            reportHomeError(
              options,
              sawTorrent
                ? "Este plugin devolvió un enlace torrent (infoHash). Instala un plugin HTTP/HLS/MP4 o usa tu servidor Xtream."
                : "Ningún plugin ni tu servidor Xtream devolvió un stream para este título."
            );
          });
      };

      var tryBaseAt = function (idx) {
        if (video.__xuperHomeRequest !== requestId) return;
        if (idx >= candidateBases.length) {
          tryXtreamFallback();
          return;
        }
        var streamEndpoint = candidateBases[idx] + "/stream/" + encodeURIComponent(mType) + "/" + encodeURIComponent(mId) + ".json";
        fetch(serviceUrl + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify({ url: streamEndpoint })))
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (video.__xuperHomeRequest !== requestId) return;
            var streams = res && res.returnValue && res.data && Array.isArray(res.data.streams) ? res.data.streams : [];
            var picked = null;
            for (var k = 0; k < streams.length; k++) {
              var st = streams[k];
              if (!st) continue;
              if (st.infoHash && !st.url) sawTorrent = true;
              if (st.url && /^https?:\/\//i.test(String(st.url))) {
                picked = st;
                break;
              }
            }
            if (!picked) {
              tryBaseAt(idx + 1);
              return;
            }
            var reqHdrs = picked.behaviorHints && picked.behaviorHints.proxyHeaders && picked.behaviorHints.proxyHeaders.request || {};
            var playReq = {
              url: String(picked.url),
              userAgent: reqHdrs["User-Agent"] || reqHdrs["user-agent"] || "",
              referrer: reqHdrs["Referer"] || reqHdrs["referer"] || ""
            };
            fetch(serviceUrl + "/iptvOrgPlay?q=" + encodeURIComponent(JSON.stringify(playReq)))
              .then(function (r2) { return r2.json(); })
              .then(function (result) {
                if (video.__xuperHomeRequest !== requestId) return;
                if (!result || !result.returnValue || !(result.proxyPath || result.url)) {
                  tryBaseAt(idx + 1);
                  return;
                }
                var status = document.getElementById("player-status");
                if (status) { status.textContent = ""; status.style.display = ""; }
                load(video, result.proxyPath || result.url, {
                  isHls: !!result.isHls || /\.m3u8(?:$|[?#])/i.test(String(picked.url)),
                  isLive: mType === "tv" || mType === "channel",
                  mime: result.mime || "",
                  onError: options.onError
                });
              })
              .catch(function () { tryBaseAt(idx + 1); });
          })
          .catch(function () { tryBaseAt(idx + 1); });
      };
      tryBaseAt(0);
      return;
    }

    var method;
    var request;
    if (payload && payload.type === "iptv" && /^https?:\/\//i.test(String(payload.url || ""))) {
      method = "iptvOrgPlay";
      request = { url: payload.url, userAgent: payload.userAgent || "", referrer: payload.referrer || "" };
    } else if (payload && payload.type === "xtream") {
      var profile = null;
      try { profile = JSON.parse(localStorage.getItem("super_tv_xtream_profile") || "null"); } catch (_) {}
      if (!profile || !profile.server || !profile.username || !profile.password) {
        reportHomeError(options, "Configura de nuevo tu perfil Xtream para reproducir este contenido.");
        return;
      }
      method = "xtreamPlay";
      request = {
        server: profile.server,
        username: profile.username,
        password: profile.password,
        kind: payload.kind,
        streamId: payload.streamId,
        ext: payload.ext || "",
        name: payload.name || "",
        directSource: payload.directSource || ""
      };
    } else {
      reportHomeError(options, "No se reconoce la fuente de este contenido.");
      return;
    }

    fetch(serviceUrl + "/" + method + "?q=" + encodeURIComponent(JSON.stringify(request)))
      .then(function (response) {
        if (!response.ok) throw new Error("El servicio local respondió HTTP " + response.status + ".");
        return response.json();
      })
      .then(function (result) {
        if (video.__xuperHomeRequest !== requestId) return;
        if (!result || !result.returnValue || !(result.proxyPath || result.url)) {
          throw new Error((result && result.errorText) || "No se pudo resolver el contenido.");
        }
        var status = document.getElementById("player-status");
        if (status) {
          status.textContent = "";
          status.style.display = "";
        }
        load(video, result.proxyPath || result.url, {
          isHls: !!result.isHls,
          isLive: payload.type === "iptv" || payload.kind === "live",
          mime: result.mime || "",
          onError: options.onError
        });
      })
      .catch(function (error) {
        if (video.__xuperHomeRequest !== requestId) return;
        reportHomeError(options, error && error.message || String(error));
      });
  }
  function load(video, url, options) {
    options = options || {};
    if (!video || !url) return;
    /* Una URL blob:file:///... es el objeto MediaSource de un reproductor MSE.
       Si se vuelve a entregar como fuente, mpegts intenta descargarla como si
       fuera un stream y el reproductor anterior queda leyendo SourceBuffers
       desmontados (InvalidStateError en bucle). Nunca es una fuente válida. */
    if (isBlobUrl(url)) {
      video.__xtPendingUrl = "";
      return;
    }
    video.__xtPendingUrl = "";
    if (String(url).indexOf("xuper-home://play/") === 0) {
      stop(video);
      var requestId = video.__xuperHomeRequest;
      resolveHomeMedia(video, url, options, requestId);
      return;
    }
    video.__xuperHomeRequest = (video.__xuperHomeRequest || 0) + 1;
    stop(video);
    video.preload = "auto";
    video.__xtInternalReset = true;
    try {
      video.removeAttribute("src");
      while (video.firstChild) video.removeChild(video.firstChild);
    } finally {
      video.__xtInternalReset = false;
    }
    var isDash = /\.mpd(?:$|[?#])/i.test(url) || /dash\+xml/i.test(options.mime || "");
    var isHls = !!options.isHls || /\.m3u8(?:$|[?#])/i.test(url) || /mpegurl/i.test(options.mime || "");
    var isLive = !!options.isLive;
    /* Google Shaka Player como motor principal para VOD HLS (.m3u8) y DASH (.mpd) */
    if (!options._skipShaka && (isDash || (isHls && !isLive)) && ensureShakaReady()) {
      var shakaPlayer = new window.shaka.Player();
      var shakaEngine = { kind: "shaka", instance: shakaPlayer, dead: false };
      remember(video, shakaEngine);
      try {
        shakaPlayer.configure({
          streaming: {
            bufferingGoal: 25,
            rebufferingGoal: 2,
            bufferBehind: 20,
            retryParameters: {
              timeout: 15000,
              maxAttempts: 4,
              baseDelay: 400,
              backoffFactor: 1.5
            }
          }
        });
      } catch (_) {}
      var fallbackFromShaka = function (err) {
        if (shakaEngine.dead) return;
        if (current(video) !== shakaEngine) return;
        if (isHls && window.Hls && window.Hls.isSupported()) {
          load(video, url, Object.assign({}, options, { _skipShaka: true }));
          return;
        }
        if (typeof options.onError === "function") {
          options.onError("Error Shaka: " + String(err && (err.code || err.message) || "reproducción"));
        }
      };
      shakaPlayer.addEventListener("error", function (ev) {
        var detail = ev && ev.detail;
        if (detail && detail.severity === 2) fallbackFromShaka(detail);
      });
      video.classList.add("is-active");
      shakaPlayer.attach(video).then(function () {
        if (shakaEngine.dead) return;
        return shakaPlayer.load(url);
      }).then(function () {
        if (shakaEngine.dead) return;
        play(video);
      }).catch(function (err) {
        fallbackFromShaka(err);
      });
      return;
    }
    if (isHls && (!window.Hls || !window.Hls.isSupported())) {
      if (typeof options.onError === "function") {
        options.onError("No se pudo iniciar HLS.js en este equipo.");
      }
      return;
    }
    if (isHls && window.Hls && window.Hls.isSupported()) {
      var isLive = !!options.isLive;
      var hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: false,
        abrEwmaDefaultEstimate: isLive ? 2500000 : 6000000,
        startFragPrefetch: true,
        startLevel: -1,
        liveSyncDurationCount: isLive ? 3 : 4,
        liveMaxLatencyDurationCount: isLive ? 9 : 12,
        maxBufferLength: isLive ? 24 : 60,
        maxMaxBufferLength: isLive ? 48 : 120,
        backBufferLength: isLive ? 12 : 30,
        frontBufferFlushThreshold: isLive ? 24 : 90,
        maxBufferHole: 1.5,
        nudgeOffset: 0.15,
        nudgeMaxRetry: 12,
        highBufferWatchdogPeriod: 2,
        maxStarvationDelay: isLive ? 2.5 : 4,
        maxFragLookUpTolerance: 0.25,
        manifestLoadingTimeOut: isLive ? 8000 : 15000,
        manifestLoadingMaxRetry: isLive ? 2 : 6,
        manifestLoadingRetryDelay: 300,
        levelLoadingTimeOut: isLive ? 10000 : 15000,
        levelLoadingMaxRetry: isLive ? 3 : 6,
        levelLoadingRetryDelay: 300,
        fragLoadingTimeOut: isLive ? 12000 : 20000,
        fragLoadingMaxRetry: isLive ? 5 : 8,
        fragLoadingRetryDelay: 300
      });
      var netRetries = 0;
      var mediaRetries = 0;
      var triedTsFallback = false;
      remember(video, { kind: "hls", instance: hls });
      hls.on(window.Hls.Events.ERROR, function (event, data) {
        if (!data) return;
        /* Si una variante HLS alta devuelve HTTP 4xx/5xx (ej. 1080p2 con HTTP 500),
           bloquear ese nivel roto con autoLevelCapping para evitar lag y reintentos infinitos */
        if (
          isLive &&
          hls.levels && hls.levels.length > 1 &&
          (data.details === "levelLoadError" || data.details === "fragLoadError" || data.details === "levelParsingError" || data.details === "levelLoadTimeOut")
        ) {
          var badLvl = typeof data.level === "number" ? data.level : (data.frag && typeof data.frag.level === "number" ? data.frag.level : hls.loadLevel);
          if (typeof badLvl === "number" && badLvl > 0) {
            var safeCap = Math.max(0, badLvl - 1);
            try {
              if (hls.autoLevelCapping < 0 || hls.autoLevelCapping > safeCap) {
                hls.autoLevelCapping = safeCap;
                hls.nextLevel = safeCap;
              }
            } catch (_) {}
          }
        }
        // Auto-unstuck non-fatal bufferStalledError ONLY when there is a real forward PTS gap
        if (!data.fatal && data.details === "bufferStalledError" && !video.paused) {
          try {
            var cur = video.currentTime || 0;
            if (video.buffered && video.buffered.length) {
              for (var bi = 0; bi < video.buffered.length; bi++) {
                var bs = video.buffered.start(bi);
                if (bs > cur + 0.1 && bs - cur < 4.0) {
                  video.currentTime = bs + 0.05;
                  play(video);
                  return;
                }
              }
            }
          } catch (_) {}
          return;
        }
        if (!data.fatal) return;
        /* Si el panel Xtream no sirve .m3u8 en este canal, conmutar de inmediato al respaldo /stream.ts */
        if (
          !triedTsFallback &&
          /\/media\/[a-f0-9]{24}\/playlist\.m3u8(?:$|[?#])/i.test(url) &&
          (data.details === "manifestLoadError" || data.details === "manifestParsingError" || data.details === "manifestIncompatibleCodecsError")
        ) {
          triedTsFallback = true;
          var tsFallbackUrl = url.replace(/\/playlist\.m3u8(?:$|[?#])/i, "/stream.ts");
          load(video, tsFallbackUrl, {
            isHls: false,
            isLive: true,
            mime: "video/mp2t",
            onError: options.onError
          });
          return;
        }
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && netRetries < (isLive ? 4 : 8)) {
          netRetries++;
          try { hls.startLoad(); return; } catch (e) {}
        }
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 5) {
          mediaRetries++;
          try { hls.recoverMediaError(); return; } catch (e) {}
        }
        if (typeof options.onError === "function") {
          options.onError("Error HLS: " + (data.details || data.type || "fatal"));
        }
      });
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
        var videoLevels = (hls.levels || []).filter(function (lv) {
          return Number(lv && lv.height || 0) > 0 || Number(lv && lv.width || 0) > 0;
        });
        if (isLive && hls.levels && hls.levels.length > 1) {
          /* En TV en vivo, NO forzar la variante máxima (suele dar HTTP 500 o saturar en IPTV);
             elegir un nivel inicial fluido (~2-4.5 Mbps) y dejar que ABR escale con seguridad */
          var safeIdx = 0;
          for (var li = 0; li < hls.levels.length; li++) {
            var lv = hls.levels[li];
            var bw = Number(lv && lv.bitrate || 0);
            if (bw > 0 && bw <= 4800000) safeIdx = li;
          }
          try { hls.startLevel = safeIdx; } catch (_) {}
        } else {
          var best = pickHighestVideoLevel(hls);
          if (best >= 0) {
            if (videoLevels.length > 1) {
              try { hls.nextLevel = best; } catch (_) {}
            } else if (hls.levels && hls.levels.length > 1) {
              try { hls.loadLevel = best; } catch (_) {}
            }
          }
        }
        emitLevels(hls);
        play(video);
      });
      hls.on(window.Hls.Events.LEVEL_SWITCHED, function () {
        emitLevels(hls);
      });
      hls.attachMedia(video);
      hls.loadSource(url);
      video.classList.add("is-active");
      return;
    }
    var isTransportStream = /\.(?:ts|m2ts)(?:$|[?#])/i.test(url) || /\/liveTs\?/i.test(url) || /video\/mp2t/i.test(options.mime || "");
    if (isTransportStream && window.mpegts && window.mpegts.isSupported()) {
      var alreadyTranscoded = /\/liveTs\?/i.test(url);
      var fallbackToLiveTranscode = function () {
        if (alreadyTranscoded) return false;
        var svcBase = (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || "http://127.0.0.1:8915";
        var tcUrl = svcBase + "/liveTs?src=" + encodeURIComponent(url);
        load(video, tcUrl, { isHls: false, isLive: true, mime: "video/mp2t", onError: options.onError });
        return true;
      };
      var tsIsLive = !!options.isLive || /\/liveTs\?/i.test(url);
      var tsPlayer = window.mpegts.createPlayer({
        type: "mpegts",
        isLive: tsIsLive,
        url: url
      }, {
        enableWorker: true,
        enableStashBuffer: true,
        stashInitialSize: tsIsLive ? 262144 : 1024,
        lazyLoad: !tsIsLive,
        liveBufferLatencyChasing: false,
        liveBufferLatencyMaxLatency: 14,
        liveBufferLatencyMinRemain: 3
      });
      remember(video, { kind: "mpegts", instance: tsPlayer });
      tsPlayer.on(window.mpegts.Events.ERROR, function (type, detail, info) {
        var activeEngine = current(video);
        if (!activeEngine || activeEngine.instance !== tsPlayer) return;
        var errorMessage = [type, detail, info && info.msg].join(" ");
        /* En capítulos VOD (.ts), Early-EOF al final del archivo significa fin del episodio */
        var playedSec = Math.max(Number(video.currentTime || 0), Number(window.__xtLastValidVodTime || 0));
        if (!tsIsLive && /Early-?EOF|UnrecoverableEarlyEof/i.test(errorMessage) && playedSec > 30) {
          stop(video);
          try { video.dispatchEvent(new Event("ended")); } catch (_) {}
          return;
        }
        if (!alreadyTranscoded && (/MediaError|Decode|Codec|Format|InvalidStateError/i.test(errorMessage) || /SourceBuffer.*removed/i.test(errorMessage) || /Maximum call stack size exceeded/i.test(errorMessage))) {
          if (fallbackToLiveTranscode()) return;
        }
        /* Un error de mpegts deja el SourceBuffer en un estado que ya no se
           recupera; se destruye aquí para que no siga leyendo 'buffered'. */
        stop(video);
        if (typeof options.onError === "function") {
          options.onError("Error MPEG-TS: " + String(detail || type || "reproducción"));
        }
      });
      if (!alreadyTranscoded) {
        var onDecodeErr = function () {
          if (video.error && video.error.code === 3 && current(video) && current(video).instance === tsPlayer) {
            video.removeEventListener("error", onDecodeErr);
            fallbackToLiveTranscode();
          }
        };
        video.addEventListener("error", onDecodeErr);
        video.__xuperMediaCleanup = function () {
          video.removeEventListener("error", onDecodeErr);
        };
      }
      tsPlayer.attachMediaElement(video);
      tsPlayer.load();
      video.classList.add("is-active");
      var p = tsPlayer.play();
      if (p && p.catch) p.catch(function () {});
      return;
    }
    video.src = url;
    video.load();
    video.classList.add("is-active");
    play(video);
  }
  window.XuperDesktopMedia = {
    load: load,
    stop: stop,
    current: current,
    pickHighestVideoLevel: pickHighestVideoLevel,
    durationSeconds: durationSeconds,
    effectiveDuration: effectiveDuration
  };
})();
