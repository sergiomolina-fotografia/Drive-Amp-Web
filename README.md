# ⚡ Drive-Amp Web

Reproductor web con estética clásica de **Winamp** para reproducir música desde **carpetas y archivos públicos de Google Drive**, **enlaces directos HTTP/HTTPS (incluyendo HLS `.m3u8`, M3U y PLS)** y **archivos/carpetas locales** del dispositivo, adaptado tanto para escritorio/móvil como para pantallas de **estéreo / Head Unit** en modo horizontal.

---

## 🚀 Características Principales

1. **Estética Clásica Winamp (`index.html`):**
   - Ventana principal con botones funcionales de minimizar (`_`) y detener (`✕`), reloj digital LED, marquesina animada y **Visualizador de Audio en Tiempo Real (Web Audio API)** con 6 modos (`BARRAS`, `ONDA`, `ESPEJO`, `RADIAL`, `PUNTOS`, `APAGADO`).
   - Modo adaptable automático para pantallas apaisadas de **estéreo de auto**.

2. **Ecualizador Gráfico de 8 Bandas en Tiempo Real (`ECUALIZADOR 🎚`):**
   - Cadena de 8 filtros digitales `BiquadFilterNode` en Web Audio (`60Hz`, `170Hz`, `310Hz`, `600Hz`, `1K`, `3K`, `6K`, `14K`) con rango de `-12 dB` a `+12 dB`.
   - Curva de respuesta en frecuencia en vivo y **7 presets incluidos**: `PLANO`, `ROCK`, `POP`, `BASS+`, `JAZZ`, `CLÁSICA` y `ELECTRO`.

3. **Motor Autónomo de Google Drive (`api/search.js`, `api/resolve.js`, `api/stream.js`):**
   - Funciona **sin depender de Floot ni requerir `GOOGLE_API_KEY` obligatoria** (usa `embeddedfolderview` + búsqueda multicanal en Brave, Bing y Google, además de la API oficial si hay clave configurada).
   - **`BUSCAR DRIVE 🔍`:** Busca carpetas públicas, muestra cantidad de pistas/subcarpetas, permite **explorar subcarpetas (`📂 ABRIR` + `⬅ VOLVER`)**, cargar pistas (`+ CARGAR`) o guardarlas directamente en Favoritos (`★`).
   - **`ABRIR DRIVE ✔`:** Resuelve enlaces de archivos o carpetas públicas de Google Drive.
   - **`ABRIR RED 🔗`:** Reproducción de enlaces HTTP/HTTPS, listas `.m3u`/`.pls` y streams **HLS (`.m3u8`)** mediante `hls.js`.

4. **Favoritos Permanentes, Escaneo Local y Reanudación Exacta:**
   - **`FAVORITOS ★` y `ESCANEAR 📂★`:** Permite guardar listas completas (Drive, Red y archivos/carpetas locales en `IndexedDB`) y **Pistas Favoritas (`☆`/`★`)** individuales.
   - **Avance Continuo entre Listas:** Al terminar la última pista de la lista activa, pasa automáticamente a la siguiente lista guardada en Favoritos.
   - **Reanudación de Posición:** Recuerda la lista, la pista y el segundo exacto al recargar o cerrar el navegador.

---

## 📁 Estructura del Proyecto

- `index.html` — Reproductor web completo (UI Winamp, Web Audio EQ/Visualizador, IndexedDB y paneles).
- `api/search.js` — Búsqueda autónoma de carpetas públicas de Drive.
- `api/resolve.js` — Resolución y exploración de carpetas/archivos de Drive (con fallback autónomo sin API Key).
- `api/stream.js` — Proxy Edge Runtime para streaming directo de audio desde Google Drive con soporte CORS.
- `vercel.json` — Configuración de rutas `/_api/drive/*` y headers CORS.
