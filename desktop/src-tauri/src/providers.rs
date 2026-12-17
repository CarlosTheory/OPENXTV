use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

const TIGRE_URL: &str = "https://raw.githubusercontent.com/compunilla/Tigre/refs/heads/main/lista.txt";
const TIGRE_FALLBACK_EMBEDDED: &str = include_str!("../resources/tigre-argentina.m3u");
const VE_FREETV_URL: &str =
    "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_venezuela.m3u8";
const CACHE_TTL: Duration = Duration::from_secs(10 * 60);

const IPTV_LISTS: &[(&str, &str, &str)] = &[
    ("fb_iptv_latam", "Latinoam?rica (Espa?ol)", "https://iptv-org.github.io/iptv/languages/spa.m3u"),
    ("fb_iptv_ar", "Argentina ? IPTV-Org", "https://iptv-org.github.io/iptv/countries/ar.m3u"),
    ("fb_iptv_ve", "Venezuela ? Nacionales", "https://iptv-org.github.io/iptv/countries/ve.m3u"),
    ("fb_iptv_es", "Espa?a ? TDT y Nacionales", "https://iptv-org.github.io/iptv/countries/es.m3u"),
    ("fb_iptv_mx", "M?xico ? TV Abierta y Cable", "https://iptv-org.github.io/iptv/countries/mx.m3u"),
    ("fb_iptv_co", "Colombia ? Nacionales", "https://iptv-org.github.io/iptv/countries/co.m3u"),
    ("fb_iptv_cl", "Chile ? Televisi?n Nacional", "https://iptv-org.github.io/iptv/countries/cl.m3u"),
    ("fb_iptv_pe", "Per? ? Nacionales", "https://iptv-org.github.io/iptv/countries/pe.m3u"),
    ("fb_iptv_uy", "Uruguay ? Nacionales", "https://iptv-org.github.io/iptv/countries/uy.m3u"),
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub channel_code: String,
    pub name: String,
    pub channel_number: u32,
    pub logo: String,
    pub stream_url: String,
    pub category: String,
    pub source: String,
}

#[derive(Clone, Debug, Default)]
pub struct ChannelMeta {
    pub headers: Vec<(String, String)>,
    pub backups: Vec<String>,
}

#[derive(Default)]
struct CacheEntry {
    at: Option<Instant>,
    channels: Vec<Channel>,
    groups: Vec<String>,
}

#[derive(Default)]
struct Inner {
    tigre: CacheEntry,
    ve: CacheEntry,
    iptv: HashMap<String, CacheEntry>,
    meta: HashMap<String, ChannelMeta>,
}

#[derive(Clone)]
pub struct Providers {
    client: reqwest::Client,
    inner: Arc<RwLock<Inner>>,
}

fn attr(re: &Regex, line: &str) -> Option<String> {
    re.captures(line)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
}

struct Pending {
    name: String,
    logo: String,
    group: String,
    headers: Vec<(String, String)>,
}

fn parse_m3u(text: &str, source: &str, code_prefix: &str) -> Vec<Channel> {
    let re_logo = Regex::new(r#"(?i)tvg-logo="([^"]*)""#).unwrap();
    let re_group = Regex::new(r#"(?i)group-title="([^"]*)""#).unwrap();
    let re_name_attr = Regex::new(r#"(?i)tvg-name="([^"]*)""#).unwrap();
    let mut out: Vec<Channel> = Vec::new();
    let mut pending: Option<Pending> = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXTINF") {
            let comma = line.rfind(',').unwrap_or(0);
            let name_from_line = if comma > 0 { line[comma + 1..].trim() } else { "" };
            let name = if !name_from_line.is_empty() {
                name_from_line.to_string()
            } else {
                attr(&re_name_attr, line).unwrap_or_else(|| "Canal TV".to_string())
            };
            let logo = attr(&re_logo, line).unwrap_or_default();
            let logo = if logo.starts_with("http://") || logo.starts_with("https://") {
                logo
            } else {
                String::new()
            };
            let group = attr(&re_group, line).unwrap_or_default();
            pending = Some(Pending {
                name: clean_name(&name),
                logo,
                group,
                headers: Vec::new(),
            });
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTVLCOPT:") {
            if let Some(p) = pending.as_mut() {
                let opt = rest.trim();
                if let Some(ua) = opt.strip_prefix("http-user-agent=") {
                    p.headers
                        .push(("User-Agent".to_string(), ua.trim().to_string()));
                } else if let Some(referrer) = opt.strip_prefix("http-referrer=") {
                    p.headers
                        .push(("Referer".to_string(), referrer.trim().to_string()));
                }
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        if !(line.starts_with("http://") || line.starts_with("https://")) {
            continue;
        }
        let Some(mut p) = pending.take() else {
            continue;
        };
        let mut url = line.to_string();
        if let Some(pipe) = url.find('|') {
            let tail = url[pipe + 1..].to_string();
            url = url[..pipe].trim().to_string();
            for (k, v) in url::form_urlencoded::parse(tail.as_bytes()) {
                let key = k.to_string();
                if key.eq_ignore_ascii_case("user-agent") {
                    p.headers.push(("User-Agent".to_string(), v.to_string()));
                } else if key.eq_ignore_ascii_case("referer")
                    || key.eq_ignore_ascii_case("referrer")
                {
                    p.headers.push(("Referer".to_string(), v.to_string()));
                }
            }
        }
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            continue;
        }
        if out.iter().any(|c| c.stream_url == url) {
            continue;
        }
        let idx = out.len() + 1;
        let group = if p.group.is_empty() {
            "General".to_string()
        } else {
            p.group
        };
        out.push(Channel {
            channel_code: format!("{code_prefix}_{idx}"),
            name: p.name,
            channel_number: idx as u32,
            logo: p.logo,
            stream_url: url,
            category: group.clone(),
            source: source.to_string(),
        });
        // temporary: headers attached below via meta
        if !p.headers.is_empty() {
            // encoded into a side map later by caller using channel code
            out.last_mut().unwrap().channel_code =
                format!("{}|h:{}", out.last().unwrap().channel_code, encode_headers(&p.headers));
        }
    }
    out
}

fn clean_name(name: &str) -> String {
    name.trim()
        .trim_end_matches(['Ⓢ', 'Ⓣ', 'Ⓨ', 'Ⓥ', 'Ⓖ'])
        .trim()
        .to_string()
}

fn encode_headers(headers: &[(String, String)]) -> String {
    headers
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("\x1f")
}

fn decode_headers(encoded: &str) -> Vec<(String, String)> {
    encoded
        .split('\x1f')
        .filter_map(|part| part.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn strip_headers(ch: &Channel) -> Channel {
    let mut c = ch.clone();
    if let Some((code, _)) = c.channel_code.split_once("|h:") {
        c.channel_code = code.to_string();
    }
    c
}

fn ve_fallback_m3u() -> &'static str {
    r#"#EXTM3U
#EXTINF:-1 tvg-logo="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ac/Venevisi%C3%B3n2007.svg/500px-Venevisi%C3%B3n2007.svg.png" group-title="Venezuela",Venevisión
http://177.234.249.178:8888/VENEVISION/index.m3u8
#EXTINF:-1 tvg-logo="https://upload.wikimedia.org/wikipedia/commons/c/c0/Televen_logo.PNG" group-title="Venezuela",Televen
http://181.78.8.199:8000/play/a09j/index.m3u8
#EXTINF:-1 tvg-logo="https://upload.wikimedia.org/wikipedia/en/4/47/Globovisi%C3%B3n_logo_2013.png" group-title="Venezuela",Globovisión
http://181.78.8.199:8000/play/a09k/index.m3u8
#EXTINF:-1 tvg-logo="https://upload.wikimedia.org/wikipedia/commons/9/98/Logo_de_VALE_TV.png" group-title="Venezuela",Vale TV
https://59d39900ebfb8.streamlock.net/valetv_480/valetv_480/playlist.m3u8
#EXTINF:-1 tvg-logo="https://upload.wikimedia.org/wikipedia/commons/8/82/TeleSUR.png" group-title="Venezuela",Telesur
https://raw.githubusercontent.com/BellezaEmporium/IPTV_Exception/master/channels/ve/telesur.m3u8
#EXTINF:-1 tvg-logo="https://intervenhosting.net/imagenes/latinatv.jpg" group-title="Venezuela",Latina TV
https://streamtv.latinamedios.com:3413/live/latinatvlive.m3u8
#EXTINF:-1 tvg-logo="https://intervenhosting.net/imagenes/itv.jpg" group-title="Venezuela",inter TV
https://streamtv.intervenhosting.net:3439/hybrid/play.m3u8
#EXTINF:-1 tvg-logo="https://intervenhosting.net/imagenes/aguacatetv.jpg" group-title="Venezuela",Aguacate TV
https://streamtv.intervenhosting.net:3040/hybrid/play.m3u8
#EXTINF:-1 tvg-logo="https://intervenhosting.net/imagenes/as3sporttv.jpg" group-title="Venezuela",AS3 Sport TV
https://streamtv.as3sport.online:3394/hybrid/play.m3u8
"#
}

impl Providers {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .redirect(reqwest::redirect::Policy::limited(6))
            .timeout(Duration::from_secs(15))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
            .build()
            .expect("reqwest client");
        Self {
            client,
            inner: Arc::new(RwLock::new(Inner::default())),
        }
    }

    async fn fetch_text(&self, url: &str) -> Result<String, String> {
        let mut current = url.to_string();
        for _ in 0..4 {
            let resp = self
                .client
                .get(&current)
                .send()
                .await
                .map_err(|e| format!("Error de red: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("HTTP {}", resp.status().as_u16()));
            }
            let text = resp.text().await.map_err(|e| e.to_string())?;
            let trimmed = text.trim();
            if !trimmed.contains("#EXTINF")
                && (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
                && !trimmed.contains('\n')
            {
                current = trimmed.to_string();
                continue;
            }
            return Ok(text);
        }
        Err("Demasiadas redirecciones de lista M3U".to_string())
    }

    async fn ensure_tigre(&self) -> Result<Vec<Channel>, String> {
        {
            let guard = self.inner.read().await;
            if let Some(at) = guard.tigre.at {
                if at.elapsed() < CACHE_TTL && !guard.tigre.channels.is_empty() {
                    return Ok(guard.tigre.channels.iter().map(strip_headers).collect());
                }
            }
        }
        let text = match self.fetch_text(TIGRE_URL).await {
            Ok(t) if t.contains("#EXTINF") || t.contains("http") => t,
            _ => TIGRE_FALLBACK_EMBEDDED.to_string(),
        };
        let channels = parse_m3u(&text, "argentina", "ar_rust");
        let mut guard = self.inner.write().await;
        guard.meta.retain(|k, _| !k.starts_with("ar_rust_"));
        let mut groups: Vec<String> = Vec::new();
        for ch in &channels {
            if let Some((code, encoded)) = ch.channel_code.split_once("|h:") {
                guard.meta.insert(
                    code.to_string(),
                    ChannelMeta {
                        headers: decode_headers(encoded),
                        backups: Vec::new(),
                    },
                );
            }
            if !groups.contains(&ch.category) {
                groups.push(ch.category.clone());
            }
        }
        guard.tigre = CacheEntry {
            at: Some(Instant::now()),
            channels: channels.clone(),
            groups,
        };
        Ok(channels.into_iter().map(|c| strip_headers(&c)).collect())
    }

    async fn ensure_ve(&self) -> Result<Vec<Channel>, String> {
        {
            let guard = self.inner.read().await;
            if let Some(at) = guard.ve.at {
                if at.elapsed() < CACHE_TTL && !guard.ve.channels.is_empty() {
                    return Ok(guard.ve.channels.iter().map(strip_headers).collect());
                }
            }
        }
        let text = match self.fetch_text(VE_FREETV_URL).await {
            Ok(t) if t.contains("#EXTINF") => t,
            _ => ve_fallback_m3u().to_string(),
        };
        let channels = parse_m3u(&text, "freetv-ve", "ve_ft");
        let mut guard = self.inner.write().await;
        guard.meta.retain(|k, _| !k.starts_with("ve_ft_"));
        for ch in &channels {
            if let Some((code, encoded)) = ch.channel_code.split_once("|h:") {
                guard.meta.insert(
                    code.to_string(),
                    ChannelMeta {
                        headers: decode_headers(encoded),
                        backups: Vec::new(),
                    },
                );
            }
        }
        guard.ve = CacheEntry {
            at: Some(Instant::now()),
            channels: channels.clone(),
            groups: vec!["Venezuela".to_string()],
        };
        Ok(channels.into_iter().map(|c| strip_headers(&c)).collect())
    }

    fn normalize_list_url(raw: &str) -> String {
        let s = raw.trim();
        let re_md = Regex::new(
            r#"(?i)^https?://(?:www\.)?(?:github\.com/Free-TV/IPTV/blob|raw\.githubusercontent\.com/Free-TV/IPTV)/[^/]+/lists/([a-z0-9_]+)\.md(?:[?#].*)?$"#,
        )
        .unwrap();
        if let Some(c) = re_md.captures(s) {
            return format!(
                "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_{}.m3u8",
                c[1].to_lowercase()
            );
        }
        let re_blob = Regex::new(r#"(?i)^https?://(?:www\.)?github\.com/([^/]+)/([^/]+)/blob/([^/]+)/(.+)$"#).unwrap();
        if let Some(c) = re_blob.captures(s) {
            return format!(
                "https://raw.githubusercontent.com/{}/{}/{}/{}",
                &c[1], &c[2], &c[3], &c[4]
            );
        }
        s.to_string()
    }

    async fn ensure_iptv(&self, id: &str, url: &str) -> Result<Vec<Channel>, String> {
        {
            let guard = self.inner.read().await;
            if let Some(entry) = guard.iptv.get(id) {
                if let Some(at) = entry.at {
                    if at.elapsed() < CACHE_TTL && !entry.channels.is_empty() {
                        return Ok(entry.channels.iter().map(strip_headers).collect());
                    }
                }
            }
        }
        let text = self.fetch_text(url).await?;
        let prefix = format!("iptv_{id}");
        let source = if url.contains("Free-TV") || url.contains("free-tv") { "freetv" } else { "iptv-org" };
        let channels = parse_m3u(&text, source, &prefix);
        let mut guard = self.inner.write().await;
        guard.meta.retain(|k, _| !k.starts_with(&format!("{prefix}_")));
        for ch in &channels {
            if let Some((code, encoded)) = ch.channel_code.split_once("|h:") {
                guard.meta.insert(
                    code.to_string(),
                    ChannelMeta { headers: decode_headers(encoded), backups: Vec::new() },
                );
            }
        }
        guard.iptv.insert(
            id.to_string(),
            CacheEntry { at: Some(Instant::now()), channels: channels.clone(), groups: Vec::new() },
        );
        Ok(channels.into_iter().map(|c| strip_headers(&c)).collect())
    }

    pub async fn custom_m3u(&self, url: &str, offset: usize, limit: usize) -> Result<(Vec<Channel>, usize), String> {
        let target = Self::normalize_list_url(url);
        if !(target.starts_with("http://") || target.starts_with("https://")) {
            return Err("La URL debe empezar con http:// o https://".into());
        }
        let text = self.fetch_text(&target).await?;
        if !(text.contains("#EXTINF") || text.contains("#EXTM3U")) {
            return Err("El enlace no devolvi? una lista M3U v?lida.".into());
        }
        let all: Vec<Channel> = parse_m3u(&text, "custom", "custom").into_iter().map(|c| strip_headers(&c)).collect();
        let total = all.len();
        let slice = if offset >= total {
            Vec::new()
        } else {
            let end = usize::min(total, offset + limit.max(1));
            all[offset..end].to_vec()
        };
        Ok((slice, total))
    }

    pub async fn categories(&self) -> Result<Vec<serde_json::Value>, String> {
        let tigre = self.ensure_tigre().await?;
        let _ = self.ensure_ve().await;
        let mut cats: Vec<serde_json::Value> = vec![
            serde_json::json!({ "id": "fb_ar_tigre_all", "name": "Argentina · Xuper Tigre (Todos)", "code": "fb_ar_tigre_all" }),
            serde_json::json!({ "id": "fb_all", "name": "Todos (Argentina + Free-TV)", "code": "fb_all" }),
            serde_json::json!({ "id": "fb_iptv_ve_freetv", "name": "Venezuela · Free-TV", "code": "fb_iptv_ve_freetv" }),
        ];
        for (id, name, _url) in IPTV_LISTS {
            cats.push(serde_json::json!({ "id": id, "name": name, "code": id }));
        }
        let mut groups: Vec<String> = Vec::new();
        for ch in &tigre {
            if !groups.contains(&ch.category) {
                groups.push(ch.category.clone());
            }
        }
        for (i, g) in groups.iter().enumerate() {
            cats.push(serde_json::json!({
                "id": format!("fb_ar_grp_{i}"),
                "name": format!("Argentina · {g}"),
                "code": format!("fb_ar_grp_{i}")
            }));
        }
        Ok(cats)
    }

    pub async fn channels(
        &self,
        column_id: &str,
        page: u32,
        page_size: u32,
    ) -> Result<(Vec<Channel>, bool), String> {
        let col = column_id.trim();
        let mut list: Vec<Channel> = if let Some((id, _name, url)) = IPTV_LISTS.iter().find(|(id, _, _)| *id == col) {
            self.ensure_iptv(id, url).await?
        } else if col == "fb_iptv_ve_freetv" {
            self.ensure_ve().await?
        } else if col == "fb_all" {
            let mut v = self.ensure_tigre().await?;
            v.extend(self.ensure_ve().await?);
            v
        } else {
            let ar = self.ensure_tigre().await?;
            if let Some(rest) = col.strip_prefix("fb_ar_grp_") {
                let idx: usize = rest.parse().unwrap_or(usize::MAX);
                let groups = {
                    let guard = self.inner.read().await;
                    guard.tigre.groups.clone()
                };
                if let Some(group) = groups.get(idx) {
                    ar.into_iter().filter(|c| &c.category == group).collect()
                } else {
                    ar
                }
            } else {
                // "76182" (portal default) y cualquier columna no migrada usan Argentina.
                ar
            }
        };
        let size = page_size.clamp(5, 200);
        let page = page.max(1);
        let start = ((page - 1) * size) as usize;
        let total = list.len();
        let slice: Vec<Channel> = if start >= total {
            Vec::new()
        } else {
            let end = usize::min(total, start + size as usize);
            list.drain(start..end).collect()
        };
        let has_more = start + slice.len() < total;
        Ok((slice, has_more))
    }

    pub async fn meta(&self, channel_code: &str) -> Option<ChannelMeta> {
        let guard = self.inner.read().await;
        guard.meta.get(channel_code).cloned()
    }

    pub async fn warm(&self) {
        let _ = self.ensure_tigre().await;
        let _ = self.ensure_ve().await;
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_m3u_with_headers_and_pipe_options() {
        let m3u = "#EXTM3U\n#EXTINF:-1 tvg-logo=\"https://img.example/a.png\" group-title=\"Noticias\",Canal Uno\n#EXTVLCOPT:http-user-agent=TestUA\nhttps://stream.example/live.m3u8\n#EXTINF:-1 group-title=\"Deportes\",Canal Dos\nhttp://stream.example/dos.ts|User-Agent=PipeUA&Referer=https%3A%2F%2Fref.example%2F\n";
        let channels = parse_m3u(m3u, "argentina", "ar_rust");
        assert_eq!(channels.len(), 2);
        assert_eq!(channels[0].name, "Canal Uno");
        assert_eq!(channels[0].category, "Noticias");
        assert!(channels[0].channel_code.contains("|h:User-Agent=TestUA"));
        assert_eq!(channels[1].stream_url, "http://stream.example/dos.ts");
        assert!(channels[1].channel_code.contains("Referer=https://ref.example/"));
    }
}
