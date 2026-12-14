# Desarrollo y evolución

Guía del runtime estático vigente. No autoriza modificar umbrales financieros ni convertir investigación en señales u órdenes. [Arquitectura](ARCHITECTURE.md), [contratos financieros](CONTRACTS.md) y [contratos locales](APPLICATION_CONTRACTS.md).

## Fuentes de verdad

1. [Contratos financieros implementados](CONTRACTS.md) y [variante N15](NASDAQ15.md): descripción pública propia de reglas y límites; los originales normativos aportados por el usuario permanecen locales, fuera de Git y sin atribuirles licencia MIT.
2. `packages/contracts`: tipos financieros, puertos y `LocalBackup`.
3. `domain` y `backtest`: una sola decisión y una sola simulación compartida entre navegador/CLI.
4. `application/browser` y `application/local`: persistencia durable, serialización, validación y reconstrucción.
5. [Verificación](VERIFICATION.md): alcance de cada gate; los informes históricos locales excluidos no son contrato de infraestructura actual ni pruebas nuevas.

## Entorno y comandos

Node 26.15.0 y pnpm 12.28.0; versiones en raíz, `.node-version`, bootstrap, Docker y CI. No actualizar lockfile incidentalmente.

```bash
bash scripts/bootstrap.sh
eval "$(fnm env --shell bash)"
fnm use 26.15.0
hash -r
pnpm web
```

La web en `http://localhost:4200` no necesita backend, proxy API, `.env`, cuenta ni fixtures cargadas automáticamente. IndexedDB está separada por origen: desarrollo y despliegue no comparten datos. El mercado llega de `market.json` servido en el mismo origen; **Datos** permite reintentar la descarga, pero no adjuntar archivos de mercado. La restauración de copias JSON de cartera sigue disponible.

```bash
pnpm worker help
pnpm worker download --start 1998-01-01 --end 2026-12-08 --output data/market.json
pnpm worker backtest --file data/market.json --strategy V3_SIMPLE_75 --output reports/local
pnpm migrate:local --file data/antigua.sqlite --output data/browser-backup.json
```

`worker` es alias de herramientas locales sin SQLite. `download` es el único de esos tres comandos que consulta red; `backtest` y `n15-import` son offline. `migrate:local` es un exportador separado, puntual y de solo lectura para SQLite antigua. Nunca publicar su salida.

## Dónde cambiar cada cosa

| Cambio | Fuente | Consumidores que revisar |
|---|---|---|
| Reglas/configuraciones/identidad | `contracts`, `domain` | backtest, aplicación, guía y fixtures |
| Ejecución/métricas/comparadores | `backtest`, `domain/metrics` | PAPER, Rendimiento, CLI y exportaciones |
| Datos/calendario/procedencia | `infrastructure/src/market` | import local, feed, CLI, revisiones y restricciones |
| Libro/configuración/guía | `application` | DTO/UI, backup, CSV y pruebas financieras |
| Persistencia IndexedDB/concurrencia | `application/browser`, infraestructura local | rollback, durabilidad, pestañas, errores de cuota |
| Formato de backup | `contracts/local`, `application/local` | export/import, migrador SQLite y portabilidad |
| Pantallas | `apps/web` | `BrowserWorkspace`, estados de error/busy y accesibilidad |
| Hosting/headers | Docker/nginx/Compose/workflows | base href, CSP, feed opcional y ausencia de privados |

## Contrato de integración del navegador

Las lecturas usan `workspace.service` sin IO. Toda escritura usa `await workspace.mutate(service => ...)`; no actualizar memoria directamente ni anunciar éxito antes de persistir. Las importaciones pasan por `importMarket`/`importJson`; la UI confirma el reemplazo JSON. Mostrar errores de IndexedDB sin fallback silencioso, y resolver conflictos de otra pestaña con recarga, no último escritor gana.

Mantener `PortfolioService` y dominio como fuente única. Una pantalla no calcula umbrales, rentabilidad personal ni confirma un plan por su cuenta. Rendimiento pesado se calcula al abrir su vista, no en cada resumen. El feed es GET mismo origen relativo a `document.baseURI`; ningún POST de cartera, descarga directa de proveedores ni autenticación oculta.

## Invariantes para evolucionar

- Dinero en céntimos enteros seguros, pesos en bps; precios/unidades sin redondeo prematuro. CLI `--monthly` acepta euros decimales, no céntimos.
- MANUAL registra hechos confirmados; una aportación entra CASH y la inversión es un traspaso separado. No crear NAV personal con un backtest.
- PAPER y CLI comparten simulador. Señal al cierre t no se ejecuta en t. Aportes no fabrican TWR; tránsito no se duplica.
- Configuración prospectiva conserva revisiones/hash. No alterar parámetros congelados para ajustar una referencia histórica.
- No mezclar normalizaciones revisadas de precios ajustados: importar historia coherente y reconstruir, no coser series silenciosamente.
- Mercado real exige procedencia. Fixtures son SYNTHETIC y solo sirven para pruebas; nunca fallback operativo ni feed público.
- JSON contiene inputs autoritativos completos; CSV es consulta. Validar todas las referencias antes del reemplazo, y rechazar versiones desconocidas sin mutar estado.

## Evolucionar formatos y datos

Un cambio de `LocalBackup` exige versión/migración explícitas, validación de datos antiguos y conservación del JSON original. Un cambio de IndexedDB debe contemplar upgrade bloqueado/abortado, cuotas y conflicto entre pestañas; no obligar a borrar datos como solución habitual. No reintroducir una DB servidor.

Un nuevo proveedor implementa parsers/procedencia y errores explícitos en el adaptador existente. Conservar respuesta/hash/revisión, monedas y tipo de precio. Respetar CORS: las fuentes externas se consultan desde CLI/CI, no se presume acceso desde navegador. Publicar mercado requiere derechos sobre precios **y payloads**, activación voluntaria y artefacto sin datos privados. El feed público permanece desactivado pendiente de esa autorización; [MIT y exclusiones](../README.md#licencia-y-contenido-excluido) no conceden derechos sobre datos o materiales de terceros.

Actualizar Node/pnpm exige cambiar versiones juntas en raíz, bootstrap/check-runtime, Docker y workflows, conservando compatibilidad Angular/TypeScript. El frontend no debe importar builtins Node ni el adaptador HTTP en su bundle. La migración SQLite es la única herramienta que necesita `node:sqlite`.

## Gate de integración

El coordinador ejecuta una vez, después de integrar cambios:

```bash
node scripts/check-runtime.mjs
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm smoke
docker compose config --quiet
docker compose build web
```

`pnpm typecheck`/`pnpm lint` son comprobaciones TypeScript, no ESLint/formato; `pnpm build` ya incluye typecheck y build Angular. El smoke usa repositorio portable real en memoria y CLI offline con fixtures sintéticas: no verifica IndexedDB de un navegador. [Verificación](VERIFICATION.md) describe la prueba manual E2E necesaria. No afirmar que existen resultados actuales hasta ejecutar y registrar salida real.

## Mapa de evolución estática

Para añadir funcionalidad: extender DTO/contrato, implementar en servicio/motor existente, persistir por workspace, y presentar desde la UI. Para traslado entre dispositivos: mejorar validación/ergonomía del archivo, no prometer sincronización. Para actualizar mercado: mejorar el artefacto verificado/importación, no añadir daemon. Para recuperar datos: JSON externo probado, no CSV ni una supuesta cuenta en el hosting. Las revisiones históricas se conservan marcadas, sin convertir sus hallazgos en afirmaciones del runtime nuevo.
