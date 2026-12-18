use base64::Engine;
use des::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use des::TdesEde3;
use md5::{Digest, Md5};
use rand::RngCore;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};
use tokio::task::JoinSet;

const KEY_HEX: &str = "db5ddfdb869cff5e1beffe1cd37fdadb4f7fdfcdde69dd5b";
pub const HOSTS: &[&str] = &[
    "edastu.udigkkrc.com",
    "brkhzs.udigkkrc.com",
    "mptec.dhkrxuzcy.com",
    "ftmrmy.jdfey0cd.com",
    "fuxok.nguvmqhpk.com",
    "eajmnp.hcgv1dt8.com",
    "hinumz.a878kkoyc.com",
    "krdwvd.swcaw7qx.com",
    "osuhk.m3x8o50te.com",
    "oogoy.f30c96w8.com",
];
const PORTAL_CODE: &str = "masnew";
const APP_ID: &str = "com.android.msandroid";
const APK_VERSION: &str = "49920";
const SPKG_VER: &str = "2024-12-06 10:43:45_33_13_";
const APK_VER_HEADER: &str = "49920";
const CLIENT_META_SALT: &str = "213f24ac-14b7-4c03-a209-383ead1b014f";
const USER_AGENT: &str = "okhttp/3.12.12";
const SNTOKEN_SALT: &str = "ntFT65w6itH!lHCPw7D=@qnsFC5adD28";
const FIXED_MAC: &str = "02:00:00:00:00:00";
const FIXED_RESERVE1: &str = "583442714b345572434a4d5769637461545a735936413d3d";
const FIXED_DRM_ID: &str = "0iSGEyv2EqiS/nqI/I3hqdu12irw5Q3/uqrWvRFx9bM=";
const UA_CDN: &str = "Ranger/4.9.4-17294ac0";
const SEED_URL: &str = "https://raw.githubusercontent.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/seeds/seeds.json";
const SEED_FALLBACK_EMBEDDED: &str = include_str!("../resources/seeds-fallback.json");
const SHARED_EMAIL: &str = "kinoplayer@outlook.es";
const SHARED_PASSWORD_SALT: &str = "cloudstream";
const SHARED_PASSWORD_RAW: &str = "Cris2337677";
const GEO_BLOCKED: &str = "portal100024";
const SESSION_MAX_AGE: Duration = Duration::from_secs(6 * 3600);
const LIVE_SALT: [u8; 21] = [
    115, 97, 108, 116, 51, 51, 51, 51, 61, 52, 152, 13, 10, 21, 50, 201, 195, 130, 23, 8, 192,
];

#[derive(Debug, Clone)]
pub struct MagisError {
    pub message: String,
    pub portal_code: Option<String>,
}

impl MagisError {
    fn new(msg: impl Into<String>) -> Self {
        Self { message: msg.into(), portal_code: None }
    }
    fn with_code(msg: impl Into<String>, code: Option<String>) -> Self {
        Self { message: msg.into(), portal_code: code }
    }
}

impl std::fmt::Display for MagisError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for MagisError {}

#[derive(Clone, Debug, Default)]
struct Session {
    sn: String,
    user_id: String,
    user_token: String,
    sn_token: String,
    ready: bool,
    uses_seed: bool,
    is_shared: bool,
    seed_idx: Option<usize>,
    at: Option<Instant>,
    last_error: String,
}

#[derive(Clone, Debug)]
struct Seed {
    user_id: String,
    user_token: String,
    sn: String,
    exp: i64,
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(s: &str) -> Result<Vec<u8>, String> {
    let t = s.trim();
    if t.len() % 2 != 0 {
        return Err("hex impar".into());
    }
    let mut out = Vec::with_capacity(t.len() / 2);
    let bytes = t.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let part = std::str::from_utf8(&bytes[i..i + 2]).map_err(|e| e.to_string())?;
        out.push(u8::from_str_radix(part, 16).map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn md5_hex(data: &[u8]) -> String {
    let mut h = Md5::new();
    h.update(data);
    hex_encode(&h.finalize())
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut rng = rand::thread_rng();
    let mut raw = vec![0u8; n];
    rng.fill_bytes(&mut raw);
    raw
}

fn random_hex_bytes(n: usize) -> String {
    hex_encode(&random_bytes(n))
}

fn random_uuid_v4() -> String {
    let mut b = random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex_encode(&b);
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

fn random_mac() -> String {
    let b = random_bytes(6);
    b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(":")
}

fn encrypt_body(text: &str) -> Result<String, String> {
    let key = hex_decode(KEY_HEX)?;
    let cipher = TdesEde3::new_from_slice(&key).map_err(|e| format!("3des key: {e}"))?;
    let mut data = text.as_bytes().to_vec();
    let pad = 8 - (data.len() % 8);
    data.extend(std::iter::repeat(pad as u8).take(pad));
    let mut enc = Vec::with_capacity(data.len());
    for chunk in data.chunks(8) {
        let mut block = GenericArray::clone_from_slice(chunk);
        cipher.encrypt_block(&mut block);
        enc.extend_from_slice(&block);
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&enc);
    Ok(hex_encode(b64.as_bytes()))
}

fn decrypt_blob(hex_ascii: &str) -> Result<String, String> {
    let ascii = hex_decode(hex_ascii)?;
    let b64 = String::from_utf8(ascii).map_err(|e| e.to_string())?;
    let enc = base64::engine::general_purpose::STANDARD
        .decode(b64.trim().as_bytes())
        .map_err(|e| e.to_string())?;
    if enc.is_empty() || enc.len() % 8 != 0 {
        return Err("blob cifrado inválido".into());
    }
    let key = hex_decode(KEY_HEX)?;
    let cipher = TdesEde3::new_from_slice(&key).map_err(|e| format!("3des key: {e}"))?;
    let mut dec = Vec::with_capacity(enc.len());
    for chunk in enc.chunks(8) {
        let mut block = GenericArray::clone_from_slice(chunk);
        cipher.decrypt_block(&mut block);
        dec.extend_from_slice(&block);
    }
    if let Some(&pad) = dec.last() {
        if pad >= 1 && pad <= 8 && pad as usize <= dec.len() {
            dec.truncate(dec.len() - pad as usize);
        }
    }
    String::from_utf8(dec).map_err(|e| e.to_string())
}

fn vstr(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn arr<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key).and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[])
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.get(key)
}

fn first_nonempty(cands: &[String]) -> String {
    for c in cands {
        if !c.trim().is_empty() {
            return c.trim().to_string();
        }
    }
    String::new()
}

fn image_of(asset: &Value, kind: &str) -> String {
    let posters = arr(asset, "posterList");
    for p in posters {
        if vstr(p, "fileType") == kind {
            let u = vstr(p, "fileUrl");
            if !u.is_empty() {
                return u;
            }
        }
    }
    match kind {
        "icon" => first_nonempty(&[
            vstr(asset, "iconUrl"), vstr(asset, "icon"), vstr(asset, "coverUrl"),
            vstr(asset, "cover"), vstr(asset, "posterUrl"), vstr(asset, "poster"),
            vstr(asset, "imageUrl"), vstr(asset, "image"),
        ]),
        "poster" => first_nonempty(&[
            vstr(asset, "posterUrl"), vstr(asset, "poster"), vstr(asset, "coverUrl"),
            vstr(asset, "cover"), vstr(asset, "iconUrl"), vstr(asset, "icon"),
            vstr(asset, "imageUrl"), vstr(asset, "image"),
        ]),
        "stage" => first_nonempty(&[
            vstr(asset, "backdropUrl"), vstr(asset, "backdrop"),
            vstr(asset, "landscapeUrl"), vstr(asset, "landscape"),
            vstr(asset, "wideImage"), vstr(asset, "bannerImage"),
        ]),
        _ => String::new(),
    }
}

fn genres_of(asset: &Value) -> Vec<String> {
    vstr(asset, "tags")
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn item_from_asset(asset: &Value, category: &str, row: &str) -> Option<Value> {
    let content_id = vstr(asset, "contentId");
    if content_id.is_empty() {
        return None;
    }
    let program_type = {
        let pt = vstr(asset, "programType");
        if pt.is_empty() { "movie".to_string() } else { pt }
    };
    let vol_raw = if asset.get("volumnCount").is_some() && !asset.get("volumnCount").unwrap().is_null() {
        vstr(asset, "volumnCount")
    } else {
        vstr(asset, "volumeCount")
    };
    let vol: i64 = vol_raw.parse().unwrap_or(0);
    let is_series = program_type == "teleplay" || program_type == "series" || vol > 1;
    let release = first_nonempty(&[vstr(asset, "releaseTime"), vstr(asset, "releaseDate")]);
    let year = if release.is_empty() { "—".to_string() } else { release.chars().take(4).collect() };
    let score = match asset.get("score") {
        None | Some(Value::Null) => "—".to_string(),
        Some(Value::String(s)) if s.trim().is_empty() => "—".to_string(),
        Some(_) => vstr(asset, "score").to_string(),
    };
    let poster = image_of(asset, "icon");
    let poster = if poster.is_empty() { image_of(asset, "poster") } else { poster };
    let landscape = image_of(asset, "poster");
    let landscape = if landscape.is_empty() { image_of(asset, "stage") } else { landscape };
    let backdrop = image_of(asset, "stage");
    let backdrop = if backdrop.is_empty() { image_of(asset, "poster") } else { backdrop };
    let kind = if is_series { "serie" } else { "película" };
    Some(json!({
        "id": content_id,
        "title": first_nonempty(&[vstr(asset, "name"), vstr(asset, "title")]),
        "category": category,
        "kind": kind,
        "score": score,
        "year": year,
        "duration": vstr(asset, "duration"),
        "genres": genres_of(asset),
        "director": vstr(asset, "director"),
        "actors": first_nonempty(&[vstr(asset, "actorDisplay"), vstr(asset, "actors")]),
        "synopsis": first_nonempty(&[vstr(asset, "description"), vstr(asset, "synopsis")]),
        "poster": poster,
        "landscape": landscape,
        "backdrop": backdrop,
        "type": if is_series { "teleplay".to_string() } else { program_type },
        "alias": vstr(asset, "alias"),
        "country": first_nonempty(&[vstr(asset, "originalCountry"), vstr(asset, "country")]),
        "releaseDate": release,
        "tagline": first_nonempty(&[vstr(asset, "viewPoint"), vstr(asset, "tagline")]),
        "volumeCount": vol,
        "updateCount": vstr(asset, "updateCount").parse::<i64>().unwrap_or(0),
        "moreAudio": asset.get("moreAudio").cloned().unwrap_or_else(|| json!(0)),
        "moreSubtitle": asset.get("moreSubtitle").cloned().unwrap_or_else(|| json!(0)),
        "row": row,
        "streamUrl": "",
        "portal": true
    }))
}

fn field_number(raw: &str) -> f64 {
    let re = regex::Regex::new(r"(\d+(?:\.\d+)?)").unwrap();
    re.captures(raw)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<f64>().ok())
        .unwrap_or(0.0)
}

fn track_height(t: &Value) -> f64 {
    let raw = first_nonempty(&[
        vstr(t, "videoHeight"), vstr(t, "height"), vstr(t, "pixelHeight"),
    ]);
    let n = field_number(&raw);
    if n > 0.0 {
        return n;
    }
    let s = first_nonempty(&[
        vstr(t, "resolution"), vstr(t, "videoResolution"), vstr(t, "quality"),
    ])
    .to_lowercase();
    let re = regex::Regex::new(r"(\d{3,4})\s*[x×]\s*(\d{3,4})").unwrap();
    if let Some(c) = re.captures(&s) {
        if let Ok(v) = c[2].parse::<f64>() {
            return v;
        }
    }
    if s.contains("4k") || s.contains("uhd") || s.contains("2160") { 2160.0 }
    else if s.contains("1440") { 1440.0 }
    else if s.contains("1080") || s.contains("fhd") { 1080.0 }
    else if s.contains("720") || s.contains("hd") { 720.0 }
    else if s.contains("480") || s.contains("sd") { 480.0 }
    else { 0.0 }
}

fn track_bitrate_kbps(t: &Value) -> f64 {
    let raw = first_nonempty(&[
        vstr(t, "videoBitrate"), vstr(t, "videoBitRate"), vstr(t, "bitrate"),
        vstr(t, "bitRate"), vstr(t, "rate"),
    ]);
    let n = field_number(&raw);
    let low = raw.to_lowercase();
    if low.contains("mbps") || low.contains("m") && low.contains("b") {
        1000.0 * n
    } else if n > 10000.0 {
        n / 1000.0
    } else {
        n
    }
}

fn track_summary(t: &Value) -> Value {
    let codec = vstr(t, "encodeFormat").to_uppercase();
    let format = vstr(t, "videoFormat").to_lowercase();
    json!({
        "codec": codec,
        "format": format,
        "quality": vstr(t, "quality"),
        "height": track_height(t),
        "bitrateKbps": track_bitrate_kbps(t),
        "frameRate": field_number(&first_nonempty(&[vstr(t, "frameRate"), vstr(t, "fps"), vstr(t, "videoFps")])),
        "index": vstr(t, "contentId")
    })
}

fn duration_seconds(raw: &str) -> f64 {
    let r = raw.trim();
    if r.is_empty() {
        return 0.0;
    }
    let re = regex::Regex::new(r"^\d{1,2}:\d{2}:\d{2}$").unwrap();
    if re.is_match(r) {
        let parts: Vec<f64> = r.split(':').filter_map(|x| x.parse::<f64>().ok()).collect();
        if parts.len() == 3 {
            return parts[0] * 3600.0 + parts[1] * 60.0 + parts[2];
        }
    }
    let t = field_number(r);
    if t > 100000.0 { t / 1000.0 } else { t }
}

fn media_score(t: &Value) -> f64 {
    let r: String = vstr(t, "encodeFormat")
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let n = vstr(t, "videoFormat").to_lowercase();
    let h264 = r.contains("h264") || r.contains("avc");
    let h265 = r.contains("h265") || r.contains("hevc");
    let mp4 = n == "mp4";
    let summary_height = track_height(t);
    let _ = summary_height;
    let bitrate = track_bitrate_kbps(t);
    let fps = field_number(&first_nonempty(&[vstr(t, "frameRate"), vstr(t, "fps"), vstr(t, "videoFps")]));
    let mut score = 0.0;
    score += if h264 { 0.0 } else if h265 { 80.0 } else { 160.0 };
    if regex::Regex::new(r"av1|vp9|10bit|hdr").unwrap().is_match(&r) {
        score += 500.0;
    }
    if !mp4 {
        score += 2000.0;
    }
    if fps > 30.0 {
        score += 300.0 + fps;
    }
    if bitrate > 9000.0 {
        score += 250.0;
    } else if bitrate > 6500.0 {
        score += 80.0;
    }
    score
}

fn audio_track_penalty(t: &Value) -> f64 {
    let raw = first_nonempty(&[vstr(t, "audioInfo"), vstr(t, "audio"), vstr(t, "language")]).to_lowercase();
    if raw.is_empty() {
        return 0.0;
    }
    let latino = regex::Regex::new(r"latino|latam|419|\b(?:mx|co|ar|cl|pe|ve|ec|uy|py|bo|do|pr)\b|am[eé]rica latina").unwrap();
    if latino.is_match(&raw) {
        return 0.0;
    }
    let es = regex::Regex::new(r"^(?:es|spa|esp)\b|español|spanish").unwrap();
    if es.is_match(&raw) {
        if regex::Regex::new(r"españa|espana|castellano|\bes\b").unwrap().is_match(&raw) {
            return 400.0;
        }
        return 50.0;
    }
    if regex::Regex::new(r"^(?:en|eng|ing)\b|english|ingl[eé]s").unwrap().is_match(&raw) {
        return 250.0;
    }
    if regex::Regex::new(r"^(?:pt|por|bra)\b|portugu[eé]s|brasil|brazil").unwrap().is_match(&raw) {
        return 1500.0;
    }
    300.0
}

#[derive(Clone, Copy)]
struct QualityPrefs {
    quality: &'static str,
    hevc_ok: bool,
    uhd_ok: bool,
}

impl QualityPrefs {
    fn tier(self, height: f64) -> f64 {
        if self.quality == "2160" || (self.quality == "auto" && self.uhd_ok) {
            if height >= 2000.0 { 1.0 } else if height >= 1000.0 { 2.0 } else if height >= 700.0 { 3.0 } else { 4.0 }
        } else if self.quality == "720" {
            if height >= 700.0 && height < 2000.0 {
                if height < 1000.0 { 1.0 } else { 3.0 }
            } else if height < 700.0 { 2.0 } else { 4.0 }
        } else if height >= 1000.0 && height < 2000.0 {
            1.0
        } else if height >= 700.0 && height < 1000.0 {
            2.0
        } else if height < 700.0 {
            3.0
        } else {
            4.0
        }
    }

    fn q_score(self, t: &Value) -> f64 {
        let h = track_height(t);
        let mut score = media_score(t) + 1000.0 * self.tier(h) + audio_track_penalty(t);
        let codec: String = vstr(t, "encodeFormat")
            .to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        if !self.uhd_ok && h >= 2000.0 {
            score += 8000.0;
        }
        if !self.hevc_ok {
            let re = regex::Regex::new(r"h265|hevc|av1|vp9|10bit|hdr").unwrap();
            if re.is_match(&codec) {
                score += 4000.0;
            }
        }
        score
    }
}

pub struct Magis {
    client: reqwest::Client,
    session: RwLock<Session>,
    init_lock: Mutex<()>,
    seeds_lock: Mutex<()>,
    seeds: RwLock<Vec<Seed>>,
    seeds_loaded: AtomicBool,
    dead_seeds: std::sync::Mutex<HashSet<usize>>,
    slb_cache: std::sync::Mutex<Option<(Instant, Value)>>,
    live_cat_cache: std::sync::Mutex<Option<Vec<Value>>>,
    tree_cache: std::sync::Mutex<std::collections::HashMap<String, (Instant, Value)>>,
    search_cache: std::sync::Mutex<std::collections::HashMap<String, (Instant, Value)>>,
}

fn device_fixed_map() -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("loginType".into(), json!("2"));
    m.insert("appLanguage".into(), json!("en"));
    m.insert("hardwareInfo".into(), json!("ranchu"));
    m.insert("model".into(), json!("sdk_gphone64_arm64"));
    m.insert("product".into(), json!("sdk_gphone64_arm64"));
    m.insert("cpu".into(), json!("arm64-v8a"));
    m.insert("B29".into(), json!(""));
    m.insert("reserve1".into(), json!(FIXED_RESERVE1));
    m.insert("deviceToken".into(), json!(""));
    m.insert("drmId".into(), json!(FIXED_DRM_ID));
    m.insert("sdkVer".into(), json!(33));
    m
}

fn fingerprint_fields() -> Value {
    let mut m = Map::new();
    m.insert("board".into(), json!("goldfish_arm64"));
    m.insert("brand".into(), json!("google"));
    m.insert("cpuAbi".into(), json!("arm64-v8a"));
    m.insert("device".into(), json!("emu64a"));
    m.insert("diskInfo".into(), json!("8GB"));
    m.insert("display".into(), json!("sdk_gphone64_arm64"));
    m.insert("fingerprint".into(), json!("google/sdk_gphone64_arm64/emu64a:14/UE1A.230829.036/11228894:user/release-keys"));
    m.insert("hardware".into(), json!("ranchu"));
    m.insert("host".into(), json!("abfarm"));
    m.insert("manufacturer".into(), json!("Google"));
    m.insert("ramSize".into(), json!("4GB"));
    m.insert("romSize".into(), json!("8GB"));
    m.insert("tags".into(), json!("release-keys"));
    m.insert("verId".into(), json!(""));
    m.insert("androidId".into(), json!(random_hex_bytes(8)));
    m.insert("cpuId".into(), json!(random_hex_bytes(8)));
    m.insert("serialNumber".into(), json!(random_hex_bytes(8)));
    m.insert("etheMac".into(), json!(random_mac()));
    m.insert("gatewayMac".into(), json!(random_mac()));
    m.insert("wifiMac".into(), json!(random_mac()));
    Value::Object(m)
}

fn slb_bean(live: bool) -> Value {
    json!({
        "hasPay": "0",
        "userIdentity": "1",
        "type": "merge",
        "appVer": APK_VERSION,
        "lang": "es",
        "encMediaSupported": 1,
        "liveCodeList": if live { json!(["masnew_live"]) } else { json!(["masnew_live"]) },
        "appParams": "",
        "reserve1": FIXED_RESERVE1,
        "pipFlag": "0"
    })
}

fn sign_o3(token: &str, moment_ms: u64) -> String {
    let input = format!(
        "token={token}&sign2_method=sign_o3&instance=0&start_moment={moment_ms}"
    );
    let mut data = input.into_bytes();
    data.extend_from_slice(&LIVE_SALT);
    md5_hex(&data)
}

impl Magis {
    pub fn new() -> Arc<Self> {
        let client = reqwest::Client::builder()
            .dns_resolver(crate::dnsx::doh_resolver())
            .danger_accept_invalid_certs(true)
            .redirect(reqwest::redirect::Policy::limited(4))
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .user_agent(USER_AGENT)
            .build()
            .expect("magis client");
        Arc::new(Self {
            client,
            session: RwLock::new(Session::default()),
            init_lock: Mutex::new(()),
            seeds_lock: Mutex::new(()),
            seeds: RwLock::new(Vec::new()),
            seeds_loaded: AtomicBool::new(false),
            dead_seeds: std::sync::Mutex::new(HashSet::new()),
            slb_cache: std::sync::Mutex::new(None),
            live_cat_cache: std::sync::Mutex::new(None),
            tree_cache: std::sync::Mutex::new(std::collections::HashMap::new()),
            search_cache: std::sync::Mutex::new(std::collections::HashMap::new()),
        })
    }

    pub async fn session_info(&self) -> Value {
        let s = self.session.read().await.clone();
        json!({
            "ready": s.ready,
            "usingSeed": s.uses_seed,
            "isShared": s.is_shared,
            "userId": if s.user_id.is_empty() { "" } else { "ok" },
            "token": if s.user_token.is_empty() { "" } else { "ok" },
            "lastError": s.last_error
        })
    }

    async fn reset_session(&self) {
        let mut s = self.session.write().await;
        let was_seed = s.uses_seed;
        let idx = s.seed_idx;
        *s = Session::default();
        drop(s);
        if was_seed {
            if let Some(i) = idx {
                if let Ok(mut dead) = self.dead_seeds.lock() {
                    dead.insert(i);
                }
            }
        }
    }

    pub async fn reset_identity(&self) {
        self.reset_session().await;
        if let Ok(mut dead) = self.dead_seeds.lock() {
            dead.clear();
        }
        if let Ok(mut cache) = self.live_cat_cache.lock() {
            *cache = None;
        }
        if let Ok(mut cache) = self.tree_cache.lock() {
            cache.clear();
        }
        if let Ok(mut cache) = self.search_cache.lock() {
            cache.clear();
        }
    }

    pub async fn set_manual_session(&self, user_id: &str, user_token: &str, sn: &str) -> bool {
        let uid = user_id.trim();
        let tok = user_token.trim();
        if uid.is_empty() || tok.is_empty() {
            return false;
        }
        let mut s = self.session.write().await;
        s.user_id = uid.to_string();
        s.user_token = tok.to_string();
        s.sn = sn.trim().to_lowercase();
        s.sn_token = String::new();
        s.uses_seed = false;
        s.is_shared = false;
        s.seed_idx = None;
        s.ready = true;
        s.at = Some(Instant::now());
        s.last_error = String::new();
        true
    }

    async fn request_host(
        client: reqwest::Client,
        host: &str,
        path: &str,
        body_hex: &str,
        headers: Vec<(String, String)>,
    ) -> Result<Value, MagisError> {
        let mut last_err = MagisError::new(format!("{host}: sin respuesta"));
        for scheme in ["https", "http"] {
            let url = format!("{scheme}://{host}/api/portalCore/{path}");
            let mut req = client
                .post(&url)
                .timeout(Duration::from_secs(5))
                .body(body_hex.to_string());
            for (k, v) in &headers {
                req = req.header(k.as_str(), v.as_str());
            }
            match req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    let text = match resp.text().await {
                        Ok(t) => t,
                        Err(e) => {
                            last_err = MagisError::new(format!("{host}: lectura {e}"));
                            continue;
                        }
                    };
                    match serde_json::from_str::<Value>(&text) {
                        Ok(val) => return Ok(val),
                        Err(_) => {
                            last_err = MagisError::new(format!(
                                "{path}: respuesta no JSON ({}) en {host}",
                                status.as_u16()
                            ));
                        }
                    }
                }
                Err(err) => {
                    last_err = MagisError::new(format!("{path}: {err}"));
                }
            }
        }
        Err(last_err)
    }

    async fn post_raw(&self, path: &str, payload: &Value) -> Result<Value, MagisError> {
        let json_text = serde_json::to_string(payload).map_err(|e| MagisError::new(e.to_string()))?;
        let body_hex = encrypt_body(&json_text).map_err(MagisError::new)?;
        let trace = random_uuid_v4();
        let meta = md5_hex(format!("{trace}{CLIENT_META_SALT}").as_bytes());
        let headers: Vec<(String, String)> = vec![
            ("apk".into(), APP_ID.into()),
            ("apkVer".into(), APK_VER_HEADER.into()),
            ("spkgVer".into(), SPKG_VER.into()),
            ("X-Request-Trace".into(), trace),
            ("X-Client-Meta".into(), meta),
            ("User-Agent".into(), USER_AGENT.into()),
            ("Content-Type".into(), "application/json;charset=utf-8".into()),
        ];
        let mut set: JoinSet<Result<Value, MagisError>> = JoinSet::new();
        for host in HOSTS {
            let client = self.client.clone();
            let path_owned = path.to_string();
            let body_owned = body_hex.clone();
            let headers_owned = headers.clone();
            let host_owned = host.to_string();
            set.spawn(async move {
                Self::request_host(client, &host_owned, &path_owned, &body_owned, headers_owned).await
            });
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(9);
        let mut last_err: Option<MagisError> = None;
        while !set.is_empty() {
            match tokio::time::timeout_at(deadline, set.join_next()).await {
                Ok(Some(Ok(Ok(resp)))) => {
                    set.abort_all();
                    let code = match resp.get("returnCode") {
                        None | Some(Value::Null) => String::new(),
                        Some(Value::String(s)) => s.trim().to_string(),
                        Some(Value::Number(n)) => n.to_string(),
                        _ => String::new(),
                    };
                    if !code.is_empty() && code != "0" {
                        let msg = vstr(&resp, "errorMessage");
                        return Err(MagisError::with_code(
                            format!("{path} -> {code} {msg}"),
                            Some(code),
                        ));
                    }
                    match resp.get("data") {
                        Some(Value::String(hex)) if !hex.is_empty() => {
                            let decoded = decrypt_blob(hex).map_err(|e| {
                                MagisError::new(format!("{path}: no se pudo descifrar la respuesta ({e})"))
                            })?;
                            let parsed: Value = serde_json::from_str(&decoded).map_err(|_| {
                                MagisError::new(format!("{path}: respuesta descifrada no JSON"))
                            })?;
                            return Ok(parsed);
                        }
                        Some(v) if !v.is_null() => return Ok(v.clone()),
                        _ => return Ok(resp),
                    }
                }
                Ok(Some(Ok(Err(e)))) => {
                    if last_err.is_none() || e.portal_code.is_some() {
                        last_err = Some(e);
                    }
                }
                Ok(Some(Err(_join))) => {}
                Ok(None) => break,
                Err(_) => break,
            }
        }
        Err(last_err.unwrap_or_else(|| {
            MagisError::new(format!("{path}: el portal no respondió"))
        }))
    }

    async fn call_raw(&self, method: &str, fields: Value) -> Result<Value, MagisError> {
        self.post_raw(method, &fields).await
    }

    async fn call(&self, method: &str, fields: Value, base_fields: bool) -> Result<Value, MagisError> {
        let mut session_retry = false;
        let mut seed_retry = 0;
        let mut last_err = MagisError::new("portal no respondió");
        for _ in 0..6 {
            if base_fields {
                self.ensure_session().await?;
            }
            let mut obj = Map::new();
            if base_fields {
                let sess = self.session.read().await.clone();
                obj.insert("portalCode".into(), json!(PORTAL_CODE));
                obj.insert("userId".into(), json!(sess.user_id));
                obj.insert("userToken".into(), json!(sess.user_token));
            }
            for (k, v) in device_fixed_map() {
                obj.insert(k, v);
            }
            let sess_sn = self.session.read().await.sn.clone();
            obj.insert("apkVersion".into(), json!(APK_VERSION));
            obj.insert("sysVersion".into(), json!(SPKG_VER));
            obj.insert("appId".into(), json!(APP_ID));
            obj.insert("sn".into(), json!(sess_sn));
            if let Some(map) = fields.as_object() {
                for (k, v) in map {
                    obj.insert(k.clone(), v.clone());
                }
            }
            match self.call_raw(method, Value::Object(obj)).await {
                Ok(v) => return Ok(v),
                Err(err) => {
                    last_err = err.clone();
                    if !base_fields {
                        return Err(err);
                    }
                    let code = err.portal_code.clone().unwrap_or_default();
                    let msg_low = err.message.to_lowercase();
                    let dead = matches!(
                        code.as_str(),
                        "aaa100027" | "aaa100028" | "aaa100080" | "aaa100082" | "aaa100083" | "portal200001"
                    );
                    let login_like = msg_low.contains("login")
                        || msg_low.contains("token")
                        || msg_low.contains("session")
                        || err.message.contains("未登录");
                    let geo = code == GEO_BLOCKED;
                    if !session_retry && dead == false && login_like && !geo {
                        self.reset_session().await;
                        session_retry = true;
                        continue;
                    }
                    if (geo || dead || login_like) && seed_retry < 2 {
                        seed_retry += 1;
                        session_retry = false;
                        self.reset_session().await;
                        continue;
                    }
                    if dead && seed_retry < 2 {
                        seed_retry += 1;
                        session_retry = false;
                        self.reset_session().await;
                        continue;
                    }
                    return Err(err);
                }
            }
        }
        Err(last_err)
    }

    async fn ensure_seeds_loaded(&self) {
        if self.seeds_loaded.load(Ordering::SeqCst) {
            return;
        }
        let _ = self.seeds_lock.lock().await;
        if self.seeds_loaded.load(Ordering::SeqCst) {
            return;
        }
        let mut parsed: Vec<Seed> = Vec::new();
        let mut text_opt: Option<String> = None;
        let url = format!("{SEED_URL}?_t={}", now_ms());
        if let Ok(resp) = self
            .client
            .get(&url)
            .timeout(Duration::from_secs(6))
            .header("User-Agent", "XuperTV/webOS")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(t) = resp.text().await {
                    text_opt = Some(t);
                }
            }
        }
        let text = text_opt.unwrap_or_else(|| SEED_FALLBACK_EMBEDDED.to_string());
        if let Ok(val) = serde_json::from_str::<Value>(&text) {
            let list = val
                .get("seeds")
                .and_then(|s| s.as_array())
                .cloned()
                .or_else(|| val.as_array().cloned())
                .unwrap_or_default();
            for item in list {
                let uid = vstr(&item, "userId");
                let tok = vstr(&item, "userToken");
                if uid.is_empty() || tok.is_empty() {
                    continue;
                }
                let exp = item.get("exp").and_then(|v| v.as_i64()).unwrap_or(0);
                parsed.push(Seed {
                    user_id: uid,
                    user_token: tok,
                    sn: vstr(&item, "sn").to_lowercase(),
                    exp,
                });
            }
        }
        let mut seeds = self.seeds.write().await;
        *seeds = parsed;
        self.seeds_loaded.store(true, Ordering::SeqCst);
    }

    async fn adopt_seed(&self) -> Result<Session, MagisError> {
        self.ensure_seeds_loaded().await;
        let seeds = self.seeds.read().await.clone();
        if seeds.is_empty() {
            return Err(MagisError::new("sin semillas disponibles"));
        }
        let dead = self.dead_seeds.lock().map(|d| d.clone()).unwrap_or_default();
        let now_s = (now_ms() / 1000) as i64;
        let mut candidates: Vec<usize> = Vec::new();
        for (i, s) in seeds.iter().enumerate() {
            if dead.contains(&i) {
                continue;
            }
            if s.exp > 0 && s.exp - now_s < 300 {
                continue;
            }
            candidates.push(i);
        }
        if candidates.is_empty() {
            for i in 0..seeds.len() {
                if !dead.contains(&i) {
                    candidates.push(i);
                }
            }
        }
        if candidates.is_empty() {
            if let Ok(mut d) = self.dead_seeds.lock() {
                d.clear();
            }
            candidates = (0..seeds.len()).collect();
        }
        let pick = candidates[(rand::random::<usize>()) % candidates.len()];
        let s = &seeds[pick];
        let sess = Session {
            sn: s.sn.clone(),
            user_id: s.user_id.clone(),
            user_token: s.user_token.clone(),
            sn_token: String::new(),
            ready: true,
            uses_seed: true,
            is_shared: false,
            seed_idx: Some(pick),
            at: Some(Instant::now()),
            last_error: "activación real no disponible: usando semilla".into(),
        };
        let mut guard = self.session.write().await;
        *guard = sess.clone();
        Ok(sess)
    }

    async fn activate_device(&self) -> Result<Session, MagisError> {
        let fingerprint = fingerprint_fields();
        let resp = self.call_raw("v3/snToken", fingerprint).await?;
        let sn_token = vstr(&resp, "snToken");
        if sn_token.is_empty() {
            return Err(MagisError::new("el portal no devolvió snToken"));
        }
        let mut sn = vstr(&resp, "sn").to_lowercase();
        if sn.is_empty() {
            sn = md5_hex(format!("{sn_token}{SNTOKEN_SALT}").as_bytes());
        }
        let active_fields = json!({
            "snToken": sn_token,
            "authVersion": "",
            "authCode": "",
            "preCode": "",
            "macAddr": FIXED_MAC,
            "reserve1": "",
            "openNum": 4,
            "channel": "default",
            "matadata": "",
            "signdata": ""
        });
        let act = self.call_raw("v8/active", active_fields).await?;
        let user_id = vstr(&act, "userId");
        let user_token = vstr(&act, "userToken");
        if user_id.is_empty() || user_token.is_empty() {
            return Err(MagisError::new("el portal no activó el dispositivo"));
        }
        Ok(Session {
            sn,
            user_id,
            user_token,
            sn_token,
            ready: true,
            uses_seed: false,
            is_shared: false,
            seed_idx: None,
            at: Some(Instant::now()),
            last_error: String::new(),
        })
    }

    async fn login_shared(&self) -> Result<Session, MagisError> {
        let pass_hash = md5_hex(format!("{SHARED_PASSWORD_RAW}{SHARED_PASSWORD_SALT}").as_bytes());
        let fields = json!({
            "accountType": "2",
            "userName": SHARED_EMAIL,
            "password": pass_hash,
            "type": "1",
            "macAddr": FIXED_MAC,
            "areaCode": "",
            "verificationCode": "",
            "verificationToken": "",
            "matadata": "",
            "signdata": "",
            "channel": "default"
        });
        let resp = self.call_raw("v8/login", fields).await?;
        let user_id = vstr(&resp, "userId");
        let user_token = vstr(&resp, "userToken");
        if user_id.is_empty() || user_token.is_empty() {
            return Err(MagisError::new("login sin credenciales"));
        }
        Ok(Session {
            sn: vstr(&resp, "sn").to_lowercase(),
            user_id,
            user_token,
            sn_token: String::new(),
            ready: true,
            uses_seed: false,
            is_shared: true,
            seed_idx: None,
            at: Some(Instant::now()),
            last_error: String::new(),
        })
    }

    pub async fn ensure_session(&self) -> Result<(), MagisError> {
        {
            let s = self.session.read().await;
            if s.ready && !s.user_id.is_empty() && !s.user_token.is_empty() {
                if let Some(at) = s.at {
                    if at.elapsed() < SESSION_MAX_AGE {
                        return Ok(());
                    }
                }
            }
        }
        let _guard = self.init_lock.lock().await;
        {
            let s = self.session.read().await;
            if s.ready && !s.user_id.is_empty() && !s.user_token.is_empty() {
                if let Some(at) = s.at {
                    if at.elapsed() < SESSION_MAX_AGE {
                        return Ok(());
                    }
                }
            }
        }
        let mut last_err: Option<MagisError> = None;
        match self.activate_device().await {
            Ok(sess) => {
                *self.session.write().await = sess;
                return Ok(());
            }
            Err(e) => last_err = Some(e),
        }
        match self.login_shared().await {
            Ok(sess) => {
                *self.session.write().await = sess;
                return Ok(());
            }
            Err(e) => {
                if last_err.is_none() {
                    last_err = Some(e);
                }
            }
        }
        match self.adopt_seed().await {
            Ok(_) => Ok(()),
            Err(e) => {
                let err = last_err.unwrap_or(e);
                let mut s = self.session.write().await;
                s.ready = false;
                s.last_error = err.message.clone();
                Err(err)
            }
        }
    }

    pub async fn login_shared_public(&self) -> Result<Value, MagisError> {
        let sess = self.login_shared().await?;
        *self.session.write().await = sess.clone();
        Ok(json!({ "ok": true, "userId": sess.user_id, "shared": true }))
    }

    pub async fn home(&self, root: &str, page: u32) -> Result<Value, MagisError> {
        let root = match root {
            "featured" | "movies" | "series" | "anime" | "kids" | "free" => root,
            _ => "movies",
        };
        let page = page.max(1);
        let key = format!("{root}:{page}");
        if let Ok(cache) = self.tree_cache.lock() {
            if let Some((at, val)) = cache.get(&key) {
                if at.elapsed() < Duration::from_secs(600) {
                    let mut v = val.clone();
                    if let Some(obj) = v.as_object_mut() {
                        obj.insert("cached".into(), json!(true));
                    }
                    return Ok(v);
                }
            }
        }
        let column_code = match root {
            "featured" => "masnew_featured",
            "movies" => "masnew_movies",
            "series" => "masnew_series",
            "anime" => "masnew_anime",
            "kids" => "masnew_kids",
            "free" => "masnew_free",
            _ => "masnew_movies",
        };
        let data = self
            .call(
                "getNextColumns",
                json!({ "columnCode": column_code, "pageNum": page, "pageSize": 60, "version": "" }),
                true,
            )
            .await?;
        let category = match root {
            "featured" => "destacado",
            "movies" => "pelicula",
            "series" => "serie",
            "anime" => "anime",
            "kids" => "infantil",
            "free" => "gratis",
            _ => "",
        };
        let mut items: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for col in arr(&data, "recommendList") {
            let row = vstr(col, "name");
            for asset in arr(col, "assetList") {
                if let Some(mut item) = item_from_asset(asset, category, &row) {
                    if let Some(id) = item.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()) {
                        if seen.insert(id) {
                            if root == "free" {
                                let row_l = row.to_lowercase();
                                if row_l.contains("free.kids") {
                                    if let Some(cat) = item.get("category").and_then(|x| x.as_str()).map(|s| s.to_string()) {
                                        item["category"] = json!(format!("{cat},infantil"));
                                    }
                                }
                            }
                            items.push(item);
                        }
                    }
                }
            }
        }
        let result = json!({
            "root": root,
            "pageNum": page,
            "items": items,
            "cached": false
        });
        if let Ok(mut cache) = self.tree_cache.lock() {
            if cache.len() > 20 {
                cache.clear();
            }
            cache.insert(key, (Instant::now(), result.clone()));
        }
        Ok(result)
    }

    pub async fn search(&self, value: &str, page: u32) -> Result<Value, MagisError> {
        let q = value.trim();
        if q.is_empty() {
            return Ok(json!({ "items": [] }));
        }
        let page = page.max(1);
        let key = format!("{}:p{}", q.to_lowercase(), page);
        if let Ok(cache) = self.search_cache.lock() {
            if let Some((at, val)) = cache.get(&key) {
                if at.elapsed() < Duration::from_secs(180) {
                    let mut v = val.clone();
                    if let Some(obj) = v.as_object_mut() {
                        obj.insert("cached".into(), json!(true));
                    }
                    return Ok(v);
                }
            }
        }
        let data = self
            .call(
                "v3/searchByName",
                json!({ "value": q, "type": "1", "columnId": "", "filter": "", "pageNum": page, "pageSize": 50 }),
                true,
            )
            .await?;
        let mut items = Vec::new();
        let mut seen = HashSet::new();
        for group in arr(&data, "searchItemList") {
            for asset in arr(group, "itemList") {
                if let Some(item) = item_from_asset(asset, "", "") {
                    if let Some(id) = item.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()) {
                        if seen.insert(id) {
                            items.push(item);
                        }
                    }
                }
            }
        }
        let result = json!({
            "items": items,
            "total": data.get("totalSize").cloned().unwrap_or(Value::Null),
            "cached": false
        });
        if let Ok(mut cache) = self.search_cache.lock() {
            if cache.len() > 16 {
                cache.clear();
            }
            cache.insert(key, (Instant::now(), result.clone()));
        }
        Ok(result)
    }

    pub async fn detail(&self, content_id: &str) -> Result<Value, MagisError> {
        let cid = content_id.trim();
        if cid.is_empty() {
            return Err(MagisError::new("falta contentId"));
        }
        let mut last_err: Option<MagisError> = None;
        let mut data_opt: Option<Value> = None;
        for type_val in ["1", "0"] {
            match self
                .call(
                    "v4/getItemData",
                    json!({ "contentId": cid, "type": type_val, "sortType": "0", "language": "en", "macAddr": FIXED_MAC }),
                    true,
                )
                .await
            {
                Ok(d) => {
                    data_opt = Some(d);
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                }
            }
        }
        let data = match data_opt {
            Some(d) => d,
            None => {
                let err = last_err.unwrap_or_else(|| MagisError::new("el portal no devolvió datos del título"));
                // Errores de portal: devolver ficha vacía como hace la app original.
                if err.portal_code.is_some() || err.message.to_lowercase().contains("portal") {
                    return Ok(json!({
                        "item": { "id": cid, "title": "", "kind": "película", "episodes": [], "seasons": [], "portal": true },
                        "episodes": [],
                        "seasons": []
                    }));
                }
                return Err(err);
            }
        };
        let Some(asset) = obj_get(&data, "assetData") else {
            return Err(MagisError::new("el portal no devolvió datos del título"));
        };
        if asset.is_null() {
            return Err(MagisError::new("el portal no devolvió datos del título"));
        }
        let item = item_from_asset(asset, "", "").unwrap_or_else(|| json!({}));
        let mut episodes: Vec<Value> = Vec::new();
        for (i, ep) in arr(asset, "simpleProgramList").iter().enumerate() {
            let num = ep
                .get("seriesNumber")
                .and_then(|v| v.as_u64())
                .unwrap_or((i + 1) as u64);
            episodes.push(json!({
                "id": vstr(ep, "contentId"),
                "title": vstr(ep, "name"),
                "name": vstr(ep, "name"),
                "number": num,
                "duration": vstr(ep, "duration"),
                "quality": vstr(ep, "quality"),
                "picture": first_nonempty(&[vstr(ep, "picture"), vstr(ep, "pic"), vstr(ep, "image"), vstr(ep, "cover"), vstr(ep, "posterUrl"), vstr(ep, "poster")]),
                "description": first_nonempty(&[vstr(ep, "description"), vstr(ep, "desc"), vstr(ep, "synopsis"), vstr(ep, "shortDescription"), vstr(ep, "introduce")])
            }));
        }
        let mut seasons: Vec<Value> = Vec::new();
        for s in arr(asset, "sameSeasonSeriesList") {
            let id = vstr(s, "contentId");
            if !id.is_empty() {
                seasons.push(json!({ "id": id, "number": s.get("seasonNumber").cloned().unwrap_or(json!(1)) }));
            }
        }
        Ok(json!({ "item": item, "episodes": episodes, "seasons": seasons }))
    }

    async fn load_play(&self, content_id: &str, series_content_id: &str) -> Result<(Value, Value, Vec<Value>), MagisError> {
        let mut last_err = MagisError::new("el portal no devolvió pistas de vídeo");
        for attempt in 0..3 {
            match self
                .call(
                    "v10/startPlayVOD",
                    json!({
                        "contentId": content_id.trim(),
                        "seriesContentId": series_content_id.trim(),
                        "startTime": 0,
                        "type": "1",
                        "columnId": 0,
                        "authType": ""
                    }),
                    true,
                )
                .await
            {
                Ok(data) => {
                    let episode = data
                        .get("episodeList")
                        .and_then(|v| v.as_array())
                        .and_then(|a| a.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    if episode.is_null() {
                        last_err = MagisError::new("el portal no devolvió pistas de vídeo");
                        continue;
                    }
                    let mut tracks: Vec<Value> = Vec::new();
                    for total in arr(&episode, "totalMovieList") {
                        for mv in arr(total, "movieList") {
                            if !vstr(mv, "contentId").is_empty() {
                                tracks.push(mv.clone());
                            }
                        }
                    }
                    if tracks.is_empty() {
                        last_err = MagisError::new("el portal no devolvió pistas de vídeo");
                        continue;
                    }
                    tracks.sort_by(|a, b| {
                        let sa = media_score(a) + audio_track_penalty(a);
                        let sb = media_score(b) + audio_track_penalty(b);
                        sa.partial_cmp(&sb).unwrap_or(std::cmp::Ordering::Equal)
                    });
                    return Ok((data, episode, tracks));
                }
                Err(e) => {
                    last_err = e;
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_millis(600 * (attempt as u64 + 1))).await;
                    }
                }
            }
        }
        Err(last_err)
    }

    fn sub_list(episode: &Value) -> Vec<Value> {
        let mut out = Vec::new();
        for sub in arr(episode, "subtitleList").iter().take(30) {
            if let Some(file) = sub.get("file").and_then(|f| f.as_array()).and_then(|a| a.first()) {
                let url = vstr(file, "url");
                if !url.is_empty() {
                    let format = vstr(sub, "fileType");
                    out.push(json!({
                        "lang": vstr(sub, "language"),
                        "url": url,
                        "format": if format.is_empty() { "srt".to_string() } else { format }
                    }));
                }
            }
        }
        out
    }

    pub async fn media_info(&self, content_id: &str, series_content_id: &str) -> Result<Value, MagisError> {
        let (play, episode, tracks) = self.load_play(content_id, series_content_id).await?;
        let first = tracks.first().cloned().unwrap_or(Value::Null);
        let summaries: Vec<Value> = tracks.iter().map(track_summary).collect();
        let name = vstr(&play, "name");
        let audio = vstr(&first, "audioInfo");
        let dur_raw = first_nonempty(&[
            vstr(&first, "duration"),
            vstr(&episode, "duration"),
            vstr(&play, "duration"),
        ]);
        Ok(json!({
            "name": if name.is_empty() { "".to_string() } else { name },
            "audio": audio,
            "subtitles": Self::sub_list(&episode),
            "tracks": summaries,
            "selected": track_summary(&first),
            "duration": duration_seconds(&dur_raw)
        }))
    }

    async fn get_slb(&self) -> Result<Value, MagisError> {
        if let Ok(cache) = self.slb_cache.lock() {
            if let Some((at, val)) = cache.as_ref() {
                if at.elapsed() < Duration::from_secs(300) {
                    return Ok(val.clone());
                }
            }
        }
        let mut last_err = MagisError::new("el portal no expuso CDN de vod libre");
        for method in ["v15/getSlbInfo", "v14/getSlbInfo"] {
            match self.call(method, slb_bean(false), true).await {
                Ok(data) => {
                    if !vod_cdns(&data).is_empty() {
                        if let Ok(mut cache) = self.slb_cache.lock() {
                            *cache = Some((Instant::now(), data.clone()));
                        }
                        return Ok(data);
                    }
                    last_err = MagisError::new("el portal no expuso CDN de vod libre");
                }
                Err(e) => last_err = e,
            }
        }
        Err(last_err)
    }

    pub async fn resolve(&self, payload: &Value) -> Result<Value, MagisError> {
        let content_id = vstr(payload, "contentId");
        let series_id = vstr(payload, "seriesContentId");
        let qraw = vstr(payload, "quality").to_lowercase();
        let quality = if qraw == "720" || qraw == "save" {
            "720"
        } else if qraw == "1080" {
            "1080"
        } else if qraw == "2160" || qraw == "4k" {
            "2160"
        } else {
            "auto"
        };
        let hevc_raw = payload.get("hevc");
        let hevc_ok = match hevc_raw {
            Some(Value::Bool(b)) => *b,
            Some(Value::String(s)) => s != "false" && s != "0",
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0) != 0.0,
            _ => true,
        };
        let uhd_raw = payload.get("uhd");
        let uhd_ok = match uhd_raw {
            Some(Value::Bool(b)) => *b,
            Some(Value::String(s)) => s != "false" && s != "0" && !s.is_empty(),
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0) != 0.0,
            _ => false,
        };
        let prefs = QualityPrefs { quality, hevc_ok, uhd_ok };
        let (play, episode, tracks) = self.load_play(&content_id, &series_id).await?;
        let mut ranked = tracks.clone();
        ranked.sort_by(|a, b| {
            prefs
                .q_score(b)
                .partial_cmp(&prefs.q_score(a))
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        let req_idx = payload.get("trackIndex").and_then(|v| v.as_i64()).unwrap_or(0);
        let idx = if req_idx >= 0 && (req_idx as usize) < ranked.len() { req_idx as usize } else { 0 };
        let track = &ranked[idx];
        let license = arr(track, "licenseList")
            .first()
            .map(|l| vstr(l, "license"))
            .unwrap_or_default();
        if license.is_empty() {
            return Err(MagisError::new("el portal no devolvió licencia de reproducción"));
        }
        let slb = self.get_slb().await?;
        let cdns = vod_cdns(&slb);
        if cdns.is_empty() {
            return Err(MagisError::new("el portal no expuso CDN de vod libre"));
        }
        let format_raw = vstr(track, "videoFormat").to_lowercase();
        let p = if format_raw == "ts" { "ts" } else { "mp4" };
        let vpath = format!("/vod/{}_media.{}", vstr(track, "contentId"), p);
        let header_for = |auth: &str| -> Value {
            json!({
                "Content-Auth": auth,
                "Content-License": license,
                "User-Agent": UA_CDN,
                "App": APP_ID,
                "App-Version": APK_VERSION
            })
        };
        let first_cdn = &cdns[0];
        let base = first_cdn
            .get("bases")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let auth = first_cdn.get("auth").and_then(|v| v.as_str()).unwrap_or("");
        let url = format!("{base}{vpath}");
        let headers = header_for(auth);
        let mut backup_urls: Vec<Value> = Vec::new();
        for (ci, cdn) in cdns.iter().enumerate() {
            let bases = cdn.get("bases").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let auth_i = cdn.get("auth").and_then(|v| v.as_str()).unwrap_or("");
            for (bi, b) in bases.iter().enumerate() {
                if ci == 0 && bi == 0 {
                    continue;
                }
                if let Some(bs) = b.as_str() {
                    backup_urls.push(json!({ "url": format!("{bs}{vpath}"), "headers": header_for(auth_i) }));
                }
            }
        }
        let mime = if p == "ts" { "video/mp2t" } else { "video/mp4" };
        let codec = vstr(track, "encodeFormat").to_uppercase();
        let dur_raw = first_nonempty(&[
            vstr(track, "duration"),
            vstr(&episode, "duration"),
            vstr(&play, "duration"),
        ]);
        let summaries: Vec<Value> = ranked.iter().map(track_summary).collect();
        let name = vstr(&play, "name");
        Ok(json!({
            "url": url,
            "mime": mime,
            "codec": codec,
            "quality": vstr(track, "quality"),
            "duration": duration_seconds(&dur_raw),
            "selectedTrack": track_summary(track),
            "availableTracks": summaries,
            "trackIndex": idx,
            "audio": vstr(track, "audioInfo"),
            "headers": headers,
            "backupUrls": backup_urls,
            "subtitles": Self::sub_list(&episode),
            "name": name,
            "isHls": false
        }))
    }

    pub async fn live_categories(&self) -> Result<Vec<Value>, MagisError> {
        if let Ok(cache) = self.live_cat_cache.lock() {
            if let Some(cats) = cache.as_ref() {
                if !cats.is_empty() {
                    return Ok(cats.clone());
                }
            }
        }
        let data = self
            .call(
                "getNextColumns",
                json!({ "columnCode": "masnew_live", "pageNum": 1, "pageSize": 200, "version": "" }),
                true,
            )
            .await?;
        let mut cats: Vec<Value> = Vec::new();
        for (i, col) in arr(&data, "recommendList").iter().enumerate() {
            let id = vstr(col, "columnId");
            if id.is_empty() {
                continue;
            }
            let name = first_nonempty(&[
                vstr(col, "name"), vstr(col, "title"), vstr(col, "alias"),
            ]);
            let name = if name.is_empty() { format!("Categoría {}", i + 1) } else { name };
            let id_val = if let Ok(n) = id.parse::<i64>() { json!(n) } else { json!(id) };
            cats.push(json!({ "id": id_val, "name": name, "code": vstr(col, "code") }));
        }
        if let Ok(mut cache) = self.live_cat_cache.lock() {
            *cache = Some(cats.clone());
        }
        Ok(cats)
    }

    pub async fn live_channels(&self, column_id: &str, page: u32, page_size: u32) -> Result<(Vec<Value>, bool), MagisError> {
        let page = page.max(1);
        let size = page_size.clamp(1, 250);
        let col_val: Value = if let Ok(n) = column_id.parse::<i64>() {
            json!(n)
        } else if column_id.is_empty() {
            json!(76182)
        } else {
            json!(column_id)
        };
        let data = self
            .call(
                "v6/getLiveData",
                json!({
                    "columnId": col_val,
                    "dataVersion": "",
                    "pageSize": size,
                    "pageNum": page,
                    "expireTimeStr": ""
                }),
                true,
            )
            .await?;
        let list = arr(&data, "channelList");
        let mut out: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for ch in list {
            let code = vstr(ch, "channelCode");
            if code.is_empty() || !seen.insert(code.clone()) {
                continue;
            }
            let logo = if !vstr(ch, "posterUrl").is_empty() {
                vstr(ch, "posterUrl")
            } else {
                arr(ch, "posterList")
                    .first()
                    .map(|p| vstr(p, "fileUrl"))
                    .unwrap_or_default()
            };
            let idx = ch
                .get("channelNumber")
                .and_then(|v| v.as_u64())
                .map(|n| n as u32)
                .unwrap_or((out.len() + 1) as u32);
            let name = first_nonempty(&[vstr(ch, "name"), vstr(ch, "alias")]);
            let name = if name.is_empty() { format!("Canal {}", out.len() + 1) } else { name };
            out.push(json!({
                "channelCode": code,
                "index": idx,
                "channelNumber": idx,
                "name": name,
                "logo": logo,
                "uhd": vstr(ch, "quality") == "3",
                "fav": ch.get("isFav").and_then(|v| v.as_bool()).unwrap_or(false),
                "now": "En vivo",
                "next": "",
                "time": "",
                "source": "portal",
                "category": "Portal"
            }));
        }
        let has_more = list.len() >= size as usize;
        Ok((out, has_more))
    }

    async fn live_cdns(&self) -> Result<Vec<Value>, MagisError> {
        let mut last_err = MagisError::new("el portal no expuso CDN de vivo");
        for method in ["v15/getSlbInfo", "v14/getSlbInfo"] {
            let mut bean = slb_bean(true);
            bean["liveCodeList"] = json!(["masnew_live"]);
            match self.call(method, bean, true).await {
                Ok(data) => {
                    let cdns = live_cdns_of(&data);
                    if !cdns.is_empty() {
                        return Ok(cdns);
                    }
                    last_err = MagisError::new("CDN de vivo vacía");
                }
                Err(e) => last_err = e,
            }
        }
        Err(last_err)
    }

    pub async fn resolve_live(&self, channel_code: &str) -> Result<Value, MagisError> {
        let code = channel_code.trim();
        if code.is_empty() {
            return Err(MagisError::new("channelCode requerido"));
        }
        let variants = [
            json!({ "channelCode": code, "type": "1" }),
            json!({ "channelCode": code, "columnId": "76182", "type": "1" }),
            json!({ "channelCode": code, "columnId": 0, "type": "1" }),
        ];
        let mut live_data: Option<Value> = None;
        let mut last_err = MagisError::new("el portal no devolvió licencia para el canal");
        for (vi, bean) in variants.iter().enumerate() {
            match self.call("v4/startPlayLive", bean.clone(), true).await {
                Ok(data) => {
                    live_data = Some(data);
                    break;
                }
                Err(e) => {
                    let is_stop = e.portal_code.as_deref() == Some("portal200001")
                        || e.message.contains("200001");
                    last_err = if is_stop {
                        MagisError::with_code(
                            "Señal temporalmente no disponible en el servidor. Reconectando...",
                            Some("portal200001".into()),
                        )
                    } else {
                        e
                    };
                    if vi == 0 {
                        self.reset_session().await;
                    }
                }
            }
        }
        let data = live_data.ok_or(last_err)?;
        let list = arr(&data, "liveAddressList");
        let chosen = list
            .iter()
            .find(|x| !vstr(x, "playCode").is_empty() && !vstr(x, "license").is_empty())
            .or_else(|| list.first());
        let Some(chosen) = chosen else {
            return Err(MagisError::new("el portal no devolvió licencia para el canal"));
        };
        let license = vstr(chosen, "license");
        if license.is_empty() {
            return Err(MagisError::new("el portal no devolvió licencia para el canal"));
        }
        let play_code = {
            let pc = vstr(chosen, "playCode");
            if pc.is_empty() { code.to_string() } else { pc }
        };
        let cdns = self.live_cdns().await?;
        let first = &cdns[0];
        let host = first.get("cflHost").and_then(|v| v.as_str()).unwrap_or("");
        let auth_base = first.get("authBase").and_then(|v| v.as_str()).unwrap_or("");
        let re = regex::Regex::new(r"token=([0-9a-fA-F]{32})").unwrap();
        let token = re
            .captures(auth_base)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .unwrap_or_default();
        let now_ms_v = now_ms();
        let sign = sign_o3(&token, now_ms_v);
        let url = format!("http://{host}/live/{play_code}.m3u8");
        let mut backups: Vec<String> = Vec::new();
        for cdn in cdns.iter().skip(1) {
            if let Some(h) = cdn.get("cflHost").and_then(|v| v.as_str()) {
                backups.push(format!("http://{h}/live/{play_code}.m3u8"));
            }
        }
        let content_auth = format!(
            "{auth_base}&sign2_method=sign_o3&instance=0&start_moment={now_ms_v}&sign2={sign}"
        );
        let headers = json!({
            "Content-Auth": content_auth,
            "Content-License": license,
            "User-Agent": "Ranger/4.9.4-17294ac0",
            "App": APP_ID,
            "App-Version": "49902",
            "X-Buffer": "0"
        });
        let name = vstr(chosen, "name");
        Ok(json!({
            "url": url,
            "backupUrls": backups,
            "mime": "application/x-mpegurl",
            "headers": headers,
            "name": name,
            "isHls": true
        }))
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn with_scheme(raw: &str) -> String {
    let mut r = raw.trim().trim_end_matches('/').to_string();
    if r.starts_with("http://") {
        r = format!("https://{}", &r[7..]);
    }
    if !r.starts_with("https://") {
        r = format!("https://{r}");
    }
    r
}

fn vod_cdns(slb: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let list = arr(slb, "cdn_list");
    for cdn in list {
        if vstr(cdn, "tag") != "vod" {
            continue;
        }
        for item in arr(cdn, "url_list") {
            let u = vstr(item, "url");
            let sign_type = vstr(item, "sign_type");
            if (sign_type == "cfl" || u.contains("sign_type=cfl")) && vstr(item, "tag") == "free" {
                let mut bases = vec![with_scheme(&vstr(cdn, "main_addr"))];
                let spare = vstr(cdn, "spared_addr");
                if !spare.is_empty() {
                    let s = with_scheme(&spare);
                    if !bases.contains(&s) {
                        bases.push(s);
                    }
                }
                out.push(json!({ "bases": bases, "auth": u }));
                break;
            }
        }
    }
    if out.is_empty() {
        for cdn in list {
            if vstr(cdn, "tag") != "vod" {
                continue;
            }
            for item in arr(cdn, "url_list") {
                let u = vstr(item, "url");
                if vstr(item, "tag") == "free" || u.contains("tag=free") {
                    let mut bases = vec![with_scheme(&vstr(cdn, "main_addr"))];
                    let spare = vstr(cdn, "spared_addr");
                    if !spare.is_empty() {
                        let s = with_scheme(&spare);
                        if !bases.contains(&s) {
                            bases.push(s);
                        }
                    }
                    out.push(json!({ "bases": bases, "auth": u }));
                    break;
                }
            }
        }
    }
    out
}

fn bare_host(s: &str) -> String {
    let mut r = s;
    if let Some(rest) = r.strip_prefix("https://") {
        r = rest;
    } else if let Some(rest) = r.strip_prefix("http://") {
        r = rest;
    }
    match r.find('/') {
        Some(i) => r[..i].to_string(),
        None => r.to_string(),
    }
}

fn live_cdns_of(slb: &Value) -> Vec<Value> {
    let list = arr(slb, "cdn_list");
    let mut out: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let push = |addr: &str, auth: &str, out: &mut Vec<Value>, seen: &mut HashSet<String>| {
        let h = bare_host(addr);
        if !h.is_empty() && seen.insert(h.clone()) {
            out.push(json!({ "cflHost": h, "authBase": auth }));
        }
    };
    for cdn in list {
        if vstr(cdn, "tag") != "live" {
            continue;
        }
        for item in arr(cdn, "url_list") {
            let u = vstr(item, "url");
            let st = vstr(item, "sign_type");
            if st == "cfl" || u.contains("sign_type=cfl") {
                push(&vstr(cdn, "main_addr"), &u, &mut out, &mut seen);
                let spare = vstr(cdn, "spared_addr");
                if !spare.is_empty() {
                    push(&spare, &u, &mut out, &mut seen);
                }
            }
        }
    }
    for cdn in list {
        if vstr(cdn, "tag") != "live" {
            continue;
        }
        for item in arr(cdn, "url_list") {
            let u = vstr(item, "url");
            if u.contains("token=") {
                push(&vstr(cdn, "main_addr"), &u, &mut out, &mut seen);
                let spare = vstr(cdn, "spared_addr");
                if !spare.is_empty() {
                    push(&spare, &u, &mut out, &mut seen);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn o3_sign_is_md5_of_token_string_plus_salt() {
        let token = "0123456789abcdef0123456789abcdef";
        let moment = 1700000000000u64;
        let expected_input = format!(
            "token={token}&sign2_method=sign_o3&instance=0&start_moment={moment}"
        );
        let mut data = expected_input.into_bytes();
        data.extend_from_slice(&LIVE_SALT);
        assert_eq!(sign_o3(token, moment), md5_hex(&data));
    }

    #[test]
    fn three_des_roundtrip_works() {
        let text = "{\"hola\":\"mundo\",\"n\":123}";
        let enc = encrypt_body(text).expect("encrypt");
        let dec = decrypt_blob(&enc).expect("decrypt");
        assert_eq!(dec, text);
    }
}
