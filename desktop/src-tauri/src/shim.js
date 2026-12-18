(function () {
  "use strict";
  var serviceUrl = window.__XUPER_SERVICE_URL__ || "http://127.0.0.1:8915";

  function invoke(cmd, args) {
    try {
      if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === "function") {
        return window.__TAURI_INTERNALS__.invoke(cmd, args || {});
      }
      if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function") {
        return window.__TAURI__.core.invoke(cmd, args || {});
      }
    } catch (err) {
      return Promise.reject(err);
    }
    return Promise.reject(new Error("Tauri IPC no disponible"));
  }

  var api = {
    platform: "windows",
    appVersion: "3.1.99",
    baseXuperVersion: "3.1.99",
    serviceUrl: serviceUrl,
    discoverDlnaDevices: function () { return invoke("dlna_discover"); },
    castToDlnaDevice: function (payload) { return invoke("dlna_cast", { payload: payload }); },
    stopDlnaCasting: function () { return invoke("dlna_stop"); },
    toggleFullscreen: function () { return invoke("window_toggle_fullscreen"); },
    getFullscreenState: function () { return invoke("window_is_fullscreen"); },
    getWindowInfo: function () { return invoke("window_get_info"); },
    setWindowSize: function (payload) { return invoke("window_set_size", { payload: payload }); },
    maximizeWindow: function () { return invoke("window_maximize"); },
    getVideoProfile: function () { return invoke("video_profile_get"); },
    setVideoProfile: function (payload) { return invoke("video_profile_set", { payload: payload }); },
    saveCustomM3uPlaylist: function (content) { return invoke("m3u_save", { content: String(content == null ? "" : content) }); },
    clearCustomM3uPlaylist: function () { return invoke("m3u_clear"); },
    getTvLanInfo: function () { return invoke("tv_lan_info"); },
    getExternalPlayerInfo: function () { return invoke("external_player_info"); },
    openInExternalPlayer: function (payload) { return invoke("external_player_open", { payload: payload }); },
    relaunchApp: function () { return invoke("relaunch_app"); }
  };

  try {
    Object.defineProperty(window, "xuperDesktopInfo", {
      value: Object.freeze(api),
      configurable: false,
      writable: false
    });
  } catch (_) {
    window.xuperDesktopInfo = Object.freeze(api);
  }

  // F11 / Ctrl+Enter: pantalla completa, igual que en el proceso principal de Electron.
  window.addEventListener("keydown", function (ev) {
    if (ev.key === "F11" || (ev.ctrlKey && ev.key === "Enter")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      invoke("window_toggle_fullscreen").catch(function () {});
    }
  }, true);

  // Bloquear aceleradores de navegador de WebView2 (recarga, imprimir, zoom, devtools).
  window.addEventListener("keydown", function (ev) {
    var k = String(ev.key || "").toLowerCase();
    var ctrl = ev.ctrlKey || ev.metaKey;
    if (ev.key === "F5" || (ctrl && (k === "r" || k === "p" || k === "f" || k === "s" || k === "u" || k === "+" || k === "-" || k === "0")) || (ctrl && ev.shiftKey && k === "i")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }, true);

  // Sin menú contextual del navegador.
  window.addEventListener("contextmenu", function (ev) {
    if (!ev.target || !/^(INPUT|TEXTAREA)$/i.test(ev.target.tagName || "")) {
      ev.preventDefault();
    }
  }, true);
})();
