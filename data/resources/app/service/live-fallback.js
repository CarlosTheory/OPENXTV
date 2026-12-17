"use strict";
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");
const tvplus = require("./tvplus");
const argentina = require("./tigre-argentina");

const BUNDLED_BACKUP_DIR = path.join(__dirname, "catalog-backup");
const USER_BACKUP_DIR = path.join(process.env.XUPER_USERDATA_DIR || __dirname, "catalog-backup");
const USER_CUSTOM_FILE = path.join(process.env.XUPER_USERDATA_DIR || __dirname, "custom-sources.json");
const BUNDLED_CUSTOM_FILE = path.join(BUNDLED_BACKUP_DIR, "custom-sources.json");

function loadCustomSources() {
  const files = USER_CUSTOM_FILE === BUNDLED_CUSTOM_FILE ? [BUNDLED_CUSTOM_FILE] : [USER_CUSTOM_FILE, BUNDLED_CUSTOM_FILE];
  for (const file of files) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.sources)) return parsed.sources;
      }
    } catch (_) {}
  }
  return [];
}

function saveCustomSources(list) {
  const safe = Array.isArray(list) ? list : [];
  const payload = JSON.stringify({ updatedAt: Date.now(), sources: safe }, null, 2);
  const targets = USER_CUSTOM_FILE === BUNDLED_CUSTOM_FILE ? [BUNDLED_CUSTOM_FILE] : [USER_CUSTOM_FILE, BUNDLED_CUSTOM_FILE];
  for (const file of targets) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, payload, "utf8");
    } catch (_) {}
  }
}

function makeBadgeDataUri(name) {
  const clean = String(name || "TV").trim();
  const u = clean.toUpperCase();
  let bg1 = "#1e293b", bg2 = "#0f172a", line1 = "", line2 = "";

  if (/ESPN\s*PREMIUM/i.test(clean)) {
    bg1 = "#c8102e"; bg2 = "#6b0617"; line1 = "ESPN"; line2 = "PREMIUM";
  } else if (/ESPN\s*([2-7])\s*M[EÉ]XICO/i.test(clean)) {
    const m = clean.match(/ESPN\s*([2-7])/i);
    bg1 = "#b91c1c"; bg2 = "#450a0a"; line1 = "ESPN " + m[1]; line2 = "MX";
  } else if (/ESPN\s*M[EÉ]XICO/i.test(clean)) {
    bg1 = "#b91c1c"; bg2 = "#450a0a"; line1 = "ESPN"; line2 = "MX";
  } else if (/ESPN\s*([2-7])/i.test(clean)) {
    const m = clean.match(/ESPN\s*([2-7])/i);
    bg1 = "#dc2626"; bg2 = "#7f1d1d"; line1 = "ESPN"; line2 = m[1];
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
    bg1 = "#1e40af"; bg2 = "#0f172a"; line1 = "FOX"; line2 = "SPORTS";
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
    const words = u.replace(/[^A-Z0-9ÁÉÍÓÚÑ\s]/g, " ").trim().split(/\s+/).filter(Boolean);
    line1 = (words[0] || "TV").slice(0, 6);
    line2 = words[1] ? words[1].slice(0, 6) : "LIVE";
    let hash = 0;
    for (let i = 0; i < u.length; i++) hash = ((hash << 5) - hash) + u.charCodeAt(i);
    const palettes = [
      ["#2563eb", "#1e3a8a"], ["#0891b2", "#164e63"], ["#059669", "#064e3b"],
      ["#d97706", "#78350f"], ["#9333ea", "#4c1d95"], ["#e11d48", "#881337"]
    ];
    const pal = palettes[Math.abs(hash) % palettes.length];
    bg1 = pal[0]; bg2 = pal[1];
  }

  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64" viewBox="0 0 96 64">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="' + bg1 + '"/><stop offset="100%" stop-color="' + bg2 + '"/>' +
    '</linearGradient></defs>' +
    '<rect width="96" height="64" rx="10" fill="url(#g)"/>' +
    '<text x="48" y="' + (line2 ? "30" : "39") + '" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="900" font-size="' + (line1.length > 5 ? "16" : "20") + '" fill="#ffffff">' + esc(line1) + '</text>' +
    (line2 ? '<text x="48" y="49" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="800" font-size="13" fill="rgba(255,255,255,0.9)">' + esc(line2) + '</text>' : "") +
    '</svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg, "utf8").toString("base64");
}

const CAT_ALL = "fb_all";
const CAT_FUTBOL_AR = "fb_futbol_ar";
const CAT_AR_TIGRE_ALL = "fb_ar_tigre_all";
const CAT_TVPLUS = "fb_tvplus";

const AR_CAT_MAP = [
  { id: "fb_ar_deportes", match: "DEPORTES", name: "Argentina · Deportes" },
  { id: "fb_ar_aire", match: "CANALES DE AIRE", name: "Argentina · Aire" },
  { id: "fb_ar_noticias", match: "NOTICIAS", name: "Argentina · Noticias" },
  { id: "fb_ar_cine", match: "CINE Y SERIES", name: "Argentina · Cine y Series" },
  { id: "fb_ar_infantil", match: "INFANTILES", name: "Argentina · Infantiles" },
  { id: "fb_ar_musica", match: "MÚSICA", name: "Argentina · Música" },
  { id: "fb_ar_regional", match: "CANALES REGIONALES Y LOCALES", name: "Argentina · Regionales" },
  { id: "fb_ar_otros", match: "OTROS CANALES", name: "Argentina · Variedades" }
];

const IPTV_CAT_MAP = [
  { id: "fb_iptv_latam", name: "Latinoamérica (Español)", url: "https://iptv-org.github.io/iptv/languages/spa.m3u" },
  { id: "fb_iptv_es", name: "España · TDT y Nacionales", url: "https://iptv-org.github.io/iptv/countries/es.m3u" },
  { id: "fb_iptv_mx", name: "México · TV Abierta y Cable", url: "https://iptv-org.github.io/iptv/countries/mx.m3u" },
  { id: "fb_iptv_co", name: "Colombia · Nacionales", url: "https://iptv-org.github.io/iptv/countries/co.m3u" },
  { id: "fb_iptv_cl", name: "Chile · Televisión Nacional", url: "https://iptv-org.github.io/iptv/countries/cl.m3u" },
  { id: "fb_iptv_pe", name: "Perú · Nacionales", url: "https://iptv-org.github.io/iptv/countries/pe.m3u" },
  { id: "fb_iptv_uy", name: "Uruguay · Nacionales", url: "https://iptv-org.github.io/iptv/countries/uy.m3u" },
  { id: "fb_iptv_ec", name: "Ecuador · Nacionales", url: "https://iptv-org.github.io/iptv/countries/ec.m3u" },
  { id: "fb_iptv_ve", name: "Venezuela · Nacionales", url: "https://iptv-org.github.io/iptv/countries/ve.m3u" },
  { id: "fb_iptv_ve_freetv", name: "Venezuela · Free-TV", url: "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_venezuela.m3u8" },
  { id: "fb_iptv_bo", name: "Bolivia · Nacionales", url: "https://iptv-org.github.io/iptv/countries/bo.m3u" },
  { id: "fb_iptv_py", name: "Paraguay · Nacionales", url: "https://iptv-org.github.io/iptv/countries/py.m3u" },
  { id: "fb_iptv_cr", name: "Costa Rica · Nacionales", url: "https://iptv-org.github.io/iptv/countries/cr.m3u" },
  { id: "fb_iptv_pa", name: "Panamá · Nacionales", url: "https://iptv-org.github.io/iptv/countries/pa.m3u" },
  { id: "fb_iptv_do", name: "República Dominicana", url: "https://iptv-org.github.io/iptv/countries/do.m3u" },
  { id: "fb_iptv_pr", name: "Puerto Rico", url: "https://iptv-org.github.io/iptv/countries/pr.m3u" },
  { id: "fb_iptv_gt", name: "Guatemala", url: "https://iptv-org.github.io/iptv/countries/gt.m3u" },
  { id: "fb_iptv_hn", name: "Honduras", url: "https://iptv-org.github.io/iptv/countries/hn.m3u" },
  { id: "fb_iptv_sv", name: "El Salvador", url: "https://iptv-org.github.io/iptv/countries/sv.m3u" },
  { id: "fb_iptv_ni", name: "Nicaragua", url: "https://iptv-org.github.io/iptv/countries/ni.m3u" },
  { id: "fb_iptv_us", name: "Estados Unidos", url: "https://iptv-org.github.io/iptv/countries/us.m3u" },
  { id: "fb_iptv_br", name: "Brasil", url: "https://iptv-org.github.io/iptv/countries/br.m3u" },
  { id: "fb_iptv_it", name: "Italia", url: "https://iptv-org.github.io/iptv/countries/it.m3u" },
  { id: "fb_iptv_fr", name: "Francia", url: "https://iptv-org.github.io/iptv/countries/fr.m3u" },
  { id: "fb_iptv_uk", name: "Reino Unido", url: "https://iptv-org.github.io/iptv/countries/uk.m3u" },
  { id: "fb_iptv_movies", name: "Cine y Películas 24/7", url: "https://iptv-org.github.io/iptv/categories/movies.m3u" },
  { id: "fb_iptv_series", name: "Series y Maratones 24/7", url: "https://iptv-org.github.io/iptv/categories/series.m3u" },
  { id: "fb_iptv_sports", name: "Deportes Internacionales", url: "https://iptv-org.github.io/iptv/categories/sports.m3u" },
  { id: "fb_iptv_news", name: "Noticias Internacionales", url: "https://iptv-org.github.io/iptv/categories/news.m3u" },
  { id: "fb_iptv_animation", name: "Animación y Caricaturas 24/7", url: "https://iptv-org.github.io/iptv/categories/animation.m3u" },
  { id: "fb_iptv_documentary", name: "Documentales y Ciencia", url: "https://iptv-org.github.io/iptv/categories/documentary.m3u" },
  { id: "fb_iptv_music", name: "Música y Conciertos", url: "https://iptv-org.github.io/iptv/categories/music.m3u" }
];

function readDiskBackup(id) {
  const dirs = USER_BACKUP_DIR === BUNDLED_BACKUP_DIR ? [BUNDLED_BACKUP_DIR] : [USER_BACKUP_DIR, BUNDLED_BACKUP_DIR];
  for (const dir of dirs) {
    try {
      const file = path.join(dir, id + ".json");
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (parsed && Array.isArray(parsed.channels) && parsed.channels.length) {
          return parsed.channels;
        }
      }
    } catch (_) {}
  }
  return null;
}

function writeDiskBackup(id, channels) {
  if (!Array.isArray(channels) || !channels.length) return;
  try {
    fs.mkdirSync(USER_BACKUP_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(USER_BACKUP_DIR, id + ".json"),
      JSON.stringify({ id, updatedAt: Date.now(), count: channels.length, channels })
    );
  } catch (_) {}
}

const IPTV_CACHE_TTL_MS = 15 * 60 * 1000;
const iptvCache = new Map();

function fetchTextUrl(rawUrl, hops) {
  const left = typeof hops === "number" ? hops : 4;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (e) {
      return reject(new Error("URL inválida"));
    }
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.request(
      parsed,
      {
        method: "GET",
        rejectUnauthorized: false,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "Accept-Encoding": "identity"
        }
      },
      res => {
        const st = res.statusCode || 0;
        if (st >= 300 && st < 400 && res.headers.location && left > 0) {
          res.resume();
          try {
            return fetchTextUrl(new URL(res.headers.location, parsed).toString(), left - 1).then(resolve, reject);
          } catch (e) {
            return reject(e);
          }
        }
        if (st < 200 || st >= 300) {
          res.resume();
          return reject(new Error("HTTP " + st));
        }
        const chunks = [];
        res.on("data", c => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error("Timeout al descargar lista M3U"));
    });
    req.end();
  });
}

function parseM3uList(text, spec) {
  const lines = String(text || "").split(/\r?\n/);
  const out = [];
  const seen = new Set();
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      let comma = -1;
      let inQ = "";
      for (let ci = 8; ci < line.length; ci++) {
        const ch = line[ci];
        if (inQ) { if (ch === inQ) inQ = ""; }
        else if (ch === '"' || ch === "'") inQ = ch;
        else if (ch === ",") { comma = ci; break; }
      }
      if (comma < 0) comma = line.lastIndexOf(",");
      const meta = comma > 0 ? line.slice(8, comma) : line.slice(8);
      const name = (comma > 0 ? line.slice(comma + 1).trim() : "") || "Canal TV";
      const logoMatch = /tvg-logo="([^"]+)"/i.exec(meta);
      const groupMatch = /group-title="([^"]+)"/i.exec(meta);
      const rawLogo = logoMatch ? logoMatch[1].trim() : "";
      const safeLogo = /^https?:\/\/[^()'"\s]+$/i.test(rawLogo) ? rawLogo : "";
      cur = {
        name,
        logo: safeLogo || makeBadgeDataUri(name),
        group: groupMatch ? groupMatch[1].trim() : spec.name
      };
    } else if (!line.startsWith("#") && /^https?:\/\//i.test(line)) {
      if (seen.has(line)) {
        cur = null;
        continue;
      }
      seen.add(line);
      const info = cur || { name: "Canal " + (out.length + 1), logo: makeBadgeDataUri("TV"), group: spec.name };
      out.push({
        channelCode: spec.id + "_" + (out.length + 1),
        name: info.name,
        channelNumber: out.length + 1,
        logo: info.logo,
        streamUrl: line,
        category: info.group || spec.name,
        source: "iptv"
      });
      cur = null;
    }
  }
  return out;
}

function parseJsonApiList(text, spec) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    return null;
  }
  const arr = Array.isArray(data)
    ? data
    : (data && (Array.isArray(data.channels) ? data.channels
      : Array.isArray(data.items) ? data.items
      : Array.isArray(data.list) ? data.list
      : Array.isArray(data.data) ? data.data
      : Array.isArray(data.streams) ? data.streams : null));
  if (!arr || !arr.length) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it || typeof it !== "object") continue;
    const rawUrl = String(it.streamUrl || it.stream_url || it.url || it.src || it.link || it.m3u8 || "").trim();
    if (!/^https?:\/\//i.test(rawUrl) || seen.has(rawUrl)) continue;
    seen.add(rawUrl);
    const name = String(it.name || it.title || it.channel || ("Canal " + (out.length + 1))).trim();
    const rawLogo = String(it.logo || it.tvg_logo || it.stream_icon || it.icon || it.image || "").trim();
    const safeLogo = /^https?:\/\/[^()'"\s]+$/i.test(rawLogo) ? rawLogo : "";
    out.push({
      channelCode: spec.id + "_" + (out.length + 1),
      name,
      channelNumber: out.length + 1,
      logo: safeLogo || makeBadgeDataUri(name),
      streamUrl: rawUrl,
      category: String(it.category || it.group || spec.name),
      source: "custom"
    });
  }
  return out;
}

function parseAnySource(text, spec) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const jsonList = parseJsonApiList(trimmed, spec);
    if (Array.isArray(jsonList)) return jsonList;
  }
  if (trimmed.includes("#EXTINF") || trimmed.startsWith("#EXTM3U")) {
    // Check if it's a single HLS media/master playlist rather than an IPTV channel list
    const hasSegments = trimmed.includes("#EXT-X-TARGETDURATION") || trimmed.includes("#EXT-X-STREAM-INF");
    if (hasSegments) {
      return [{
        channelCode: spec.id + "_1",
        name: spec.name,
        channelNumber: 1,
        logo: makeBadgeDataUri(spec.name),
        streamUrl: spec.url,
        category: spec.name,
        source: "custom"
      }];
    }
    return parseM3uList(trimmed, spec);
  }
  // Plain list of URLs (one per line)
  const urls = trimmed.split(/\r?\n/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
  if (urls.length) {
    return urls.map((u, idx) => ({
      channelCode: spec.id + "_" + (idx + 1),
      name: urls.length === 1 ? spec.name : (spec.name + " #" + (idx + 1)),
      channelNumber: idx + 1,
      logo: makeBadgeDataUri(spec.name),
      streamUrl: u,
      category: spec.name,
      source: "custom"
    }));
  }
  return [];
}

function getCustomSourceChannels(spec) {
  const cached = iptvCache.get(spec.id);
  if (cached && Date.now() - cached.at < IPTV_CACHE_TTL_MS && Array.isArray(cached.channels) && cached.channels.length) {
    return Promise.resolve(cached.channels);
  }
  // Direct non-playlist stream URL (.ts / .mp4) -> no need to download body
  if (/\.(?:ts|mp4|mkv|webm)(?:$|[?#])/i.test(spec.url)) {
    const single = [{
      channelCode: spec.id + "_1",
      name: spec.name,
      channelNumber: 1,
      logo: makeBadgeDataUri(spec.name),
      streamUrl: spec.url,
      category: spec.name,
      source: "custom"
    }];
    iptvCache.set(spec.id, { at: Date.now(), channels: single });
    writeDiskBackup(spec.id, single);
    return Promise.resolve(single);
  }
  return fetchTextUrl(spec.url)
    .then(text => {
      const channels = parseAnySource(text, spec);
      if (channels.length) {
        iptvCache.set(spec.id, { at: Date.now(), channels });
        writeDiskBackup(spec.id, channels);
        return channels;
      }
      const backup = readDiskBackup(spec.id);
      if (backup) {
        iptvCache.set(spec.id, { at: Date.now(), channels: backup });
        return backup;
      }
      return [];
    })
    .catch(err => {
      const backup = readDiskBackup(spec.id);
      if (backup) {
        iptvCache.set(spec.id, { at: Date.now(), channels: backup });
        return backup;
      }
      throw err;
    });
}

async function addCustomSource(name, rawUrl) {
  const cleanUrl = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error("La URL debe empezar con http:// o https://");
  }
  const cleanName = String(name || "").trim() || "Mi Lista";
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 20) || "lista";
  const id = "fb_custom_" + slug + "_" + Date.now().toString(36);
  const spec = { id, name: cleanName, url: cleanUrl, addedAt: Date.now(), count: 0 };
  const channels = await getCustomSourceChannels(spec);
  if (!channels.length) {
    throw new Error("No se encontraron canales válidos en esa URL (soporta M3U/M3U8, API JSON o enlace de stream directo).");
  }
  spec.count = channels.length;
  const list = loadCustomSources().filter(s => s && s.url !== cleanUrl);
  list.unshift(spec);
  saveCustomSources(list);
  return { source: spec, count: channels.length };
}

function removeCustomSource(id) {
  const target = String(id || "").trim();
  const list = loadCustomSources();
  const next = list.filter(s => s && s.id !== target);
  saveCustomSources(next);
  iptvCache.delete(target);
  return next;
}

function getIptvChannels(spec) {
  const cached = iptvCache.get(spec.id);
  if (cached && Date.now() - cached.at < IPTV_CACHE_TTL_MS && Array.isArray(cached.channels) && cached.channels.length) {
    return Promise.resolve(cached.channels);
  }
  return fetchTextUrl(spec.url)
    .then(text => {
      const channels = parseM3uList(text, spec);
      if (channels.length) {
        iptvCache.set(spec.id, { at: Date.now(), channels });
        writeDiskBackup(spec.id, channels);
        return channels;
      }
      const backup = readDiskBackup(spec.id);
      if (backup) {
        iptvCache.set(spec.id, { at: Date.now(), channels: backup });
        return backup;
      }
      return [];
    })
    .catch(err => {
      const backup = readDiskBackup(spec.id);
      if (backup) {
        iptvCache.set(spec.id, { at: Date.now(), channels: backup });
        return backup;
      }
      throw err;
    });
}

function tvplusChannels() {
  const list = Array.isArray(tvplus.channels) ? tvplus.channels : [];
  return list.map((ch, idx) => ({
    channelCode: "tvplus:" + ch.code,
    name: ch.name,
    channelNumber: idx + 1,
    logo: makeBadgeDataUri(ch.name),
    streamUrl: "tvplus:" + ch.code,
    category: "Deportes (TvPlus)",
    source: "tvplus"
  }));
}

const arChannelMeta = new Map();

function mapArgentinaChannel(ch, idx) {
  const safeExternal = ch.logo && /^https?:\/\/[^()'"\s]+$/i.test(ch.logo) ? ch.logo : "";
  let streamUrl = ch.url || "";
  // Known dead 403 mirror for Argentina ESPN Premium -> route to working TvPlus ESPN Premium while keeping its logo
  if (/espn\s*premium/i.test(ch.name || "") && /45\.134\.141\.161/i.test(streamUrl)) {
    streamUrl = "tvplus:espnpremiumlat";
  }
  const channelCode = "ar_" + (ch.id || idx);
  const backupUrls = Array.isArray(ch.sources) ? ch.sources.slice(1).map(s => ({ url: s.url, headers: s.headers || {} })) : [];
  const headers = ch.headers || {};
  try {
    if (arChannelMeta.size > 800) arChannelMeta.clear();
    arChannelMeta.set(channelCode, { headers, backupUrls });
  } catch (_) {}
  return {
    channelCode: channelCode,
    name: ch.name || "Canal Argentina",
    channelNumber: 100 + idx,
    logo: safeExternal || makeBadgeDataUri(ch.name || "TV"),
    streamUrl: streamUrl,
    backupUrls: backupUrls,
    headers: headers,
    category: ch.category || "Argentina",
    source: "argentina"
  };
}

function isFallbackColumn(colId) {
  const s = String(colId || "");
  return s.startsWith("fb_") || s === "76182";
}

function getCategories(cb) {
  const cats = [
    { id: CAT_ALL, name: "Todos (TvPlus + Argentina)", code: CAT_ALL },
    { id: CAT_FUTBOL_AR, name: "Fútbol Argentina (HD + TvPlus)", code: CAT_FUTBOL_AR },
    { id: CAT_AR_TIGRE_ALL, name: "Argentina · Xuper Tigre (Todos)", code: CAT_AR_TIGRE_ALL },
    { id: CAT_TVPLUS, name: "Deportes en Vivo (TvPlus)", code: CAT_TVPLUS }
  ];
  const customList = loadCustomSources();
  for (const cs of customList) {
    if (cs && cs.id && cs.name) {
      cats.push({ id: cs.id, name: "★ " + cs.name, code: cs.id, isCustom: true });
    }
  }
  argentina.getArgentinaChannels(false, false)
    .then(data => {
      const present = new Set((data && data.categories || []).map(c => c.name));
      for (const spec of AR_CAT_MAP) {
        if (present.has(spec.match)) {
          cats.push({ id: spec.id, name: spec.name, code: spec.id });
        }
      }
      for (const spec of IPTV_CAT_MAP) {
        cats.push({ id: spec.id, name: spec.name, code: spec.id });
      }
      cb(null, cats);
    })
    .catch(() => {
      for (const spec of IPTV_CAT_MAP) {
        cats.push({ id: spec.id, name: spec.name, code: spec.id });
      }
      cb(null, cats);
    });
}

function getChannels(columnId, pageNum, pageSize, cb) {
  const col = String(columnId || CAT_ALL);
  const page = Math.max(1, parseInt(pageNum, 10) || 1);
  const size = Math.max(10, Math.min(100, parseInt(pageSize, 10) || 40));

  const customSpec = loadCustomSources().find(s => s && s.id === col);
  if (customSpec) {
    return getCustomSourceChannels(customSpec)
      .then(list => {
        const start = (page - 1) * size;
        const slice = list.slice(start, start + size);
        cb(null, slice, start + slice.length < list.length);
      })
      .catch(err => cb(err, [], false));
  }

  const iptvSpec = IPTV_CAT_MAP.find(s => s.id === col);
  if (iptvSpec) {
    return getIptvChannels(iptvSpec)
      .then(list => {
        const start = (page - 1) * size;
        const slice = list.slice(start, start + size);
        cb(null, slice, start + slice.length < list.length);
      })
      .catch(err => cb(err, [], false));
  }

  const sports = tvplusChannels();
  if (col === CAT_TVPLUS) {
    const start = (page - 1) * size;
    const slice = sports.slice(start, start + size);
    return cb(null, slice, start + slice.length < sports.length);
  }

  argentina.getArgentinaChannels(false, false)
    .then(data => {
      const arRaw = (data && Array.isArray(data.channels)) ? data.channels : [];
      const aliveOnly = arRaw.filter(ch => ch && ch.url && ch.alive !== false);
      let combined;
      if (col === CAT_FUTBOL_AR) {
        const arSports = aliveOnly.filter(ch => ch.category === "DEPORTES").map(mapArgentinaChannel);
        const arFootballTvPlus = sports.filter(ch => /espn|tyc|dsports|directv|fox/i.test(ch.name || ""));
        combined = arSports.concat(arFootballTvPlus);
      } else if (col === CAT_AR_TIGRE_ALL) {
        combined = aliveOnly.map(mapArgentinaChannel);
      } else if (col === CAT_ALL || col === "76182" || col === "") {
        combined = sports.concat(aliveOnly.map(mapArgentinaChannel));
      } else {
        const spec = AR_CAT_MAP.find(s => s.id === col);
        const filtered = spec ? aliveOnly.filter(ch => ch.category === spec.match) : aliveOnly;
        combined = filtered.map(mapArgentinaChannel);
      }
      const start = (page - 1) * size;
      const slice = combined.slice(start, start + size);
      cb(null, slice, start + slice.length < combined.length);
    })
    .catch(() => {
      const start = (page - 1) * size;
      const slice = sports.slice(start, start + size);
      cb(null, slice, start + slice.length < sports.length);
    });
}

function getAllArgentinaChannels(cb) {
  argentina.getArgentinaChannels(false, false)
    .then(data => {
      const arRaw = (data && Array.isArray(data.channels)) ? data.channels : [];
      const aliveOnly = arRaw.filter(ch => ch && ch.url && ch.alive !== false);
      cb(null, aliveOnly.map(mapArgentinaChannel));
    })
    .catch(err => cb(err, []));
}

module.exports = {
  isFallbackColumn,
  getCategories,
  getChannels,
  getAllArgentinaChannels,
  getRawArgentina: argentina.getArgentinaChannels,
  getChannelMeta: function (code) { return arChannelMeta.get(String(code || "")) || null; },
  listCustomSources: loadCustomSources,
  addCustomSource,
  removeCustomSource
};
