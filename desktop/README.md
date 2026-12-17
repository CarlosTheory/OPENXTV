# Super TV / XuperTV — port Rust + Tauri v2

Rama de migración: `feat/tauri-rust` (parte de `feat/teclado`, el fork Electron estable).

## Estado

- **F1 (shell Tauri + UI actual + shim `xuperDesktopInfo`)**: completado y verificado.
  - `desktop/ui/` es copia de `data/resources/app/ui` con `hls.js`, `mpegts.js` y `shaka-player` vendorizados en `ui/vendor/`.
  - `src-tauri/src/shim.js` inyecta `window.xuperDesktopInfo` antes de cargar la página, implementa los comandos Tauri y bloquea aceleradores de navegador (F11 / Ctrl+Enter siguen funcionando).
  - Comandos Rust iniciales: ventana (fullscreen, tamaño, maximizar, info), perfil GPU (`gpu-profile.json`), guardar/borrar M3U (`custom-playlist.m3u`), stubs de DLNA / Ver en mi TV / reproductor externo, relanzar app.
  - La UI actual (incluido `keyboard-nav.js`, tutorial, F1 y modales) carga correctamente en WebView2.
- **Siguiente (F2)**: API local `axum` `/<token>/<método>` + proxy de medios (tokens/failover/reescritura HLS) + DNS DoH + relay FFmpeg en Rust, y conectar `serviceUrl` real del shim.

## Requisitos

- Rust stable (`rustup`, MSVC toolchain) — instalado con `winget install Rustlang.Rustup`.
- Node.js (solo para `@tauri-apps/cli` y tests de UI; la app final no depende de Node).
- WebView2 Runtime (incluido en Windows 10/11 actuales).

## Comandos

```powershell
cd desktop/src-tauri
cargo check
cargo build          # binario debug en target/debug/xupertv-desktop.exe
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
