(function () {
  "use strict";
  /* ==========================================================================
     AUTO-POSTER FALLBACK EN WEBP LIGERO (sin API Key)
     - Si una tarjeta no tiene imagen (o su imagen falla), busca automáticamente
       una portada ligera (.webp / ~15 KB) usando solo el nombre del título:
       1) Caché persistente local (0ms)
       2) Catálogo interno
       3) Jikan / MyAnimeList (WebP nativo para Anime)
       4) TVMaze (póster mediano ligero para Series/Novelas)
       5) iTunes Apple CDN (WebP 300x450 ligero para Películas y respaldo)
     ========================================================================== */

  var STORE_KEY = "super_tv_poster_cache_v2";
  var cache = Object.create(null);
  var failedUrls = Object.create(null);
  var pending = Object.create(null);
  var queue = [];
  var active = 0;
  var maxActive = 4;
  var saveTimer = null;

  try {
    var saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    if (saved && typeof saved === "object") {
      Object.keys(saved).forEach(function (k) {
        if (typeof saved[k] === "string") cache[k] = saved[k];
      });
    }
  } catch (_) {}

  function persistCacheSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try {
        var keys = Object.keys(cache);
        if (keys.length > 600) {
          for (var i = 0; i < keys.length - 600; i++) delete cache[keys[i]];
        }
        localStorage.setItem(STORE_KEY, JSON.stringify(cache));
      } catch (_) {}
    }, 1500);
  }

  function cleanSearchTitle(raw) {
    return String(raw || "")
      .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
      .replace(/\b(?:T\d+|S\d{1,2}(?:E\d{1,2})?|Temp(?:orada)?\.?\s*\d+|Season\s*\d+|4K|UHD|FHD|HD|1080p|720p|LATINO|LAT|SPANISH|ESP|ESPA[ÑN]OL|CASTELLANO|SUBTITULADO|DOBLADO|AUDIO|SUB|DUAL|CAM|WEB-DL)\b/gi, " ")
      .replace(/\b(?:19|20)\d{2}\b/g, " ")
      .replace(/[:|·•\-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeTitle(value) {
    return cleanSearchTitle(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function imageUrl(value) {
    var url = String(value || "").trim();
    if (url.indexOf("//") === 0) url = "https:" + url;
    if (!/^https?:\/\//i.test(url)) return "";
    return url.replace(/(\/t\/p\/)(?:original|w780|w500|w342)\//i, "$1w185/");
  }

  function posterOf(item) {
    return item && (item.poster || item.logo || item.cover || item.icon || item.stream_icon) || "";
  }

  function isSeries(item) {
    return /serie|series|teleplay|anime|novela/i.test(String(item && (item.kind || item.type || item.category || item.row) || ""));
  }

  function isAnime(item) {
    var s = [item && item.category, item && item.row, item && item.genres && item.genres.join(" ")].join(" ");
    return /anime/i.test(s);
  }

  function yearOf(item) {
    var match = String(item && (item.year || item.releaseDate || item.release_date) || "").match(/\b(?:19|20)\d{2}\b/);
    return match ? match[0] : "";
  }

  function findLocalPoster(item, key) {
    var sources = [window.XUPERTV_PORTAL, window.XUPERTV_CATALOG];
    var series = isSeries(item);
    var year = yearOf(item);
    for (var i = 0; i < sources.length; i++) {
      var items = sources[i] && sources[i].items;
      if (!Array.isArray(items)) continue;
      for (var j = 0; j < items.length; j++) {
        var candidate = items[j];
        if (!candidate || normalizeTitle(candidate.title || candidate.name || candidate.alias) !== key) continue;
        if (year && yearOf(candidate) && year !== yearOf(candidate)) continue;
        if (candidate.kind && isSeries(candidate) !== series) continue;
        var url = imageUrl(posterOf(candidate));
        if (url) return url;
      }
    }
    return "";
  }

  function getServiceBase() {
    var api = window.XUPERTV_API || {};
    var desktop = window.xuperDesktopInfo || {};
    return String(desktop.serviceUrl || api.devServiceUrl || "http://127.0.0.1:8915").replace(/\/+$/, "");
  }

  function fetchJsonQuick(url, timeoutMs) {
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        try { ctrl && ctrl.abort(); } catch (_) {}
        resolve(null);
      }, timeoutMs || 5500);
      var svc = getServiceBase();
      var reqUrl = svc
        ? (svc + "/customApiFetch?q=" + encodeURIComponent(JSON.stringify({ url: url })))
        : url;
      fetch(reqUrl, { credentials: "omit", signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (svc) resolve(res && res.returnValue ? res.data : null);
          else resolve(res);
        })
        .catch(function () {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(null);
        });
    });
  }

  function searchImdbSuggest(query) {
    var clean = normalizeTitle(query);
    if (!clean) return Promise.resolve("");
    var firstChar = clean.charAt(0);
    if (!/[a-z0-9]/.test(firstChar)) firstChar = "a";
    var url = "https://v2.sg.media-imdb.com/suggestion/" + firstChar + "/" + encodeURIComponent(clean) + ".json";
    return fetchJsonQuick(url, 4500).then(function (d) {
      var list = d && Array.isArray(d.d) ? d.d : [];
      for (var i = 0; i < list.length; i++) {
        var img = list[i] && list[i].i && list[i].i.imageUrl;
        if (img && /^https?:\/\//i.test(img)) {
          return String(img).replace(/\._V1_.*\.(?:jpg|jpeg|png)$/i, "._V1_QL75_UX220_.jpg");
        }
      }
      return "";
    });
  }

  function searchJikanWebp(query) {
    return fetchJsonQuick("https://api.jikan.moe/v4/anime?q=" + encodeURIComponent(query) + "&limit=1", 4500)
      .then(function (d) {
        var first = d && Array.isArray(d.data) && d.data[0];
        var img = first && first.images;
        return (img && img.webp && (img.webp.image_url || img.webp.small_image_url)) ||
               (img && img.jpg && img.jpg.image_url) || "";
      });
  }

  function searchTvMaze(query) {
    return fetchJsonQuick("https://api.tvmaze.com/singlesearch/shows?q=" + encodeURIComponent(query), 4000)
      .then(function (d) {
        return (d && d.image && (d.image.medium || d.image.original)) || "";
      });
  }

  function searchItunesWebp(query, isSer) {
    var media = isSer ? "tvShow" : "movie";
    return fetchJsonQuick("https://itunes.apple.com/search?term=" + encodeURIComponent(query) + "&media=" + media + "&limit=1", 4500)
      .then(function (d) {
        var first = d && Array.isArray(d.results) && d.results[0];
        var art = first && (first.artworkUrl100 || first.artworkUrl60);
        if (!art) return "";
        return String(art).replace(/\/\d+x\d+bb\.(?:jpg|jpeg|png)$/i, "/300x450bb.webp");
      });
  }

  function showPoster(card, url) {
    if (!card || !card.isConnected) return;
    card.removeAttribute("data-poster-search");
    var wrap = card.querySelector(".p-img-wrap") || card;
    var existing = wrap.querySelector("img.p-img");
    var image = existing || document.createElement("img");
    image.className = "p-img";
    image.decoding = "async";
    image.loading = "eager";
    image.alt = "";
    image.style.display = "";
    image.style.opacity = "1";
    image.onload = function () {
      card.classList.remove("is-no-poster", "is-img-error");
      var fallbacks = card.querySelectorAll(".p-fallback, .p-no-img");
      for (var i = 0; i < fallbacks.length; i++) fallbacks[i].remove();
    };
    image.onerror = function () {
      if (!existing) image.remove();
      card.classList.add("is-img-error");
    };
    if (!existing) wrap.insertBefore(image, wrap.firstChild);
    image.src = url;
  }

  function complete(key, url) {
    var entry = pending[key];
    if (!entry) return;
    delete pending[key];
    cache[key] = url || "";
    if (url) persistCacheSoon();
    for (var i = 0; i < entry.cards.length; i++) {
      var card = entry.cards[i];
      if (url) showPoster(card, url);
      else if (card) card.removeAttribute("data-poster-search");
    }
    active--;
    pump();
  }

  function search(key) {
    var entry = pending[key];
    var item = entry.item;
    var q = cleanSearchTitle(item.title || item.name || item.alias || "");
    if (!q) return complete(key, "");

    var anime = isAnime(item);
    var ser = isSeries(item);

    var chain = anime
      ? searchJikanWebp(q).then(function (u) { return u || searchImdbSuggest(q); }).then(function (u) { return u || searchTvMaze(q); })
      : (ser
        ? searchImdbSuggest(q).then(function (u) { return u || searchTvMaze(q); }).then(function (u) { return u || searchItunesWebp(q, true); })
        : searchImdbSuggest(q).then(function (u) { return u || searchItunesWebp(q, false); }).then(function (u) { return u || searchTvMaze(q); }));

    chain.then(function (foundUrl) {
      complete(key, imageUrl(foundUrl));
    }).catch(function () {
      complete(key, "");
    });
  }

  function pump() {
    while (active < maxActive && queue.length) {
      active++;
      search(queue.shift());
    }
  }

  function runLookup(item, card, force, failedSrc) {
    if (!item || !card) return;
    if (!force && card.getAttribute("data-poster-search") !== "true") return;
    if (/live|channel|canal/i.test(String(item.kind || "") + " " + String(item.type || ""))) {
      card.removeAttribute("data-poster-search");
      return;
    }
    var bad = String(failedSrc || "").trim();
    if (bad) failedUrls[bad] = true;
    var origPoster = imageUrl(posterOf(item));
    if (force && origPoster) failedUrls[origPoster] = true;

    var title = String(item.title || item.name || item.alias || "").trim();
    var key = normalizeTitle(title);
    if (!key) {
      card.removeAttribute("data-poster-search");
      return;
    }
    if (!force) {
      var local = findLocalPoster(item, key);
      if (local && !failedUrls[local]) {
        cache[key] = local;
        card.removeAttribute("data-poster-search");
        showPoster(card, local);
        return;
      }
    }
    if (Object.prototype.hasOwnProperty.call(cache, key)) {
      var cachedUrl = cache[key];
      if (!cachedUrl || !failedUrls[cachedUrl]) {
        card.removeAttribute("data-poster-search");
        if (cachedUrl) showPoster(card, cachedUrl);
        return;
      }
      delete cache[key];
    }
    if (pending[key]) {
      pending[key].cards.push(card);
      return;
    }
    pending[key] = { item: item, cards: [card] };
    queue.push(key);
    pump();
  }

  /* Rescate automático: si cualquier póster <img class="p-img"> falla al cargar, buscar portada WebP por nombre */
  document.addEventListener("error", function (ev) {
    var img = ev && ev.target;
    if (!img || img.tagName !== "IMG" || !img.classList.contains("p-img")) return;
    if (img.dataset.autoRescued === "1") return;
    img.dataset.autoRescued = "1";
    var card = img.closest ? img.closest(".poster, .poster-card") : null;
    if (card && card._item) {
      runLookup(card._item, card, true, img.currentSrc || img.src || "");
    }
  }, true);

  /* Barrido ligero en tiempo real para tarjetas visibles que quedaron rotas o en "Imagen no disponible" */
  setInterval(function () {
    /* Cero trabajo DOM mientras se reproduce video en pantalla completa (60 fps fluidos) */
    var sp = document.getElementById("screen-player");
    if (sp && sp.classList.contains("is-active") && !sp.classList.contains("is-mini")) return;
    var vh = window.innerHeight || 1080;
    var vw = window.innerWidth || 1920;
    var candidates = document.querySelectorAll(".poster, .poster-card");
    if (!candidates || !candidates.length) return;
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (!c._item || c.dataset.autoRescuedCard === "1") continue;
      var img = c.querySelector("img.p-img");
      var isBrokenClass = c.classList.contains("is-img-error") || c.classList.contains("is-no-poster");
      var isBrokenImg = !!(img && img.getAttribute("src") && img.complete && img.naturalWidth === 0);
      if (!isBrokenClass && !isBrokenImg) continue;
      var r = c.getBoundingClientRect();
      if (r.width <= 0 || r.bottom < -120 || r.top > vh + 400 || r.right < -120 || r.left > vw + 300) continue;
      c.dataset.autoRescuedCard = "1";
      runLookup(c._item, c, true, img ? (img.currentSrc || img.src || "") : "");
    }
  }, 1200);

  window.XuperPosterFallback = {
    lookup: function (item, card) { runLookup(item, card, false); }
  };
})();
