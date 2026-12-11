# Operativa guiada: hechos, objetivos e instrucciones

Reglas financieras revisadas el 10/12/2026 y conservadas en el corte estático; no es evidencia de pruebas ejecutadas. Descripción pública propia del comportamiento implementado: [CONTRACTS.md](CONTRACTS.md); variante N15: [NASDAQ15.md](NASDAQ15.md). Los originales normativos de procedencia no verificada se conservan exclusivamente en la copia local. El servicio y motor se ejecutan localmente en el navegador; persistencia, DTOs y backup: [APPLICATION_CONTRACTS.md](APPLICATION_CONTRACTS.md).

## Fuentes de verdad

- [`GuidanceDto`](../packages/contracts/src/index.ts) define la respuesta; `GuidanceFacts` y `buildGuidance` en [`domain/guidance.ts`](../packages/domain/src/guidance.ts) transforman hechos aportados en instrucciones. No consultan un broker, no registran ingresos/compras y no modifican el motor.
- [`PortfolioService.guidance` y `globalStrategy`](../packages/application/src/index.ts) reúnen estado, calendario, datos y libro. La guía MANUAL puede reconstruir el objetivo global aunque aún no exista inversión personal; eso no crea rentabilidad ni patrimonio anteriores a la apertura.
- [`guidance.test.ts`](../packages/domain/src/guidance.test.ts) contiene escenarios sintéticos de prioridades, capital inicial, pendientes y defensas. La revisión documental no ejecuta la suite.

## Prioridad de las instrucciones

| Orden | Condición | `kind` y efecto |
|---|---|---|
| 1 | Sin datos disponibles, objetivo, cierre o fecha mínima | `DATA_UNAVAILABLE`: sin importes ejecutables ni transferencias; sí muestra capital planificado |
| 2 | Movimiento solicitado pendiente | `PENDING`: no repetir ni presuponer cancelación |
| 3 | Inversión inicial no confirmada | `INITIAL_INVESTMENT`: repartir todo el capital registrado disponible o el planificado; sin cap75 sobre capital inicial |
| 4 | Señal sin atender | `REBALANCE`: valorar todo el patrimonio y generar un plan estimado |
| 5 | Hay próxima sesión y aporte configurado no nulo | `DCA`: reparto de dinero nuevo según objetivo y cap75 |
| 6 | Sin operación aplicable | `WAIT`: la deriva sola no genera rebalanceo |

Hay excepciones dentro de la inversión inicial: capital cero produce `WAIT`; un ingreso registrado con valoración no vigente produce `DATA_UNAVAILABLE`. Para rebalancear, posiciones y fecha de valoración deben estar disponibles y ser coherentes con el cierre; no se rellenan saldos desconocidos.

`dataAvailable`, `valuationCurrent`, `signalHandled` y `pending` son hechos de orquestación, no deducciones del dominio. `buildGuidance` no valida por sí mismo el calendario real ni el cumplimiento de todas las reglas de persistencia.

## Registro de pasos realizados

`buildGuidance` sigue siendo una función de sólo lectura. La confirmación explícita se delega a `PortfolioService.confirmGuidedSteps`: vuelve a leer la guía vigente y registra los hechos que el usuario declara haber completado. No calcula un segundo plan en Angular ni cambia el motor.

Para inversión inicial sin ingreso previo y DCA registra aportes directos a cada activo con asignación positiva. Sólo crea una aportación a CASH por el remanente que realmente permanece en monetario; no genera una entrada total seguida de traspasos artificiales. Si la inversión inicial ya tenía un ingreso a CASH, o se trata de un rebalanceo, crea cada solicitud y su confirmación vinculada para movilizar ese saldo previo. En un rebalance puede añadir valoraciones de activos no tocados necesarias para conservar una fecha de saldo coherente; no inventa posiciones ausentes.

La fecha debe estar entre `executionNotBefore` y el día actual. `PENDING`, `WAIT`, `DATA_UNAVAILABLE` y PAPER no ofrecen esta confirmación. Toda la secuencia comparte transacción y claves idempotentes: un saldo insuficiente, fecha inválida o cualquier otro error revierte el lote completo. El libro manual sigue siendo necesario para confirmaciones parciales, importes reales distintos de la estimación y valoraciones externas.

Después puede corregirse la fecha efectiva o el importe de cada hecho desde Movimientos. Esta edición no vuelve a imponer `executionNotBefore`: describe lo que finalmente ocurrió, no una nueva propuesta del motor. Mantiene ids, claves, tipos, activos y vínculos; revalida toda la secuencia temporal y los saldos antes de persistir. Una solicitud no puede quedar posterior a su confirmación ni un traspaso puede dejar el origen negativo.

## Día cero y modos

`dayZero` separa `plannedSession/plannedCapitalCents` de `recordedSession/recordedCapitalCents`, y de `initialInvestmentConfirmed/investmentSession/investedAmountCents`. No volver a publicar una firma reducida que omita estos últimos campos.

- **MANUAL:** alta y capital configurado no ingresan dinero. Un aporte confirmado a CASH no demuestra inversión en fondos. La aplicación reconoce una aportación directa a un activo no CASH, una transferencia confirmada hacia ese activo o una valoración no CASH positiva como evidencia de inversión; no certifica que toda la cartera inicial esté comprada. El importe invertido excluye CASH.
- **PAPER:** compras y posiciones son simuladas; el primer snapshot con posiciones de riesgo identifica inversión virtual. No son operaciones personales. Una señal ya atendida virtualmente no debe aparecer como tarea real pendiente.
- No confundir “inversión no confirmada” con “no hay fondos”: con objetivo 100 % CASH no se inventa una compra de riesgo para marcar el día cero.
- Solicitudes y confirmaciones son hechos del libro. Los planes son estimaciones con proxies de índices; no equivalen a valores liquidativos de fondos, disponibilidad fiscal, liquidación ni órdenes reales.

## Importes y temporalidad

La inversión inicial usa `allocateCents(capital,target)`, sin el cap75 del aporte. Si el objetivo normal es 100 % SP500, 5.000 EUR iniciales son 5.000 EUR SP500; si N15 exige 85/15, son 4.250 EUR núcleo y 750 EUR Nasdaq. Un estado defensivo sustituye esos ejemplos.

DCA utiliza `calculateContribution`: máximo teórico 75 % de riesgo, proporcional al objetivo completo vigente después de defensas. No fuerza WORLD si está seleccionado SP500, no elimina Nasdaq de una etapa activa y no sortea bloqueo ni tendencia. Con riesgo objetivo inferior a 75 %, prevalece el objetivo. Mayores restos conserva céntimos; en importes mínimos el redondeo puede superar el porcentaje teórico.

Una señal de cambio afecta a **todo** el patrimonio, incluido monetario. `buildTransferPlan` no añade costes ni garantiza pesos reales exactos tras ejecución; los importes se recalculan con saldos confirmados. Un aporte coincidente con una señal no debe producir dos planes independientes.

`asOf` es el cierre conocido; `executionNotBefore` es la primera fecha permitida por calendario, no fecha confirmada de operación. Para la inversión inicial se toma además el máximo con `plannedSession`. En DCA se toma el máximo de próxima aportación y fecha mínima de ejecución; `dueSession` conserva la fecha programada aunque los datos obliguen a esperar. Las fechas derivadas las aporta la aplicación.

La simulación mensual ordinaria aporta en la primera sesión común de un mes posterior al de apertura; no ingresa automáticamente la mensualidad al abrir. Las series de investigación con `monthlyFlowCents` usan sus propios marcadores: véase [replay](CONTRACTS.md#replay-destino-calculado-y-ejecución).

## Núcleo fijo, N15 y cambios prospectivos

`corePolicy=AUTO|WORLD|SP500` identifica la política, no el activo que necesariamente recibe dinero hoy. Núcleo fijo evita rotación por momentum pero conserva tendencia mensual, escalones, volatilidad y bloqueo. N15 exige AUTO y solo traslada a Nasdaq desde núcleo disponible; no combina suelo N15 y núcleo fijo.

Alta admite `strategy`; configuración admite `monthlyContributionCents`, `corePolicy` y/o `strategy`. Los parámetros cuantitativos no son editables. La aplicación guarda revisiones con sesión efectiva siguiente a la última procesada (o a la sesión esperada si no hay snapshot); los cambios no convierten una señal histórica en otra estrategia. Cambiar motor con monetario remunerado ya comprado requiere especial cautela: el simulador no tiene una conversión explícita de unidades monetarias al volver a V3.

La guía describe objetivo calculado y hechos disponibles; no es el motor de liquidación congelada del backtest N15. **PAPER diario usa actualmente ejecución ideal, no cuatro sesiones y 10 bps**; solo la investigación N15 aplica ese estrés por defecto. No presentar esa diferencia como paridad operativa con la referencia congelada.

## Rendimiento no es guía de ejecución

- `scope=PORTFOLIO`: usa snapshots desde apertura; el NAV personal MANUAL no se fabrica a partir de señales ni del capital planificado. Sin NAV disponible, métricas e histórico no están disponibles.
- `scope=RESEARCH`: usa configuración/capital/aporte actuales sobre el histórico descargado, etiqueta backtest explícita y advierte que no representa inversión personal anterior al día cero. El rango mostrado se normaliza a NAV=1 en su primera observación; no reinvierte de nuevo allí.
- Aportes incrementan patrimonio, no rentabilidad. TWR, XIRR y drawdown tienen definiciones diferentes; XIRR y TWR anualizado son `null` antes de 365,25 días. Definiciones y modelos monetarios: [CONTRACTS.md](CONTRACTS.md#métricas-y-significado-de-null).
- Los comparadores deben compartir fechas y flujos comparables (excepto el control sin aportes) y declarar motor/ejecución. La investigación con configuración N15 reutiliza hoy esa configuración para otros rótulos V3; no interpretar esas curvas como controles V3 3.0 independientes sin corregir su construcción.

## Límites para futuras evoluciones

La guía no confirma ejecución, no vigila cuentas, no envía dinero, no garantiza drawdown y no debe usarse como sustituto del registro de hechos. Antes de evolucionar libro/operativa: preservar las prioridades, distinguir confirmación parcial de inversión completa, probar fecha mínima vs vencimiento, coincidencia aporte/señal, objetivo 100 % monetario y cambios de motor con operaciones pendientes. Riesgos de auditoría y regresiones: [N15](NASDAQ15.md#límites-de-auditoría-y-evolución) y [contratos financieros](CONTRACTS.md#pruebas-y-evolución-segura).
