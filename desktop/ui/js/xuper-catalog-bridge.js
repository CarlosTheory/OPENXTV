(function () {
  "use strict";

  var api = window.XUPERTV_API || {};
  var desktop = window.xuperDesktopInfo || {};
  var profile = null;
  var activeSource = "";
  var customM3uUrl = "";
  var useSavedM3u = false;
  var customJsonUrl = "";
  var customJsonData = "";
  var customJsonToken = "";
  var customAddonUrl = "";
  var appLoaded = false;

  function loadApp() {
    if (appLoaded) return;
    appLoaded = true;

    var appScript = document.createElement("script");
    appScript.src = "js/app.js?v=3.1.102";
    appScript.onload = function () {
      var desktopScript = document.createElement("script");
      desktopScript.src = "js/desktop-window.js";
      document.body.appendChild(desktopScript);
    };
    appScript.onerror = function () {
      console.error("No se pudo cargar la interfaz principal de XuperTV.");
    };
    document.body.appendChild(appScript);
  }

  try {
    profile = JSON.parse(localStorage.getItem("super_tv_xtream_profile") || "null");
    activeSource = localStorage.getItem("super_tv_active_source") || "";
    customM3uUrl = localStorage.getItem("super_tv_custom_m3u") || "";
    useSavedM3u = activeSource === "m3u" && localStorage.getItem("super_tv_custom_m3u_mode") === "saved";
    customJsonUrl = localStorage.getItem("super_tv_custom_json_url") || "";
    customJsonData = localStorage.getItem("super_tv_custom_json_data") || "";
    customJsonToken = localStorage.getItem("super_tv_custom_json_token") || "";
    customAddonUrl = localStorage.getItem("super_tv_custom_addon_url") || "";
  } catch (_) {}

  var useAddon = activeSource === "addon" && !!customAddonUrl;
  var useJson = activeSource === "json" && (!!customJsonUrl || !!customJsonData);
  var useM3u = activeSource === "m3u" && (useSavedM3u || !!customM3uUrl);
  var useXtream = activeSource !== "m3u" && activeSource !== "json" && activeSource !== "addon" && profile && profile.server && profile.username && profile.password;
  if ((!useM3u && !useXtream && !useJson && !useAddon) || !desktop.serviceUrl) {
    if (desktop.serviceUrl && !useXtream) clearXtreamLiveProfile().then(loadApp);
    else loadApp();
    return;
  }

  function requestM3u(offset) {
    return new Promise(function (resolve) {
      var payload = {
        saved: useSavedM3u,
        url: useSavedM3u ? "" : customM3uUrl,
        offset: offset,
        limit: 4000
      };
      var xhr = new XMLHttpRequest();
      try {
        xhr.open("GET", desktop.serviceUrl + "/iptvCustomChannels?q=" + encodeURIComponent(JSON.stringify(payload)), true);
        xhr.timeout = 95000;
        xhr.onload = function () {
          if (xhr.status < 200 || xhr.status >= 300) return resolve(null);
          try {
            var response = JSON.parse(xhr.responseText);
            resolve(response && response.returnValue ? response : null);
          } catch (_) {
            resolve(null);
          }
        };
        xhr.onerror = function () { resolve(null); };
        xhr.ontimeout = function () { resolve(null); };
        xhr.send();
      } catch (_) {
        resolve(null);
      }
    });
  }

  function clearXtreamLiveProfile() {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      try {
        xhr.open("GET", desktop.serviceUrl + "/xtreamLiveProfile?q=" +
          encodeURIComponent(JSON.stringify({ enabled: false })), true);
        xhr.timeout = 10000;
        xhr.onload = function () {
          if (xhr.status < 200 || xhr.status >= 300) {
            console.warn("[catalog] No se pudo desactivar la fuente Xtream anterior.");
            return resolve();
          }
          try {
            var response = JSON.parse(xhr.responseText);
            if (!response || !response.returnValue) {
              console.warn("[catalog] No se pudo desactivar la fuente Xtream anterior.");
            }
          } catch (_) {
            console.warn("[catalog] El servicio local devolvió una respuesta inválida al cambiar la fuente.");
          }
          resolve();
        };
        xhr.onerror = function () {
          console.warn("[catalog] No se pudo desactivar la fuente Xtream anterior.");
          resolve();
        };
        xhr.ontimeout = function () {
          console.warn("[catalog] Tiempo agotado al cambiar la fuente Xtream.");
          resolve();
        };
        xhr.send();
      } catch (_) {
        console.warn("[catalog] No se pudo desactivar la fuente Xtream anterior.");
        resolve();
      }
    });
  }

  function request(kind, offset) {
    return new Promise(function (resolve) {
      var payload = {
        server: profile.server,
        username: profile.username,
        password: profile.password,
        kind: kind,
        categoryId: "ALL",
        offset: offset,
        limit: 4000,
        refresh: false
      };
      var xhr = new XMLHttpRequest();
      try {
        xhr.open("GET", desktop.serviceUrl + "/xtreamCatalog?q=" + encodeURIComponent(JSON.stringify(payload)), true);
        xhr.timeout = 95000;
        xhr.onload = function () {
          if (xhr.status < 200 || xhr.status >= 300) return resolve(null);
          try {
            var response = JSON.parse(xhr.responseText);
            resolve(response && response.returnValue ? response : null);
          } catch (_) {
            resolve(null);
          }
        };
        xhr.onerror = function () { resolve(null); };
        xhr.ontimeout = function () { resolve(null); };
        xhr.send();
      } catch (_) {
        resolve(null);
      }
    });
  }

  function loadKind(kind) {
    var items = [];
    var offset = 0;
    var pages = 0;

    function next() {
      if (pages >= 10 || items.length >= 40000) {
        return Promise.resolve(items);
      }
      pages++;
      return request(kind, offset).then(function (response) {
        if (!response) return Promise.resolve(pages === 1 ? null : items);
        var pageItems = Array.isArray(response.items) ? response.items : [];
        items = items.concat(pageItems);
        var nextOffset = Number(response.offset || 0) + pageItems.length;
        if (!response.hasMore || !pageItems.length || nextOffset <= offset) {
          return Promise.resolve(items);
        }
        offset = nextOffset;
        return next();
      });
    }

    return next();
  }

  function catalogCategory(value, fallback) {
    var name = catalogCategoryName(value, fallback);
    var slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || fallback || "general";
  }

  function catalogCategoryName(value, fallback) {
    return String(value || fallback || "").replace(/^[\s★☆⭐️]+/, "").trim() || fallback || "General";
  }

  function homeMediaUrl(payload) {
    return "xuper-home://play/" + encodeURIComponent(JSON.stringify(payload)) + ".m3u8";
  }

  function itemForHome(item, kind, row) {
    if (!item || !item.id || !item.name) return null;
    var group = catalogCategoryName(item.categoryName, kind === "series" ? "Series" : "Películas");
    var category = catalogCategory(group, kind === "series" ? "serie" : "pelicula");
    var streamUrl = kind === "series" ? "" : homeMediaUrl({
      type: "xtream",
      kind: kind,
      streamId: item.id,
      ext: item.ext || "mp4",
      name: item.name,
      directSource: item.directSource || ""
    });

    return {
      id: "xtream-" + kind + "-" + item.id,
      title: item.name,
      category: category,
      kind: kind === "series" ? "serie" : "película",
      score: item.rating || "—",
      year: "—",
      duration: "—",
      genres: [group],
      director: "—",
      actors: "—",
      synopsis: "Contenido de tu servidor Xtream autorizado.",
      poster: item.logo || "",
      landscape: item.logo || "",
      backdrop: "",
      streamUrl: kind === "series" ? "" : streamUrl,
      xtream: {
        kind: kind,
        streamId: item.id,
        ext: item.ext || "",
        directSource: item.directSource || ""
      },
      row: row || "",
      portal: false
    };
  }

  function loadM3u() {
    var items = [];
    var offset = 0;
    var pages = 0;
    function next() {
      if (pages >= 3 || items.length >= 12000) {
        return Promise.resolve(items);
      }
      pages++;
      return requestM3u(offset).then(function (response) {
        if (!response) return Promise.resolve(pages === 1 ? null : items);
        var pageItems = Array.isArray(response.channels) ? response.channels : [];
        items = items.concat(pageItems);
        var nextOffset = Number(response.offset || 0) + pageItems.length;
        if (!response.hasMore || !pageItems.length || nextOffset <= offset) return Promise.resolve(items);
        offset = nextOffset;
        return next();
      });
    }
    return next();
  }

  function extractApiList(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (!parsed || typeof parsed !== "object") return [];
    var keys = ["items", "data", "results", "movies", "series", "channels", "catalog", "videos", "list"];
    for (var i = 0; i < keys.length; i++) {
      var val = parsed[keys[i]];
      if (Array.isArray(val) && val.length) return val;
      if (val && typeof val === "object" && Array.isArray(val.items) && val.items.length) return val.items;
    }
    return [];
  }

  function loadJsonCatalog() {
    var getParsed = customJsonData
      ? Promise.resolve(null).then(function () { try { return JSON.parse(customJsonData); } catch (_) { return null; } })
      : fetch(desktop.serviceUrl + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify({ url: customJsonUrl, token: customJsonToken })))
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (res) { return res && res.returnValue ? res.data : null; })
          .catch(function () { return null; });
    return getParsed.then(function (parsed) {
      if (!parsed) return [];
      var rawItems = extractApiList(parsed);
      if (!Array.isArray(rawItems)) return [];
      return rawItems.map(function (it, idx) {
        if (!it || typeof it !== "object") return null;
        var title = String(it.title || it.name || "").trim();
        if (!title) return null;
        var streamUrl = String(it.streamUrl || it.url || it.stream_url || "").trim();
        var group = catalogCategoryName(it.category || it.group || it.row || "Catálogo JSON", "Catálogo JSON");
        var isSer = it.type === "series" || it.type === "teleplay" || it.kind === "serie" || (Array.isArray(it.episodes) && it.episodes.length > 0) || (Array.isArray(it.seasons) && it.seasons.length > 0);
        return {
          id: "json-" + String(it.id || (idx + 1)),
          title: title,
          category: catalogCategory(group, isSer ? "serie" : "pelicula"),
          kind: isSer ? "serie" : "película",
          type: isSer ? "teleplay" : "movie",
          score: String(it.score || it.rating || "—"),
          year: String(it.year || "—"),
          duration: String(it.duration || "—"),
          genres: Array.isArray(it.genres) ? it.genres : [group],
          director: String(it.director || "—"),
          actors: String(it.actors || "—"),
          synopsis: String(it.synopsis || it.description || it.plot || "Contenido de tu catálogo JSON."),
          poster: String(it.poster || it.logo || it.cover || it.image || ""),
          landscape: String(it.landscape || it.backdrop || it.poster || it.logo || ""),
          backdrop: String(it.backdrop || ""),
          streamUrl: streamUrl ? homeMediaUrl({ type: "iptv", url: streamUrl, name: title }) : "",
          episodes: Array.isArray(it.episodes) ? it.episodes : [],
          seasons: Array.isArray(it.seasons) ? it.seasons : [],
          row: group,
          portal: false
        };
      }).filter(Boolean);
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

  function addonBaseUrl(manifestUrl) {
    return String(manifestUrl || "").replace(/\/manifest\.json(?:[?#].*)?$/i, "").replace(/\/+$/, "");
  }

  function fetchCustomJson(url) {
    return fetch(desktop.serviceUrl + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify({ url: url })))
      .then(function (r) { return r.json(); })
      .then(function (res) { return res && res.returnValue ? res.data : null; })
      .catch(function () { return null; });
  }

  function loadAddonCatalog() {
    var mUrl = normalizeAddonManifestUrl(customAddonUrl);
    var base = addonBaseUrl(mUrl);
    if (!mUrl || !base) return Promise.resolve(null);
    return fetchCustomJson(mUrl).then(function (manifest) {
      if (!manifest || typeof manifest !== "object" || !manifest.id) return null;
      var addonName = String(manifest.name || manifest.id || "Plugin");
      var rawCats = Array.isArray(manifest.catalogs) ? manifest.catalogs : [];
      var usable = rawCats.filter(function (c) {
        if (!c || !c.type || !c.id) return false;
        if (Array.isArray(c.extraRequired) && c.extraRequired.length) return false;
        if (Array.isArray(c.extra) && c.extra.some(function (ex) { return ex && ex.isRequired; })) return false;
        return true;
      }).slice(0, 18);

      var catalogHostBase = base;
      if (!usable.length) {
        /* Addon de solo streams (estilo Stremio/Nuvio): usar catálogo público Cinemeta para navegar y resolver streams en este addon */
        catalogHostBase = "https://v3-cinemeta.strem.io";
        usable = [
          { type: "movie", id: "top", name: addonName + " · Películas Populares" },
          { type: "series", id: "top", name: addonName + " · Series Populares" }
        ];
      }

      var liveBuckets = [];
      return Promise.all(usable.map(function (cat) {
        var cUrl = catalogHostBase + "/catalog/" + encodeURIComponent(cat.type) + "/" + encodeURIComponent(cat.id) + ".json";
        return fetchCustomJson(cUrl).then(function (data) {
          var metas = data && Array.isArray(data.metas) ? data.metas : [];
          var rowName = catalogCategoryName(cat.name || (cat.type === "series" ? "Series" : "Películas"), addonName);
          var catType = String(cat.type || "").toLowerCase();
          if (catType === "tv" || catType === "channel") {
            metas.slice(0, 200).forEach(function (m) {
              if (!m || !m.id || !m.name) return;
              liveBuckets.push({
                id: String(m.id),
                name: String(m.name),
                logo: String(m.poster || m.logo || ""),
                group: rowName,
                mediaType: String(m.type || catType || "tv"),
                baseUrl: base
              });
            });
            return [];
          }
          return metas.slice(0, 120).map(function (m) {
            if (!m || !m.id || !m.name) return null;
            var mType = String(m.type || cat.type || "movie").toLowerCase();
            var isSer = mType === "series" || mType === "anime";
            var isAni = mType === "anime" || /anime/i.test(rowName + " " + (Array.isArray(m.genres) ? m.genres.join(" ") : ""));
            var catSlug = isAni ? "anime" : (isSer ? "serie" : "pelicula");
            var streamUrl = isSer ? "" : homeMediaUrl({
              type: "addon",
              baseUrl: base,
              mediaType: mType,
              id: String(m.id),
              name: String(m.name)
            });
            return {
              id: "addon-" + mType + "-" + String(m.id),
              title: String(m.name),
              category: catSlug,
              kind: isSer ? "serie" : "película",
              type: isSer ? "series" : "movie",
              score: m.imdbRating ? String(m.imdbRating) : "—",
              year: m.releaseInfo ? String(m.releaseInfo).slice(0, 4) : "—",
              duration: m.runtime ? String(m.runtime) : "—",
              genres: Array.isArray(m.genres) && m.genres.length ? m.genres : [rowName],
              director: Array.isArray(m.director) ? m.director.join(", ") : "—",
              actors: Array.isArray(m.cast) ? m.cast.slice(0, 6).join(", ") : "—",
              synopsis: String(m.description || ("Contenido del plugin " + addonName + ".")),
              poster: String(m.poster || ""),
              landscape: String(m.background || m.poster || ""),
              backdrop: String(m.background || ""),
              streamUrl: streamUrl,
              addon: {
                baseUrl: base,
                metaBaseUrl: catalogHostBase,
                type: mType,
                id: String(m.id),
                name: addonName
              },
              row: rowName,
              portal: false
            };
          }).filter(Boolean);
        });
      })).then(function (groups) {
        var out = [];
        var seenIds = Object.create(null);
        groups.forEach(function (g) {
          (g || []).forEach(function (it) {
            if (!it || seenIds[it.id]) return;
            seenIds[it.id] = true;
            out.push(it);
          });
        });
        var registerLive = Promise.resolve();
        if (liveBuckets.length) {
          var batchSize = 35;
          var batches = [];
          for (var bi = 0; bi < liveBuckets.length; bi += batchSize) {
            batches.push(liveBuckets.slice(bi, bi + batchSize));
          }
          registerLive = batches.reduce(function (p, batch, idx) {
            return p.then(function () {
              var pay = { baseUrl: base, name: addonName, append: idx > 0, channels: batch };
              return fetch(desktop.serviceUrl + "/addonLiveRegister?q=" + encodeURIComponent(JSON.stringify(pay)))
                .then(function () {})
                .catch(function () {});
            });
          }, Promise.resolve());
        }
        return registerLive.then(function () {
          if (liveBuckets.length && !out.length) {
            /* Plugin 100% de TV en vivo (ej. Nauta Live TV): abrir directo la pestaña TV en vivo */
            window.__xuperAutoOpenLiveTab = true;
            var tries = 0;
            var openLiveTimer = setInterval(function () {
              tries++;
              var tabs = document.querySelectorAll("#home-tabs .tab, #home-tabs button, #home-tabs [role='tab']");
              for (var ti = 0; ti < tabs.length; ti++) {
                if (/tv\s*en\s*vivo/i.test(String(tabs[ti].textContent || ""))) {
                  clearInterval(openLiveTimer);
                  try { tabs[ti].click(); } catch (_) {}
                  return;
                }
              }
              if (tries > 40) clearInterval(openLiveTimer);
            }, 250);
          }
          return out.length ? out : null;
        });
      });
    });
  }

  var remoteLoad = useAddon
    ? clearXtreamLiveProfile().then(loadAddonCatalog).then(function (items) { return [{ kind: "json", items: items }]; })
    : (useJson
      ? clearXtreamLiveProfile().then(loadJsonCatalog).then(function (items) { return [{ kind: "json", items: items }]; })
      : (useM3u
        ? clearXtreamLiveProfile().then(loadM3u).then(function (items) { return [{ kind: "m3u", items: items }]; })
        : Promise.all(["vod", "series"].map(function (kind) {
          return loadKind(kind).then(function (items) {
            return { kind: kind, items: items };
          });
        }))));

  function langPriorityScore(text) {
    var s = String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!s) return 0;
    if (/(?:^|[\s|:\-\[\(★☆])(latino|latina|lat|la|audio\s*latino|espanol\s*latino|doblado)(?:$|[\s|:\-\]\)★☆])/.test(s) || /latino/.test(s)) return 3;
    if (/(?:^|[\s|:\-\[\(★☆])(spanish|espanol|castellano|esp|es|spain|argentina|mexico|colombia|chile|peru|uruguay|ecuador|venezuela)(?:$|[\s|:\-\]\)★☆])/.test(s) || /spanish|espanol|castellano/.test(s)) return 2;
    return 0;
  }

  function freshnessPopularityScore(text) {
    var s = String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!s) return 0;
    var pts = 0;
    if (/2026/.test(s)) pts += 40;
    else if (/2025/.test(s)) pts += 30;
    else if (/2024/.test(s)) pts += 15;
    if (/(estreno|nuevo|nueva|reciente|popular|tendencia|destacado|top\s*10|mas\s*vist|actualizad)/.test(s)) pts += 25;
    if (/(netflix|disney|hbo|max|prime|apple\s*tv|paramount|4k|uhd)/.test(s)) pts += 10;
    return pts;
  }

  function prioritizeSpanishLatino(list) {
    if (!Array.isArray(list) || list.length < 2) return list;
    var rowCounts = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var rName = String((list[i] && (list[i].row || list[i].category || (list[i].genres && list[i].genres[0]))) || "").toLowerCase();
      rowCounts[rName] = (rowCounts[rName] || 0) + 1;
    }
    return list.map(function (it, idx) {
      var catText = (it && (it.row || it.category || (it.genres && it.genres[0]))) || "";
      var catKey = String(catText).toLowerCase();
      var titleText = (it && (it.title || it.name)) || "";
      var langScore = (langPriorityScore(catText) * 10) + langPriorityScore(titleText);
      var freshScore = freshnessPopularityScore(catText) + Math.floor(freshnessPopularityScore(titleText) * 0.25);
      var cnt = rowCounts[catKey] || 1;
      var volScore = Math.min(24, Math.floor(Math.log(cnt + 1) / Math.LN2 * 3));
      return { it: it, idx: idx, score: freshScore + langScore + volScore };
    }).sort(function (a, b) {
      return (b.score - a.score) || (a.idx - b.idx);
    }).map(function (x) { return x.it; });
  }

  function homeRowGroups(results) {
    var groupsByKind = { vod: [], series: [] };
    var groupByKey = Object.create(null);
    var countedItems = Object.create(null);
    results.forEach(function (result) {
      if (!result || (result.kind !== "vod" && result.kind !== "series") || !Array.isArray(result.items)) return;
      result.items.forEach(function (item) {
        if (!item || !item.id) return;
        var kind = result.kind;
        var category = catalogCategoryName(item.categoryName, kind === "series" ? "Series" : "Películas");
        var key = kind + "|" + category.toLowerCase();
        var group = groupByKey[key];
        if (!group) {
          group = {
            key: key,
            label: category,
            count: 0
          };
          groupByKey[key] = group;
          groupsByKind[kind].push(group);
        }
        var itemKey = key + "|" + String(item.id);
        if (countedItems[itemKey]) return;
        countedItems[itemKey] = true;
        group.count++;
      });
    });

    var selected = Object.create(null);
    ["vod", "series"].forEach(function (kind) {
      var groups = groupsByKind[kind];
      groups.forEach(function (group) {
        selected[group.key] = group.label;
      });
    });
    return selected;
  }

  /* Salvavidas de arranque: dar tiempo suficiente a servidores Xtream grandes (18s)
     y si llega tarde, recargar una sola vez ya con la caché en disco caliente */
  var bootGuardTimer = setTimeout(function () {
    console.warn("[catalog] La fuente remota tardó demasiado al iniciar; abriendo con catálogo base mientras termina en segundo plano.");
    loadApp();
  }, 18000);

  remoteLoad.then(function (results) {
    clearTimeout(bootGuardTimer);
    if (appLoaded) {
      var lateOk = Array.isArray(results) && results.some(function (r) {
        return r && Array.isArray(r.items) && r.items.length > 0;
      });
      if (lateOk) {
        try {
          var reloadKey = "super_tv_late_cat_reload_" + activeSource;
          if (!sessionStorage.getItem(reloadKey)) {
            sessionStorage.setItem(reloadKey, "1");
            console.log("[catalog] Catálogo remoto listo en segundo plano; aplicando combinación...");
            location.reload();
          }
        } catch (_) {}
      }
      return;
    }
    if (useM3u) {
      if (!results.some(function (result) { return result && Array.isArray(result.items); })) {
        console.warn("[catalog] No se pudo cargar la lista M3U; se conserva el catálogo local.");
      }
    } else if (useAddon || useJson) {
      if (!results.some(function (result) { return result && Array.isArray(result.items) && result.items.length; })) {
        console.warn("[catalog] El plugin/API no devolvió títulos; se conserva el catálogo local.");
      }
    } else if (!results.some(function (result) {
      return result && (result.kind === "vod" || result.kind === "series") && Array.isArray(result.items);
    })) {
      console.warn("[catalog] La fuente remota no respondió; se conserva el catálogo local.");
    } else if (results.some(function (result) {
      return result && (result.kind === "vod" || result.kind === "series") && !Array.isArray(result.items);
    })) {
      console.warn("[catalog] La fuente remota respondió parcialmente; se conserva el respaldo local.");
    }
    var original = window.XUPERTV_CATALOG && window.XUPERTV_CATALOG.items;
    var bundled = Array.isArray(original) ? original.slice() : [];
    var remoteItems = [];
    var selectedRows = homeRowGroups(results);
    var hasRemoteCatalog = false;
    var seen = Object.create(null);

    results.forEach(function (result) {
      if (!result || !Array.isArray(result.items)) return;
      if (result.kind === "json") {
        hasRemoteCatalog = true;
        result.items.forEach(function (item) {
          if (item && item.id) remoteItems.push(item);
        });
        return;
      }
      if (result.kind !== "vod" && result.kind !== "series") return;
      hasRemoteCatalog = true;
      result.items.forEach(function (item) {
        var key = result.kind + ":" + String(item && item.id || "");
        if (!item || !item.id || seen[key]) return;
        seen[key] = true;
        var category = catalogCategoryName(item.categoryName, result.kind === "series" ? "Series" : "Películas");
        var rowKey = result.kind + "|" + category.toLowerCase();
        var normalized = itemForHome(item, result.kind, selectedRows[rowKey]);
        if (normalized) remoteItems.push(normalized);
      });
    });

    if (hasRemoteCatalog) {
      var showAdult = false;
      try { showAdult = localStorage.getItem("super_tv_show_adult") === "1"; } catch (_) {}
      if (!showAdult) {
        var adultRe = /(?:^|[\s|:\-\[\(★☆×✕])(adultos?|adult|\+18|18\+|xxx|porn|porno|hentai|solo\s*adultos)(?:$|[\s|:\-\]\)★☆×✕])|xxx|\+18|18\+/i;
        remoteItems = remoteItems.filter(function (it) {
          var txt = [it && it.row, it && it.category, it && it.title, it && it.genres && it.genres.join(" ")].join(" ");
          return !adultRe.test(txt);
        });
      }
      remoteItems = prioritizeSpanishLatino(remoteItems);
      remoteItems.forEach(function (item) {
        if (item) item.portal = false;
      });
      try { sessionStorage.removeItem("super_tv_late_cat_reload_" + activeSource); } catch (_) {}
      var merged = remoteItems.concat(bundled.filter(function (item) { return item && item.id; }));
      var portalSnapshot = window.XUPERTV_PORTAL;
      if (portalSnapshot && Array.isArray(portalSnapshot.items)) {
        var snapshotIds = Object.create(null);
        var combinedPortal = [];
        remoteItems.forEach(function (item) {
          var id = String(item.id);
          if (snapshotIds[id]) return;
          item.portal = false;
          combinedPortal.push(item);
          snapshotIds[id] = true;
        });
        portalSnapshot.items.forEach(function (item) {
          if (!item || !item.id) return;
          var id = String(item.id);
          if (snapshotIds[id]) return;
          combinedPortal.push(item);
          snapshotIds[id] = true;
        });
        portalSnapshot.items = combinedPortal;
      }
      window.XUPERTV_CATALOG = {
        source: (useAddon ? "Plugin / Addon" : (useJson ? "API / JSON" : (useM3u ? "Lista M3U" : "Servidor Xtream"))) + " + catálogo base",
        items: merged
      };
      window.XUPERTV_API = api;
    }
  }).catch(function () {
    clearTimeout(bootGuardTimer);
    console.warn("[catalog] No se pudo cargar la fuente remota; se conserva el catálogo local.");
  }).then(function () {
    clearTimeout(bootGuardTimer);
    loadApp();
  });
})();
