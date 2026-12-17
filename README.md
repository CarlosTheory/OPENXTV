# Super TV PC Edition — v2.6.1

[![Release](https://img.shields.io/github/v/release/Jeremy200045/XuperTV-webOS-Desktop?label=Versi%C3%B3n&color=e50914)](https://github.com/Jeremy200045/XuperTV-webOS-Desktop/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Jeremy200045/XuperTV-webOS-Desktop/total?label=Descargas&color=2ea44f)](https://github.com/Jeremy200045/XuperTV-webOS-Desktop/releases)
[![Platforms](https://img.shields.io/badge/Plataformas-Windows%20%7C%20Linux%20%7C%20macOS-blue)](https://github.com/Jeremy200045/XuperTV-webOS-Desktop/releases/latest)
[![License: MIT](https://img.shields.io/badge/Licencia-MIT%20(c%C3%B3digo)-yellow.svg)](./LICENSE)

Cliente de escritorio multiplataforma para **Windows**, **Linux** y **macOS** (sin emuladores ni celular), basado en Electron con reproductor VOD **Google Shaka Player**, soporte **Multi-Servidores** (Xtream, M3U, API/JSON y **Plugins / Addons `manifest.json`**), transmisión **DLNA**, modo **Ver en mi TV (LAN)** y control parental.

![Super TV PC Edition — Inicio](docs/screenshots/01-inicio.jpg)

## Capturas de pantalla

| Reproductor VOD (Shaka Player · Audio 200% · Calidad) | Multi-Servidores (Xtream · Lista M3U · API/JSON) |
| :---: | :---: |
| ![Reproductor VOD](docs/screenshots/02-reproductor.jpg) | ![Multi-Servidores](docs/screenshots/03-servidores.jpg) |

| Catálogo de Películas | Anime e Infantiles |
| :---: | :---: |
| ![Películas](docs/screenshots/04-peliculas.jpg) | ![Anime](docs/screenshots/05-anime.jpg) |

## Novedades en v2.6.0
- **Sistema de Plugins / Addons (`manifest.json`):** nueva pestaña **`🧩 Plugin / Addon`** en **`+ Agregar servidor`** con instalador en 1 clic (Cinemeta, Anime Kitsu, WATCHO), soporte de enlaces `stremio://` / `manifest.json`, carga de temporadas/episodios, canales de TV en vivo (`type: "tv"`) directos en la pestaña **TV en vivo** y respaldo automático con tu servidor Xtream.
- **Play / Pausa 100% estable:** corregido el bug donde `Fe.onpause` reanudaba el video solo al pulsar Pausa (botón, clic en pantalla y tecla `Espacio`).
- **Fusión completa de catálogos + rescate de portadas:** catálogo nuevo ordenado primero (Estrenos / Populares / Latino / mayor contenido) combinado con el catálogo base; si un video del catálogo base dice *"Sin fuente"*, usa **Ajustes → Nueva identidad** para actualizar la semilla (explicado también en el tutorial de bienvenida).
- **Multiplataforma (Windows, Linux y macOS):** paquetes listos para usar en **Windows 64-bit**, **Linux x64**, **macOS Apple Silicon (M1–M4)** y **macOS Intel (x64)** con Electron y FFmpeg incluidos.
- **Nuevo reproductor VOD con Google Shaka Player:** duración exacta, selector de calidad (`Auto / 1080p / 720p / 480p / 360p`), amplificador de audio hasta 200% con 4 perfiles (`Normal / Voces / Cine / Nocturno`), subtítulos, transmisión DLNA mejorada y avance automático estable de episodios (`1 → 2 → 3`).
- **Control parental (+18), Ver en mi TV (LAN) y navegación táctil:** sección de adultos oculta por defecto, acceso rápido a Smart TV por red Wi-Fi, botón global `← Volver` y tutorial visual de bienvenida.

## Descargas (Releases)
Descarga el paquete correspondiente desde la sección **[Releases](https://github.com/Jeremy200045/XuperTV-webOS-Desktop/releases/latest)** (`v2.6.1`):
- **Windows (64-bit):** `XuperTV-PC-v2.6.1-win64.zip` → descomprimir y ejecutar `INICIAR XUPERTV 3.1.96.bat`.
- **Windows Bajos Recursos / Sin Tarjeta de Video (si escuchas audio pero el video se ve negro):** `XuperTV-PC-v2.6.1-win64-SinGPU-BajoRecursos.zip` → descomprimir y ejecutar `INICIAR XUPERTV (SIN GPU - BAJOS RECURSOS).bat`.
- **Linux (x64):** `XuperTV-PC-v2.6.1-linux-x64.zip` → descomprimir y ejecutar `./INICIAR-SUPER-TV.sh`.
- **macOS Apple Silicon (M1/M2/M3/M4):** `XuperTV-PC-v2.6.1-macos-arm64.zip` → descomprimir y abrir `INICIAR-SUPER-TV.command`.
- **macOS Intel (x64):** `XuperTV-PC-v2.6.1-macos-x64.zip` → descomprimir y abrir `INICIAR-SUPER-TV.command`.

## Teclado y accesibilidad

Interfaz navegable al 100% con teclado en Windows:

- **Flechas / Tab / Shift+Tab:** moverse entre controles, tarjetas, pesta?as y campos.
- **Enter / Espacio:** activar el control enfocado.
- **Esc:** cerrar modales, men?s, overlays o volver atr?s.
- **F1:** abre la ayuda con todos los atajos de teclado.
- **Modales y overlays (tutorial, Cat?logo Completo, Videoteca/IPTV/Radio, Multi-Servidor, Transmitir DLNA, men?s):** foco atrapado, navegaci?n espacial con flechas, campos de texto funcionales y cierre con Esc.
- **Reproductor:** `Espacio`/`K` pausa-play, `J`/`L` o `?`/`?` ?10 s, `M` silencio, `F`/`F11` pantalla completa, `[`/`]` velocidad, `N` siguiente episodio.

## Licencias, Atribución y Cumplimiento
- **Licencia del código original:** [MIT License](./LICENSE) (ver sección de alcance y exclusiones).
- **Componentes de terceros y marcas registradas:** [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- **Cumplimiento de FFmpeg (GPLv3):** [FFMPEG-COMPLIANCE.md](./FFMPEG-COMPLIANCE.md) y `data/resources/app/service/ffmpeg-LICENSE.txt`.
- **Política de fuentes de contenido:** [CONTENT-SOURCES-POLICY.md](./CONTENT-SOURCES-POLICY.md).
