# Contratos de aplicación y almacenamiento local

Contrato vigente del corte estático. No hay transporte HTTP financiero, sesión, propietario ni autorización servidor. Los DTOs financieros de `@stable-funds/contracts` se consumen directamente desde la aplicación del navegador. Reglas y unidades en [CONTRACTS](CONTRACTS.md); uso en [USER_GUIDE](USER_GUIDE.md).

## BrowserWorkspace

Export `@stable-funds/application/browser`:

| Operación | Contrato |
|---|---|
| `BrowserWorkspace.open()` | Abre IndexedDB/carga estado; error visible, sin fallback silencioso a memoria |
| `readonly service: PortfolioService` | Fachada sincrónica compartida; lecturas sin IO |
| `mutate(work)` | Trabajo sincrónico serializado; persistencia durable antes de éxito, rollback de memoria si falla |
| `importMarket(text)` | Valida JSON/CSV de MarketDataset con procedencia y reconstruye carteras elegibles; no sustituye dinero personal |
| `replaceMarket(text)` | Sustituye mercado y auditorías tras confirmación del usuario cuando hay una revisión histórica; conserva exactamente carteras, configuraciones y libro, y reconstruye los análisis. Rechaza mezcla sintética/real y persiste atómicamente |
| `exportJson()` | JSON canónico versionado de inputs autoritativos |
| `importJson(text)` | Valida completamente y reemplaza atómicamente el espacio local; UI confirma antes de llamar |
| `exportCsv()` | Libro de todas las carteras, escapado para CSV y fórmulas de hoja de cálculo; no restaurable |
| `reload()` | Carga persistencia para resolver conflicto de otra pestaña |

Conflicto concurrente entre pestañas se rechaza/recarga; nunca perder la actualización de otra pestaña silenciosamente. Cuota/abort no pueden dejar un éxito solo en memoria. Restauración inválida no modifica estado previo. El JSON congelado N15 research no se acepta como mercado operativo.

## Backup compartido

`LocalBackup` en `@stable-funds/contracts/local`:

```ts
{
  format: 'stable-funds-local',
  version: 1,
  exportedAt: string,
  portfolios: Portfolio[],
  configurations: { portfolioId: string; revisions: ConfigurationRevision[] }[],
  ledger: LedgerRecord[],
  market: { rows: MarketRow[]; audits: DatasetAudit[] }
}
```

No guarda snapshots, señales, NAV, métricas/resultados, outbox ni información de cuentas/password/sesión/propietario. Los derivados se reconstruyen localmente con revisiones de configuración y mercado. No serializar `NaN` como dato financiero. Validar versiones, referencias, IDs, configuración y libro antes de sustituir; sin reparación parcial silenciosa.

Export `@stable-funds/application/local`:

- `validateLocalBackup(value: unknown): LocalBackup`: valida el documento completo.
- `restoreLocalBackup(value, { now? }): LocalRepository`: carga inputs válidos y reconstruye derivados con el servicio compartido.
- `exportLedgerCsv(repository): string`: exportación para consulta.

`LocalRepository` se exporta desde `@stable-funds/infrastructure/local`, implementa el mismo `Repository` financiero y permite `exportBackup(exportedAt?)`. Es el repositorio portable real utilizado en el smoke Node; no demuestra IndexedDB, que debe probarse en navegador.

El CSV incluye ID/nombre/modo de cartera, tipo/fecha, activo/origen/destino, importe en céntimos, ISIN/unidades, clave de idempotencia, `configHash` y `sourceRevision`. Texto entrecomillado/escapado y neutralización de fórmulas no convierten ese CSV en backup: faltan configuraciones y mercado completos.

## PortfolioService

`new PortfolioService(repository, { now? })` mantiene motor, calendario y convenciones monetarias comunes. Listado/alta, ajustes prospectivos, resumen, distribución, aporte previsto, señales, planes, libro, guía y rendimiento no requieren cuenta. Las mutaciones del frontend siempre pasan por `BrowserWorkspace`, nunca escriben el repositorio directamente.

- Alta conserva identidad/hash y revisiones. Configuración inicial no ingresa dinero MANUAL ni inventa un precio PAPER.
- MANUAL registra contribución directa a `WORLD`, `SP500`, `NASDAQ` o `CASH` (`asset` ausente equivale a `CASH` por compatibilidad), valoración y solicitud/confirmación de traspaso. Idempotencia evita duplicar hechos; la guía no confirma ejecución.
- `updateLedgerEvent(id, eventId, { effectiveAt, amountCents })` corrige sólo fecha/importe de un hecho MANUAL existente. Conserva identidad, tipo, activos, idempotencia y vínculos. Reordena y revalida cronológicamente todo el libro, enlaces solicitud/confirmación y saldos no negativos; una violación revierte el cambio. No admite fechas futuras ni edición PAPER.
- `confirmGuidedSteps(id, { effectiveAt })` registra una guía MANUAL `INITIAL_INVESTMENT`, `DCA` o `REBALANCE` ya realizada. Usa los importes calculados por `guidance(id)`. En inversión inicial sin ingreso previo y DCA crea aportes directos a cada activo con asignación positiva, incluido sólo el monetario realmente mantenido; no genera traspasos para dinero nuevo. Inversión de CASH previamente registrado y rebalanceos usan pares solicitud/confirmación vinculados. Todo se ejecuta en una única transacción, con claves deterministas. Rechaza fecha futura o anterior a `executionNotBefore`, PAPER, pendientes y guías no ejecutables; un fallo no deja movimientos parciales. Devuelve `{ kind, recordedEvents }`. La confirmación declara hechos del usuario; no prueba ni ejecuta operaciones bancarias.
- PAPER comparte `backtest.replay`, no un motor específico de Angular.
- `PORTFOLIO` representa simulación PAPER desde apertura; MANUAL no tiene NAV personal fabricado. `RESEARCH` simula historia de mercado con configuración actual, claramente separada de hechos personales.
- El reprocesado sucede al mutar/importar. Al inicializar la UI, después de abrir `BrowserWorkspace`/IndexedDB, se espera un intento automático de `updateMarket()`: GET `market.json` del mismo origen, validación e importación local si es válido. Un fallo avisa sin borrar inputs persistidos ni reemplazarlos por fixtures. Las lecturas de `PortfolioService` no descargan mercado ni ejecutan un scheduler. Comparadores pesados se piden al entrar en Rendimiento.

## Fronteras de confianza

Importar JSON local o GET de `market.json` es una entrada no confiable: validar, no ejecutar fórmulas/scripts ni asumir autenticidad por el nombre del archivo. Fuentes/capturas/hashes y restricciones se conservan. Un feed 404/red inválida conserva mercado previo y su antigüedad; no hace una petición a un backend alternativo.

El hosting solo recibe peticiones de archivos; no carteras. El almacenamiento se separa por origen/perfil y no está cifrado por la aplicación. Exportar antes de borrar/cambiar origen. Restaurar reemplaza todo, no fusiona dispositivos. [Seguridad/CSP y recuperación](OPERATIONS.md).
