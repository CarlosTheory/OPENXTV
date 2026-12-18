use futures_util::stream::{FuturesUnordered, StreamExt};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

const DOH_TTL: Duration = Duration::from_secs(15 * 60);
const SYS_TTL: Duration = Duration::from_secs(5 * 60);
const DOH_TIMEOUT: Duration = Duration::from_millis(2600);

struct Provider {
    host: &'static str,
    ips: &'static [&'static str],
    path: &'static str,
}

/// Proveedores DoH con IP fija y SNI correcto (mismo enfoque que dnsx.js de Node).
const PROVIDERS: &[Provider] = &[
    Provider { host: "cloudflare-dns.com", ips: &["1.1.1.1", "1.0.0.1"], path: "/dns-query" },
    Provider { host: "dns.google", ips: &["8.8.8.8", "8.8.4.4"], path: "/resolve" },
    Provider { host: "dns.adguard-dns.com", ips: &["94.140.14.14", "94.140.15.15"], path: "/resolve" },
    Provider { host: "unfiltered.adguard-dns.com", ips: &["94.140.14.140", "94.140.14.141"], path: "/resolve" },
    Provider { host: "security.cloudflare-dns.com", ips: &["1.1.1.2", "1.0.0.2"], path: "/dns-query" },
    Provider { host: "doh.dns.sb", ips: &["185.222.222.222", "45.11.45.11"], path: "/dns-query" },
    Provider { host: "dns0.eu", ips: &["193.110.81.0", "185.253.5.0"], path: "/dns-query" },
    Provider { host: "freedns.controld.com", ips: &["76.76.2.0"], path: "/p0/dns-query" },
    Provider { host: "dns.alidns.com", ips: &["223.5.5.5", "223.6.6.6"], path: "/resolve" },
    Provider { host: "doh.libredns.gr", ips: &["116.202.176.26"], path: "/dns-query" },
];

struct CacheEntry {
    ips: Vec<IpAddr>,
    at: Instant,
    ttl: Duration,
}

struct Inner {
    client: reqwest::Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
    locks: AsyncMutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

#[derive(Clone)]
pub struct DohResolver {
    inner: Arc<Inner>,
}

impl DohResolver {
    pub fn new() -> Self {
        let mut builder = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .connect_timeout(Duration::from_millis(1800))
            .timeout(DOH_TIMEOUT)
            .user_agent("OPENXTV/webOS")
            .pool_max_idle_per_host(4);
        for p in PROVIDERS {
            let addrs: Vec<SocketAddr> = p
                .ips
                .iter()
                .filter_map(|ip| {
                    ip.parse::<Ipv4Addr>()
                        .ok()
                        .map(|ip| SocketAddr::new(IpAddr::V4(ip), 443))
                })
                .collect();
            if !addrs.is_empty() {
                builder = builder.resolve_to_addrs(p.host, &addrs);
            }
        }
        let client = builder.build().expect("doh client");
        Self {
            inner: Arc::new(Inner {
                client,
                cache: Mutex::new(HashMap::new()),
                locks: AsyncMutex::new(HashMap::new()),
            }),
        }
    }

    fn cache_get(&self, host: &str) -> Option<Vec<IpAddr>> {
        let map = self.inner.cache.lock().ok()?;
        let entry = map.get(host)?;
        if entry.at.elapsed() <= entry.ttl {
            Some(entry.ips.clone())
        } else {
            None
        }
    }

    fn cache_put(&self, host: &str, ips: Vec<IpAddr>, ttl: Duration) {
        if let Ok(mut map) = self.inner.cache.lock() {
            if map.len() > 512 {
                map.retain(|_, e| e.at.elapsed() <= e.ttl);
            }
            map.insert(
                host.to_string(),
                CacheEntry {
                    ips,
                    at: Instant::now(),
                    ttl,
                },
            );
        }
    }

    async fn host_lock(&self, host: &str) -> Arc<AsyncMutex<()>> {
        let mut locks = self.inner.locks.lock().await;
        locks
            .entry(host.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    async fn query_doh(&self, host: &str) -> Result<Vec<IpAddr>, String> {
        let mut futs = FuturesUnordered::new();
        for provider in PROVIDERS {
            let client = self.inner.client.clone();
            let query_host = host.to_string();
            futs.push(async move { query_provider(&client, provider, &query_host).await });
        }
        let mut errors: Vec<String> = Vec::new();
        while let Some(result) = futs.next().await {
            match result {
                Ok(ips) if !ips.is_empty() => return Ok(ips),
                Ok(_) => {}
                Err(err) => {
                    if errors.len() < 3 {
                        errors.push(err);
                    }
                }
            }
        }
        if errors.is_empty() {
            Err("DoH sin respuesta".to_string())
        } else {
            Err(format!("DoH: {}", errors.join(" | ")))
        }
    }

    pub async fn resolve_ips(&self, raw_host: &str) -> Result<Vec<IpAddr>, String> {
        let host = raw_host.trim().trim_end_matches('.').to_ascii_lowercase();
        if host.is_empty() {
            return Err("host vacío".to_string());
        }
        if let Ok(ip) = host.parse::<IpAddr>() {
            return Ok(vec![ip]);
        }
        if host == "localhost" {
            return Ok(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        }
        if let Some(ips) = self.cache_get(&host) {
            return Ok(ips);
        }
        // Coalesce peticiones simultáneas al mismo host (p. ej. muchas portadas a la vez).
        let lock = self.host_lock(&host).await;
        let _guard = lock.lock().await;
        if let Some(ips) = self.cache_get(&host) {
            return Ok(ips);
        }
        let doh_result = self.query_doh(&host).await;
        if let Ok(ips) = &doh_result {
            if !ips.is_empty() {
                self.cache_put(&host, ips.clone(), DOH_TTL);
                return Ok(ips.clone());
            }
        }
        match system_lookup(&host).await {
            Ok(ips) if !ips.is_empty() => {
                self.cache_put(&host, ips.clone(), SYS_TTL);
                Ok(ips)
            }
            Ok(_) => Err(format!(
                "{}; DNS del sistema: sin resultados",
                doh_result.err().unwrap_or_else(|| "DoH falló".to_string())
            )),
            Err(sys_err) => Err(format!(
                "{}; DNS del sistema: {}",
                doh_result.err().unwrap_or_else(|| "DoH falló".to_string()),
                sys_err
            )),
        }
    }
}

async fn query_provider(
    client: &reqwest::Client,
    provider: &Provider,
    host: &str,
) -> Result<Vec<IpAddr>, String> {
    let url = format!(
        "https://{}{}?name={}&type=A",
        provider.host, provider.path, host
    );
    let resp = client
        .get(&url)
        .header("accept", "application/dns-json")
        .send()
        .await
        .map_err(|e| format!("{}: {}", provider.host, e))?;
    if !resp.status().is_success() {
        return Err(format!("{}: HTTP {}", provider.host, resp.status().as_u16()));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("{}: lectura {}", provider.host, e))?;
    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("{}: JSON {}", provider.host, e))?;
    let mut ips: Vec<IpAddr> = Vec::new();
    if let Some(answers) = value.get("Answer").and_then(|a| a.as_array()) {
        for answer in answers {
            if answer.get("type").and_then(|t| t.as_u64()) == Some(1) {
                if let Some(data) = answer.get("data").and_then(|d| d.as_str()) {
                    if let Ok(ip) = data.trim().parse::<Ipv4Addr>() {
                        let addr = IpAddr::V4(ip);
                        if !ips.contains(&addr) {
                            ips.push(addr);
                        }
                    }
                }
            }
        }
    }
    if ips.is_empty() {
        Err(format!("{}: sin registros A", provider.host))
    } else {
        Ok(ips)
    }
}

async fn system_lookup(host: &str) -> Result<Vec<IpAddr>, String> {
    let lookup = tokio::time::timeout(
        Duration::from_millis(2500),
        tokio::net::lookup_host((host, 0)),
    )
    .await
    .map_err(|_| "tiempo agotado".to_string())?
    .map_err(|e| e.to_string())?;
    let mut v4: Vec<IpAddr> = Vec::new();
    let mut v6: Vec<IpAddr> = Vec::new();
    for addr in lookup {
        match addr.ip() {
            IpAddr::V4(ip) => {
                let ip = IpAddr::V4(ip);
                if !v4.contains(&ip) {
                    v4.push(ip);
                }
            }
            IpAddr::V6(ip) => {
                let ip = IpAddr::V6(ip);
                if !v6.contains(&ip) {
                    v6.push(ip);
                }
            }
        }
    }
    v4.extend(v6);
    Ok(v4)
}

impl Resolve for DohResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        let resolver = self.clone();
        Box::pin(async move {
            let ips = resolver.resolve_ips(&host).await.map_err(|e| {
                Box::new(std::io::Error::new(std::io::ErrorKind::Other, e))
                    as Box<dyn std::error::Error + Send + Sync>
            })?;
            let addrs: Vec<SocketAddr> = ips.into_iter().map(|ip| SocketAddr::new(ip, 0)).collect();
            if addrs.is_empty() {
                return Err(
                    Box::new(std::io::Error::new(std::io::ErrorKind::NotFound, "sin direcciones"))
                        as Box<dyn std::error::Error + Send + Sync>,
                );
            }
            let iter: Addrs = Box::new(addrs.into_iter());
            Ok(iter)
        })
    }
}

pub fn doh_resolver() -> Arc<DohResolver> {
    static RESOLVER: OnceLock<Arc<DohResolver>> = OnceLock::new();
    RESOLVER
        .get_or_init(|| Arc::new(DohResolver::new()))
        .clone()
}

pub async fn diag_doh(host: &str) -> Result<Vec<IpAddr>, String> {
    doh_resolver().query_doh(host).await
}

pub async fn diag_system(host: &str) -> Result<Vec<IpAddr>, String> {
    system_lookup(host).await
}

#[derive(Clone, Debug)]
pub struct ProviderDiag {
    pub ip: String,
    pub sni: String,
    pub reachable: bool,
    pub ms: u64,
    pub error: String,
}

async fn tcp_probe(ip: &str, port: u16) -> (bool, u64, String) {
    let started = Instant::now();
    let addr = match ip.parse::<Ipv4Addr>() {
        Ok(ip) => SocketAddr::new(IpAddr::V4(ip), port),
        Err(_) => return (false, 0, "IP inválida".to_string()),
    };
    match tokio::time::timeout(Duration::from_millis(1600), tokio::net::TcpStream::connect(addr)).await {
        Ok(Ok(_)) => (true, started.elapsed().as_millis() as u64, String::new()),
        Ok(Err(err)) => (false, started.elapsed().as_millis() as u64, err.to_string()),
        Err(_) => (false, started.elapsed().as_millis() as u64, "tiempo agotado".to_string()),
    }
}

pub async fn diag_providers() -> Vec<ProviderDiag> {
    let mut jobs = FuturesUnordered::new();
    let mut meta: Vec<(String, String)> = Vec::new();
    for provider in PROVIDERS {
        for ip in provider.ips {
            meta.push((ip.to_string(), provider.host.to_string()));
            jobs.push(async move { tcp_probe(ip, 443).await });
        }
    }
    let mut results: Vec<(bool, u64, String)> = Vec::with_capacity(meta.len());
    while let Some(result) = jobs.next().await {
        results.push(result);
    }
    meta.into_iter()
        .zip(results)
        .map(|((ip, sni), (reachable, ms, error))| ProviderDiag {
            ip,
            sni,
            reachable,
            ms,
            error,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ips_and_localhost() {
        let r = DohResolver::new();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let ips = rt.block_on(r.resolve_ips("127.0.0.1")).unwrap();
        assert_eq!(ips, vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        let ips = rt.block_on(r.resolve_ips("localhost")).unwrap();
        assert_eq!(ips, vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
    }
}
