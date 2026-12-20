# Mis Loterías

App Android sencilla y sin publicidad para comprobar boletos de Loterías y Apuestas del Estado y de la ONCE.

- **Escanear QR o código**: resguardos de Loterías (QR), décimos de Lotería Nacional y cupones de la ONCE (código de barras).
- **Desde una foto**: lee el QR o el código de barras, y si no puede, los números impresos.
- Cada vez que abres la app consulta los resultados oficiales y te dice si hay premio.

## Instalar

Descarga `MisLoterias.apk` de la [última versión](../../releases/tag/ultima) desde el móvil e instálalo
(Android pedirá permitir instalar apps de esta fuente).

## Cómo funciona

- `web/`: la pantalla (HTML/JS). `web/logic.js` lee los boletos y calcula los premios; tiene pruebas en `test/` (`node --test test/*.test.js`).
- `android/`: la app que muestra esa pantalla, abre el escáner y consulta las webs oficiales desde el propio móvil.
- GitHub crea el APK en cada cambio (`.github/workflows/apk.yml`) y guarda cada hora los resultados de la ONCE en `data/once.json` (`.github/workflows/once.yml`).
