# Arquitectura estática y decisiones

Contrato vigente: aplicación Angular distribuida como archivos estáticos. No existe API financiera, autenticación, servidor SQLite, scheduler ni outbox de notificaciones. El hosting solo entrega código y, opcionalmente, un feed público de mercado. [Desarrollo](DEVELOPMENT.md), [contratos de aplicación](APPLICATION_CONTRACTS.md), [operaciones](OPERATIONS.md).

## Mapa de dependencias

| Capa | Responsabilidad |
|---|---|
| `packages/contracts` | Tipos financieros, Repository y `LocalBackup` versionado |
| `packages/domain` | Reglas congeladas, indicadores, céntimos/bps, planes y guía pura |
| `packages/backtest` | Replay/contabilidad/métricas compartidos con PAPER |
| `packages/infrastructure/src/market` | Calendario, parsers, procedencia, datasets; adaptadores HTTP solo para herramientas Node |
| `packages/infrastructure/src/local.ts` | Repositorio portable en memoria para el mismo servicio/motor |
| `packages/application` | `PortfolioService`: configuración temporal, libro y consultas |
| `@stable-funds/application/local` | Validar/restaurar backup y exportar CSV del libro |
| `@stable-funds/application/browser` | `BrowserWorkspace`: IndexedDB, transacciones durables y control de concurrencia |
| `apps/web` | Presentación y acciones locales, Datos, guía, gráficos |
| `apps/worker/src/main.ts` | Herramientas offline `download`, `n15-import`, `backtest`; no worker residente |
| `scripts/migrate-local.ts` | Lectura puntual SQLite antigua para exportar backup JSON privado |
| nginx / hosting | Archivos del dist y opcional `market.json`, nunca datos personales |

## Estado y persistencia

`BrowserWorkspace.open()` abre IndexedDB y carga el repositorio del navegador. Un fallo de IndexedDB se muestra con posibilidad de reintento; **no** se sustituye silenciosamente por memoria volátil. `service` permite lecturas sin IO; `mutate(work)` serializa el trabajo sincrónico, confirma persistencia durable antes de informar éxito y revierte memoria si hay cuota/abort.

Las mutaciones entre pestañas detectan revisión concurrente y rechazan/solicitan recarga, en lugar de perder actualizaciones. `reload()` vuelve a cargar estado persistido. No hay sincronización entre navegadores/dispositivos. El repositorio en memoria no es un fallback del navegador: permite ejecutar el mismo contrato portable en herramientas y pruebas Node.

La copia autoritativa `LocalBackup` guarda carteras, revisiones de configuración, libro y mercado con auditorías. No guarda usuarios/propietarios/password/sesiones ni derivados potencialmente obsoletos. La restauración valida el documento completo antes de sustituir el espacio local y reconstruye snapshots/resultados/señales con el motor común. CSV del libro no permite restaurar el espacio de trabajo.

La interfaz pública usa únicamente el libro global. `MarketStore` conserva `BrowserWorkspace` como frontera del mercado y sus auditorías, sin exponer pantallas ni gestión de carteras antiguas. Los datos personales antiguos permanecen almacenados, pero no se migran ni borran automáticamente. La copia global `stable-funds-global` incluye `holdingRecords` opcionales (saldo inicial, aportación independiente y valoración por instrumento), además de instrumentos, planes y ejecuciones; no incluye mercado. Las copias anteriores sin ese campo siguen siendo válidas. Las valoraciones no incrementan el coste; las ejecuciones cubiertas por un saldo inicial no se vuelven a sumar.

La configuración global actual es `V3_N15_DCA100`/`2.0`. Al abrir una instalación con `V3_N15_FROZEN_20261210`, la aplicación actualiza únicamente la configuración y añade su revisión/hash en la misma transacción IndexedDB. Conserva planes, operaciones enviadas/pendientes, saldos, libro y mercado; no invoca rebalanceo, liquidación de monetario ni reset del estado cuantitativo. La referencia `V3_N15_FROZEN_20261210` permanece validada y disponible para backtest histórico.

## Flujo y confianza

1. Una herramienta local descarga proveedores reales o el usuario obtiene un dataset con procedencia.
2. Al abrir la aplicación, después de cargar IndexedDB, se intenta GET `market.json` del mismo origen; Datos permite reintentar o importar JSON/CSV local. No depende de CORS de Yahoo/MSCI en el navegador.
3. La aplicación valida formato/procedencia/restricciones, conserva mercado anterior ante fallo y procesa localmente las carteras elegibles.
4. El usuario registra hechos MANUAL o examina simulación PAPER/guía. Toda mutación se persiste antes de éxito.
5. Exporta JSON para recuperación o traslado manual a otro dispositivo. Nunca sube carteras al hosting.

El feed es opcional, de solo lectura y puede ser público; no contiene dinero personal. Ausencia de feed avisa y conserva inputs previos: no arranca una demo ni fabrica señales. CORS limita acceso a fuentes externas; el diseño no promete descargas de terceros en frontend ni añade un proxy backend. La publicación opcional por CI utiliza runners efímeros y requiere activación/licencias explícitas; permanece desactivada pendiente de verificar derechos.

## Decisiones que se conservan

- **Motor único:** dominio puro sin Angular, red, reloj ni persistencia. Web y CLI no duplican decisiones financieras. Parámetros congelados no cambian por pasar a estático.
- **Unidades:** importes públicos en céntimos enteros seguros; pesos en bps de suma 10.000. Precios/unidades sin redondeo prematuro; reparto por mayores restos conserva céntimos.
- **Señal no es ejecución:** decisiones tras cierre t; ejecución no antes de t+1. Los planes MANUAL no confirman operaciones ni crean NAV personal. PAPER simula con convención declarada; N15 research puede usar cuatro sesiones adicionales y 10 pb sin imponerlos al PAPER operativo.
- **Datos antes que disponibilidad aparente:** fuente, captura, revisión y fecha acompañan datos. No inventar precios ni forward-fill para fabricar indicadores. World pre-2001 y destinos congelados N15 son investigación, no mercado diario.
- **Configuración prospectiva:** revisiones con sesión efectiva; no reescribir decisiones históricas con la configuración nueva.
- **Rendimiento diferido:** comparadores se calculan al entrar en Rendimiento, no en cada refresco de una tarjeta. No crear otro motor de gráficos.
- **Libro global versionado:** `packages/global` es dominio puro (V1 original 60/18/10/10/0/0/2 y V2 geográfico 60/13/5/10/5/5/2), con planes mensuales, libro de ejecuciones, valoraciones, revisión anual y proyecciones. `allocationVersion` identifica el objetivo de cada configuración y plan. Copias antiguas sin versión se interpretan como V1 y permanecen en V1 al abrirse o restaurarse; V2 requiere selección explícita. Los planes históricos conservan su versión e importes. V2 es la configuración inicial para carteras nuevas. El núcleo V3 recibe el objetivo vigente del motor V3, sin modificar sus reglas.
- **Compromisos antes que recálculo:** una nueva sesión o señal sustituye sólo operaciones `PENDING`; `SUBMITTED`, `PARTIALLY_EXECUTED` y `SETTLED` se conservan. Una ejecución no admite fecha anterior a `notBefore` ni futura, y las correcciones añaden registros en lugar de reescribir el historial.
- **Rebalanceo separado de aportes:** `RebalancingService.reviewV3` agrega valoraciones por activo y reutiliza `buildTransferPlan`. Solo propone ajustes con mercado actual, las cuatro posiciones V3 conocidas y sin traspasos pendientes. El umbral es 2 % del patrimonio o 100 EUR, el mayor; consultarlo no muta estado ni genera órdenes.
- **Sin estimaciones:** sin valoración completa no hay patrimonio, pesos ni métricas; sin instrumento o datos actuales no hay orden ejecutable. `MonthlyPlanService.desired()` no genera ninguna operación V3 con evaluación ausente, retrasada o errónea: nunca sustituye el objetivo por CASH al 100 %. La recuperación usa el mismo `evaluation.target` que presenta Señales.

## Privacidad y límite de seguridad

Sin login no significa almacenamiento cifrado: cualquier persona con acceso al perfil del navegador puede ver los datos. Borrado del sitio, origen nuevo, modo privado/cuota o pérdida del equipo pueden hacerlos irrecuperables sin JSON. El hosting no los mantiene ni recupera. Los archivos exportados son privados y sin cifrado incorporado; no son assets.

El código del mismo origen tiene acceso a IndexedDB: el administrador del hosting o una actualización comprometida podría leer datos cuando se abra la web. Usar origen dedicado, HTTPS y protección del despliegue. nginx implementa una CSP concreta (scripts propios, conexiones mismo origen, estilos inline permitidos, sin frames/objetos/formularios); [headers y límites](OPERATIONS.md#política-de-seguridad-implementada). Otros hosts deben configurarla: no atribuirles headers que no envían.

## Evolución y precedente histórico

Las dos especificaciones normativas financieras permanecen intactas. Sus referencias técnicas anteriores a backend no describen el runtime vigente. Informes del 09–10/12/2026 se conservan como evidencia histórica, no certificación del corte estático. Las limitaciones financieras documentadas, incluida la auditoría circular de N15 con destinos congelados, no se corrigen ni se ocultan por cambiar persistencia.

Para evolucionar: modificar contrato compartido y motor existente, versionar formatos persistidos, migrar llamantes y añadir regresiones en su capa. No reintroducir una API/DB/usuarios para resolver un flujo que funciona con archivos y almacenamiento local.
