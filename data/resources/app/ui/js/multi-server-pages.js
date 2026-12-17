(function () {
  "use strict";
  /* ==========================================================================
     MULTI-SERVER PAGES (Página 1, Página 2, Página 3...)
     Soporta 3 tipos de fuentes como páginas independientes sin pisar anteriores:
     - Xtream (URL + usuario + contraseña)
     - Lista M3U / M3U8 (URL remota)
     - Catálogo JSON (URL remota o archivo .json local)
     ========================================================================== */

  var STORAGE_LIST = "super_tv_xtream_servers";
  var STORAGE_ACTIVE = "super_tv_xtream_profile";
  var STORAGE_SOURCE = "super_tv_active_source";
  var STORAGE_M3U = "super_tv_custom_m3u";
  var STORAGE_M3U_MODE = "super_tv_custom_m3u_mode";
  var STORAGE_JSON_URL = "super_tv_custom_json_url";
  var STORAGE_JSON_DATA = "super_tv_custom_json_data";
  var STORAGE_JSON_TOKEN = "super_tv_custom_json_token";
  var STORAGE_ADDON_URL = "super_tv_custom_addon_url";
  var STORAGE_ACTIVE_ID = "super_tv_active_server_id";

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeServer(raw) {
    var s = String(raw || "").trim();
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) s = "http://" + s;
    s = s.replace(/\/+$/, "");
    s = s.replace(/\/(?:player_api\.php|get\.php)(?:\?.*)?$/i, "");
    return s.replace(/\/+$/, "");
  }

  function normalizeM3uInputUrl(raw) {
  var s = String(raw || "").trim();
  if (!s) return s;
  var freeTvMd = /^https?:\/\/(?:www\.)?(?:github\.com\/Free-TV\/IPTV\/blob|raw\.githubusercontent\.com\/Free-TV\/IPTV)\/[^/]+\/lists\/([a-z0-9_]+)\.md(?:[?#].*)?$/i.exec(s);
  if (freeTvMd) {
    return "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_" + freeTvMd[1].toLowerCase() + ".m3u8";
  }
  var ghBlob = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(s);
  if (ghBlob) {
    return "https://raw.githubusercontent.com/" + ghBlob[1] + "/" + ghBlob[2] + "/" + ghBlob[3] + "/" + ghBlob[4];
  }
  return s;
}

function serverKey(s) {
    if (!s) return "";
    var t = s.type || "xtream";
    if (t === "m3u") return "m3u|" + String(s.url || "").trim().toLowerCase();
    if (t === "json") return "json|" + String(s.url || s.id || s.name || "").trim().toLowerCase();
    if (t === "addon") return "addon|" + String(s.url || "").trim().toLowerCase();
    return "xtream|" + normalizeServer(s.server).toLowerCase() + "|" + String(s.username || "").trim().toLowerCase();
  }

  function readActiveProfile() {
    try {
      var p = JSON.parse(localStorage.getItem(STORAGE_ACTIVE) || "null");
      if (p && p.server && p.username && p.password) return p;
    } catch (_) {}
    return null;
  }

  function readServers() {
    var list = [];
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_LIST) || "[]");
      if (Array.isArray(raw)) {
        for (var i = 0; i < raw.length; i++) {
          var it = raw[i];
          if (!it) continue;
          var t = it.type || "xtream";
          if (t === "m3u" && it.url) {
            list.push({
              id: String(it.id || ("m3u_" + (i + 1))),
              type: "m3u",
              name: String(it.name || ("Lista M3U " + (i + 1))).trim(),
              url: String(it.url).trim()
            });
          } else if (t === "addon" && it.url) {
            list.push({
              id: String(it.id || ("addon_" + (i + 1))),
              type: "addon",
              name: String(it.name || ("Plugin " + (i + 1))).trim(),
              url: String(it.url).trim()
            });
          } else if (t === "json" && (it.url || it.jsonData)) {
            list.push({
              id: String(it.id || ("json_" + (i + 1))),
              type: "json",
              name: String(it.name || ("API / JSON " + (i + 1))).trim(),
              url: String(it.url || "").trim(),
              token: String(it.token || "").trim(),
              jsonData: String(it.jsonData || "")
            });
          } else if (it.server && it.username && it.password) {
            list.push({
              id: String(it.id || ("srv_" + (i + 1))),
              type: "xtream",
              name: String(it.name || ("Servidor " + (i + 1))).trim(),
              server: normalizeServer(it.server),
              username: String(it.username).trim(),
              password: String(it.password).trim()
            });
          }
        }
      }
    } catch (_) {}

    /* Migración automática: si hay un perfil Xtream activo que aún no está en la lista */
    var active = readActiveProfile();
    if (active) {
      var ak = serverKey({ type: "xtream", server: active.server, username: active.username });
      var exists = list.some(function (s) { return serverKey(s) === ak; });
      if (!exists) {
        list.push({
          id: "srv_" + Date.now(),
          type: "xtream",
          name: "Servidor " + (list.length + 1),
          server: normalizeServer(active.server),
          username: String(active.username).trim(),
          password: String(active.password).trim()
        });
        saveServers(list);
      }
    }
    return list;
  }

  function saveServers(list) {
    try {
      localStorage.setItem(STORAGE_LIST, JSON.stringify(list || []));
    } catch (_) {}
  }

  function getServiceUrl() {
    return String(
      (window.xuperDesktopInfo && window.xuperDesktopInfo.serviceUrl) ||
      (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) ||
      "http://127.0.0.1:8915"
    ).replace(/\/+$/, "");
  }

  function validateXtreamLogin(server, username, password) {
    var payload = {
      server: normalizeServer(server),
      username: String(username || "").trim(),
      password: String(password || "").trim()
    };
    return fetch(getServiceUrl() + "/xtreamLogin?q=" + encodeURIComponent(JSON.stringify(payload)))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.returnValue) {
          throw new Error((res && res.errorText) || "No se pudo validar el servidor Xtream.");
        }
        return res;
      });
  }

  function validateM3uUrl(url) {
    var payload = { saved: false, url: String(url || "").trim(), offset: 0, limit: 10 };
    return fetch(getServiceUrl() + "/iptvCustomChannels?q=" + encodeURIComponent(JSON.stringify(payload)))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.returnValue || !Array.isArray(res.channels) || !res.channels.length) {
          throw new Error((res && res.errorText) || "La lista M3U no devolvió canales válidos.");
        }
        return res;
      });
  }

  function extractApiArray(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (!parsed || typeof parsed !== "object") return null;
    var keys = ["items", "data", "results", "movies", "series", "channels", "catalog", "videos", "list"];
    for (var i = 0; i < keys.length; i++) {
      var val = parsed[keys[i]];
      if (Array.isArray(val) && val.length) return val;
      if (val && typeof val === "object" && Array.isArray(val.items) && val.items.length) return val.items;
    }
    return null;
  }

  function validateJsonSource(url, rawText, token) {
    var checkObj = function (parsed) {
      var arr = extractApiArray(parsed);
      if (!Array.isArray(arr) || !arr.length) {
        throw new Error("La API/JSON no devolvió una lista válida de títulos o canales.");
      }
      return parsed;
    };
    if (rawText && String(rawText).trim()) {
      return new Promise(function (resolve, reject) {
        try { resolve(checkObj(JSON.parse(rawText))); }
        catch (e) { reject(new Error("JSON inválido: " + (e && e.message || e))); }
      });
    }
    var payload = { url: String(url || "").trim(), token: String(token || "").trim() };
    return fetch(getServiceUrl() + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify(payload)))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.returnValue) {
          throw new Error((res && res.errorText) || "No se pudo consultar la API.");
        }
        return checkObj(res.data);
      });
  }

  function normalizeAddonManifestUrl(raw) {
    var u = String(raw || "").trim();
    if (!u) return "";
    if (/^stremio:\/\//i.test(u)) u = "https://" + u.slice(10);
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    u = u.replace(/\/configure(?:[?#].*)?$/i, "");
    if (!/\/manifest\.json(?:[?#].*)?$/i.test(u)) u = u.replace(/\/+$/, "") + "/manifest.json";
    return u;
  }

  function validateAddonUrl(rawUrl) {
    var mUrl = normalizeAddonManifestUrl(rawUrl);
    if (!/^https?:\/\//i.test(mUrl)) {
      return Promise.reject(new Error("Ingresa una URL de manifest.json válida (https://... o stremio://...)."));
    }
    return fetch(getServiceUrl() + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify({ url: mUrl })))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.returnValue || !res.data || typeof res.data !== "object") {
          throw new Error((res && res.errorText) || "No se pudo leer el manifest.json del plugin.");
        }
        var m = res.data;
        if (!m.id || !m.name) {
          throw new Error("El archivo no parece un manifest.json válido de Addon/Plugin (faltan id y name).");
        }
        var needsCfg = !!(m.behaviorHints && m.behaviorHints.configurationRequired) && (!Array.isArray(m.catalogs) || !m.catalogs.length);
        if (needsCfg) {
          var cfgUrl = mUrl.replace(/\/manifest\.json(?:[?#].*)?$/i, "/configure");
          throw new Error("Este plugin requiere configuración previa. Abre " + cfgUrl + ", genera tu URL personal de manifest.json y pégala aquí.");
        }
        return { manifestUrl: mUrl, manifest: m };
      });
  }

  function isEntryActive(srv) {
    var activeId = "";
    var activeSrc = "";
    try {
      activeId = localStorage.getItem(STORAGE_ACTIVE_ID) || "";
      activeSrc = localStorage.getItem(STORAGE_SOURCE) || "";
    } catch (_) {}
    if (activeId && srv.id === activeId) return true;
    var t = srv.type || "xtream";
    if (t === "m3u") {
      var m3uUrl = "";
      try { m3uUrl = localStorage.getItem(STORAGE_M3U) || ""; } catch (_) {}
      return activeSrc === "m3u" && m3uUrl.trim().toLowerCase() === String(srv.url || "").trim().toLowerCase();
    }
    if (t === "json") {
      var jUrl = "";
      try { jUrl = localStorage.getItem(STORAGE_JSON_URL) || ""; } catch (_) {}
      return activeSrc === "json" && (srv.id === activeId || (srv.url && jUrl === srv.url));
    }
    if (t === "addon") {
      var aUrl = "";
      try { aUrl = localStorage.getItem(STORAGE_ADDON_URL) || ""; } catch (_) {}
      return activeSrc === "addon" && aUrl.trim().toLowerCase() === String(srv.url || "").trim().toLowerCase();
    }
    var active = readActiveProfile();
    return activeSrc !== "m3u" && activeSrc !== "json" && activeSrc !== "addon" && active && serverKey(srv) === serverKey({ type: "xtream", server: active.server, username: active.username });
  }

  function activateServer(srv) {
    if (!srv) return;
    var t = srv.type || "xtream";
    try {
      localStorage.setItem(STORAGE_ACTIVE_ID, srv.id || "");
      if (t === "m3u") {
        localStorage.setItem(STORAGE_SOURCE, "m3u");
        localStorage.setItem(STORAGE_M3U, srv.url || "");
        localStorage.setItem(STORAGE_M3U_MODE, "url");
      } else if (t === "json") {
        localStorage.setItem(STORAGE_SOURCE, "json");
        localStorage.setItem(STORAGE_JSON_URL, srv.url || "");
        localStorage.setItem(STORAGE_JSON_TOKEN, srv.token || "");
        localStorage.setItem(STORAGE_JSON_DATA, srv.jsonData || "");
      } else if (t === "addon") {
        localStorage.setItem(STORAGE_SOURCE, "addon");
        localStorage.setItem(STORAGE_ADDON_URL, srv.url || "");
      } else {
        localStorage.setItem(STORAGE_ACTIVE, JSON.stringify({
          server: normalizeServer(srv.server),
          username: srv.username,
          password: srv.password
        }));
        localStorage.setItem(STORAGE_SOURCE, "xtream");
      }
    } catch (_) {}
    window.location.reload();
  }

  function typeTag(t) {
    if (t === "m3u") return "M3U";
    if (t === "json") return "API/JSON";
    return "Xtream";
  }

  function removeServerById(id, wasActive, bar) {
    var nextList = readServers().filter(function (x) { return x.id !== id; });
    saveServers(nextList);
    if (wasActive) {
      if (nextList.length > 0) {
        activateServer(nextList[0]);
      } else {
        try {
          localStorage.removeItem(STORAGE_ACTIVE);
          localStorage.removeItem(STORAGE_ACTIVE_ID);
          localStorage.removeItem(STORAGE_SOURCE);
          localStorage.removeItem(STORAGE_M3U);
          localStorage.removeItem(STORAGE_M3U_MODE);
          localStorage.removeItem(STORAGE_JSON_URL);
          localStorage.removeItem(STORAGE_JSON_TOKEN);
          localStorage.removeItem(STORAGE_JSON_DATA);
        } catch (_) {}
        window.location.reload();
      }
      return;
    }
    if (bar) renderBar(bar);
  }

  function renderBar(bar) {
    var servers = readServers();
    bar.innerHTML = "";

    var label = document.createElement("span");
    label.className = "stv-sp-label";
    label.textContent = "Servidores:";
    bar.appendChild(label);

    var rail = document.createElement("div");
    rail.className = "stv-sp-rail";

    if (!servers.length) {
      var baseChip = document.createElement("span");
      baseChip.className = "stv-sp-empty";
      baseChip.textContent = "Sin servidores agregados (solo catálogo base)";
      rail.appendChild(baseChip);
    } else {
      for (var i = 0; i < servers.length; i++) {
        (function (srv, idx) {
          var isAct = isEntryActive(srv);
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "stv-sp-pill" + (isAct ? " is-active" : "");
          btn.title = typeTag(srv.type) + " · " + (srv.server || srv.url || "Archivo local");
          var txtSpan = document.createElement("span");
          txtSpan.textContent = "Página " + (idx + 1) + " · " + srv.name;
          btn.appendChild(txtSpan);
          var delX = document.createElement("span");
          delX.className = "stv-sp-pill-x";
          delX.textContent = "✕";
          delX.title = "Quitar este servidor";
          delX.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            removeServerById(srv.id, isAct, bar);
          });
          btn.appendChild(delX);
          btn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            if (isAct) return;
            activateServer(srv);
          });
          rail.appendChild(btn);
        })(servers[i], i);
      }
    }

    bar.appendChild(rail);

    var actions = document.createElement("div");
    actions.className = "stv-sp-actions";

    var addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "stv-sp-action stv-sp-add";
    addBtn.textContent = "+ Agregar servidor";
    addBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      openModal("add", bar);
    });
    actions.appendChild(addBtn);

    if (servers.length > 0) {
      var rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "stv-sp-action stv-sp-rm";
      rmBtn.textContent = "🗑 Quitar servidor";
      rmBtn.title = "Elegir y quitar servidores guardados";
      rmBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openModal("manage", bar);
      });
      actions.appendChild(rmBtn);
    }

    bar.appendChild(actions);
  }

  function closeModal() {
    var old = document.getElementById("stv-sp-modal");
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }

  function openModal(mode, bar) {
    closeModal();
    var overlay = document.createElement("div");
    overlay.id = "stv-sp-modal";
    overlay.className = "stv-sp-modal-bg";
    overlay.addEventListener("click", function (ev) {
      if (ev.target === overlay) closeModal();
    });

    var box = document.createElement("div");
    box.className = "stv-sp-modal-box";
    overlay.appendChild(box);

    if (mode === "tv") {
      box.innerHTML =
        '<div class="stv-sp-modal-head">' +
          '<div>' +
            '<div class="stv-sp-modal-title">📺 Ver Super TV en tu Smart TV</div>' +
            '<div class="stv-sp-modal-sub">Usa la app completa desde el navegador de tu televisor con las flechas y OK del control remoto.</div>' +
          '</div>' +
          '<button type="button" class="stv-sp-close" id="stv-sp-close">✕</button>' +
        '</div>' +
        '<div class="stv-sp-form">' +
          '<div class="stv-sp-msg" id="stv-tv-status">Iniciando servidor local para tu TV…</div>' +
          '<div class="stv-sp-field"><span>Escribe esta dirección en el navegador de tu Smart TV:</span>' +
            '<input type="text" id="stv-tv-url" readonly value="Cargando…" style="font-size:18px;font-weight:800;text-align:center;letter-spacing:0.4px;" />' +
          '</div>' +
          '<div class="stv-sp-modal-sub" style="line-height:1.5;">1. Conecta tu Smart TV y tu PC al <b>mismo Wi-Fi</b>.<br>2. Abre el navegador web de tu TV (LG, Samsung, Android TV, etc.) y entra a esa dirección.<br>3. Navega con las <b>flechas (↑ ↓ ← →)</b>, <b>OK</b> y <b>Volver</b> de tu control remoto.</div>' +
          '<div class="stv-sp-modal-foot">' +
            '<button type="button" class="stv-sp-btn-sec" id="stv-tv-copy">Copiar enlace</button>' +
            '<button type="button" class="stv-sp-btn-pri" id="stv-tv-done">Listo</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(overlay);
      document.getElementById("stv-sp-close").addEventListener("click", closeModal);
      document.getElementById("stv-tv-done").addEventListener("click", closeModal);
      var urlInput = document.getElementById("stv-tv-url");
      var stEl = document.getElementById("stv-tv-status");
      var copyBtn = document.getElementById("stv-tv-copy");
      copyBtn.addEventListener("click", function () {
        try { navigator.clipboard.writeText(urlInput.value); stEl.textContent = "✅ Enlace copiado al portapapeles."; } catch (_) {}
      });
      var infoFn = window.xuperDesktopInfo && window.xuperDesktopInfo.getTvLanInfo;
      if (typeof infoFn === "function") {
        infoFn().then(function (info) {
          urlInput.value = (info && info.url) || "http://127.0.0.1:8920";
          stEl.textContent = "✅ Servidor activo en tu red Wi-Fi (puerto " + (info && info.port || 8920) + ").";
        }).catch(function (err) {
          stEl.className = "stv-sp-msg is-err";
          stEl.textContent = "No se pudo iniciar el servidor para TV: " + (err && err.message || err);
        });
      } else {
        stEl.className = "stv-sp-msg is-err";
        stEl.textContent = "Disponible solo desde la app de Windows.";
      }
      return;
    }

    if (mode === "add") {
      var nextNum = readServers().length + 1;
      var currentTab = "xtream";
      var loadedJsonFileText = "";

      box.innerHTML =
        '<div class="stv-sp-modal-head">' +
          '<div>' +
            '<div class="stv-sp-modal-title">Agregar fuente o plugin (Página ' + nextNum + ')</div>' +
            '<div class="stv-sp-modal-sub">Agrega un servidor Xtream, lista M3U, API/JSON o un Plugin/Addon compatible (manifest.json).</div>' +
          '</div>' +
          '<button type="button" class="stv-sp-close" id="stv-sp-close">✕</button>' +
        '</div>' +
        '<div class="stv-sp-tabs" id="stv-sp-tabs">' +
          '<button type="button" class="stv-sp-tab is-active" data-tab="xtream">Xtream</button>' +
          '<button type="button" class="stv-sp-tab" data-tab="m3u">Lista M3U</button>' +
          '<button type="button" class="stv-sp-tab" data-tab="json">API / JSON</button>' +
          '<button type="button" class="stv-sp-tab" data-tab="addon">🧩 Plugin / Addon</button>' +
        '</div>' +
        '<div class="stv-sp-form">' +
          '<label class="stv-sp-field"><span>Nombre de la página (opcional)</span><input type="text" id="stv-sp-name" placeholder="Servidor ' + nextNum + ' (o nombre del plugin)" autocomplete="off" /></label>' +
          '<div id="stv-sp-pane-xtream">' +
            '<label class="stv-sp-field"><span>URL del servidor Xtream</span><input type="url" id="stv-sp-url" placeholder="http://servidor:puerto" autocomplete="off" spellcheck="false" /></label>' +
            '<label class="stv-sp-field" style="margin-top:10px;"><span>Usuario</span><input type="text" id="stv-sp-user" placeholder="Tu usuario" autocomplete="off" spellcheck="false" /></label>' +
            '<label class="stv-sp-field" style="margin-top:10px;"><span>Contraseña</span><input type="password" id="stv-sp-pass" placeholder="Tu contraseña" autocomplete="off" /></label>' +
          '</div>' +
          '<div id="stv-sp-pane-m3u" style="display:none;">' +
            '<label class="stv-sp-field"><span>URL de lista M3U / M3U8 (lista completa, no la p?gina .md ni un enlace de un solo canal)</span><input type="url" id="stv-sp-m3u-url" placeholder="https://ejemplo.com/lista.m3u" autocomplete="off" spellcheck="false" /></label>' +
          '<div class="stv-sp-modal-sub" style="line-height:1.5;margin-top:2px;">Free-TV: pega el enlace de su playlist, p. ej. <b>https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_venezuela.m3u8</b>. Si pegas la p?gina de GitHub (lists/venezuela.md) se convierte autom?ticamente.</div>' +
          '</div>' +
          '<div id="stv-sp-pane-json" style="display:none;">' +
            '<label class="stv-sp-field"><span>Link de API REST o archivo JSON</span><input type="url" id="stv-sp-json-url" placeholder="https://mi-api.com/v1/catalogo" autocomplete="off" spellcheck="false" /></label>' +
            '<label class="stv-sp-field" style="margin-top:10px;"><span>API Key / Bearer Token (opcional)</span><input type="text" id="stv-sp-json-token" placeholder="Opcional si tu API pide autenticación" autocomplete="off" spellcheck="false" /></label>' +
            '<div class="stv-sp-file-row">' +
              '<span>O carga un archivo .json desde tu PC:</span>' +
              '<input type="file" id="stv-sp-json-file" accept=".json,application/json" />' +
            '</div>' +
          '</div>' +
          '<div id="stv-sp-pane-addon" style="display:none;">' +
            '<label class="stv-sp-field"><span>URL del Plugin / Addon (manifest.json)</span><input type="url" id="stv-sp-addon-url" placeholder="https://ejemplo.com/manifest.json o stremio://..." autocomplete="off" spellcheck="false" /></label>' +
            '<div style="margin-top:12px;font-size:12px;font-weight:700;color:#cbd5e1;letter-spacing:.3px;">PLUGINS OFICIALES DE CATÁLOGO (1 CLIC)</div>' +
            '<div id="stv-sp-addon-presets" style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-top:6px;">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);">' +
                '<div><div style="font-size:13px;font-weight:700;color:#fff;">🎬 Cinemeta (Oficial)</div><div style="font-size:11px;color:#94a3b8;">Catálogo de películas y series populares + episodios</div></div>' +
                '<button type="button" class="stv-sp-btn-sec stv-addon-quick" data-addon-url="https://v3-cinemeta.strem.io/manifest.json" data-addon-name="🧩 Cinemeta" style="padding:5px 10px;font-size:12px;white-space:nowrap;">Instalar</button>' +
              '</div>' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);">' +
                '<div><div style="font-size:13px;font-weight:700;color:#fff;">🎌 Anime Kitsu</div><div style="font-size:11px;color:#94a3b8;">Catálogo de Anime en tendencia + temporadas y capítulos</div></div>' +
                '<button type="button" class="stv-sp-btn-sec stv-addon-quick" data-addon-url="https://anime-kitsu.strem.fun/manifest.json" data-addon-name="🧩 Anime Kitsu" style="padding:5px 10px;font-size:12px;white-space:nowrap;">Instalar</button>' +
              '</div>' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);">' +
                '<div><div style="font-size:13px;font-weight:700;color:#fff;">🍿 WATCHO</div><div style="font-size:11px;color:#94a3b8;">Catálogos de películas, series y anime (Netflix, HBO, etc.)</div></div>' +
                '<button type="button" class="stv-sp-btn-sec stv-addon-quick" data-addon-url="https://watcho3.rafaelzioneverest.workers.dev/manifest.json" data-addon-name="🧩 WATCHO" style="padding:5px 10px;font-size:12px;white-space:nowrap;">Instalar</button>' +
              '</div>' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);">' +
                '<div><div style="font-size:13px;font-weight:700;color:#fff;">📺 Nauta Live TV (538 canales HLS)</div><div style="font-size:11px;color:#94a3b8;">Requiere generar tu URL personal gratis en su web y pegarla arriba</div></div>' +
                '<button type="button" class="stv-sp-btn-sec stv-addon-config" data-config-url="https://nautatv.kozow.com/configure" style="padding:5px 10px;font-size:12px;white-space:nowrap;">Configurar</button>' +
              '</div>' +
            '</div>' +
            '<div id="stv-sp-addon-installed" style="margin-top:10px;"></div>' +
            '<div class="stv-sp-file-row" style="margin-top:8px;opacity:.85;font-size:11.5px;">' +
              'Para reproducir títulos de catálogos de plugins, agrega también un plugin de streams HTTP/HLS/MP4 mediante su URL de manifest.json.' +
            '</div>' +
          '</div>' +
          '<div class="stv-sp-msg" id="stv-sp-msg"></div>' +
          '<div class="stv-sp-modal-foot">' +
            '<button type="button" class="stv-sp-btn-sec" id="stv-sp-cancel">Cancelar</button>' +
            '<button type="button" class="stv-sp-btn-pri" id="stv-sp-save">Validar y agregar Página ' + nextNum + '</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(overlay);
      document.getElementById("stv-sp-close").addEventListener("click", closeModal);
      document.getElementById("stv-sp-cancel").addEventListener("click", closeModal);

      var msgEl = document.getElementById("stv-sp-msg");
      var tabsEl = document.getElementById("stv-sp-tabs");
      tabsEl.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("[data-tab]") : null;
        if (!btn) return;
        currentTab = btn.getAttribute("data-tab");
        var all = tabsEl.querySelectorAll("[data-tab]");
        for (var i = 0; i < all.length; i++) {
          all[i].classList.toggle("is-active", all[i] === btn);
        }
        document.getElementById("stv-sp-pane-xtream").style.display = currentTab === "xtream" ? "" : "none";
        document.getElementById("stv-sp-pane-m3u").style.display = currentTab === "m3u" ? "" : "none";
        document.getElementById("stv-sp-pane-json").style.display = currentTab === "json" ? "" : "none";
        document.getElementById("stv-sp-pane-addon").style.display = currentTab === "addon" ? "" : "none";
        msgEl.className = "stv-sp-msg";
        msgEl.textContent = "";
      });

      var fileInput = document.getElementById("stv-sp-json-file");
      fileInput.addEventListener("change", function () {
        loadedJsonFileText = "";
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          loadedJsonFileText = String(reader.result || "");
          msgEl.className = "stv-sp-msg";
          msgEl.textContent = "Archivo cargado: " + f.name;
        };
        reader.readAsText(f, "utf-8");
      });

      /* Lista de plugins instalados y botones de instalación en 1 clic */
      var installedBox = document.getElementById("stv-sp-addon-installed");
      var renderInstalledAddons = function () {
        if (!installedBox) return;
        var addons = readServers().filter(function (s) { return s && s.type === "addon"; });
        if (!addons.length) {
          installedBox.innerHTML = "";
          return;
        }
        var html = '<div style="font-size:12px;font-weight:700;color:#cbd5e1;margin-bottom:5px;">PLUGINS INSTALADOS (' + addons.length + ')</div>';
        for (var ai = 0; ai < addons.length; ai++) {
          var ad = addons[ai];
          html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:8px;background:rgba(229,9,20,.08);border:1px solid rgba(229,9,20,.25);margin-bottom:5px;">' +
            '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#f8fafc;">' + escapeHtml(ad.name || "Plugin") + '</div>' +
            '<button type="button" class="stv-sp-btn-sec stv-addon-del" data-addon-id="' + escapeHtml(ad.id) + '" style="padding:3px 8px;font-size:11px;">Quitar</button>' +
          '</div>';
        }
        installedBox.innerHTML = html;
      };
      renderInstalledAddons();

      if (installedBox) {
        installedBox.addEventListener("click", function (ev) {
          var delBtn = ev.target && ev.target.closest ? ev.target.closest(".stv-addon-del") : null;
          if (!delBtn) return;
          var delId = delBtn.getAttribute("data-addon-id");
          var nextList = readServers().filter(function (s) { return s.id !== delId; });
          saveServers(nextList);
          renderInstalledAddons();
          renderBar();
        });
      }

      var presetsBox = document.getElementById("stv-sp-addon-presets");
      if (presetsBox) {
        presetsBox.addEventListener("click", function (ev) {
          var cfgBtn = ev.target && ev.target.closest ? ev.target.closest(".stv-addon-config") : null;
          if (cfgBtn) {
            var cfgUrl = cfgBtn.getAttribute("data-config-url") || "";
            if (cfgUrl) {
              try { window.open(cfgUrl, "_blank", "noopener"); } catch (_) {}
              msgEl.className = "stv-sp-msg";
              msgEl.textContent = "Se abrió " + cfgUrl + ". Copia tu enlace personal de manifest.json y pégalo arriba.";
            }
            return;
          }
          var qBtn = ev.target && ev.target.closest ? ev.target.closest(".stv-addon-quick") : null;
          if (!qBtn) return;
          var qUrl = qBtn.getAttribute("data-addon-url") || "";
          var qName = qBtn.getAttribute("data-addon-name") || "";
          var urlInp = document.getElementById("stv-sp-addon-url");
          var nameInp = document.getElementById("stv-sp-name");
          if (urlInp) urlInp.value = qUrl;
          if (nameInp && !nameInp.value.trim()) nameInp.value = qName;
          var sb = document.getElementById("stv-sp-save");
          if (sb) sb.click();
        });
      }

      var saveBtn = document.getElementById("stv-sp-save");
      saveBtn.addEventListener("click", function () {
        var rawName = String(document.getElementById("stv-sp-name").value || "").trim();
        var finishSave = function (newEntry) {
          var list = readServers();
          var nk = serverKey(newEntry);
          var idx = -1;
          for (var i = 0; i < list.length; i++) {
            if (serverKey(list[i]) === nk) { idx = i; break; }
          }
          if (idx >= 0) list[idx] = newEntry;
          else list.push(newEntry);
          saveServers(list);
          closeModal();
          activateServer(newEntry);
        };

        if (currentTab === "xtream") {
          var url = normalizeServer(document.getElementById("stv-sp-url").value);
          var user = String(document.getElementById("stv-sp-user").value || "").trim();
          var pass = String(document.getElementById("stv-sp-pass").value || "").trim();
          if (!url || !user || !pass) {
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = "Completa URL del servidor, usuario y contraseña.";
            return;
          }
          saveBtn.disabled = true;
          saveBtn.textContent = "Validando…";
          msgEl.className = "stv-sp-msg";
          msgEl.textContent = "Conectando con el servidor Xtream…";
          validateXtreamLogin(url, user, pass).then(function () {
            finishSave({
              id: "srv_" + Date.now(),
              type: "xtream",
              name: rawName || ("Servidor " + nextNum),
              server: url,
              username: user,
              password: pass
            });
          }).catch(function (err) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Validar y agregar Página " + nextNum;
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = (err && err.message) || "No se pudo conectar con ese servidor.";
          });
          return;
        }

        if (currentTab === "m3u") {
          var m3uUrl = normalizeM3uInputUrl(String(document.getElementById("stv-sp-m3u-url").value || "").trim());
          var m3uInputEl = document.getElementById("stv-sp-m3u-url");
          if (m3uInputEl && m3uUrl) m3uInputEl.value = m3uUrl;
          if (!/^https?:\/\//i.test(m3uUrl)) {
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = "Ingresa una URL M3U/M3U8 válida (http:// o https://).";
            return;
          }
          saveBtn.disabled = true;
          saveBtn.textContent = "Validando M3U…";
          msgEl.className = "stv-sp-msg";
          msgEl.textContent = "Descargando lista M3U…";
          validateM3uUrl(m3uUrl).then(function () {
            finishSave({
              id: "m3u_" + Date.now(),
              type: "m3u",
              name: rawName || ("Lista M3U " + nextNum),
              url: m3uUrl
            });
          }).catch(function (err) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Validar y agregar Página " + nextNum;
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = (err && err.message) || "No se pudo cargar esa lista M3U.";
          });
          return;
        }

        if (currentTab === "addon") {
          var addonUrl = String(document.getElementById("stv-sp-addon-url").value || "").trim();
          if (!addonUrl) {
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = "Ingresa la URL del manifest.json del plugin/addon.";
            return;
          }
          saveBtn.disabled = true;
          saveBtn.textContent = "Validando plugin…";
          msgEl.className = "stv-sp-msg";
          msgEl.textContent = "Leyendo manifest.json del plugin…";
          validateAddonUrl(addonUrl).then(function (info) {
            var mName = info && info.manifest && info.manifest.name ? String(info.manifest.name) : ("Plugin " + nextNum);
            finishSave({
              id: "addon_" + Date.now(),
              type: "addon",
              name: rawName || ("🧩 " + mName),
              url: info.manifestUrl
            });
          }).catch(function (err) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Validar y agregar Página " + nextNum;
            msgEl.className = "stv-sp-msg is-err";
            msgEl.textContent = (err && err.message) || "No se pudo validar ese plugin.";
          });
          return;
        }

        /* Tab API / JSON */
        var jsonUrl = String(document.getElementById("stv-sp-json-url").value || "").trim();
        var jsonToken = String(document.getElementById("stv-sp-json-token").value || "").trim();
        if (!jsonUrl && !loadedJsonFileText) {
          msgEl.className = "stv-sp-msg is-err";
          msgEl.textContent = "Ingresa un link de API/JSON o selecciona un archivo .json desde tu PC.";
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = "Validando API…";
        msgEl.className = "stv-sp-msg";
        msgEl.textContent = "Consultando API / JSON…";
        validateJsonSource(jsonUrl, loadedJsonFileText, jsonToken).then(function () {
          finishSave({
            id: "json_" + Date.now(),
            type: "json",
            name: rawName || ("API / JSON " + nextNum),
            url: jsonUrl,
            token: jsonToken,
            jsonData: loadedJsonFileText ? loadedJsonFileText.slice(0, 2500000) : ""
          });
        }).catch(function (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = "Validar y agregar Página " + nextNum;
          msgEl.className = "stv-sp-msg is-err";
          msgEl.textContent = (err && err.message) || "No se pudo validar la API / JSON.";
        });
      });
      return;
    }

    /* Modo gestionar servidores */
    var servers = readServers();

    box.innerHTML =
      '<div class="stv-sp-modal-head">' +
        '<div>' +
          '<div class="stv-sp-modal-title">Gestionar páginas de servidores</div>' +
          '<div class="stv-sp-modal-sub">Cada fuente (Xtream, M3U o JSON) es una página independiente.</div>' +
        '</div>' +
        '<button type="button" class="stv-sp-close" id="stv-sp-close">✕</button>' +
      '</div>' +
      '<div class="stv-sp-list" id="stv-sp-list"></div>' +
      '<div class="stv-sp-modal-foot">' +
        '<button type="button" class="stv-sp-btn-sec" id="stv-sp-add-more">+ Agregar otra fuente</button>' +
        '<button type="button" class="stv-sp-btn-pri" id="stv-sp-done">Cerrar</button>' +
      '</div>';

    document.body.appendChild(overlay);
    document.getElementById("stv-sp-close").addEventListener("click", closeModal);
    document.getElementById("stv-sp-done").addEventListener("click", closeModal);
    document.getElementById("stv-sp-add-more").addEventListener("click", function () {
      openModal("add", bar);
    });

    var listEl = document.getElementById("stv-sp-list");
    servers.forEach(function (srv, idx) {
      var isAct = isEntryActive(srv);
      var row = document.createElement("div");
      row.className = "stv-sp-row" + (isAct ? " is-active" : "");
      var subText = srv.type === "m3u"
        ? ("M3U · " + srv.url)
        : (srv.type === "json"
          ? ("JSON · " + (srv.url || "Archivo local"))
          : ("Xtream · " + srv.server + " · " + srv.username));
      row.innerHTML =
        '<div class="stv-sp-row-info">' +
          '<div class="stv-sp-row-name">Página ' + (idx + 1) + ' · ' + srv.name + ' <span class="stv-sp-type-tag">' + typeTag(srv.type) + '</span>' + (isAct ? ' <span class="stv-sp-tag">Activa</span>' : '') + '</div>' +
          '<div class="stv-sp-row-sub">' + subText + '</div>' +
        '</div>' +
        '<div class="stv-sp-row-btns">' +
          (isAct ? '' : '<button type="button" class="stv-sp-btn-use">Usar</button>') +
          '<button type="button" class="stv-sp-btn-del" title="Eliminar">Eliminar</button>' +
        '</div>';

      var useBtn = row.querySelector(".stv-sp-btn-use");
      if (useBtn) {
        useBtn.addEventListener("click", function () {
          closeModal();
          activateServer(srv);
        });
      }
      var delBtn = row.querySelector(".stv-sp-btn-del");
      delBtn.addEventListener("click", function () {
        var nextList = readServers().filter(function (x) { return x.id !== srv.id; });
        saveServers(nextList);
        if (isAct) {
          if (nextList.length > 0) {
            closeModal();
            activateServer(nextList[0]);
          } else {
            try {
              localStorage.removeItem(STORAGE_ACTIVE);
              localStorage.removeItem(STORAGE_ACTIVE_ID);
              localStorage.removeItem(STORAGE_SOURCE);
            } catch (_) {}
            closeModal();
            window.location.reload();
          }
          return;
        }
        renderBar(bar);
        openModal("manage", bar);
      });
      listEl.appendChild(row);
    });
  }

  function mount() {
    var home = document.getElementById("screen-home");
    if (!home || document.getElementById("stv-server-pages-bar")) return;
    var bar = document.createElement("div");
    bar.id = "stv-server-pages-bar";
    bar.className = "stv-server-pages-bar";
    home.appendChild(bar);
    renderBar(bar);

    if (!document.getElementById("stv-top-tv-btn")) {
      var topTvBtn = document.createElement("button");
      topTvBtn.id = "stv-top-tv-btn";
      topTvBtn.type = "button";
      topTvBtn.className = "stv-top-tv-btn";
      topTvBtn.textContent = "📺 Ver en mi TV";
      topTvBtn.title = "Abre Super TV en tu Smart TV y manéjalo con el control remoto";
      topTvBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openModal("tv", bar);
      });
      home.appendChild(topTvBtn);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
