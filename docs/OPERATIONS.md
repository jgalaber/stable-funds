# Operación de la web estática

Contrato vigente tras el corte estático. No hay servidor de aplicación, daemon, base de datos del hosting ni mantenimiento de cuentas. Las herramientas `pnpm worker` son procesos locales que terminan después de producir archivos. [Guía de uso](USER_GUIDE.md), [arquitectura](ARCHITECTURE.md), [desarrollo](DEVELOPMENT.md).

## Build y despliegue en cualquier hosting

```bash
node scripts/check-runtime.mjs
pnpm install --frozen-lockfile
pnpm build
```

Publica en el hosting **solo** `apps/web/dist/web/browser/`, nunca la carpeta de trabajo completa. El repositorio público contiene únicamente código y documentación propios autorizados. No subas `.env`, `data/`, `reports/`, originales normativos, informes históricos privados, backups, SQLite ni volcados de IndexedDB. El build no copia esos directorios a assets. No hay secretos de compilación ni variables VITE/Angular que configurar.

En Netlify, Cloudflare Pages, un servidor de archivos u otro host estático: build `pnpm build`, directorio de publicación anterior, HTTPS y fallback de navegación SPA a `index.html`. Un recurso inexistente `market.json` debe devolver 404 real, no HTML. No crear un proxy `/api`. Para subruta usa:

```bash
pnpm --filter @stable-funds/web build --base-href /stable-funds/
```

El origen nuevo tiene un almacenamiento diferente: exporta JSON en el antiguo e impórtalo en el nuevo. La ruta por sí sola no separa almacenes dentro del mismo origen; no alojar aplicaciones no confiables en ese origen.

GitHub Pages: activa **Settings → Pages → Source: GitHub Actions**. Cada push a `main` publica automáticamente solo la aplicación; también puedes ejecutar `Publish static web` manualmente desde `main`. Para `jgalaber/stable-funds`, la dirección es `https://jgalaber.github.io/stable-funds/`. El workflow obtiene el `base href` de Pages (`/stable-funds/`), sube solo `apps/web/dist/web/browser/` y copia `index.html` a `404.html` para navegación SPA (Pages responde HTTP 404 al entrar por una ruta profunda aunque la aplicación se cargue). El despliegue usa el entorno `github-pages` y permisos `pages: write` e `id-token: write`, sin secretos personalizados. Pages debe estar habilitado antes de ejecutar el workflow; este no lo activa con un token administrativo. Pages no permite configurar todos los headers de nginx: si necesitas la política CSP exacta siguiente, elige un host con headers configurables o nginx. La aplicación no depende de una API de Pages.

## Docker: solo nginx

```bash
docker compose up --build -d
docker compose logs web
docker compose down
```

La única unidad es `web`, con imagen final nginx. Puerto local `127.0.0.1:8080`; `.env.example` permite cambiar `WEB_PORT`. No hace falta copiarlo ni definir claves. Compose no monta volúmenes ni pasa credenciales. El build usa Node/pnpm fijados y `.dockerignore` permite solo fuentes/manifiestos necesarios; `data/`, privados, informes, backups y secretos no entran al contexto.

Para acceso remoto, coloca un terminador HTTPS delante del puerto local o despliega el dist en un host HTTPS. No hace falta VPS dedicado. No publiques puertos de API ni tareas programadas. `/health` solo informa de nginx, **no** de frescura financiera ni de persistencia del navegador. La comprobación Node opcional es:

```bash
pnpm exec tsx scripts/healthcheck.ts http://127.0.0.1:8080/health
```

`/api` y `/api/*` responden 404. La ausencia de API no debe confundirse con un error a reparar configurando credenciales antiguas. Los volúmenes SQLite de una instalación previa no se montan; no los borres hasta migrar y verificar tus copias.

## Política de seguridad implementada

`nginx.conf` envía en todas las respuestas:

- CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` y permisos de cámara/micrófono/geolocalización desactivados.
- `Cache-Control: no-cache`, para revalidar aplicación y feed.

Angular usa estilos inline; por eso **style-src** los permite. **script-src no permite scripts inline ni eval**. El build desactiva inlining de CSS crítico que necesite handlers inline. No se promete CSP en hosts que no la configuren. En producción aplica headers equivalentes y HTTPS; HSTS corresponde al terminador TLS, no al nginx HTTP local.

CSP no cifra IndexedDB/JSON ni protege de extensiones, malware o scripts maliciosos servidos por el mismo origen. Quien pueda actualizar el JavaScript del hosting podría leer los datos cuando abras la página. Protege cuenta del hosting y canal de despliegue; utiliza un origen dedicado.

## Feed público opcional

### Fuente e importación privada

```bash
pnpm worker help
pnpm worker download --start 1998-01-01 --end 2026-12-08 --output data/market.json
```

El comando escribe un `MarketDataset` con filas, observaciones, fuentes, captura/hash, revisión, calendario y advertencias. No contiene carteras ni libro personal; no publica automáticamente el archivo. Las fuentes implementadas son Yahoo Finance (`^NDX`, SPY y QQQ ajustados), MSCI World NETR EUR y World Price EUR/USD, y FRED NASDAQ100 como fuente primaria alternativa o contraste. Los endpoints y parsers están en `packages/infrastructure/src/market/providers.ts`. FX se deriva de World Price EUR/USD de la misma fecha, no de spot inventado.

Con Yahoo como fuente NDX, la ingesta rechaza discrepancias con FRED por defecto. El feed público utiliza FRED como fuente primaria mediante `--ndx-provider FRED --no-crosscheck`: no mezcla las series, conserva la respuesta original y advierte explícitamente que el contraste Yahoo/FRED está desactivado. Si un proveedor falla o no entrega el último cierre común, falla sin fabricar filas. Disponibilidad, permisos y cobertura futura no están garantizados. No se ejecutan consultas de proveedores en el navegador; CORS no se evita con un proxy privado.

La web no permite adjuntar/importar archivos de mercado desde **Datos**: obtiene el `market.json` estático publicado en el mismo origen. En `jgalaber/stable-funds`, la publicación del feed se activó tras la confirmación de redistribución del titular; una nueva copia debe revisar sus propios permisos antes de activarla. La autorización para publicar código no incluye por sí sola datos de mercado de terceros. Para publicar manualmente, copia deliberadamente **ese MarketDataset** al dist con nombre `market.json` junto a `index.html`. No copies `browser-backup.json`: es privado y tiene otra forma. Los payloads originales del MarketDataset también están sujetos a licencia.

### Publicación voluntaria sin daemon

`.github/workflows/publish-static.yaml` permite:

1. Publicar automáticamente la web en cada push a `main`, o manualmente desde `main`. Si las dos variables del feed están activas, el push también renueva `market.json`; sin ellas publica solo la aplicación.
2. Publicar manualmente web + feed marcando tanto `include_market_feed` como `redistribution_rights_confirmed`, **solo tras verificar derechos de todas las fuentes**. Si falta la confirmación, el workflow falla antes de descargar o publicar.
3. Activar actualización entre semana a las 23:30 UTC únicamente creando las variables de repositorio `MARKET_FEED_ENABLED=true` **y** `MARKET_REDISTRIBUTION_APPROVED=true`. Ambas ausentes/desactivadas por defecto. Sin ambas, el job programado se omite. No activar si las licencias no permiten redistribuir. Borra/desactiva cualquiera para detener futuros intentos.

Cuando se autoriza el feed, el primer job descarga historia completa con FRED como fuente NDX primaria y contraste desactivado explícitamente. Los siguientes leen el `market.json` ya publicado, conservan sus observaciones y respuestas originales y descargan sólo sesiones posteriores; así una revisión de ajustes históricos no reescribe el histórico guardado ni provoca un rebase silencioso en los navegadores. Compila web y sube únicamente el dist público generado en un runner efímero. No tiene acceso a carteras del navegador ni utiliza SQLite/volúmenes/credenciales de usuarios. Los errores de transporte, procedencia o validación bloquean la publicación. Si solo falta una sesión común completa y existe un `market.json` anterior validado, conserva ese archivo byte a byte, publica la aplicación y emite una advertencia; nunca publica un dataset parcial. Sin feed anterior, ese caso también bloquea el despliegue. No hay garantía de ejecución puntual de GitHub schedules ni de que el proveedor publique todas las series ese día. Una publicación manual sin feed retira el archivo del nuevo sitio; los pushes conservan el feed mientras ambas variables sigan activas. Nada de esto borra el mercado importado en navegadores.

Este proceso es factible técnicamente, pero no concede licencias ni garantiza disponibilidad. Si no puede autorizarse el feed, deja todo desactivado; la web conservará el último mercado guardado y acabará indicándolo como retrasado. `worker download` sigue disponible para backtests locales, pero no hay adjunto manual de mercado en la interfaz ni daemon que mantener en un VPS.

### Comportamiento del navegador

En cada apertura, después de abrir IndexedDB y cargar el espacio privado, la aplicación intenta actualizar automáticamente el mercado mediante un GET de `market.json` de solo lectura relativo a `document.baseURI`, en el mismo origen. También permite repetirlo manualmente desde Datos. Nunca envía carteras por POST. Un 404, fallo de red o formato inválido muestra un aviso y conserva el mercado y el libro anteriores; el navegador no descarga proveedores externos como alternativa. La actualización al abrir no habilita por sí sola la publicación del feed: ésta depende de la autorización y las variables del repositorio. Una revisión de precios solapados no se acepta silenciosamente: la aplicación ofrece **Revisar nueva revisión de mercado**. El usuario puede mantener el mercado actual o sustituirlo explícitamente; en este último caso se conservan carteras, configuraciones y movimientos, se reemplazan mercado/auditorías y se recalculan los análisis. Sin carteras puede sustituirse directamente porque todavía no hay historial financiero que rebasar. Fechas/procedencia/restricciones se muestran; no se promueve un cierre antiguo a señal nueva. El JSON research N15 congelado no se admite como mercado operativo.

### Web Worker, Service Worker y actualización diaria

Este corte no registra un Service Worker ni usa `Periodic Background Sync`. Un Service Worker tiene vida controlada por el navegador: no es un cron fiable a las 23:30, no garantiza ejecución con la web cerrada y no elimina CORS. Un Web Worker permitiría separar cálculos del hilo de interfaz mientras la aplicación esté abierta; tampoco es un scheduler persistente. Actualmente el motor se invoca sincrónicamente en el navegador; los comparadores se calculan al entrar en Rendimiento.

La tarea diaria opcional de esta implementación es el workflow externo anterior, que solo publica mercado. Las carteras privadas se recalculan localmente al abrir, guardar o actualizar; no se envían a ese workflow. Una PWA/offline sería una capacidad distinta, no una garantía de ejecución diaria.


## Copia y restauración personal

Desde Datos exporta JSON completo antes de cambios importantes y periódicamente. Guarda copias fuera del navegador y protégelas como datos financieros privados; no están cifradas por la aplicación. Restaurar **reemplaza** todas las carteras/configuraciones/libro/mercado tras validación total, no mezcla dispositivos. Derivados se reconstruyen con el motor compartido. CSV es para consulta, no restauración.

El almacenamiento depende de navegador/perfil/origen y puede perderse por borrado, modo privado, políticas de cuota, cambio de dominio/puerto o pérdida del equipo. No hay recuperación por contraseña. Transfiere JSON manualmente a otro dispositivo y elige una copia autoritativa; no existe reconciliación automática entre archivos divergentes. Ante conflicto entre pestañas, recarga antes de continuar; no sobreescribas a ciegas.

## Migrar SQLite anterior sin modificarla

```bash
pnpm migrate:local --file data/stable-funds.sqlite --output data/browser-backup.json
```

El migrador lee SQLite antigua en solo lectura y escribe un JSON nuevo privado; no lo publica. No exporta usuarios, hashes, sesiones ni claves. Conserva la base/WAL de origen y `.env` antiguos de manera privada; no se requieren para ejecutar la web. Importa el JSON desde Datos y revisa carteras/libro/configuraciones. Los snapshots, métricas y señales derivados se recalculan, no se presentan como una copia binaria del motor antiguo. No borres la base anterior como parte del despliegue.

La exportación es un snapshot de lectura consistente y no sobrescribe un archivo existente. Las capturas antiguas que no registraban `coveredSessions` recuperan esa cobertura desde el dataset original cuyo hash se verifica. La validación no omite procedencia ni restricciones para hacer pasar la migración.


## CLI de investigación

```bash
pnpm worker n15-import --file /ruta/V3_Nasdaq15_Auditoria_Robustez.zip --output data/n15-research.json
pnpm worker backtest --file data/market.json --strategy V3_SIMPLE_75 --output reports/simple --monthly 150
pnpm worker backtest --file data/n15-research.json --strategy V3_N15 --output reports/n15 --monthly 400 --transit 4
```

Sin SQLite ni servicio en ejecución. ZIP requiere `unzip`; se verifican hashes congelados de ZIP/CSV. Se permite CSV extraído únicamente si coincide con el hash de input. Los arrays de filas sin procedencia solo se aceptan como fixtures etiquetadas SYNTHETIC. `REPORT`, World pre-2001 y warmup permisivo son investigación explícita; no eliminar advertencias para convertirlos en producción. La auditoría N15 con `frozenTargets` no es contraste independiente; véase [N15](NASDAQ15.md).

## Alcance de la publicación y licencia

[MIT](../LICENSE) cubre el código original nuevo y la documentación propia publicados, no los datos ni materiales ajenos. Los documentos normativos originales y los informes históricos se conservan solo localmente, excluidos por `.gitignore`, junto con `data/`, `reports/`, archivos descargados y capturas. No fuerces su incorporación a Git ni los adjuntes a releases, artefactos o Pages. Las reglas implementadas y sus límites se describen en [Contratos financieros](CONTRACTS.md) y [N15](NASDAQ15.md), sin requerir esos archivos para usar la web.

Antes de habilitar un feed se necesita permiso verificable para precios, series derivadas y payloads originales de cada proveedor, además de conservar sus avisos y atribuciones; el copyright del proyecto no los sustituye. Mientras falte ese permiso, publica solo aplicación y usa importación local autorizada. Véase [Licencia y contenido excluido](../README.md#licencia-y-contenido-excluido).
