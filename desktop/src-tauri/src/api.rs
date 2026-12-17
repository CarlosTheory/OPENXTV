use crate::providers::Providers;
use crate::proxy::ProxyState;
use crate::relay::Relay;
use axum::body::Body;
use axum::extract::State;
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use rand::RngCore;
use serde_json::{json, Map, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub struct Backend {
    pub service_url: String,
    pub token: String,
    #[allow(dead_code)]
    pub port: u16,
    pub proxy: Arc<ProxyState>,
    pub relay: Arc<Relay>,
    pub providers: Providers,
    pub started: Instant,
}

fn random_hex(bytes_len: usize) -> String {
    let mut rng = rand::thread_rng();
    let mut raw = vec![0u8; bytes_len];
    rng.fill_bytes(&mut raw);
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

fn cors_json(status: StatusCode, value: &Value) -> Response {
    let body = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string());
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json;charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Headers", "*")
        .header("Cache-Control", "no-store")
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn ok_json(value: Value) -> Response {
    cors_json(StatusCode::OK, &value)
}

fn fail_json(message: impl Into<String>) -> Response {
    cors_json(
        StatusCode::OK,
        &json!({ "returnValue": false, "errorText": message.into(), "errorCode": 1 }),
    )
}

fn payload_str(payload: &Value, key: &str) -> String {
    match payload.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

async fn bind_api_listener() -> Result<(tokio::net::TcpListener, u16), String> {
    let base = std::env::var("XUPER_SERVICE_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(8915);
    for offset in 0..30u16 {
        let port = base.saturating_add(offset);
        if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            return Ok((listener, port));
        }
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("No se pudo abrir la API local: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    Ok((listener, port))
}

impl Backend {
    pub async fn start() -> Result<Arc<Self>, String> {
        let proxy = ProxyState::start().await?;
        let providers = Providers::new();
        let token = random_hex(32);
        let relay = Relay::start(token.clone()).await;
        let (listener, port) = bind_api_listener().await?;
        let service_url = format!("http://127.0.0.1:{port}/{token}");
        let backend = Arc::new(Backend {
            service_url,
            token,
            port,
            proxy,
            relay,
            providers,
            started: Instant::now(),
        });
        let router = axum::Router::new()
            .fallback(api_fallback)
            .with_state(backend.clone());
        tokio::spawn(async move {
            if let Err(err) = axum::serve(listener, router).await {
                eprintln!("[rust-api] server error: {err}");
            }
        });
        let warm = backend.clone();
        tokio::spawn(async move {
            warm.providers.warm().await;
        });
        Ok(backend)
    }
}

fn unauthorized() -> Response {
    cors_json(
        StatusCode::FORBIDDEN,
        &json!({ "returnValue": false, "errorText": "No autorizado" }),
    )
}

async fn api_fallback(
    State(backend): State<Arc<Backend>>,
    req: axum::http::Request<Body>,
) -> Response {
    if req.method() == Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Headers", "*")
            .header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
            .body(Body::empty())
            .unwrap();
    }

    let headers = req.headers();
    if let Some(origin) = headers.get("origin").and_then(|v| v.to_str().ok()) {
        let allowed = origin == "null"
            || origin.starts_with("file://")
            || origin.starts_with("http://tauri.localhost")
            || origin.starts_with("https://tauri.localhost")
            || origin.starts_with("http://127.0.0.1")
            || origin.starts_with("http://localhost");
        if !allowed {
            return unauthorized();
        }
    }
    if let Some(host) = headers.get("host").and_then(|v| v.to_str().ok()) {
        if !(host.starts_with("127.0.0.1") || host.starts_with("localhost")) {
            return unauthorized();
        }
    }

    let path = req.uri().path().trim_start_matches('/');
    let expected_prefix = format!("{}/", backend.token);
    if !path.starts_with(&expected_prefix) {
        return unauthorized();
    }
    let method = &path[expected_prefix.len()..];
    let query = req.uri().query().unwrap_or("");
    let payload = parse_payload(query);
    let started = Instant::now();

    if method == "liveTs" {
        let src = payload_str(&payload, "src");
        let copy = payload_str(&payload, "copy") == "1";
        return backend.relay.live_ts_response(&src, copy);
    }

    let response = match method {
        "ping" => ok_json(json!({
            "returnValue": true,
            "service": "xupertv-rust",
            "version": "3.1.97",
            "node": null,
            "platform": format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
            "uptime": backend.started.elapsed().as_secs(),
            "loadErrors": {},
            "portalHosts": "rust-f2",
            "proxyPort": backend.proxy.port,
            "relayAvailable": backend.relay.available(),
            "relayPort": backend.relay.port,
            "ffmpegPath": backend.relay.path_string(),
            "relayState": {
                "state": if backend.relay.available() { "ok" } else { "missing" },
                "error": if backend.relay.available() { "" } else { "ffmpeg no encontrado" },
                "path": backend.relay.path_string(),
                "running": false,
                "log": []
            },
            "upstreamProxy": null,
            "seeds": null,
            "session": { "ready": false, "usingSeed": false, "userId": "", "token": "", "lastError": "Portal Magis pendiente (F3)" },
            "devMode": { "enabled": false, "registered": false, "checking": false, "message": "", "lastCheck": 0, "error": "" },
            "proxyStats": backend.proxy.stats().await
        })),
        "keepAlive" => ok_json(json!({ "returnValue": true, "subscribed": false })),
        "heartbeat" => ok_json(json!({ "returnValue": true, "alive": true, "proxyPort": backend.proxy.port, "timestamp": now_ms(), "rust": true })),
        "abortMedia" => ok_json(json!({ "returnValue": true })),
        "liveLog" => ok_json(json!({ "returnValue": true, "events": [], "proxyStats": backend.proxy.stats().await })),
        "liveCategories" => match backend.providers.categories().await {
            Ok(cats) => ok_json(json!({ "returnValue": true, "categories": cats, "fallback": true })),
            Err(err) => fail_json(err),
        },
        "liveChannels" => {
            let col = payload_str(&payload, "columnId");
            let page = payload
                .get("pageNum")
                .or_else(|| payload.get("page"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as u32;
            let page_size = payload
                .get("pageSize")
                .and_then(|v| v.as_u64())
                .unwrap_or(40) as u32;
            match backend.providers.channels(&col, page, page_size).await {
                Ok((channels, has_more)) => ok_json(json!({
                    "returnValue": true,
                    "channels": channels,
                    "pageNum": page,
                    "hasMore": has_more,
                    "fallback": true
                })),
                Err(err) => fail_json(err),
            }
        }
        "resolveLive" => {
            let stream_url = payload_str(&payload, "streamUrl");
            let channel_code = payload_str(&payload, "channelCode");
            if stream_url.is_empty() {
                fail_json("Portal Magis aún no migrado a Rust (Fase F3). Usa las categorías Argentina / Venezuela · Free-TV.")
            } else {
                let meta = backend.providers.meta(&channel_code).await;
                let mut headers: Vec<(String, String)> = Vec::new();
                if let Some(meta) = &meta {
                    headers.extend(meta.headers.clone());
                }
                let ua = payload_str(&payload, "userAgent");
                if !ua.is_empty() {
                    headers.retain(|(k, _)| !k.eq_ignore_ascii_case("user-agent"));
                    headers.push(("User-Agent".to_string(), ua));
                }
                let referrer = payload_str(&payload, "referrer");
                if !referrer.is_empty() {
                    headers.retain(|(k, _)| !k.eq_ignore_ascii_case("referer"));
                    headers.push(("Referer".to_string(), referrer));
                }
                let backups: Vec<String> = meta
                    .map(|m| m.backups)
                    .unwrap_or_default();
                let is_hls = {
                    let u = stream_url.split('?').next().unwrap_or(&stream_url).to_ascii_lowercase();
                    u.ends_with(".m3u8") || stream_url.contains("/hls/")
                };
                let token = backend
                    .proxy
                    .add(stream_url.clone(), headers, backups, true)
                    .await;
                let suffix = if is_hls { "/stream.m3u8" } else { "/stream.ts" };
                let proxy_path = format!("{}/media/{}{}", backend.proxy.base_url(), token, suffix);
                ok_json(json!({
                    "returnValue": true,
                    "url": stream_url,
                    "proxyPath": proxy_path,
                    "isHls": is_hls,
                    "mime": if is_hls { "application/x-mpegurl" } else { "video/mp2t" }
                }))
            }
        }
        "tigreArgentina" => match backend.providers.channels("fb_ar_tigre_all", 1, 200).await {
            Ok((channels, _)) => ok_json(json!({ "returnValue": true, "channels": channels, "total": channels.len() })),
            Err(err) => fail_json(err),
        },
        "customSourcesList" => ok_json(json!({ "returnValue": true, "sources": [] })),
        "customSourcesAdd" | "customSourcesRemove" => {
            fail_json("Fuentes personalizadas se migran en Fase F3.")
        }
        "iptvCustomChannels" => {
            let url = payload_str(&payload, "url");
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let limit = payload.get("limit").and_then(|v| v.as_u64()).unwrap_or(40) as usize;
            match backend.providers.custom_m3u(&url, offset, limit).await {
                Ok((channels, total)) => ok_json(json!({
                    "returnValue": true,
                    "channels": channels,
                    "total": total,
                    "offset": offset,
                    "limit": limit
                })),
                Err(err) => fail_json(err),
            }
        }
        "iptvOrgChannels" | "iptvOrgPlay" | "xtreamCatalog" | "xtreamLogin"
        | "xtreamPlay" | "xtreamSeriesInfo" | "customApiFetch" | "addonLiveRegister" | "xtreamLiveProfile" => {
            fail_json(format!("{method}: todavía no migrado a Rust (Fase F3)."))
        }
        "home" | "search" | "detail" | "resolve" | "resolveSmooth" | "mediaInfo" | "catalogPage" | "catalogEpisodes" => {
            fail_json(format!("{method}: catálogo Magis/MovieZone todavía no migrado a Rust (Fase F3)."))
        }
        "netdiag" => ok_json(json!({ "returnValue": true, "verdict": "rust-f2", "hosts": [], "providers": [] })),
        _ => fail_json(format!("Unknown method \"{method}\" (backend Rust F2)")),
    };

    let _elapsed = started.elapsed();
    let _ = Duration::from_millis(1);
    response
}

fn parse_payload(query: &str) -> Value {
    let mut q_value: Option<String> = None;
    let mut map = Map::new();
    for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
        if k == "q" {
            q_value = Some(v.to_string());
        } else {
            map.insert(
                k.to_string(),
                match v.as_ref() {
                    "true" => Value::Bool(true),
                    "false" => Value::Bool(false),
                    other => Value::String(other.to_string()),
                },
            );
        }
    }
    if let Some(q) = q_value {
        if let Ok(parsed) = serde_json::from_str::<Value>(&q) {
            return parsed;
        }
    }
    Value::Object(map)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
