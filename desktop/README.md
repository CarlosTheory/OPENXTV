# OPENXTV — port Rust + Tauri v2 (GNU/Linux Edition)

Rama de migración: `feat/tauri-rust` (parte de `feat/teclado`, el fork Electron estable).

## Estado

- **F1 (shell Tauri + UI actual + shim `xuperDesktopInfo`)**: completado y verificado.
  - `desktop/ui/` es copia de `data/resources/app/ui` con `hls.js`, `mpegts.js` y `shaka-player` vendorizados en `ui/vendor/`.
  - `src-tauri/src/shim.js` inyecta `window.xuperDesktopInfo` antes de cargar la página, implementa los comandos Tauri y bloquea aceleradores de navegador (F11 / Ctrl+Enter siguen funcionando).
  - Comandos Rust iniciales: ventana (fullscreen, tamaño, maximizar, info), perfil GPU (`gpu-profile.json`), guardar/borrar M3U (`custom-playlist.m3u`), stubs de DLNA / Ver en mi TV / reproductor externo, relanzar app.
  - La UI actual (incluido `keyboard-nav.js`, tutorial, F1 y modales) carga correctamente en WebView2.
- **F2 (vertical slice, parcial)**: implementado en Rust:
  - API local `axum` en `127.0.0.1:8915` (o siguiente puerto libre) con token aleatorio por arranque, validación de Host/Origin, `ping`, `heartbeat`, `abortMedia`, `liveLog`, `liveCategories`, `liveChannels`, `resolveLive` y `tigreArgentina`.
  - Proxy de medios en puerto efímero: tokens LRU (32), failover a `backupUrls`, reescritura de manifiestos HLS (`/media/<tok>/stream.m3u8`, `/hls/<tok>/<b64url>`), CORS y stats.
  - Proveedores Rust iniciales: **Argentina / Tigre** (lista remota con resolución de URL anidada + fallback embebido `resources/tigre-argentina.m3u`, categorías Noticias/Deportes) y **Venezuela · Free-TV** (`fb_iptv_ve_freetv`, lista embebida `resources/venezuela-freetv.m3u8` con 9 canales; y `fb_iptv_ve` con `resources/venezuela-iptvorg.m3u` de 114 canales, ambas primeras en las categorias fallback).
  - El shim inyecta el `serviceUrl` real con token; la UI actual reproduce canales de TV en vivo por hls.js a través del proxy Rust.
  - Tests unitarios: `cargo test` (5 pruebas: parser M3U, listas VE embebidas, reescritura HLS, 3DES y sign_o3).
- **F2 relay FFmpeg (parcial)**: relay Rust en `127.0.0.1:8795` con detección de `ffmpeg` (`XUPER_FFMPEG_PATH`/`FFMPEG_BIN`/`ffmpeg-static`/PATH), `/fix?k=<token>&src=...&start=...` (H.264 fMP4), `/dur/<id>` y `/liveTs?src=...&copy=1` en la API (streaming MPEG-TS/transcodificado, mata ffmpeg al cortar). `ping` informa `relayAvailable/relayPort/ffmpegPath`.
- **F3 parcial**: 9 categorías IPTV-Org estáticas (`Latinoamérica`, Argentina, Venezuela, España, México, Colombia, Chile, Perú, Uruguay), `iptvCustomChannels` en Rust con normalización de URLs de GitHub/Free-TV (`lists/venezuela.md` → `playlists/playlist_venezuela.m3u8`). Probado: Free-TV VE 5/9 canales reproducen a través del proxy Rust (Televen, Globovisión, Vale TV, Latina TV, AS3 Sport TV). Las listas de Venezuela (Free-TV 9 canales e IPTV-Org 114 canales) vienen embebidas por defecto en `resources/` y se usan como respaldo si falla GitHub.
- **F3 Magis/portal (Rust)**: cliente Magis portado a Rust (`magis.rs`): 3DES ECB hex + descifrado de respuestas, `sign_o3` (MD5+salt), POST concurrente a los 10 hosts con fallback HTTPS→HTTP, sesión por `v3/snToken`+`v8/active` → cuenta compartida → semillas (GitHub + `resources/seeds-fallback.json`), `home`, `search`, `detail`, `mediaInfo`, `resolve`, `liveCategories`, `liveChannels` y `resolveLive` del portal. La API ya responde `home/search/detail/resolve/mediaInfo/prewarm/setSession`; la UI dejó de mostrar ?«El portal de OPENXTV no respondió» y carga búsqueda/ficha reales (probado con «matrix»).
- **Proxy VOD en streaming**: `proxy.rs` ahora hace streaming real (`bytes_stream`) preservando `200/206`, `Content-Range`, `Content-Length` y `Accept-Ranges` para TS/MP4 VOD. `resolve` de VOD TS se enruta por el relay `/fix` (H.264 fMP4) cuando FFmpeg está disponible.
- **Imágenes en búsqueda/ficha**: `mr()` en `app.js` ahora llama a `ta()` tras pintar resultados para que el cargador perezoso asigne `src`; el proxy `/img` además reescribe hosts alternativos/antiguos del CDN del portal (`dio3ka.lpsyujwj.xyz`, `cftpbe.39114gi1.com`, `hbyyqx.qtg20rybb.xyz`) al host espejo `rsoinrbinevu.sk2udp5ku.com` y lo usa como respaldo si falla el original.
- **DNS-over-HTTPS (Rust)**: `dnsx.rs` resuelve todos los hosts externos (portal Magis, `/img`, proxy de medios y proveedores) con DoH concurrente (Cloudflare, Google, AdGuard, DNS.SB, DNS0, Control D, AliDNS y LibreDNS) + caché y fallback al DNS del sistema. `netdiag` ahora comprueba DNS del sistema vs DoH, conectividad HTTP a portal/CDN/GitHub y proveedores DoH, y alimenta **Ajustes → Diagnóstico**.
- **Proxy de imágenes `/img?u=`**: portado a Rust con caché en disco (`%TEMP%\xupertv-img-cache`), timeout/redirecciones y reescritura del host antiguo del CDN (`dio3ka.lpsyujwj.xyz` → `rsoinrbinevu.sk2udp5ku.com`). Con esto cargan pósters, fondos del hero y resultados de búsqueda.
- **VOD Magis reproducible**: búsqueda → ficha → Reproducir funciona en Tauri/WebView2. Los títulos TS/H265 se enrutan por `/fix` (FFmpeg H.264 fMP4) y el `<video>` reproduce 1280×720 con tiempo avanzando (probado con Matrix).
- **Pendiente F2/F3**: sesiones relay `/s/<id>.mp4` y `/t/<id>.ts` (copia de video Modo Fluido), DNS DoH/SNI CacheFly, MovieZone, TvPlus, Xtream/M3U/API/plugins completos, DLNA, Ver en mi TV, `libmpv`.

## Marca y tema OPENXTV

- Nombre visible de la app: **OPENXTV** (ventana, título, metadatos Tauri, UI, iconos y logo).
- Tema GNU/Linux Edition en `desktop/ui/css/openxtv-linux.css` (cargado al final): fondo negro-verdoso, verde `#3ddc84`, cian `#2dd4bf`, tipografía monoespaciada, bordes finos y foco verde estilo terminal.
- Logo e iconos propios: `desktop/ui/images/openxtv-logo.svg`, `logo-mark.png`, `desktop/src-tauri/icons/`.
- Agentes de proyecto: `.opencode/agents/design.md` (diseño/UX), `.opencode/agents/branding.md` (marca/textos/ortografía) y `.opencode/agents/a11y-ux-rust.md` (revisión de accesibilidad y UX en Rust/Tauri).
- Codificación: archivos en UTF-8; corregidos mojibake y `?` en lugar de tildes en UI, Rust y documentación.

## Requisitos

- Rust stable (`rustup`, MSVC toolchain) — instalado con `winget install Rustlang.Rustup`.
- Node.js (solo para `@tauri-apps/cli` y tests de UI; la app final no depende de Node).
- WebView2 Runtime (incluido en Windows 10/11 actuales).

## Comandos

```powershell
cd desktop/src-tauri
cargo check
cargo build          # binario debug en target/debug/openxtv-desktop.exe
cargo run
```

Con el CLI de Tauri (requiere `npm install` en `desktop/`):

```powershell
cd desktop
npm install
npm run dev
npm run build
```

## Arquitectura objetivo

```
desktop/ui (UI actual reutilizada) + WebView2
        │  window.xuperDesktopInfo / API local
src-tauri (Tauri v2, ventana, IPC shim, comandos)
crates/ (F2+): xupertv-core, net, proxy, relay, providers, store, remote, media, api
```

Referencia de diseño detallada: informes de arquitectura de la migración (F0–F6).
