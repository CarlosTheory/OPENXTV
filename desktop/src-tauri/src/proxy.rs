use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use bytes::Bytes;
use futures_util::stream::BoxStream;
use rand::RngCore;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::RwLock;

const MAX_TOKENS: usize = 32;

#[derive(Clone, Debug)]
pub struct TokenEntry {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub backups: Vec<String>,
    pub live: bool,
}

#[derive(Default)]
struct TokenStore {
    map: HashMap<String, TokenEntry>,
    order: VecDeque<String>,
}

#[derive(Default, Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStats {
    pub reqs: u64,
    pub errors: u64,
    pub timeouts: u64,
    pub bad_status: u64,
    pub last_error: String,
    pub last_status: u16,
    pub last_at: u64,
}

pub struct ProxyState {
    pub port: u16,
    tokens: RwLock<TokenStore>,
    stats: Mutex<ProxyStats>,
    client: reqwest::Client,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn cors_headers(builder: axum::http::response::Builder) -> axum::http::response::Builder {
    builder
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Headers", "*")
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
}

fn text_response(status: StatusCode, body: &str) -> Response {
    cors_headers(
        Response::builder()
            .status(status)
            .header("Content-Type", "text/plain; charset=utf-8"),
    )
    .body(Body::from(body.to_string()))
    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn bytes_response(status: StatusCode, content_type: &str, bytes: Vec<u8>, cache: &str) -> Response {
    cors_headers(
        Response::builder()
            .status(status)
            .header("Content-Type", content_type)
            .header("Cache-Control", cache),
    )
    .body(Body::from(bytes))
    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn cors_preflight() -> Response {
    cors_headers(Response::builder().status(StatusCode::NO_CONTENT))
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::NO_CONTENT.into_response())
}

impl ProxyState {
    pub async fn start() -> Result<Arc<Self>, String> {
        let client = reqwest::Client::builder()
            .dns_resolver(crate::dnsx::doh_resolver())
            .danger_accept_invalid_certs(true)
            .redirect(reqwest::redirect::Policy::limited(6))
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(25))
            .pool_max_idle_per_host(16)
            .build()
            .map_err(|e| format!("proxy client: {e}"))?;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("proxy bind: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let state = Arc::new(ProxyState {
            port,
            tokens: RwLock::new(TokenStore::default()),
            stats: Mutex::new(ProxyStats::default()),
            client,
        });
        let router = axum::Router::new()
            .route("/media/abort", axum::routing::any(handle_abort))
            .route("/media/{token}/{file}", axum::routing::any(handle_media))
            .route("/hls/{token}/{child}", axum::routing::any(handle_hls_child))
            .fallback(|| async { text_response(StatusCode::NOT_FOUND, "not found") })
            .with_state(state.clone());
        tokio::spawn(async move {
            if let Err(err) = axum::serve(listener, router).await {
                eprintln!("[rust-proxy] server error: {err}");
            }
        });
        Ok(state)
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    pub async fn add(
        &self,
        url: String,
        headers: Vec<(String, String)>,
        backups: Vec<String>,
        live: bool,
    ) -> String {
        let id: String = {
            let mut rng = rand::thread_rng();
            let mut raw = [0u8; 12];
            rng.fill_bytes(&mut raw);
            raw.iter().map(|b| format!("{b:02x}")).collect()
        };
        let entry = TokenEntry {
            url,
            headers,
            backups,
            live,
        };
        let mut store = self.tokens.write().await;
        store.map.insert(id.clone(), entry);
        store.order.push_back(id.clone());
        while store.order.len() > MAX_TOKENS {
            if let Some(old) = store.order.pop_front() {
                store.map.remove(&old);
            }
        }
        id
    }

    pub async fn has_token(&self, id: &str) -> bool {
        self.tokens.read().await.map.contains_key(id)
    }

    pub async fn get(&self, id: &str) -> Option<TokenEntry> {
        self.tokens.read().await.map.get(id).cloned()
    }

    async fn set_url(&self, id: &str, url: String) {
        let mut store = self.tokens.write().await;
        if let Some(entry) = store.map.get_mut(id) {
            entry.url = url;
        }
    }

    pub async fn stats(&self) -> ProxyStats {
        self.stats.lock().map(|s| s.clone()).unwrap_or_default()
    }

    fn record(&self, status: Option<u16>, error: Option<String>) {
        if let Ok(mut stats) = self.stats.lock() {
            stats.reqs += 1;
            stats.last_at = now_ms();
            if let Some(code) = status {
                stats.last_status = code;
                if code >= 400 {
                    stats.bad_status += 1;
                }
            }
            if let Some(err) = error {
                stats.errors += 1;
                stats.last_error = err;
            }
        }
    }
}

fn apply_headers(
    mut req: reqwest::RequestBuilder,
    headers: &[(String, String)],
) -> reqwest::RequestBuilder {
    for (name, value) in headers {
        if let (Ok(hn), Ok(hv)) = (
            reqwest::header::HeaderName::from_bytes(name.as_bytes()),
            reqwest::header::HeaderValue::from_str(value),
        ) {
            if hn != reqwest::header::HOST && hn != reqwest::header::CONTENT_LENGTH {
                req = req.header(hn, hv);
            }
        }
    }
    req
}

struct BufferedResp {
    status: StatusCode,
    final_url: String,
    content_type: String,
    bytes: Vec<u8>,
}

struct StreamResp {
    status: StatusCode,
    content_type: String,
    content_length: Option<String>,
    content_range: Option<String>,
    accept_ranges: Option<String>,
    stream: BoxStream<'static, Result<Bytes, reqwest::Error>>,
}

async fn fetch_buffered_candidate(
    state: &ProxyState,
    token: &TokenEntry,
    url: &str,
    method: &Method,
    range: Option<&str>,
) -> Result<BufferedResp, (Option<u16>, String)> {
    let mut req = if method == Method::HEAD {
        state.client.head(url)
    } else {
        state.client.get(url)
    };
    req = apply_headers(req, &token.headers);
    if let Some(r) = range {
        if let Ok(hv) = reqwest::header::HeaderValue::from_str(r) {
            req = req.header(reqwest::header::RANGE, hv);
        }
    }
    match req.send().await {
        Ok(resp) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            let final_url = resp.url().to_string();
            let content_type = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .to_string();
            let bytes = if method == Method::HEAD {
                Vec::new()
            } else {
                match resp.bytes().await {
                    Ok(b) => b.to_vec(),
                    Err(e) => return Err((Some(status.as_u16()), format!("lectura upstream: {e}"))),
                }
            };
            state.record(Some(status.as_u16()), None);
            Ok(BufferedResp {
                status,
                final_url,
                content_type,
                bytes,
            })
        }
        Err(err) => {
            let msg = if err.is_timeout() { "timeout".to_string() } else { err.to_string() };
            state.record(None, Some(msg.clone()));
            Err((None, msg))
        }
    }
}

async fn open_stream(
    state: &ProxyState,
    token: &TokenEntry,
    method: &Method,
    range: Option<&str>,
) -> Result<StreamResp, (Option<u16>, String)> {
    let mut candidates: Vec<String> = vec![token.url.clone()];
    candidates.extend(token.backups.iter().cloned());
    let mut last_err: (Option<u16>, String) = (Some(502), "upstream error".to_string());
    for url in candidates {
        let mut req = if method == Method::HEAD {
            state.client.head(&url)
        } else {
            state.client.get(&url)
        };
        req = apply_headers(req, &token.headers);
        if let Some(r) = range {
            if let Ok(hv) = reqwest::header::HeaderValue::from_str(r) {
                req = req.header(reqwest::header::RANGE, hv);
            }
        }
        match req.send().await {
            Ok(resp) => {
                let status = StatusCode::from_u16(resp.status().as_u16())
                    .unwrap_or(StatusCode::BAD_GATEWAY);
                if !status.is_success() {
                    state.record(Some(status.as_u16()), Some(format!("HTTP {}", status.as_u16())));
                    last_err = (Some(status.as_u16()), format!("HTTP {}", status.as_u16()));
                    continue;
                }
                let header_str = |name: reqwest::header::HeaderName| -> Option<String> {
                    resp.headers()
                        .get(name)
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.to_string())
                };
                let content_type = header_str(reqwest::header::CONTENT_TYPE)
                    .unwrap_or_else(|| "application/octet-stream".to_string());
                let content_length = header_str(reqwest::header::CONTENT_LENGTH);
                let content_range = header_str(reqwest::header::CONTENT_RANGE);
                let accept_ranges = header_str(reqwest::header::ACCEPT_RANGES);
                state.record(Some(status.as_u16()), None);
                return Ok(StreamResp {
                    status,
                    content_type,
                    content_length,
                    content_range,
                    accept_ranges,
                    stream: Box::pin(resp.bytes_stream()),
                });
            }
            Err(err) => {
                let msg = if err.is_timeout() { "timeout".to_string() } else { err.to_string() };
                state.record(None, Some(msg.clone()));
                last_err = (None, msg);
            }
        }
    }
    Err(last_err)
}

fn stream_response(sr: StreamResp, live: bool) -> Response {
    let mut builder = cors_headers(
        Response::builder()
            .status(sr.status)
            .header("Content-Type", sr.content_type)
            .header("Cache-Control", if live { "no-cache" } else { "private, max-age=60" })
            .header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges"),
    );
    if let Some(v) = sr.content_length {
        builder = builder.header("Content-Length", v);
    }
    if let Some(v) = sr.content_range {
        builder = builder.header("Content-Range", v);
    }
    if let Some(v) = sr.accept_ranges {
        builder = builder.header("Accept-Ranges", v);
    }
    builder
        .body(Body::from_stream(sr.stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn looks_like_manifest(url: &str, content_type: &str, bytes: &[u8]) -> bool {
    let u = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if u.ends_with(".m3u8") || content_type.to_ascii_lowercase().contains("mpegurl") {
        return true;
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(64)]);
    head.trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with("#EXTM3U")
}

fn url_looks_manifest(url: &str) -> bool {
    url.split('?')
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase()
        .ends_with(".m3u8")
}

fn hls_child_url(port: u16, token: &str, absolute_url: &str) -> String {
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(absolute_url.as_bytes());
    format!("http://127.0.0.1:{port}/hls/{token}/{encoded}")
}

fn rewrite_uri_attributes(line: &str, base_url: &str, port: u16, token: &str) -> String {
    let mut out = String::with_capacity(line.len() + 64);
    let mut rest = line;
    while let Some(idx) = rest.find("URI=\"") {
        out.push_str(&rest[..idx + 5]);
        let after = &rest[idx + 5..];
        if let Some(end) = after.find('"') {
            let uri = &after[..end];
            if let Ok(base) = url::Url::parse(base_url) {
                if let Ok(joined) = base.join(uri) {
                    let joined_str = joined.to_string();
                    if joined_str.starts_with("http://") || joined_str.starts_with("https://") {
                        out.push_str(&hls_child_url(port, token, &joined_str));
                    } else {
                        out.push_str(uri);
                    }
                } else {
                    out.push_str(uri);
                }
            } else {
                out.push_str(uri);
            }
            out.push('"');
            rest = &after[end + 1..];
        } else {
            out.push_str(after);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn rewrite_manifest(text: &str, base_url: &str, port: u16, token: &str) -> String {
    let mut out_lines: Vec<String> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim_end_matches('\r');
        if line.trim().is_empty() {
            out_lines.push(line.to_string());
            continue;
        }
        if line.starts_with('#') {
            if line.contains("URI=\"") {
                out_lines.push(rewrite_uri_attributes(line, base_url, port, token));
            } else {
                out_lines.push(line.to_string());
            }
            continue;
        }
        let uri = line.trim();
        let absolute = match url::Url::parse(base_url).and_then(|b| b.join(uri)) {
            Ok(u) => u.to_string(),
            Err(_) => uri.to_string(),
        };
        if absolute.starts_with("http://") || absolute.starts_with("https://") {
            out_lines.push(hls_child_url(port, token, &absolute));
        } else {
            out_lines.push(line.to_string());
        }
    }
    out_lines.join("\n")
}

async fn handle_abort() -> Response {
    cors_headers(Response::builder().status(StatusCode::OK))
        .header("Content-Type", "text/plain")
        .body(Body::from("aborted"))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn handle_media(
    State(state): State<Arc<ProxyState>>,
    Path((token_id, file)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if method == Method::OPTIONS {
        return cors_preflight();
    }
    let Some(token) = state.get(&token_id).await else {
        return text_response(StatusCode::GONE, "expired");
    };
    let range = headers
        .get(axum::http::header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let wants_manifest = file.to_ascii_lowercase().ends_with(".m3u8") || url_looks_manifest(&token.url);
    if wants_manifest {
        let mut candidates: Vec<String> = vec![token.url.clone()];
        candidates.extend(token.backups.iter().cloned());
        let mut last_err: (Option<u16>, String) = (Some(502), "upstream error".to_string());
        for (idx, url) in candidates.iter().enumerate() {
            match fetch_buffered_candidate(&state, &token, url, &method, range.as_deref()).await {
                Ok(resp) if resp.status.is_success() => {
                    if idx > 0 {
                        state.set_url(&token_id, url.clone()).await;
                    }
                    let ctype = resp.content_type.clone();
                    if looks_like_manifest(&resp.final_url, &ctype, &resp.bytes) {
                        let text = String::from_utf8_lossy(&resp.bytes).to_string();
                        let rewritten = rewrite_manifest(&text, &resp.final_url, state.port, &token_id);
                        return bytes_response(
                            StatusCode::OK,
                            "application/vnd.apple.mpegurl",
                            rewritten.into_bytes(),
                            "no-cache, no-store",
                        );
                    }
                    return bytes_response(StatusCode::OK, &ctype, resp.bytes, "no-cache");
                }
                Ok(resp) => {
                    last_err = (Some(resp.status.as_u16()), format!("HTTP {}", resp.status.as_u16()));
                }
                Err(e) => last_err = e,
            }
        }
        state.record(last_err.0, Some(last_err.1.clone()));
        return text_response(StatusCode::BAD_GATEWAY, "upstream error");
    }
    match open_stream(&state, &token, &method, range.as_deref()).await {
        Ok(sr) => stream_response(sr, token.live),
        Err((status, msg)) => {
            state.record(status, Some(msg));
            text_response(StatusCode::BAD_GATEWAY, "upstream error")
        }
    }
}

async fn handle_hls_child(
    State(state): State<Arc<ProxyState>>,
    Path((token_id, child)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if method == Method::OPTIONS {
        return cors_preflight();
    }
    let Some(token) = state.get(&token_id).await else {
        return text_response(StatusCode::GONE, "expired");
    };
    let decoded = match base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(child.as_bytes()) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).to_string(),
        Err(_) => return text_response(StatusCode::BAD_REQUEST, "invalid hls child"),
    };
    if !(decoded.starts_with("http://") || decoded.starts_with("https://")) {
        return text_response(StatusCode::BAD_REQUEST, "invalid hls child");
    }
    let range = headers
        .get(axum::http::header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    if url_looks_manifest(&decoded) {
        let single = TokenEntry {
            url: decoded.clone(),
            headers: token.headers.clone(),
            backups: Vec::new(),
            live: token.live,
        };
        match fetch_buffered_candidate(&state, &single, &decoded, &method, range.as_deref()).await {
            Ok(resp) if resp.status.is_success() => {
                let ctype = resp.content_type.clone();
                if looks_like_manifest(&resp.final_url, &ctype, &resp.bytes) {
                    let text = String::from_utf8_lossy(&resp.bytes).to_string();
                    let rewritten = rewrite_manifest(&text, &resp.final_url, state.port, &token_id);
                    return bytes_response(
                        StatusCode::OK,
                        "application/vnd.apple.mpegurl",
                        rewritten.into_bytes(),
                        "no-cache, no-store",
                    );
                }
                return bytes_response(StatusCode::OK, &ctype, resp.bytes, "no-cache");
            }
            Ok(resp) => {
                let status = resp.status;
                return text_response(status, "upstream error");
            }
            Err((_, msg)) => {
                state.record(None, Some(msg));
                return text_response(StatusCode::BAD_GATEWAY, "upstream error");
            }
        }
    }
    let single = TokenEntry {
        url: decoded,
        headers: token.headers.clone(),
        backups: Vec::new(),
        live: token.live,
    };
    match open_stream(&state, &single, &method, range.as_deref()).await {
        Ok(sr) => stream_response(sr, token.live),
        Err((status, msg)) => {
            state.record(status, Some(msg));
            text_response(StatusCode::BAD_GATEWAY, "upstream error")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_segments_and_uri_attributes_to_local_proxy() {
        let manifest = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:6,\nseg-001.ts\n";
        let base = "https://cdn.example.com/live/index.m3u8";
        let out = rewrite_manifest(manifest, base, 12345, "tok123");
        assert!(out.contains("http://127.0.0.1:12345/hls/tok123/"));
        let seg_line = out.lines().find(|l| l.starts_with("http://127.0.0.1:12345/hls/")).unwrap();
        let encoded = seg_line.rsplit('/').next().unwrap();
        let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(encoded).unwrap();
        assert_eq!(String::from_utf8(decoded).unwrap(), "https://cdn.example.com/live/seg-001.ts");
    }
}
