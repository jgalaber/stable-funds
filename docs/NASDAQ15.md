# V3 + Nasdaq 15 % — implementación y referencia congelada

Reglas financieras comunes conservadas. `V3_N15_FROZEN_20261210` (`1.0`, DCA75) sigue disponible como referencia histórica; la estrategia actual es `V3_N15_DCA100` (`2.0`, DCA100). Solo cambia el reparto del dinero nuevo: 100 % según el objetivo, sin reserva monetaria adicional. Reglas comunes, redondeo, métricas y replay: [CONTRACTS.md](CONTRACTS.md). Persistencia actual en navegador; no se necesita API, cuenta ni SQLite.

## Identidad y cálculo del objetivo

N15 es una configuración adicional, no una reescritura de V3 3.0 ni una política de núcleo fijo. `NASDAQ15_CONFIG` conserva `V3_N15_FROZEN_20261210`, versión `1.0`, DCA75. `NASDAQ15_DCA100_CONFIG` define `V3_N15_DCA100`, versión `2.0`, política de aportación `2.0` y límite `10000` bps. `createStrategyConfig('V3_N15')` crea la configuración actual; `replayNasdaq15Research` conserva explícitamente la configuración congelada. Ambas permiten capital/aporte configurables y exigen núcleo AUTO.

El motor único [`decide`](../packages/domain/src/engine.ts) conserva escalones NDX, momentum, filtros, bloqueo y covarianza de V3. Después de filtros y escalado, traslada desde el núcleo disponible:

`extra = min(peso_núcleo_disponible, max(0, 1500 − peso_Nasdaq_bps))`.

No aumenta riesgo total ni suma quince puntos a una etapa ya superior; no crea Nasdaq desde un núcleo bloqueado; el bloqueo estructural prevalece. Ejemplos, no señales reales: mercado normal 85 % núcleo / 15 % Nasdaq; volatilidad alta 60/15/25. Sigma se estima **antes** del escalado y de este traslado: no es volatilidad ex ante recalculada de los pesos finales N15 ni techo garantizado de riesgo.

## Ejecución: no confundir modos

| Uso actual | Modelo |
|---|---|
| `replayNasdaq15Research` | Cuatro sesiones adicionales y 10 bps por lado; objetivos del paquete inyectados para réplica |
| CLI `backtest --strategy V3_N15` | Tránsito 4 por defecto; permite 0/2/4/7; con dataset N15 usa objetivos/flujos congelados |
| `performance(scope=RESEARCH)` de cartera N15 | Tránsito 4 y 10 bps; calcula objetivos con `decide`, sin `frozenTargets` |
| PAPER local y comparadores PORTFOLIO | **Ejecución ideal, sin costes ni tránsito adicional**, también en carteras N15 |
| Guía MANUAL | Instrucciones estimadas, no simulación de liquidación ni ejecución real |

La referencia congelada exige señal al cierre, venta en t+1 y compra cuatro sesiones adicionales después. El simulador soporta ese modelo; no se aplica automáticamente a toda cartera N15 por tener ese identificador. Esta diferencia de PAPER respecto de la referencia debe permanecer visible al comparar resultados.

Durante señal pendiente, compra o liquidación, N15 mantiene su destino aceptado. Sigue calculando el objetivo diario pero no reemplaza el traspaso activo; cuando termina, atiende el objetivo entonces vigente (no una cola de señales pasadas). Puede comprar hacia un destino anterior mientras el motor ya marca bloqueo.

`computedTarget` distingue el objetivo previo a la congelación de `decision.target`/`simulationState.target` (destino aceptado); las posiciones ejecutadas están en `nav.positions`. `state.lastTarget` conserva objetivo del motor, no necesariamente el destino efectivo. **Con `frozenTargets`, `computedTarget` ya contiene el objetivo inyectado; no usarlo como prueba independiente del motor.**

## Aportes y monetario

- **DCA100 actual:** todo el dinero nuevo se reparte según el objetivo vigente. En 400 EUR y objetivo 85/15: 340 EUR núcleo, 60 Nasdaq y 0 monetario. Si el objetivo incluye 25 % monetario por defensas, ese 25 % se mantiene; el bloqueo estructural dirige el 100 % al monetario. No hay reserva adicional.
- **DCA75 histórico:** en 400 EUR y objetivo 85/15, presupuesto previo a costes: 255 EUR núcleo, 45 Nasdaq, 100 monetario. Solo se conserva para comparación y reproducción.
- Un cambio de señal usa todo el patrimonio, incluido monetario. Actualizar la configuración no ejecuta un rebalanceo, no liquida monetario acumulado y no modifica planes u operaciones pendientes.
- Con tránsito, el aporte ordinario N15 compra una sesión después del aporte, no cuatro sesiones adicionales; esa latencia adicional corresponde a rebalanceos. Si existe operación activa, el flujo permanece disponible para esa operativa.
- El paquete usa `cashIndexEur` (Groupama Trésorerie IC) mediante unidades monetarias separadas de efectivo no invertido. CASH agregado puede contener ambos; el tránsito no cobra esa remuneración. Comprar/vender el proxy monetario paga los costes configurados.
- Sin `cashIndexEur`, se conserva el modelo monetario al 0 %; no se inventa remuneración. La serie remunerada debe ser coherente durante toda la tenencia: la opcionalidad por fila no es una política de cambio de instrumento.
- La apertura de riesgo se asigna sin comisión; si incluye monetario, `buyMoney` puede cobrar coste inicial. No describir toda apertura N15 como universalmente libre de costes.
- El CSV original fija `monthlyFlowCents=40000` en sus marcadores. Si existe algún marcador, replay utiliza esos flujos en toda la historia, no el importe `--monthly`. El aporte es configurable para series ordinarias; modificar esa opción sobre el paquete no recalibra los flujos congelados.

## Reproducción DCA100 — 12/12/2026

Con `data/n15-research.json`, 6.955 sesiones (10/03/1999–30/10/2026), 5.000 EUR iniciales, 400 EUR mensuales, cuatro sesiones adicionales y 10 pb:

| Métrica | DCA75 reproducido | DCA100 reproducido | Referencia DCA100 aportada |
|---|---:|---:|---:|
| CAGR | 11,2856 % | 11,4050 % | 11,49 % |
| Drawdown diario máximo | −28,4047 % | −28,5785 % | −28,51 % |
| Sharpe | 0,8102 | 0,8120 | 0,817 |
| Calmar | 0,3973 | 0,3991 | 0,403 |
| Patrimonio final | 1.250.607,96 EUR | 1.261.623,72 EUR | 1.268.817 EUR |

Las señales emitidas son idénticas entre ambas ejecuciones. La diferencia con la referencia aportada no se ha corregido cambiando parámetros: las cifras originales ya documentadas de DCA75 también difieren de su tabla comparativa. Para considerar validada exactamente la referencia externa se necesita su modelo detallado de costes/ejecución y sus series; este resultado certifica únicamente el motor y el paquete local reproducidos aquí.

```bash
pnpm worker backtest --file data/n15-research.json --strategy V3_N15 \
  --output reports/dca100 --monthly 400 --transit 4
pnpm worker backtest --file data/n15-research.json --strategy V3_N15_FROZEN_20261210 \
  --output reports/dca75-reference --monthly 400 --transit 4
```

## Fuentes e importación de investigación

El paquete original, sus series, código C++ e informes no se distribuyen con este repositorio y no reciben la licencia MIT del proyecto. Se requiere una copia local obtenida con permiso del titular para ejecutar estas reproducciones; los hashes identifican archivos esperados, no acreditan derechos de uso o redistribución. No hay enlace público de descarga ni fallback sintético a esos datos.

Hashes esperados en [`infrastructure/market/nasdaq15.ts`](../packages/infrastructure/src/market/nasdaq15.ts):

- ZIP: `11bb21bb47b1d465fb931ca06d81e5378986d58a75399bc91fba610c49005539`.
- `input.csv`: `6e7ef1e6a65d9581db4ae416ca75eb25d71263a067bc8af4b3f40e2e1a184cad`.

El importador acepta ZIP, CSV o JSON exportado. Para CSV comprueba hash del contenido, columnas y filas; el calendario de fin de mes se recalcula, no se toma del objetivo. Para JSON valida metadatos declarados, sesiones y pesos, **pero no reconstruye el hash del CSV desde las filas serializadas**: mantener el JSON como derivado auditable del paquete, no afirmar autenticidad criptográfica de cualquier contenido que declare esos hashes.

`frozenTargets` es una opción de réplica research, nunca entrada válida para decisiones diarias. El replay solo comprueba configuración N15 y pesos; el sistema de tipos y la función genérica no constituyen una barrera de modo producción. Ni PAPER local ni guía la proporcionan. El JSON N15 no es fuente diaria ni fallback de mercado, y el importador operativo del navegador lo rechaza.

Comandos de reproducción offline, sin SQLite ni `.env`. El ejemplo ZIP requiere `unzip` local; la imagen desplegada solo sirve la web y no ejecuta herramientas. El CLI verifica el hash completo del ZIP y el hash congelado del CSV; para JSON derivado se mantiene el límite de autenticidad descrito arriba.

```bash
pnpm worker n15-import \
  --file /ruta/al/V3_Nasdaq15_Auditoria_Robustez.zip --output data/n15-research.json

pnpm worker backtest \
  --file data/n15-research.json --strategy V3_N15 \
  --output reports/n15-verified --monthly 400 --transit 4

pnpm worker backtest \
  --file data/n15-research.json --strategy V3_N15 \
  --output reports/n15-2001-verified --monthly 400 --transit 4 --start 2001-01-02
```

Estos comandos reproducen la ruta actual, incluidas las limitaciones de comparadores y auditoría descritas a continuación. No equivalen a nueva validación independiente. Entorno y checklist: [DEVELOPMENT.md](DEVELOPMENT.md).

## Evidencia histórica local no distribuida

Las capturas, series, informes y comparaciones con motores de terceros permanecen en la copia local y están excluidos de la publicación. No se reproducen aquí tablas de datos ni resultados del código C++ de procedencia no verificada. La documentación pública describe únicamente la implementación propia, sus convenciones y límites; la ausencia de esos archivos no impide compilar o usar la web con datos autorizados.

Para un contraste independiente del motor se debe ejecutar `decide` sin `frozenTargets`, compararlo con una referencia obtenida con permiso y registrar cobertura efectiva y diferencias. Un control negativo que altere la referencia esperada debe detectar divergencias. Los informes locales fechados y la auditoría integrada de réplica no sustituyen esa comprobación ni certifican rendimientos futuros.

## Límites de auditoría y evolución

Los siguientes hallazgos conservan la revisión financiera del 10/12/2026. El corte estático no corrige estos límites ni convierte una réplica congelada en contraste independiente; las referencias de línea corresponden a aquel código.

1. **Alta — auditoría circular:** `simulation.ts:306–308,363` sustituye `domainDecision.target` por `frozenTargets` antes de guardar `computedTarget`. `replayNasdaq15Research` siempre aporta esa referencia; `auditNasdaq15Parity` compara después el campo sustituido con la misma referencia (`nasdaq15.ts:11–27`). Por lectura, un motor divergente puede producir cero discrepancias. Además, `comparableSessions` cuenta objetivos esperados, no intersección efectivamente comparada: un resultado sin frames puede devolver ese total y cero diferencias. Evolución: separar réplica y cálculo independiente, contar cobertura y añadir un objetivo discrepante deliberado.
2. **Alta — controles contaminados:** `compareStrategies` conserva configuración N15 y `frozenTargets` para las etiquetas no N15 cuando parte de opciones N15 (`simulation.ts:397–404`); CLI llama esa función con el paquete. Los rótulos V3 simple/inteligente/sin flujos no garantizan motor V3 3.0 independiente. Construir configuración y objetivos de cada comparador de forma explícita, incluidos cambios prospectivos; aplicar referencias congeladas solo al escenario de réplica N15. **Corrección posterior (11/12/2026):** la apertura calculada N15 ya no sustituye el objetivo de `WORLD_BH`, `SP500_BH`, `NASDAQ_BH` ni `CONTROL_50_50`; hay regresiones de apertura 100 % por benchmark y 50/50. La contaminación de configuración señalada en las demás etiquetas V3 sigue siendo un límite separado.
3. **Media — regresión opcional no acredita independencia:** `nasdaq15-execution.test.ts` retorna normalmente si falta `data/n15-research.json`; puede figurar aprobada sin leer histórico. Si existe, su “paridad exacta” usa la ruta circular anterior; las tolerancias de CAGR/DD no prueban paridad del motor de señales.
4. **Media — conversión monetaria pendiente de contrato:** al pasar N15→V3, `moneyUnits` se sigue valorando pero `sellMoney`/`buyMoney` solo actúan con configuración N15. Si el proxy fue comprado, un objetivo V3 posterior no puede liberar ese principal mediante `sellMoney`. Requerir caso de cambio de motor con CASH remunerado antes de prometer cutover financiero completo.

No hay apalancamiento ni cortos, broker ni órdenes reales. El backtest no prueba alpha persistente ni cumple una garantía de drawdown del 15 %. La referencia menciona sensibilidad a estancamiento tecnológico, rebotes en V y latencias; los instrumentos citados requieren verificar ISIN/clase, disponibilidad, fiscalidad, tracking y liquidación antes de cualquier uso real.
