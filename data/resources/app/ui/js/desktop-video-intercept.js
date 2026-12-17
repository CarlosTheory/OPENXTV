(function () {
  "use strict";
  /* Transparent HTMLMediaElement bridge so webOS 3.1.97 app.js works natively
     in Chromium/Electron using hls.js (.m3u8) and mpegts.js (.ts), stripping
     LG Starfish ';mediaOption=...' suffixes and disabling TV dropped-frame kills. */
  var origLoad = HTMLMediaElement.prototype.load;
  var origPlay = HTMLMediaElement.prototype.play;
  var origSetAttr = Element.prototype.setAttribute;
  var origRemoveAttr = Element.prototype.removeAttribute;
  var srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");

  try {
    var origQuality = HTMLVideoElement.prototype.getVideoPlaybackQuality;
    HTMLVideoElement.prototype.getVideoPlaybackQuality = function () {
      var q = origQuality ? origQuality.call(this) : { creationTime: performance.now(), totalVideoFrames: 0, droppedVideoFrames: 0 };
      return {
        creationTime: q.creationTime || performance.now(),
        totalVideoFrames: q.totalVideoFrames || 0,
        droppedVideoFrames: 0,
        corruptedVideoFrames: 0
      };
    };
    Object.defineProperty(HTMLVideoElement.prototype, "webkitDroppedFrameCount", {
      configurable: true,
      get: function () { return 0; }
    });
  } catch (_) {}

  function stripWebOsMediaOption(raw) {
    var s = String(raw == null ? "" : raw).trim();
    var idx = s.indexOf(";mediaOption=");
    return idx >= 0 ? s.slice(0, idx) : s;
  }
  function isHlsUrl(url) {
    var u = stripWebOsMediaOption(url);
    return /\.m3u8(?:$|[?#])/i.test(u) || /\/hls\//i.test(u);
  }
  function isTsUrl(url) {
    var u = stripWebOsMediaOption(url);
    return /\.(?:ts|m2ts)(?:$|[?#])/i.test(u);
  }
  function isBlobUrl(url) {
    return /^blob:/i.test(String(url || ""));
  }
  function extractSourceUrl(el) {
    var s = el.getAttribute("src") || "";
    if (s && isBlobUrl(s)) s = "";
    if (!s && el.querySelector) {
      var child = el.querySelector("source[src]");
      if (child) s = child.getAttribute("src") || "";
      if (s && isBlobUrl(s)) s = "";
    }
    return stripWebOsMediaOption(s);
  }
  function dispatchDesktopLoad(el, rawUrl) {
    var url = stripWebOsMediaOption(rawUrl);
    el.__xtPendingUrl = "";
    var hlsFlag = isHlsUrl(url);
    var titleEl = document.getElementById("vod-infobar-title") || document.querySelector(".live-info-name");
    var title = (titleEl && titleEl.textContent && titleEl.textContent.trim()) || "XuperTV 3.1.97";
    var liveBar = document.getElementById("player-infobar");
    var isLiveNow = !!(liveBar && liveBar.classList.contains("is-active")) || window.__xtExternalPlayerActive === "iptv";
    /* La barra de info puede estar oculta mientras se navega el panel de canales;
       el estado real de la app es la fuente fiable de que estamos en TV en vivo. */
    try {
      var appState = window.__xuper && window.__xuper.state;
      if (appState && appState.screen === "player" && appState.playerMode === "live") isLiveNow = true;
    } catch (_) {}
    window.__xuperDesktopPlayback = {
      url: url,
      title: title,
      isLive: isLiveNow,
      isHls: hlsFlag,
      updatedAt: Date.now()
    };
    var loadSeq = (el.__xtDesktopLoadSeq = (el.__xtDesktopLoadSeq || 0) + 1);
    if (el.__xtDesktopLoadTimer) {
      clearTimeout(el.__xtDesktopLoadTimer);
      el.__xtDesktopLoadTimer = null;
    }
    var startLoad = function () {
      el.__xtDesktopLoadTimer = null;
      if (el.__xtDesktopLoadSeq !== loadSeq) return;
      el.__xtInDesktopLoad = true;
      try {
        window.XuperDesktopMedia.load(el, url, {
          isHls: hlsFlag,
          isLive: isLiveNow,
          mime: hlsFlag ? "application/x-mpegurl" : "video/mp2t"
        });
      } finally {
        el.__xtInDesktopLoad = false;
      }
    };
    /* app.js pide abortar los streams del proxy en el mismo tick en que cambia
       de canal; esperar un instante deja que ese abort termine antes de que
       hls.js empiece a pedir el manifiesto del canal nuevo (si no, el abort
       puede matar la petición recién nacida y el canal queda "Conectando…"). */
    if (isLiveNow) {
      el.__xtDesktopLoadTimer = setTimeout(startLoad, 120);
    } else {
      startLoad();
    }
  }

  Element.prototype.setAttribute = function (name, val) {
    if ((this instanceof HTMLMediaElement || this instanceof HTMLSourceElement) && String(name).toLowerCase() === "src") {
      val = stripWebOsMediaOption(val);
      if (window.__xtFixVideoActive && val && /^http:\/\/127\.0\.0\.1:8795\/s\//i.test(val) && !/[?&]h264=1(?:&|$)/i.test(val)) {
        val += (val.indexOf("?") >= 0 ? "&" : "?") + "h264=1";
      }
    }
    return origSetAttr.call(this, name, val);
  };

  if (srcDesc && srcDesc.set) {
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      configurable: true,
      enumerable: true,
      get: function () {
        return this.__xtRawSrc || srcDesc.get.call(this);
      },
      set: function (val) {
        var raw = String(val == null ? "" : val).trim();
        if (isBlobUrl(raw) || this.__xtInternalReset) {
          if (isBlobUrl(raw)) this.__xtPendingUrl = "";
          return srcDesc.set.call(this, raw);
        }
        var str = stripWebOsMediaOption(raw);
        if (str && /:8795\/(?:[st]\/|fix\?)/.test(str)) {
          try {
            var uSan = new URL(str);
            var stVal = Number(uSan.searchParams.get("start") || 0);
            var totEl = document.getElementById("vod-time-total");
            var totM = String(totEl && totEl.textContent || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
            var totSec = totM ? (totM[3] != null ? (Number(totM[1]) * 3600 + Number(totM[2]) * 60 + Number(totM[3])) : (Number(totM[1]) * 60 + Number(totM[2]))) : 0;
            if (stVal > 21600) {
              uSan.searchParams.delete("start");
              str = uSan.toString();
            } else if (stVal > 0 && totSec > 180 && stVal >= totSec - 3) {
              uSan.searchParams.set("start", String(Math.max(0, Math.floor(totSec - 3))));
              str = uSan.toString();
            }
          } catch (_) {}
        }
        if (window.__xtFixVideoActive && str && /^http:\/\/127\.0\.0\.1:8795\/s\//i.test(str) && !/[?&]h264=1(?:&|$)/i.test(str)) {
          str += (str.indexOf("?") >= 0 ? "&" : "?") + "h264=1";
        }
        this.__xtRawSrc = str;
        if (!str) {
          cancelDesktopLoad(this);
          var sp = document.getElementById("screen-player");
          if (!sp || !sp.classList.contains("is-active")) window.__xtFixVideoActive = false;
          this.__xtPendingUrl = "";
          if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(this);
          return srcDesc.set.call(this, "");
        }
        if (isHlsUrl(str) || isTsUrl(str)) {
          this.__xtPendingUrl = str;
          return;
        }
        this.__xtPendingUrl = "";
        if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(this);
        var liveBar = document.getElementById("player-infobar");
        var isLivePlain = !!(liveBar && liveBar.classList.contains("is-active")) || window.__xtExternalPlayerActive === "iptv";
        try {
          var appStatePlain = window.__xuper && window.__xuper.state;
          if (appStatePlain && appStatePlain.screen === "player" && appStatePlain.playerMode === "live") isLivePlain = true;
        } catch (_) {}
        window.__xuperDesktopPlayback = {
          url: str,
          title: "XuperTV 3.1.97",
          isLive: isLivePlain,
          isHls: false,
          updatedAt: Date.now()
        };
        return srcDesc.set.call(this, str);
      }
    });
  }

  function cancelDesktopLoad(el) {
    if (!el) return;
    el.__xtDesktopLoadSeq = (el.__xtDesktopLoadSeq || 0) + 1;
    if (el.__xtDesktopLoadTimer) {
      clearTimeout(el.__xtDesktopLoadTimer);
      el.__xtDesktopLoadTimer = null;
    }
  }

  Element.prototype.removeAttribute = function (name) {
    if (!this.__xtInternalReset && this instanceof HTMLMediaElement && String(name).toLowerCase() === "src") {
      cancelDesktopLoad(this);
      this.__xtRawSrc = "";
      this.__xtPendingUrl = "";
      if (window.XuperDesktopMedia) window.XuperDesktopMedia.stop(this);
    }
    return origRemoveAttr.apply(this, arguments);
  };

  HTMLMediaElement.prototype.load = function () {
    if (this.__xtInDesktopLoad) return origLoad.apply(this, arguments);
    var url = this.__xtPendingUrl || extractSourceUrl(this);
    if (url && !isBlobUrl(url) && (isHlsUrl(url) || isTsUrl(url)) && window.XuperDesktopMedia) {
      dispatchDesktopLoad(this, url);
      return;
    }
    if (isBlobUrl(this.__xtPendingUrl)) this.__xtPendingUrl = "";
    return origLoad.apply(this, arguments);
  };

  HTMLMediaElement.prototype.play = function () {
    if (this.__xtPendingUrl && !isBlobUrl(this.__xtPendingUrl) && window.XuperDesktopMedia && !this.__xtInDesktopLoad) {
      dispatchDesktopLoad(this, this.__xtPendingUrl);
    }
    return origPlay.apply(this, arguments);
  };
})();
