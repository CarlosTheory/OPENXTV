# OPENXTV

[![Release](https://img.shields.io/github/v/release/CarlosTheory/OPENXTV?label=Versi%C3%B3n&color=3ddc84)](https://github.com/CarlosTheory/OPENXTV/releases/latest)
[![Descargas](https://img.shields.io/github/downloads/CarlosTheory/OPENXTV/total?label=Descargas&color=2dd4bf)](https://github.com/CarlosTheory/OPENXTV/releases)
[![Plataforma](https://img.shields.io/badge/Windows-x64-blue)](https://github.com/CarlosTheory/OPENXTV/releases/latest)
[![Licencia](https://img.shields.io/badge/Licencia-MIT-yellow.svg)](./LICENSE)

Cliente de escritorio para **Windows** con estética **GNU/Linux / terminal**, construido en **Rust + Tauri v2** con WebView2. Incluye catálogo VOD y TV en vivo del portal, listas IPTV de Venezuela embebidas por defecto, proxy local de medios e imágenes, relay FFmpeg para TS/H.265 y navegación completa con teclado.

![OPENXTV — Inicio](docs/screenshots/01-inicio.jpg)

## Capturas de pantalla

| TV en vivo · búsqueda de canales (Televen) | Reproductor VOD |
| :---: | :---: |
| ![TV en vivo](docs/screenshots/03-tv-en-vivo.jpg) | ![Reproductor VOD](docs/screenshots/02-reproductor.jpg) |

| Búsqueda y catálogo | Ajustes y tema GNU/Linux |
| :---: | :---: |
| ![Búsqueda](docs/screenshots/04-busqueda.jpg) | ![Ajustes](docs/screenshots/05-ajustes.jpg) |

![OPENXTV — Bienvenida GNU/Linux Edition](docs/screenshots/06-bienvenida.jpg)

## Descargas

Descarga la última versión desde **[Releases](https://github.com/CarlosTheory/OPENXTV/releases/latest)**:

- **Instalador Windows x64 (NSIS):** `OPENXTV_<versión>_x64-setup.exe`.
- **Portable Windows x64:** `OPENXTV_<versión>_windows-x64-portable.zip` (incluye `ffmpeg.exe` para VOD TS/H.265 y “Reparar vídeo”).
- **macOS universal (Apple Silicon + Intel):** `OPENXTV_<versión>_universal.dmg` (compilado en GitHub Actions con firma ad-hoc).
- **SHA-256:** `SHA256SUMS.txt`.

> **Windows:** requiere WebView2 Runtime (incluido en Windows 10/11 actualizados). El instalador es ligero; para transcodificar VOD TS/H.265 usa el ZIP portable o coloca `ffmpeg.exe` junto al ejecutable / en el `PATH`.
>
> **macOS:** la app está firmada solo de forma ad-hoc (sin cuenta Apple Developer), así que la primera vez hay que abrirla con **clic derecho → Abrir** o ejecutar `xattr -dr com.apple.quarantine /Applications/OPENXTV.app`. Para VOD TS/H.265 instala FFmpeg (`brew install ffmpeg`) o coloca el binario `ffmpeg` junto a la app / en el `PATH`.

## Funciones

- **Identidad y tema OPENXTV**: interfaz oscura tipo terminal GNU/Linux (verde `#3ddc84`, cian `#2dd4bf`, tipografía monoespaciada, foco visible y pantalla de bienvenida `openxtv@linux:~$`).
- **Portal Magis en Rust**: `home`, `search`, `detail`, `mediaInfo`, `resolve`, TV en vivo del portal (`liveCategories`, `liveChannels`, `resolveLive`), sesión con semillas y firma `sign_o3`.
- **IPTV Venezuela por defecto**: listas embebidas en el binario `venezuela-freetv.m3u8` (9 canales) y `venezuela-iptvorg.m3u` (114 canales), con búsqueda de canales por nombre (p. ej. Televen) y paginación correcta.
- **Reproducción**: proxy local con streaming y Range/206, reescritura HLS, reintentos/failover y relay FFmpeg para TS/H.265 a H.264 fMP4.
- **Imágenes**: proxy `/img?u=` con caché en disco y espejo de hosts alternativos del CDN del portal.
- **Teclado y accesibilidad**: flechas/Tab/Shift+Tab, Enter/Espacio, Esc, F1 (ayuda de atajos), F/F11 pantalla completa, reproductor con Espacio/K, J/L (±10 s), M, `[`/`]` y N.
- **Multi-servidor y extras**: Xtream, listas M3U personalizadas, Addons, Videoteca/IPTV/Radio, DLNA y “Ver en mi TV”.

## Desarrollo

```powershell
cd desktop/src-tauri
cargo test
cargo run
cargo build --release
```

Con el CLI de Tauri para generar el instalador NSIS:

```powershell
cd desktop
npm install
npm run build
```

En macOS (Apple Silicon + Intel) el `.dmg` universal se compila en GitHub Actions con `.github/workflows/build-macos.yml` (`workflow_dispatch` o tag `v*`):

```bash
cd desktop
npx @tauri-apps/cli@^2 build --target universal-apple-darwin --bundles dmg
```

La app usa una API local en `127.0.0.1:8915` (o el siguiente puerto libre) con token por arranque y un relay FFmpeg en `127.0.0.1:8795`. La UI reutilizada vive en `desktop/ui`; el backend Rust en `desktop/src-tauri/src`.

## Solución de problemas (red, DNS y puertos)

### ¿Son los puertos? No para conexiones externas
OPENXTV solo escucha en **loopback**:
- API local: `127.0.0.1:8915` (si está ocupado prueba `8916`–`8944`; si todos están ocupados usa un puerto efímero del sistema).
- Relay FFmpeg: `127.0.0.1:8795` (prueba `8796`–`8804`).

No hace falta abrir puertos en el router, ni reglas de entrada en Windows Firewall, ni el instalador abre puertos (no es necesario y sería innecesario por seguridad). El token de la API es aleatorio por arranque y solo acepta `Host`/`Origin` locales.

Si otro programa o antivirus/firewall de terceros bloquea conexiones locales, o si el puerto está en uso, puedes comprobar los puertos locales con PowerShell:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object { $_.LocalPort -ge 8795 -and $_.LocalPort -le 8944 } |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

Puedes forzar el puerto base con las variables `XUPER_SERVICE_PORT` y `XUPER_RELAY_PORT`. Para ver el puerto real elegido, mira `Ajustes → Diagnóstico` o ejecuta `Invoke-RestMethod http://127.0.0.1:8915/<token>/ping` (el token aparece en el `serviceUrl` de la app).

### Si la UI abre pero todo dice “Imagen no disponible” / solo catálogo base
Ese síntoma indica que la UI local (Tauri) cargó, pero el backend no pudo resolver/descargar el portal o el CDN de imágenes (no un problema de puertos de entrada). OPENXTV incluye un **resolutor DNS-over-HTTPS (DoH)** en Rust (`dnsx.rs`) que usa Cloudflare, Google, AdGuard, DNS.SB, DNS0, Control D y otros, con caché y fallback al DNS del sistema. Esto evita bloqueos DNS de operadores (frecuentes en Brasil y LATAM para dominios de IPTV).

Para diagnosticar en la app:
1. Abre **Ajustes → Diagnóstico → Analizar red**.
2. La tabla muestra para cada dominio (portal, CDN de imágenes y GitHub) el resultado del **DNS del sistema** vs **DNS seguro (DoH)** y su estado. Si dice “Esquivado (DoH)” o “Esquivado (DNS)”, el operador bloqueaba el dominio y la app ya lo está esquivando.
3. Usa **Generar reporte** y comparte la captura si necesitas soporte.
4. Si tu red bloquea también DoH (por ejemplo firewall corporativo) o el antivirus/VPN corta conexiones del ejecutable, permite `openxtv-desktop.exe` en tu antivirus/firewall o desactiva el proxy/VPN que intercepte `127.0.0.1`.
5. Si el problema es de IPs bloqueadas por la operadora (no solo DNS), la app lo indicará como `sin-salida` / `sin conexión`; en ese caso hace falta cambiar de red o usar un túnel/VPN local.

## Agentes del proyecto

- `.opencode/agents/design.md` — diseño visual/UX (estética Linux/terminal, accesibilidad y consistencia).
- `.opencode/agents/branding.md` — marca, textos, iconos y ortografía española (UTF-8).
- `.opencode/agents/a11y-ux-rust.md` — revisión de accesibilidad y UX para Rust + Tauri v2 + UI web.

## Créditos y licencias

- **Código original / upstream:** [XuperTV-webOS-Desktop](https://github.com/Jeremy200045/XuperTV-webOS-Desktop) y su fork local de migración a Rust + Tauri.
- **Licencia del código:** [MIT](./LICENSE).
- **Componentes de terceros y marcas:** [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- **Cumplimiento FFmpeg (GPLv3):** [FFMPEG-COMPLIANCE.md](./FFMPEG-COMPLIANCE.md) y `data/resources/app/service/ffmpeg-LICENSE.txt`.
- **Política de fuentes de contenido:** [CONTENT-SOURCES-POLICY.md](./CONTENT-SOURCES-POLICY.md).
