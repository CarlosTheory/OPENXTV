"use strict";
/* TV Mundial: combina dos listas abiertas verificadas sin duplicados:
 *  1) IPTV-Org  (https://iptv-org.github.io/iptv/index.m3u)
 *  2) Free-TV   (https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8)
 *
 * Parsea y cachea en memoria 30 min, filtra enlaces web no reproducibles
 * (YouTube/Twitch), soporta filtros por fuente, país/región, categoría y búsqueda,
 * y reproduce vía proxy local con reenvío de User-Agent y Referer.
 */

var http = require("http");
var https = require("https");
var zlib = require("zlib");
var urlmod = require("url");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var dnsx = require("./dnsx");
var proxy = require("./proxy");

var SOURCES = [
  { id: "iptv-org", label: "IPTV-Org", url: "https://iptv-org.github.io/iptv/index.m3u" },
  { id: "free-tv", label: "Free-TV", url: "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8" }
];
var CACHE_MS = 30 * 60 * 1000;
/* Convierte enlaces de GitHub (p?gina blob o raw del repo) en URLs
   descargables. Para las listas .md de Free-TV/IPTV usa su playlist .m3u8
   equivalente (p. ej. lists/venezuela.md -> playlists/playlist_venezuela.m3u8). */
function normalizeListUrl(raw) {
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

var DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

var LATAM_ES_SET = {
  AR: 1, BO: 1, CL: 1, CO: 1, CR: 1, CU: 1, DO: 1, EC: 1, ES: 1,
  GT: 1, HN: 1, MX: 1, NI: 1, PA: 1, PE: 1, PR: 1, PY: 1, SV: 1, UY: 1, VE: 1
};

var NON_STREAM_HOST_RE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com|vimeo\.com|facebook\.com)\//i;

var cache = null;       /* { at, channels, categories, countries, sourceCounts } */
var customCache = Object.create(null);  /* url de lista propia -> { at, channels } */
var inFlight = null;    /* array of callbacks while fetching */

function fetchText(targetUrl, redirects, done) {
  if (redirects > 5) return done(new Error("Demasiadas redirecciones al descargar lista IPTV"));
  var parsed;
  try { parsed = urlmod.parse(targetUrl); } catch (e) { return done(e); }
  var client = parsed.protocol === "http:" ? http : https;
  var opts = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
    path: parsed.path,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
      "Accept-Encoding": "gzip, deflate"
    },
    rejectUnauthorized: false,
    timeout: 90000
  };
  var finished = false;
  function finish(err, text) {
    if (finished) return;
    finished = true;
    done(err, text);
  }
  var req = client.get(opts, function (res) {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      var nextUrl = urlmod.resolve(targetUrl, res.headers.location);
      res.resume();
      return finish(null, { __redirect: nextUrl });
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      var errBody = "";
      res.setEncoding("utf8");
      res.on("data", function (c) { if (errBody.length < 200) errBody += c; });
      res.on("end", function () {
        var extra = errBody.replace(/\s+/g, " ").trim().slice(0, 120);
        finish(new Error("IPTV HTTP " + res.statusCode + (extra ? ": " + extra : "")));
      });
      res.on("error", function () { finish(new Error("IPTV HTTP " + res.statusCode)); });
      return;
    }
    var chunks = [];
    res.on("data", function (c) { chunks.push(c); });
    res.on("end", function () {
      var raw = Buffer.concat(chunks);
      var enc = String(res.headers["content-encoding"] || "").toLowerCase();
      if (enc.indexOf("gzip") >= 0) {
        return zlib.gunzip(raw, function (ze, out) { finish(null, (ze ? raw : out).toString("utf8")); });
      }
      if (enc.indexOf("deflate") >= 0) {
        return zlib.inflate(raw, function (ze, out) { finish(null, (ze ? raw : out).toString("utf8")); });
      }
      finish(null, raw.toString("utf8"));
    });
    res.on("error", function (e) { finish(e); });
  });
  req.on("timeout", function () {
    try { req.abort(); } catch (_) {}
    finish(new Error("Tiempo de espera agotado descargando lista IPTV"));
  });
  req.on("error", function (e) { finish(e); });
}

function fetchTextFollowing(targetUrl, done) {
  var hops = 0;
  function step(u) {
    fetchText(u, hops, function (err, res) {
      if (err) return done(err);
      if (res && typeof res === "object" && res.__redirect) {
        hops++;
        if (hops > 5) return done(new Error("Demasiadas redirecciones al descargar lista IPTV"));
        return step(res.__redirect);
      }
      done(null, res);
    });
  }
  step(targetUrl);
}

function parseAttr(line, attr) {
  var needle = attr + '="';
  var i = line.indexOf(needle);
  if (i < 0) return "";
  var start = i + needle.length;
  var end = line.indexOf('"', start);
  return end > start ? line.slice(start, end).trim() : "";
}

function extractCountry(tvgCountry, tvgId) {
  var c = String(tvgCountry || "").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  if (c.length === 2) return c;
  if (!tvgId) return "";
  var m = /\.([a-z]{2})(?:@|$)/i.exec(tvgId);
  return m ? m[1].toUpperCase() : "";
}

function parseM3UInto(text, sourceId, outChannels, seenUrls) {
  var lines = String(text || "").split(/\r?\n/);
  var cur = null;
  var added = 0;

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;

    if (line.indexOf("#EXTINF:") === 0) {
      var comma = line.lastIndexOf(",");
      var name = comma >= 0 ? line.slice(comma + 1).trim() : "";
      if (!name) name = parseAttr(line, "tvg-name");
      name = name.replace(/\s*[ⓈⓉⓎⓋⒼ]\s*$/g, "").trim();
      var tvgId = parseAttr(line, "tvg-id");
      var tvgCountry = parseAttr(line, "tvg-country");
      var logo = parseAttr(line, "tvg-logo");
      var group = parseAttr(line, "group-title") || "General";
      var ua = parseAttr(line, "http-user-agent");
      var ref = parseAttr(line, "http-referrer");
      var country = extractCountry(tvgCountry, tvgId);
      cur = {
        id: (sourceId === "custom" ? sourceId + "_" + outChannels.length : (tvgId || (sourceId + "_" + outChannels.length))),
        name: name || "Canal IPTV",
        country: country,
        group: group,
        groups: group.split(";").map(function (g) { return g.trim(); }).filter(Boolean),
        logo: logo,
        userAgent: ua,
        referrer: ref,
        source: sourceId,
        url: ""
      };
      continue;
    }

    if (line.indexOf("#EXTVLCOPT:") === 0 && cur) {
      var opt = line.slice(11).trim();
      if (opt.indexOf("http-user-agent=") === 0 && !cur.userAgent) {
        cur.userAgent = opt.slice(16).trim();
      } else if (opt.indexOf("http-referrer=") === 0 && !cur.referrer) {
        cur.referrer = opt.slice(14).trim();
      }
      continue;
    }

    if (line.charAt(0) === "#") continue;

    if (cur && /^https?:\/\//i.test(line)) {
      var isBlockedOrOff = /\[(?:geo-blocked|not 24\/7)\]/i.test(cur.name);
      if (!isBlockedOrOff && !NON_STREAM_HOST_RE.test(line) && !seenUrls[line]) {
        seenUrls[line] = 1;
        cur.url = line;
        cur._search = (cur.name + " " + cur.group + " " + cur.country + " " + cur.source).toLowerCase();
        outChannels.push(cur);
        added++;
      }
      cur = null;
    }
  }
  return added;
}

function buildIndexFromRaw(rawMap) {
  var channels = [];
  var seenUrls = Object.create(null);
  var sourceCounts = Object.create(null);
  var catCounts = Object.create(null);
  var countryCounts = Object.create(null);

  /* Free-TV primero (lista curada) o IPTV-Org primero: ponemos Free-TV y luego IPTV-Org
     para priorizar enlaces verificados de Free-TV cuando coinciden en URL, y ordenamos limpio. */
  for (var s = 0; s < SOURCES.length; s++) {
    var src = SOURCES[s];
    var txt = rawMap[src.id];
    sourceCounts[src.id] = txt ? parseM3UInto(txt, src.id, channels, seenUrls) : 0;
  }

  for (var i = 0; i < channels.length; i++) {
    var ch = channels[i];
    if (ch.country) {
      countryCounts[ch.country] = (countryCounts[ch.country] || 0) + 1;
    }
    for (var g = 0; g < ch.groups.length; g++) {
      var gn = ch.groups[g];
      catCounts[gn] = (catCounts[gn] || 0) + 1;
    }
  }

  var categories = Object.keys(catCounts)
    .map(function (k) { return { name: k, count: catCounts[k] }; })
    .sort(function (a, b) { return b.count - a.count; });

  var countries = Object.keys(countryCounts)
    .map(function (k) { return { code: k, count: countryCounts[k] }; })
    .sort(function (a, b) { return b.count - a.count; });

  return {
    at: Date.now(),
    channels: channels,
    categories: categories,
    countries: countries,
    sourceCounts: sourceCounts
  };
}

function ensureIndex(forceRefresh, done) {
  if (!forceRefresh && cache && (Date.now() - cache.at) < CACHE_MS) {
    return done(null, cache);
  }
  if (inFlight) {
    inFlight.push(done);
    return;
  }
  inFlight = [done];

  var rawMap = Object.create(null);
  var errors = [];
  var pending = SOURCES.length;

  function onOneDone() {
    pending--;
    if (pending > 0) return;
    var waiters = inFlight;
    inFlight = null;

    var hasAny = false;
    for (var k in rawMap) { if (rawMap[k]) { hasAny = true; break; } }
    if (!hasAny) {
      if (cache) {
        for (var c = 0; c < waiters.length; c++) waiters[c](null, cache);
        return;
      }
      var err = errors[0] || new Error("No se pudieron cargar las listas IPTV");
      for (var e = 0; e < waiters.length; e++) waiters[e](err);
      return;
    }

    var parsed;
    try {
      parsed = buildIndexFromRaw(rawMap);
    } catch (parseErr) {
      for (var p = 0; p < waiters.length; p++) waiters[p](parseErr);
      return;
    }
    cache = parsed;
    for (var w = 0; w < waiters.length; w++) waiters[w](null, cache);
  }

  for (var i = 0; i < SOURCES.length; i++) {
    (function (src) {
      fetchTextFollowing(src.url, function (err, text) {
        if (err) errors.push(err);
        else rawMap[src.id] = text;
        onOneDone();
      });
    })(SOURCES[i]);
  }
}

function channels(params, done) {
  var p = params || {};
  var query = String(p.query || p.q || "").trim().toLowerCase();
  var country = String(p.country || "ALL").trim().toUpperCase();
  var category = String(p.category || "ALL").trim().toLowerCase();
  var source = String(p.source || "ALL").trim().toLowerCase();
  var offset = Math.max(0, parseInt(p.offset, 10) || 0);
  var limit = Math.max(10, Math.min(120, parseInt(p.limit, 10) || 60));
  var refresh = !!p.refresh;

  ensureIndex(refresh, function (err, idx) {
    if (err) return done(err);
    var all = idx.channels;
    var filtered = [];
    for (var i = 0; i < all.length; i++) {
      var ch = all[i];
      if (source && source !== "all" && ch.source !== source) continue;
      if (country && country !== "ALL") {
        if (country === "LATAM") {
          if (!LATAM_ES_SET[ch.country]) continue;
        } else if (ch.country !== country) {
          continue;
        }
      }
      if (category && category !== "all") {
        var catMatch = false;
        for (var g = 0; g < ch.groups.length; g++) {
          if (ch.groups[g].toLowerCase() === category) { catMatch = true; break; }
        }
        if (!catMatch) continue;
      }
      if (query && ch._search.indexOf(query) < 0) continue;
      filtered.push(ch);
    }

    var slice = filtered.slice(offset, offset + limit).map(function (ch) {
      return {
        id: ch.id,
        name: ch.name,
        country: ch.country,
        group: ch.group,
        logo: ch.logo,
        source: ch.source,
        url: ch.url,
        userAgent: ch.userAgent,
        referrer: ch.referrer
      };
    });

    done(null, {
      total: filtered.length,
      totalAll: all.length,
      sourceCounts: idx.sourceCounts,
      offset: offset,
      limit: limit,
      hasMore: offset + slice.length < filtered.length,
      updatedAt: idx.at,
      categories: idx.categories.slice(0, 35),
      countries: idx.countries.slice(0, 50),
      channels: slice
    });
  });
}

function probeStream(targetUrl, headers, done) {
  var hops = 0;
  function step(u) {
    var parsed;
    try { parsed = urlmod.parse(u); } catch (e) { return done(e); }
    var isHttp = parsed.protocol === "http:";
    var client = isHttp ? http : https;
    var reqHeaders = {};
    for (var k in headers) reqHeaders[k] = headers[k];
    reqHeaders.Accept = "*/*";
    var baseOpts = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (isHttp ? 80 : 443),
      path: parsed.path,
      method: "GET",
      headers: reqHeaders,
      rejectUnauthorized: false
    };
    var doRequest = function (opts) {
      opts.rejectUnauthorized = false;
      opts.timeout = 9000;
      var finished = false;
      function finish(err, finalUrl) {
        if (finished) return;
        finished = true;
        done(err, finalUrl);
      }
      var req = client.request(opts, function (res) {
        var code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          var nextUrl = urlmod.resolve(u, res.headers.location);
          res.destroy();
          hops++;
          if (hops > 5) return finish(new Error("Demasiadas redirecciones en la señal"));
          return step(nextUrl);
        }
        if (code >= 200 && code < 300) {
          var ct = String(res.headers["content-type"] || "").toLowerCase();
          if (ct.indexOf("text/html") >= 0) {
            res.destroy();
            return finish(new Error("Este canal devolvió una página web en vez de video. Prueba otro canal."));
          }
          var headBuf = "";
          var checked = false;
          res.on("data", function (chunk) {
            if (checked) return;
            headBuf += chunk.toString("utf8");
            if (headBuf.length >= 256) {
              checked = true;
              res.destroy();
              var trimmed = headBuf.replace(/^\uFEFF/, "").trim();
              if (/^<!doctype|^<html/i.test(trimmed)) {
                return finish(new Error("Este canal devolvió HTML en vez de video. Prueba otro canal."));
              }
              finish(null, u);
            }
          });
          res.on("end", function () {
            if (checked) return;
            checked = true;
            var trimmed = headBuf.replace(/^\uFEFF/, "").trim();
            if (!trimmed || /^<!doctype|^<html/i.test(trimmed)) {
              return finish(new Error("Este canal está vacío o sin señal activa. Prueba otro canal."));
            }
            finish(null, u);
          });
          res.on("error", function () {
            if (!checked) { checked = true; finish(null, u); }
          });
          return;
        }
        res.destroy();
        if (code === 403 || code === 451) {
          return finish(new Error("Canal bloqueado por región o servidor (HTTP " + code + "). Prueba otro canal."));
        }
        return finish(new Error("Canal fuera de línea temporalmente (HTTP " + code + "). Prueba otro canal."));
      });
      req.setTimeout(9000, function () {
        try { req.abort(); } catch (_) {}
        finish(new Error("El canal tardó demasiado en responder (timeout 9s). Prueba otro canal."));
      });
      req.on("error", function () {
        finish(new Error("No se pudo conectar con el servidor de este canal. Prueba otro canal."));
      });
      req.end();
    };
    if (dnsx && typeof dnsx.prepare === "function") {
      dnsx.prepare(baseOpts, function (perr, prepared) {
        doRequest(perr || !prepared ? baseOpts : prepared);
      });
    } else {
      doRequest(baseOpts);
    }
  }
  step(targetUrl);
}

function play(params, done) {
  var p = params || {};
  var rawUrl = String(p.url || "").trim();
  if (!/^https?:\/\//i.test(rawUrl)) {
    return done(new Error("URL de canal IPTV inválida"));
  }
  var headers = {
    "User-Agent": String(p.userAgent || "").trim() || DEFAULT_UA
  };
  var ref = String(p.referrer || "").trim();
  if (ref) {
    headers.Referer = ref;
    try {
      var rp = urlmod.parse(ref);
      if (rp && rp.protocol && rp.host) headers.Origin = rp.protocol + "//" + rp.host;
    } catch (_) {}
  }

  function finishWith(finalUrl, usedHeaders) {
    proxy.start(function (perr) {
      if (perr) return done(perr);
      var useUrl = finalUrl || rawUrl;
      var tok = proxy.add(useUrl, usedHeaders, 0, "", [], true, false);
      var suffix = /\.(?:ts|m2ts)(?:$|[?#])/i.test(useUrl) ? "/stream.ts" : "/playlist.m3u8";
      var playUrl = proxy.baseUrl() + "/media/" + tok + suffix;
      done(null, {
        url: playUrl,
        directUrl: useUrl,
        isLive: true
      });
    });
  }

  probeStream(rawUrl, headers, function (probeErr, finalUrl) {
    if (!probeErr) return finishWith(finalUrl, headers);
    if (probeErr && /HTTP 403/i.test(String(probeErr.message || ""))) {
      var vlcHeaders = { "User-Agent": "VLC/3.0.20 LibVLC/3.0.20" };
      return probeStream(rawUrl, vlcHeaders, function (err2, finalUrl2) {
        if (!err2) return finishWith(finalUrl2, vlcHeaders);
        done(probeErr);
      });
    }
    done(probeErr);
  });
}

function custom(params, done) {
  var p = params || {};
  var useSaved = p.saved === true || p.saved === "true";
  var listUrl = normalizeListUrl(String(p.url || "").trim());
  if (!useSaved && !/^https?:\/\//i.test(listUrl)) {
    return done(new Error("El enlace de la lista debe empezar con http:// o https://"));
  }
  var savedPath = path.join(process.env.XUPER_DATA_DIR || process.env.XUPER_USERDATA_DIR || process.cwd(), "custom-playlist.m3u");
  var cacheKey = listUrl;
  var savedText = "";
  if (useSaved) {
    try {
      var stat = fs.statSync(savedPath);
      if (stat.size > 5 * 1024 * 1024) return done(new Error("La lista M3U guardada supera el límite de 5 MB."));
      savedText = fs.readFileSync(savedPath, "utf8");
      cacheKey = "saved:" + crypto.createHash("sha1").update(savedText).digest("hex");
    } catch (_) {
      return done(new Error("No hay una lista M3U pegada guardada en este PC."));
    }
  }
  var query = String(p.query || p.q || "").trim().toLowerCase();
  var category = String(p.category || "ALL").trim().toLowerCase();
  var offset = Math.max(0, parseInt(p.offset, 10) || 0);
  var limit = Math.max(10, Math.min(4000, parseInt(p.limit, 10) || 60));

  function respond(entry) {
    var filtered = [];
    for (var i = 0; i < entry.channels.length; i++) {
      var ch = entry.channels[i];
      if (category && category !== "all") {
        var ok = false;
        for (var g = 0; g < ch.groups.length; g++) {
          if (ch.groups[g].toLowerCase() === category) { ok = true; break; }
        }
        if (!ok) continue;
      }
      if (query && ch._search.indexOf(query) < 0) continue;
      filtered.push(ch);
    }
    var page = filtered.slice(offset, offset + limit).map(function (ch) {
      return { id: ch.id, name: ch.name, country: ch.country, group: ch.group, logo: ch.logo, source: "custom", url: ch.url, userAgent: ch.userAgent, referrer: ch.referrer };
    });
    var cats = {};
    entry.channels.forEach(function (ch) { ch.groups.forEach(function (g) { cats[g] = (cats[g] || 0) + 1; }); });
    done(null, {
      total: filtered.length,
      totalAll: entry.channels.length,
      offset: offset,
      limit: limit,
      hasMore: offset + page.length < filtered.length,
      categories: Object.keys(cats).map(function (k) { return { name: k, count: cats[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 60),
      channels: page
    });
  }

  var hit = customCache[cacheKey];
  if (!p.refresh && hit && (Date.now() - hit.at) < CACHE_MS) return respond(hit);
  var readDone = function (err, text) {
    if (err) return done(err);
    if (!/#EXTM3U|#EXTINF/i.test(String(text || "").slice(0, 4000))) {
      return done(new Error("El enlace no devolvió una lista M3U válida."));
    }
    var chans = [];
    parseM3UInto(text, "custom", chans, Object.create(null));
    var entry = { at: Date.now(), channels: chans };
    customCache[cacheKey] = entry;
    respond(entry);
  };
  if (useSaved) {
    readDone(null, savedText);
  } else {
    fetchTextFollowing(listUrl, readDone);
  }
}

module.exports = {
  channels: channels,
  custom: custom,
  play: play,
  SOURCES: SOURCES
};
