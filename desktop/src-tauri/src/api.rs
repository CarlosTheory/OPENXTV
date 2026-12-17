use crate::magis::Magis;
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
    pub magis: Arc<Magis>,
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
        let magis = Magis::new();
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
            magis,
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
            let _ = warm.magis.ensure_session().await;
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

fn merge_return_value(mut value: Value) -> Value {
    if let Some(obj) = value.as_object_mut() {
        obj.insert("returnValue".to_string(), Value::Bool(true));
    }
    value
}

fn headers_from_json(v: Option<&Value>) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Some(Value::Object(map)) = v {
        for (k, val) in map {
            if let Some(s) = val.as_str() {
                out.push((k.clone(), s.to_string()));
            }
        }
    }
    out
}

fn backups_from_json(v: Option<&Value>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(Value::Array(items)) = v {
        for it in items {
            match it {
                Value::String(s) => out.push(s.clone()),
                Value::Object(map) => {
                    if let Some(u) = map.get("url").and_then(|x| x.as_str()) {
                        out.push(u.to_string());
                    }
                }
                _ => {}
            }
        }
    }
    out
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
            "portalHosts": "magis",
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
            "session": backend.magis.session_info().await,
            "devMode": { "enabled": false, "registered": false, "checking": false, "message": "", "lastCheck": 0, "error": "" },
            "proxyStats": backend.proxy.stats().await
        })),
        "keepAlive" => ok_json(json!({ "returnValue": true, "subscribed": false })),
        "heartbeat" => ok_json(json!({ "returnValue": true, "alive": true, "proxyPort": backend.proxy.port, "timestamp": now_ms(), "rust": true })),
        "abortMedia" => ok_json(json!({ "returnValue": true })),
        "liveLog" => ok_json(json!({ "returnValue": true, "events": [], "proxyStats": backend.proxy.stats().await })),
        "prewarm" => {
            let force = payload.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            if force {
                backend.magis.reset_identity().await;
            }
            match backend.magis.ensure_session().await {
                Ok(()) => ok_json(json!({ "returnValue": true, "session": backend.magis.session_info().await })),
                Err(err) => fail_json(err.message),
            }
        }
        "setSession" => {
            let action = payload_str(&payload, "action");
            let reset = payload.get("reset").and_then(|v| v.as_bool()).unwrap_or(false);
            let use_shared = payload.get("useShared").and_then(|v| v.as_bool()).unwrap_or(false);
            if action == "reset" || reset {
                backend.magis.reset_identity().await;
                match backend.magis.ensure_session().await {
                    Ok(()) => ok_json(json!({ "returnValue": true, "ok": true, "reset": true, "session": backend.magis.session_info().await })),
                    Err(err) => fail_json(err.message),
                }
            } else if action == "shared" || use_shared {
                match backend.magis.login_shared_public().await {
                    Ok(v) => ok_json(v),
                    Err(err) => fail_json(err.message),
                }
            } else {
                let uid = payload_str(&payload, "userId");
                let tok = payload_str(&payload, "userToken");
                let sn = payload_str(&payload, "sn");
                if !uid.is_empty() && !tok.is_empty() {
                    backend.magis.set_manual_session(&uid, &tok, &sn).await;
                    ok_json(json!({ "returnValue": true, "ok": true, "userId": uid }))
                } else {
                    fail_json("Faltan userId o userToken")
                }
            }
        }
        "setBearer" => ok_json(json!({ "returnValue": true, "ok": true })),
        "home" => {
            let root = payload_str(&payload, "root");
            let page = payload.get("pageNum").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
            let root = if root.is_empty() { "movies".to_string() } else { root };
            match backend.magis.home(&root, page).await {
                Ok(v) => ok_json(merge_return_value(v)),
                Err(err) => fail_json(err.message),
            }
        }
        "search" => {
            let value = payload_str(&payload, "value");
            let page = payload.get("pageNum").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
            match backend.magis.search(&value, page).await {
                Ok(v) => ok_json(merge_return_value(v)),
                Err(err) => fail_json(err.message),
            }
        }
        "detail" => {
            let content_id = payload_str(&payload, "contentId");
            match backend.magis.detail(&content_id).await {
                Ok(v) => ok_json(merge_return_value(v)),
                Err(err) => fail_json(err.message),
            }
        }
        "mediaInfo" => {
            let content_id = payload_str(&payload, "contentId");
            let series_id = payload_str(&payload, "seriesContentId");
            match backend.magis.media_info(&content_id, &series_id).await {
                Ok(v) => ok_json(merge_return_value(v)),
                Err(err) => fail_json(err.message),
            }
        }
        "resolve" | "resolveSmooth" => {
            match backend.magis.resolve(&payload).await {
                Ok(mut stream) => {
                    let url = stream.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let headers = headers_from_json(stream.get("headers"));
                    let backups = backups_from_json(stream.get("backupUrls"));
                    let mime = stream.get("mime").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let is_hls = url.split('?').next().unwrap_or(&url).to_ascii_lowercase().ends_with(".m3u8")
                        || mime.to_ascii_lowercase().contains("mpegurl");
                    let suffix = if is_hls { "m3u8" } else if mime == "video/mp4" { "mp4" } else { "ts" };
                    let tok = backend.proxy.add(url.clone(), headers, backups, false).await;
                    let mut proxy_path = format!("{}/media/{}/stream.{}", backend.proxy.base_url(), tok, suffix);
                    let mut mime_out = mime.clone();
                    let mut is_relay = false;
                    let mut container = String::new();
                    if suffix == "ts" && backend.relay.available() {
                        let encoded_src: String =
                            url::form_urlencoded::byte_serialize(proxy_path.as_bytes()).collect();
                        proxy_path = format!(
                            "http://127.0.0.1:{}/fix?k={}&src={}&_r={}",
                            backend.relay.port,
                            backend.token,
                            encoded_src,
                            now_ms()
                        );
                        mime_out = "video/mp4".to_string();
                        is_relay = true;
                        container = "mp4".to_string();
                    }
                    if let Some(obj) = stream.as_object_mut() {
                        obj.insert("proxyPath".into(), json!(proxy_path));
                        obj.insert("isHls".into(), json!(is_hls));
                        obj.insert("mime".into(), json!(mime_out));
                        obj.insert("isRelay".into(), json!(is_relay));
                        if is_relay {
                            obj.insert("container".into(), json!(container));
                        }
                        obj.insert("returnValue".into(), json!(true));
                    }
                    ok_json(stream)
                }
                Err(err) => fail_json(err.message),
            }
        }
        "liveCategories" => {
            let mut cats: Vec<Value> = Vec::new();
            if let Ok(mc) = backend.magis.live_categories().await {
                cats.extend(mc);
            }
            if let Ok(fc) = backend.providers.categories().await {
                for c in fc {
                    let id = c.get("id").cloned().unwrap_or(Value::Null);
                    let exists = cats.iter().any(|x| x.get("id") == Some(&id));
                    if !exists && id.as_str() != Some("fb_all") {
                        cats.push(c);
                    }
                }
            }
            if cats.is_empty() {
                fail_json("Sin categor?as disponibles")
            } else {
                ok_json(json!({ "returnValue": true, "categories": cats, "fallback": false }))
            }
        }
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
            if col.starts_with("fb_") {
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
            } else {
                match backend.magis.live_channels(&col, page, page_size).await {
                    Ok((channels, has_more)) if !channels.is_empty() => ok_json(json!({
                        "returnValue": true,
                        "channels": channels,
                        "pageNum": page,
                        "hasMore": has_more
                    })),
                    _ => match backend.providers.channels(&col, page, page_size).await {
                        Ok((channels, has_more)) => ok_json(json!({
                            "returnValue": true,
                            "channels": channels,
                            "pageNum": page,
                            "hasMore": has_more,
                            "fallback": true
                        })),
                        Err(err) => fail_json(err),
                    },
                }
            }
        }
        "resolveLive" => {
            let stream_url = payload_str(&payload, "streamUrl");
            let channel_code = payload_str(&payload, "channelCode");
            if stream_url.is_empty() {
                match backend.magis.resolve_live(&channel_code).await {
                    Ok(stream) => {
                        let url = stream.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let headers = headers_from_json(stream.get("headers"));
                        let backups = backups_from_json(stream.get("backupUrls"));
                        let tok = backend.proxy.add(url.clone(), headers, backups, true).await;
                        let proxy_path = format!("{}/media/{}/stream.m3u8", backend.proxy.base_url(), tok);
                        let mut out = stream;
                        if let Some(obj) = out.as_object_mut() {
                            obj.insert("returnValue".into(), json!(true));
                            obj.insert("proxyPath".into(), json!(proxy_path));
                            obj.insert("isHls".into(), json!(true));
                            if !obj.contains_key("name") {
                                obj.insert("name".into(), json!(payload_str(&payload, "name")));
                            }
                        }
                        ok_json(out)
                    }
                    Err(err) => fail_json(err.message),
                }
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
