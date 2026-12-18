use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio_stream::wrappers::ReceiverStream;

pub struct Relay {
    pub ffmpeg: Option<PathBuf>,
    pub port: u16,
    api_token: String,
}

fn find_ffmpeg() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for key in ["XUPER_FFMPEG_PATH", "FFMPEG_BIN"] {
        if let Ok(val) = std::env::var(key) {
            let val = val.trim().to_string();
            if !val.is_empty() {
                candidates.push(PathBuf::from(val));
            }
        }
    }
    candidates.push(PathBuf::from(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../data/resources/app/node_modules/ffmpeg-static/ffmpeg.exe"
    )));
    candidates.push(PathBuf::from(
        r"C:\Program Files\Xuper TV PC\Tools\FFmpeg\bin\ffmpeg.exe",
    ));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in ["ffmpeg.exe", "ffmpeg"] {
                candidates.push(dir.join(name));
                candidates.push(dir.join("resources").join(name));
            }
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("ffmpeg.exe"));
            candidates.push(dir.join("ffmpeg"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn text(status: StatusCode, msg: &str) -> Response {
    Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .body(Body::from(msg.to_string()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

impl Relay {
    pub async fn start(api_token: String) -> Arc<Self> {
        let ffmpeg = find_ffmpeg();
        let port = bind_port();
        let relay = Arc::new(Relay {
            ffmpeg,
            port,
            api_token,
        });
        // El servidor del relay se levanta en un hilo tokio independiente.
        let state = relay.clone();
        tokio::spawn(async move {
            state.run_server().await;
        });
        // Pequeña espera para que el listener esté activo antes de devolver.
        tokio::task::yield_now().await;
        relay
    }

    async fn run_server(self: Arc<Self>) {
        let base = std::env::var("XUPER_RELAY_PORT")
            .ok()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(8795);
        for offset in 0..10u16 {
            let port = base.saturating_add(offset);
            if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                let router = axum::Router::new()
                    .route("/fix", axum::routing::get(handle_fix))
                    .route("/liveTs", axum::routing::get(handle_live_ts))
                    .route("/dur/{id}", axum::routing::get(handle_dur))
                    .with_state(self.clone());
                let _ = axum::serve(listener, router).await;
                break;
            }
        }
    }

    pub fn available(&self) -> bool {
        self.ffmpeg.is_some()
    }

    pub fn path_string(&self) -> String {
        self.ffmpeg
            .as_ref()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()
    }

    pub fn live_ts_response(&self, src: &str, copy: bool) -> Response {
        if !(src.starts_with("http://") || src.starts_with("https://")) {
            return text(StatusCode::BAD_REQUEST, "src requerido");
        }
        let Some(ffmpeg) = &self.ffmpeg else {
            return text(StatusCode::SERVICE_UNAVAILABLE, "ffmpeg no disponible");
        };
        let mut args: Vec<String> = vec![
            "-hide_banner", "-loglevel", "error", "-fflags",
            "+genpts+discardcorrupt+nobuffer", "-probesize", "1M", "-analyzeduration", "1M",
            "-i", src,
        ]
        .into_iter()
        .map(String::from)
        .collect();
        if copy {
            args.extend(
                [
                    "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
                    "-mpegts_flags", "+resend_headers", "-flush_packets", "1", "-f", "mpegts",
                    "pipe:1",
                ]
                .into_iter()
                .map(String::from),
            );
        } else {
            args.extend(
                [
                    "-threads", "0", "-vf",
                    "bwdif=mode=send_frame:parity=auto:deint=interlaced,scale='min(1280,iw)':-2",
                    "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf",
                    "23", "-maxrate", "4500k", "-bufsize", "9000k", "-g", "50", "-keyint_min",
                    "25", "-sc_threshold", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar",
                    "48000", "-ac", "2", "-b:a", "128k", "-mpegts_flags", "+resend_headers",
                    "-flush_packets", "1", "-f", "mpegts", "pipe:1",
                ]
                .into_iter()
                .map(String::from),
            );
        }
        spawn_stream(ffmpeg, args, "video/mp2t")
    }
}

fn bind_port() -> u16 {
    std::env::var("XUPER_RELAY_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(8795)
}

fn spawn_stream(ffmpeg: &PathBuf, args: Vec<String>, content_type: &'static str) -> Response {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => return text(StatusCode::INTERNAL_SERVER_ERROR, &format!("ffmpeg: {err}")),
    };
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        return text(StatusCode::INTERNAL_SERVER_ERROR, "ffmpeg sin stdout");
    };
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, std::io::Error>>(16);
    tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        loop {
            match stdout.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send(Ok(buf[..n].to_vec())).await.is_err() {
                        break;
                    }
                }
                Err(err) => {
                    let _ = tx.send(Err(err)).await;
                    break;
                }
            }
        }
        let _ = child.kill().await;
    });
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", content_type)
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*")
        .body(Body::from_stream(ReceiverStream::new(rx)))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn is_private_host(host: &str) -> bool {
    if host == "localhost" || host == "::1" {
        return true;
    }
    let parts: Vec<u8> = host.split('.').filter_map(|p| p.parse::<u8>().ok()).collect();
    if parts.len() != 4 {
        return false;
    }
    parts[0] == 10
        || parts[0] == 127
        || (parts[0] == 192 && parts[1] == 168)
        || (parts[0] == 172 && (16..=31).contains(&parts[1]))
        || (parts[0] == 169 && parts[1] == 254)
}

async fn handle_live_ts(
    State(relay): State<Arc<Relay>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let src = params.get("src").cloned().unwrap_or_default();
    let copy = params.get("copy").map(|v| v == "1").unwrap_or(false);
    relay.live_ts_response(&src, copy)
}

async fn handle_fix(
    State(relay): State<Arc<Relay>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let key = params.get("k").cloned().unwrap_or_default();
    if key != relay.api_token {
        return text(StatusCode::FORBIDDEN, "No autorizado");
    }
    let src = params.get("src").cloned().unwrap_or_default();
    let Ok(parsed) = url::Url::parse(&src) else {
        return text(StatusCode::BAD_REQUEST, "src inválido");
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return text(StatusCode::BAD_REQUEST, "src inválido");
    }
    let host = parsed.host_str().unwrap_or("");
    let path = parsed.path();
    let loopback_allowed = (host == "127.0.0.1" || host == "localhost")
        && (path.starts_with("/media/") || path.starts_with("/hls/"));
    if is_private_host(host) && !loopback_allowed {
        return text(StatusCode::FORBIDDEN, "origen privado bloqueado");
    }
    let Some(ffmpeg) = &relay.ffmpeg else {
        return text(StatusCode::SERVICE_UNAVAILABLE, "ffmpeg no disponible");
    };
    let start: f64 = params
        .get("start")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(0.0);
    let mut args: Vec<String> = vec![
        "-hide_banner", "-loglevel", "error", "-fflags", "+genpts+discardcorrupt+nobuffer",
        "-probesize", "1M", "-analyzeduration", "1M",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    if start > 0.0 {
        args.push("-ss".into());
        args.push(format!("{start:.3}"));
    }
    args.extend(
        [
            "-i", &src, "-threads", "0", "-vf", "scale='min(1280,iw)':-2", "-c:v", "libx264",
            "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "23", "-maxrate", "4500k",
            "-bufsize", "9000k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-ac",
            "2", "-b:a", "128k", "-max_muxing_queue_size", "1024", "-movflags",
            "frag_keyframe+empty_moov+default_base_moof+negative_cts_offsets", "-frag_duration",
            "1000000", "-f", "mp4", "pipe:1",
        ]
        .into_iter()
        .map(String::from),
    );
    spawn_stream(ffmpeg, args, "video/mp4")
}

async fn handle_dur(Path(id): Path<String>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", "application/json")
        .header("Access-Control-Allow-Origin", "*")
        .body(Body::from(
            json!({ "id": id, "duration": 0.0 }).to_string(),
        ))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
