# Contratos financieros implementados

Reglas financieras revisadas el 10/12/2026, conservadas en el corte estático sin nuevos parámetros. Este documento describe la implementación pública propia y no acredita una ejecución de pruebas. Los documentos normativos originales aportados para el desarrollo se conservan solo localmente, fuera de la publicación y de la licencia MIT del código; no son descargas públicas. La variante N15 se describe en [N15](NASDAQ15.md). Los tipos ejecutables viven en [contracts](../packages/contracts/src/index.ts); no copiarlos a UI ni CLI. Persistencia vigente: [contrato local](APPLICATION_CONTRACTS.md).

## Mapa para desarrollar

| Responsabilidad | Fuente de verdad |
|---|---|
| Tipos monetarios, estado, snapshots, DTO y opciones de backtest | [`packages/contracts/src/index.ts`](../packages/contracts/src/index.ts) |
| Identidades, parámetros congelados y canonicalización | [`config.ts`](../packages/domain/src/config.ts): `createStrategyConfig`, `validateConfig` |
| Transición pura diaria y objetivo | [`engine.ts`](../packages/domain/src/engine.ts): `initialState`, `decide` |
| Repartos y planes estimados | [`money.ts`](../packages/domain/src/money.ts) |
| SMA, momentum, covarianza | [`indicators.ts`](../packages/domain/src/indicators.ts), [`snapshots.ts`](../packages/infrastructure/src/market/snapshots.ts) |
| Métricas sobre NAV y flujos | [`metrics.ts`](../packages/domain/src/metrics.ts): `calculateMetrics` |
| Hechos → instrucciones, sin registrar operaciones | [`guidance.ts`](../packages/domain/src/guidance.ts), [operativa guiada](GUIDED_OPERATIONS.md) |
| Contabilidad, latencia, configuración temporal y frames | [`simulation.ts`](../packages/backtest/src/simulation.ts): `replay`, `ReplayOptions`, `SimulationReplayResult` |
| Exportación y auditorías de referencias | [`exports.ts`](../packages/backtest/src/exports.ts), [`nasdaq15.ts`](../packages/backtest/src/nasdaq15.ts) |

Las exportaciones públicas se consultan en los `index.ts` de [domain](../packages/domain/src/index.ts) y [backtest](../packages/backtest/src/index.ts). `replay` recibe `ReplayOptions` y devuelve `SimulationReplayResult`, extensiones de los tipos compartidos; no reducir su contrato a `BacktestResult`. Integración de aplicación/navegador: [APPLICATION_CONTRACTS.md](APPLICATION_CONTRACTS.md). Runtime y comandos generales: [DEVELOPMENT.md](DEVELOPMENT.md).

## Identidades y versiones

| Configuración | `strategyId` / versión | Diferencia implementada |
|---|---|---|
| V3 automático, referencia | `V3_BALANCED_DCA_SIMPLE_75` / `3.0` | Momentum mensual WORLD/SP500; capital 5.000 EUR y aporte 150 EUR por defecto |
| V3 núcleo fijo | `V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE` / `3.1` | `corePolicy=WORLD|SP500`; conserva filtros, escalones, bloqueo y volatilidad |
| N15 histórico | `V3_N15_FROZEN_20261210` / `1.0` | DCA75, núcleo AUTO obligatorio, `nasdaqFloorBps=1500`; aporte 400 EUR por defecto |
| N15 actual | `V3_N15_DCA100` / `2.0` | Mismo motor cuantitativo; aportación completa según objetivo, sin reserva adicional |

La versión histórica conserva `contributionPolicyVersion=1.0` y `contributionRiskCapBps=7500`; DCA100 usa `contributionPolicyVersion=2.0` y `contributionRiskCapBps=10000`. Se permiten capital y aporte no negativos en céntimos seguros; los restantes parámetros financieros están congelados por `validateConfig`. AUTO explícito y ausencia de `corePolicy` se canonicalizan igual para mantener el hash de referencia. El hash es SHA-256 de la configuración validada y ordenada, **no** de precios, calendario, código ni modelo de ejecución. Registrar también revisiones de fuente, ventana, warmup, ejecución y calendario.

`StrategyEngine` (selección de motor) y `BacktestStrategy` (política/comparador) no son intercambiables. `replay` no valida todas sus combinaciones: una etiqueta `V3_SIMPLE_75` con configuración N15 sigue calculando objetivos N15. Los consumidores deben construir comparaciones coherentes; véase [límites de investigación N15](NASDAQ15.md#límites-de-auditoría-y-evolución).

## Invariantes monetarios y planes

- `MoneyCents` es un alias de `number`, no un tipo nominal: las validaciones de ejecución son necesarias. Importes y posiciones: enteros seguros no negativos; pesos: enteros entre 0 y 10.000 bps y suma exacta 10.000.
- Orden estable de activos: `WORLD, SP500, NASDAQ, CASH`. `allocateCents` usa mayores restos con aritmética intermedia `BigInt`; empates por ese orden. Conserva cada céntimo, incluso cerca de `MAX_SAFE_INTEGER`.
- **Distinto orden para covarianza:** `WORLD, NASDAQ, SP500`. No usar el orden de `ASSETS` como orden de columnas.
- `calculateContribution`: recibe el límite de la configuración. DCA75 escala cada peso de riesgo nuevo con `min(1,0.75/q)`; DCA100 usa directamente los pesos objetivo y no añade CASH. Las defensas siempre prevalecen. Ninguna mantiene una reserva permanente sobre todo el patrimonio.
- El límite 75 % es previo al redondeo: para importes diminutos puede excederse en céntimos (1 céntimo, objetivo 100 % WORLD → 1 céntimo WORLD). No prometer un cap monetario estricto después de mayores restos.
- `calculateSmartContribution` recibe posiciones **después** de incorporar el aporte a CASH; solo compra déficits, respeta el efectivo objetivo y usa el aporte como techo de gasto. No vende, no aplica cap75 y es comparador, no la política principal.
- `buildTransferPlan` recibe posición proyectada ya resuelta, reparte patrimonio y empareja excedentes/déficits en orden estable. Conserva principal antes de costes, devuelve `ESTIMATED` y no conoce tránsito, broker ni cancelabilidad. `BLOCKED_PENDING`/`DATA_UNAVAILABLE` los decide la orquestación, no esta función.
- Tránsito cuenta una sola vez en patrimonio; no es a la vez posición vendida y saldo disponible. Un plan con pendientes desconocidos debe bloquearse antes de entrar al dominio.

## Motor diario: orden y fronteras

1. Validar configuración, estado, snapshot, fecha y procedencia. `decide` no consulta red, reloj ni persistencia. El calendario y la completitud real son responsabilidad del adaptador.
2. Actualizar ATH de cierre NDX USD; caída inclusiva del 15/20/25 % activa etapas 1/2/3 (Nasdaq base 50/75/100 %). La etapa no disminuye con recuperación parcial y se reinicia al igualar o superar ATH.
3. Activar bloqueo con caída >=35 % **y** NDX < SMA200 USD. Liberar solo en cierre mensual completo con NDX >= SMA200. ATH y etapa siguen actualizándose durante el bloqueo.
4. En fin de mes completo: momentum simple EUR `P[t]/P[t-126]-1` (127 precios), cambio de núcleo solo fuera de la banda cerrada ±0,02; filtro de cada núcleo por cierre **estrictamente mayor** que SMA200; congelar covarianza mensual.
5. Núcleo fijo reemplaza la selección AUTO en cada sesión evaluada, no solo fin de mes; no altera el filtro mensual del núcleo elegido. Si está bloqueado, su peso pasa a monetario, no al otro núcleo ni a Nasdaq.
6. Calcular sigma sobre pesos de riesgo filtrados y covarianza congelada: 63 retornos simples comunes, muestral `n-1` (62), anualizada ×252, matriz 3×3 finita, simétrica y semidefinida positiva. Si sigma >0,20, multiplicar riesgo por 0,75; igualdad no reduce. No es volatilidad objetivo ni límite de pérdidas. `estimatedVolatility` es **previa** al escalado; en N15 también previa al traslado del suelo.
7. El bloqueo impone 100 % CASH. Sin bloqueo, N15 aplica su traslado de núcleo disponible a Nasdaq después del escalado. Comparar pesos con último objetivo: no hay señal por deriva de precios solamente.

`initialState` parte de ATH=0, WORLD seleccionado, filtros abiertos y sin covarianza. STRICT requiere covarianza inicializada desde un cierre mensual. Una sesión repetida devuelve el estado/objetivo previo sin recalcular la decisión, aunque cambie la fuente o configuración; una revisión exige reconstrucción/replay, no reutilizar la misma sesión. No es una caché indexada por configuración.

### Warmup y disponibilidad

`buildSnapshots` valida filas comunes sin forward-fill. STRICT exige 252 sesiones previas más el cierre evaluado; no basta con reunir únicamente 200 precios o 63 retornos. En `RESEARCH_PERMISSIVE`, SMA no disponible puede ser `NaN`, momentum temprano es 0 y covarianza nula implica sigma 0: conserva filtros abiertos hasta que existan observaciones. Es una convención de réplica, no una señal de producción completa. `worldTrendEur`, si existe, se usa para la tendencia World; momentum/covarianza/rentabilidad usan `worldEur`.

## Replay, destino calculado y ejecución

`replay` conserva el camino de señales anterior a `start` y reinicia únicamente capital/flujos. Con STRICT reconstruye las sesiones omitidas mediante snapshots permisivos anteriores, sin abrir posiciones allí. `initialState` debe preceder la ventana; no reconstruye un ATH previo desconocido si no se proporciona.

Orden por sesión: valorar unidades al precio actual → registrar aporte una vez en CASH → madurar tránsitos → ejecutar señal anterior o compra vencida → calcular decisión del cierre → programar nuevo cambio → invertir aporte si no está absorbido por operaciones pendientes → cerrar NAV. Las señales nuevas venden en t+1; con tránsito `g` compran en t+1+g. Modelos admitidos: ideal `g=0,fee=0`; `g=2|4|7,fee=10 bps` por lado sobre principal negociado. No se admiten comisiones arbitrarias. Compras descuentan coste de su presupuesto; efectivo en tránsito no se remunera.

La apertura coloca capital al objetivo anterior reconstruido (WORLD si no lo hay); N15 calcula el objetivo del primer cierre antes de abrir. No confundir esta convención de investigación con una orden personal ejecutable al mismo cierre. La apertura de riesgo no cobra comisión; una compra monetaria N15 inicial sí pasa por `buyMoney` y puede cobrarla.

En V3 una nueva señal reemplaza una compra pendiente, pero conserva el principal vendido y el vencimiento de sus liquidaciones. N15 congela el destino mientras existe señal/compra/tránsito activo; al terminar reevalúa el objetivo vigente, no reproduce una cola de todas las señales intermedias. Puede mantener exposición incompatible con un bloqueo recién calculado durante el tránsito.

- `frame.computedTarget`: objetivo antes de congelación operativa; **si se usan `frozenTargets`, actualmente ya está sustituido por la referencia**, no es salida independiente del motor.
- `frame.decision.target` y `simulationState.target`: destino efectivo aceptado por el simulador, no composición ya ejecutada.
- `frame.decision.state.lastTarget`/`finalState.lastTarget`: último objetivo del motor; puede diferir del destino congelado. Posición real simulada: `nav.positions`; pendiente: `transitCents`, `pendingSignal`, `pendingPurchases`, `settlements`.

Los aportes normales empiezan en la primera sesión disponible de un mes posterior al de apertura. Si cualquier fila incorpora `monthlyFlowCents`, toda la historia usa esos marcadores (ausencia=0) en vez del importe mensual configurado. No anunciar un aporte CLI configurable como efectivo sobre una serie con flujos congelados. En estrés, aporte V3 compra tras `g` sesiones desde el aporte; N15 tras una sesión (no cuatro adicionales). Si coincide con señal, se integra en patrimonio para el rebalanceo completo, sin aplicar dos veces DCA.

### Modelos monetarios

V3 usa CASH no remunerado, sin unidades de fondo monetario. N15 con `cashIndexEur` compra unidades monetarias separadas de efectivo sin invertir, con costes por operación; sin índice usa el modelo CASH al 0 %. `cashIndexEur` no remunera V3 solo por estar en las filas. El contrato de filas permite índice opcional por sesión; no garantiza continuidad de una serie remunerada ni conversión de unidades al cambiar de motor. Esas transiciones necesitan regresiones antes de evolucionar el modelo.

## Métricas y significado de `null`

`calculateMetrics(navSeries, externalCashFlows?)` ordena fechas, rechaza duplicados y usa el NAV suministrado a precisión completa; **no** reconstruye retornos desde patrimonio redondeado ni comprueba reconciliación de posiciones/tránsito. El llamador mantiene esa contabilidad. Baseline inicial ya financiado: no volver a sumar su flujo.

| Métrica | Convención implementada |
|---|---|
| Aportado/beneficio | Patrimonio inicial + flujos netos posteriores; beneficio = patrimonio final − aportado; traspasos internos no son flujos |
| TWR | NAV final / NAV inicial −1; replay encadena `(E[t]−F[t])/E[t−1]`, flujo al cierre |
| TWR anualizado | Solo con intervalo >=365,25 días; base 365,25 |
| XIRR | **`null` con intervalo <365,25 días**; después, flujos fechados actual/365, valor inicial negativo y terminal positivo; agrupa misma fecha; `null` sin raíz única fiable, incluidas raíces ambiguas/tangencias numéricas |
| Volatilidad | Desviación muestral de retornos NAV ×√252; al menos dos retornos |
| Sharpe / Sortino | rf=0; media diaria ×252 / volatilidad o desviación downside (denominador todos los retornos); `null` si divisor cero o información insuficiente |
| Max DD y fechas | Sobre NAV, no patrimonio inflado por aportes; pico, valle y primera recuperación del peor episodio |
| Calmar | TWR anualizado / valor absoluto del max DD; `null` sin anualización o sin caída |
| Anuales | Retorno del año desde la observación previa disponible, volatilidad y DD del tramo; los años parciales no se convierten en años completos |

No presentar `null` como 0 %. Las métricas asumen observaciones diarias comparables para anualizar riesgo a 252; no detectan por sí solas huecos del calendario.

## Persistencia, cachés y reproducibilidad

No hay caché de resultados en el dominio ni en `replay`: se recalcula la historia y se guardan frames. `PortfolioService.process` comparte simulador para PAPER, reconstruye historial con calendario/configuraciones fechadas y confirma solo sesiones nuevas; `replay` explícito permite sustituir resultados. MANUAL evalúa el mismo `decide`, pero no simula compras ni crea un NAV personal. Véanse [arquitectura](ARCHITECTURE.md) y [operaciones](OPERATIONS.md).

Los snapshots/resultados persistidos son derivados de filas, versiones y configuración, no datos de mercado alternativos. Una revisión histórica puede exigir `REPLAY_REQUIRED`. El `Map` HTTP opcional cachea documentos por URL sin TTL en [`http.ts`](../packages/infrastructure/src/market/http.ts); no certifica actualidad. La caché de festivos es por año; los JSON de descargas son evidencia archivada, no un fallback automático de producción.

## Pruebas y evolución segura

Consultar las suites de [domain](../packages/domain/src) y [backtest](../packages/backtest/src), no un recuento fijo de pruebas. Cubren fronteras, redondeo, reinicio determinista, t+1, tránsito, costes, déficits inteligentes, ventanas y cambios prospectivos. [Verificación](VERIFICATION.md) describe sus alcances; una suite verde no cubre automáticamente todos los contratos descritos. Los informes locales históricos no se distribuyen.

Límites detectados por lectura: aserción XIRR antigua incompatible con la ventana mínima (`metrics.test.ts`); auditoría N15 circular con `frozenTargets`; combinaciones estrategia/configuración no aisladas en comparadores; cambios de motor con unidades monetarias pendientes sin política de conversión. [N15](NASDAQ15.md#límites-de-auditoría-y-evolución) detalla estos límites. Antes de extender parámetros, versionar identidad y preservar regresiones del motor anterior; no ajustar umbrales a resultados publicados.
