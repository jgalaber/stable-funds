# Verificación del corte estático

La sección «Ejecución observada» registra únicamente lo ejercitado en esta entrega. Las secciones siguientes describen el procedimiento de aceptación, no afirman cobertura adicional. Los informes fechados del runtime anterior no acreditan el corte estático.

## Ejecución observada — 11/12/2026

| Comprobación | Resultado observado |
|---|---|
| `pnpm test` | 271 pruebas aprobadas en 24 archivos; DCA100, defensas, escalones, céntimos, migración persistente y conservación de operaciones |
| Backtest DCA100 | CLI con paquete original: 6.955 sesiones (10/03/1999–30/10/2026), 5.000 EUR/400 EUR mensuales, tránsito 4 y 10 pb; CAGR 11,4050 %, drawdown −28,5785 %, Sharpe 0,8120, Calmar 0,3991, final 1.261.623,72 EUR; señales idénticas a DCA75. [Detalle y diferencia externa](NASDAQ15.md#reproducción-dca100--12122026) |
| Comparación N15 corregida | Web y CLI con RESEARCH_PERMISSIVE: estrategia 1.001.351,22 EUR, World 574.501,13 EUR y S&P 500 808.194,70 EUR; etiqueta principal V3 + Nasdaq 15 % |
| Aportes directos en navegador | Inversión de 2.170 EUR registró 3 aportes directos: Nasdaq 813,75, MSCI World 813,75 y monetario 542,50; otra aportación manual de 600 EUR fue directa a S&P 500, sin traspasos, y persistió |
| Revisión histórica con carteras | Reproducción con 6.128 sesiones ajustadas: mantener no cambió datos; aceptar reemplazó mercado/procedencia y conservó los 5 movimientos tras recargar |
| Edición posterior en navegador | Rechazó confirmación anterior a su solicitud sin modificar datos; actualizó aporte a 4.900 EUR y traspaso vinculado a 1.800 EUR con fecha 10/12/2026, conservó IDs/enlaces y superó recarga y restauración JSON |
| `pnpm build` | TypeScript y Angular de producción correctos; bundle inicial 580,69 kB |
| `pnpm smoke` | Contabilidad SYNTHETIC, idempotencia, rollback, JSON/CSV y CLI correctos |
| Interfaz única y saldos | Navegador local: World coste 5.000 EUR/valor 5.400 EUR, actualizado a 5.500 EUR sin cambiar coste; primera compra Nasdaq 600 EUR; recarga y restauración JSON conservan los tres registros |
| Monetario configurado | Navegador local aislado: fondo CASH guardado y vinculado al paso defensivo pendiente; sin señal actual no se genera ninguna operación V3 ni compra monetaria |
| Bloqueo y recuperación V3 | Navegador local: plan sin mercado sin instrucciones V3 ni importe de compra; tras importar feed público se regenera 225 EUR World + 225 EUR Nasdaq + 150 EUR monetario, sin duplicidades; Señales y Pasos comparten objetivo y fechas diferenciadas |
| Envío erróneo cancelable | Reproducido fallback antiguo SUBMITTED de 600 EUR a CASH: advertencia visible y cancelación explícita; historial CANCELLED conservado, retirado del plan activo y regeneración 225/225/150 EUR |
| Importación con instrumentos | Copia con World, Nasdaq, Groupama y JPM Healthcare configurados pero pasos `instrumentId=null`: al importar se vinculan automáticamente 225/225/150/100 EUR y quedan pendientes, sin envíos |
| Actualizar con envío inválido | Regresión de pasos SUBMITTED sin instrumento/ejecuciones: se cancelan en historial y se recrean vinculados; envíos con instrumento válido permanecen SUBMITTED y no se duplican |
| Asistente de vinculación | `linkPlanInstruments` enlaza directamente por activo sin cambiar importes/estados ni cancelar historial; UI muestra instrumento ausente, confirma vínculos completos y Pasos muestra JPM Healthcare configurado |
| Actualización de mercado | Hashes de movimientos anteriores a DCA100 aceptados en restauración; modal «Actualizando mercado…» abierto durante descarga real, cerrado al guardar cierre 11/12 y también al recibir 404 con error visible |
| Stock picking externo | Marca mensual persistente sin crear operaciones ni alterar reserva; check visible tras recargar y deshacer correctos en navegador |
| Fecha ejecutable V3 | Señal 30/11 con mercado hasta 11/12: `notBefore` corregido a siguiente sesión de la señal (01/12); botones World, Nasdaq y monetario habilitados. Salud/oro/bitcoin conservan 04/01/2027 |
| Señales y reparto | Feed público importado en navegador: señal 30/11/2026 con World 37,5 %, Nasdaq 37,5 %, CASH 25 %, volatilidad 24,94 %, escalón 15 % y sin bloqueo. Plan V3 de 600 EUR: 225 EUR World + 225 EUR Nasdaq + 150 EUR monetario |
| Aviso de balanceo V3 | Navegador con cartera completa y objetivo 37,5/37,5/25: alerta visible, 275 EUR World→Nasdaq y 50 EUR World→monetario; sin mutación al calcular, persistencia tras recarga y bloqueo si faltan valoraciones o hay traspasos pendientes |
| Docker Compose aislado | Solo nginx/web, healthy; imagen final sin Node, sin datos privados |
| HTTP nginx | `/health` 200; `/api/v1/portfolios`, `/market.json` ausente, `/data/browser-backup.json` y `/.env` 404 |
| Migración read-only | Una cartera PAPER, cero hechos MANUAL y 6.982 sesiones exportadas a `data/browser-backup.json`; sin credenciales |
| Proveedores reales | `download --start 2026-12-09 --end 2026-12-10` obtuvo dos cierres no sintéticos; importados localmente y cierre visible 10/12 |
| Navegador bajo CSP de nginx | Alta MANUAL N15 con aporte planificado de 1.000 EUR; conservada tras recarga; aporte de prueba 1.000 EUR, solicitud 750 EUR y confirmación vinculada 740 EUR |
| Portabilidad en navegador | JSON/CSV generados por sus botones; versión inválida rechazada; reemplazo por espacio vacío y restauración del JSON exportado conservan exactamente todos los inputs, salvo timestamp de exportación |
| Concurrencia real | Dos pestañas: segundo cambio rechazado por revisión; recarga muestra el primer importe guardado (501 EUR), no el segundo (502 EUR) |
| Interfaz | Cuatro curvas históricas, 6.983 sesiones comunes tras actualizar; escritorio y móvil de 390 px sin desbordamiento de página; consola sin errores ni recursos `/api/` |
| Actualización automática al abrir | El coordinador comprobó en navegador GET `market.json` con 404 y conservación de la cartera PAPER; no acredita un feed publicado |
| CLI N15 original | 6.955 sesiones; patrimonio final 1.250.607,96 EUR, CAGR 11,2856 %, drawdown −28,4047 %, sin cambios respecto al resultado anterior documentado |

| Publicación pública | `jgalaber/stable-funds` es público y GitHub reconoce licencia MIT; Pages habilitado con `build_type=workflow` |
| GitHub Actions | `Integration` run 48779491134 y `Publish static web` run 48779491114 completados correctamente en `main` |
| GitHub Pages | `https://jgalaber.github.io/stable-funds/resumen` y `/datos` abren sin login ni errores; el feed público responde 200, se importa automáticamente y muestra cierre 10/12/2026 |
| Feed diario FRED | Variables `MARKET_FEED_ENABLED` y `MARKET_REDISTRIBUTION_APPROVED` activas tras confirmación del titular; 6.524 sesiones reales generadas localmente y run 48785312875 desplegado correctamente |
| Incremento sin rebase | Una ejecución real conservó exactamente 6.523 filas, observaciones y respuestas anteriores, añadió una sesión y produjo un archivo idéntico cuando no quedaban sesiones nuevas |

Las operaciones MANUAL y cambios concurrentes anteriores se hicieron únicamente en el origen nginx temporal de verificación, no en la cartera migrada del origen local. La SQLite original y `.env` se conservaron. La réplica N15 congelada sigue sin constituir una auditoría independiente del motor.

GitHub Pages se desplegó y verificó en navegador con el feed activado tras la confirmación de redistribución del titular. Nasdaq 100 usa FRED como fuente primaria y el contraste Yahoo/FRED queda desactivado y advertido explícitamente; no se relajó su tolerancia. La ejecución inicial 48784526214 con Yahoo fue rechazada por 520 discrepancias y no publicó datos. Cuotas y abort se verificaron en la suite con IndexedDB emulada, no provocando falta de disco real. El navegador no ejecuta tareas con la ventana cerrada; no se implementó Service Worker/PWA ni se atribuye al navegador un cron fiable.


## Gate automatizado del coordinador

```bash
node scripts/check-runtime.mjs
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm smoke
docker compose config --quiet
docker compose build web
```

- `build`: TypeScript y bundle Angular de producción; detectar imports Node en runtime web.
- `test`: regresiones financieras y de persistencia/contratos disponibles, sin confundir existencia de suite con cobertura completa.
- `smoke`: repositorio portable real en memoria + `PortfolioService`/motor único, contabilidad plana SYNTHETIC, idempotencia/rollback, backup JSON completo, validación/restauración con reconstrucción, CSV seguro y CLI backtest real. Sin cuentas, API, procesos residentes ni SQLite operativo. No necesita red ni datos privados.
- Docker: solo `web`; dist público, sin backend/volúmenes/credenciales. La healthcheck solo prueba servicio de estáticos.

El smoke Node **no verifica IndexedDB ni durabilidad real de navegador**. Tampoco acredita datos históricos/proveedores/licencias ni paridad N15 independiente.

## Navegador real: aceptación end-to-end

Usar un perfil/origen aislado y datasets verificados; nunca reemplazar datos personales para probar. Debe comprobarse:

1. Primer inicio sin login y sin requests a API; Datos accesible sin cartera. Fallo de IndexedDB visible/reintentable, sin fallback volátil.
2. Alta MANUAL/PAPER/N15, ajustes prospectivos, guía, gráficos y Rendimiento sin recalcular comparadores en cada resumen.
3. Importación de MarketDataset real con procedencia, error si N15 research se intenta usar como mercado diario; datos insuficientes/antiguos no crean señal nueva.
4. Mutar, cerrar/reabrir y recargar: persistencia IndexedDB de configuración/libro/mercado. Fallo de cuota/abort no informa éxito ni deja cambios solo en memoria.
5. Dos pestañas escribiendo: detectar conflicto, recargar y no perder silenciosamente una actualización.
6. Exportar JSON, comprobar que no contiene secretos, restaurar tras confirmación en otro origen/perfil y reconciliar todas las carteras, revisiones, libro y datos de mercado. JSON inválido o versión desconocida no cambia nada.
7. CSV correctamente escapado/neutralizado, claramente no restaurable. Restauración JSON reemplaza, no fusiona.
8. Al abrir, después de cargar IndexedDB, intento automático GET `market.json` relativo a baseURI; 404/error muestra aviso y conserva inputs y mercado previo. Reintento manual desde Datos. Ningún POST/subida de datos personales. Subruta y refresco de ruta funcionan.
9. CSP en el host real, consola sin scripts inline bloqueados, estilos/gráficos funcionales. No atribuir a GitHub Pages los headers de nginx.
10. Borrar almacenamiento solo en perfil de pruebas y recuperar desde JSON externo; cambio de origen no comparte datos mágicamente.

## Contenedor/hosting

Con la imagen construida: abrir la web, `/health` devuelve `status:ok`, `/api` y `/api/*` dan 404 y ningún endpoint financiero existe. Revisar headers reales, dist sin backups/datos privados y contexto Docker excluido. Si se publica feed, comprobar su procedencia y que contiene solo mercado generado; autorización de redistribución es un requisito separado de la validación técnica.

## Herramientas y migración

Con inputs propios verificados: `pnpm worker help`, `download`, `n15-import`, `backtest`. Descargar puede fallar por disponibilidad/cobertura/discrepancias, nunca sustituir con fixtures. Para migración usar copia privada de una SQLite antigua, comparar hash/estado original antes/después, importar el JSON y reconciliar inputs; no exportar cuentas/sesiones. No ejecutar una migración sobre DB real como parte de una prueba automática genérica.

Los informes históricos permanecen exclusivamente en la copia local y no se distribuyen por derechos de datos/procedencia no verificados; no son precios nuevos ni pruebas actuales. Los [límites N15](NASDAQ15.md#límites-de-auditoría-y-evolución) se documentan sin esos artefactos. La réplica con `frozenTargets` no demuestra independientemente señales del motor.
