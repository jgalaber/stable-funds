# Guía de uso

Stable Funds funciona en tu navegador, sin registrarte ni mantener servidor/base de datos. No conecta con banco o bróker, no envía órdenes y no solicita contraseñas financieras. Los datos se guardan en IndexedDB de este navegador y este origen. [Operativa guiada](GUIDED_OPERATIONS.md) explica hechos/objetivos/instrucciones.

Código abierto: [repositorio](https://github.com/jgalaber/stable-funds). Dirección prevista de la web: [GitHub Pages](https://jgalaber.github.io/stable-funds/), disponible tras completar su despliegue. [MIT y exclusiones](../README.md#licencia-y-contenido-excluido): el código no incluye licencias de datos de terceros.

## Primer uso

Abre la web y crea una cartera. **MANUAL** es tu libro de hechos confirmados; **PAPER** es una simulación. Elige nombre, apertura, capital/aporte y estrategia según la interfaz. No se cambian umbrales financieros desde Ajustes. V3 admite núcleo automático o fijo; N15 conserva su propia identidad y núcleo automático.

Sin datos de mercado suficientes la aplicación muestra falta de datos, no precios ni rentabilidades demo. En cada apertura, después de cargar el espacio IndexedDB, intenta actualizar automáticamente desde `market.json` del hosting; también puedes reintentar desde Datos. El feed público de `jgalaber/stable-funds` está activado tras la confirmación de redistribución del titular; en otras copias puede no existir. Si no existe o falla, se muestra aviso y se conservan los inputs previos, incluidas carteras y mercado local. También puedes importar desde **Datos** un MarketDataset JSON/CSV con procedencia y permiso de uso local. El navegador no descarga proveedores externos directamente. Si una nueva revisión cambia precios históricos y ya tienes carteras, la actualización se pausa y puedes elegir **Revisar nueva revisión de mercado**. Aceptarla reemplaza mercado y procedencia y recalcula análisis, pero conserva exactamente tus carteras, configuraciones y movimientos; mantener el mercado actual no cambia nada.

No confundir tres archivos: mercado JSON/CSV alimenta precios; copia JSON restaura todo tu espacio personal; CSV del libro sirve para consulta. El JSON N15 congelado de investigación no sirve como mercado operativo.

## Carteras, guía y movimientos

- **Resumen/distribución/señales:** muestran datos y fecha disponibles; una señal es una instrucción estimada tras cierre, no una operación ejecutada.
- **Guía:** primero comprueba datos, día cero, pendientes y saldos; no ignores avisos de falta de actualización. Las fechas son límites de ejecución y calendario, no confirmación del bróker.
- **MANUAL:** alta y capital previsto no registran un ingreso real. En la guía, **Confirmar y registrar pasos realizados** permite declarar una inversión inicial, aportación DCA o rebalance ya ejecutados: revisa la fecha y el resumen, y registra **aportes directos a cada fondo y a monetario sólo por la parte realmente mantenida**, sin pasar dinero nuevo por un traspaso artificial. Invertir CASH previo o rebalancear sí usa solicitudes/confirmaciones. No lo uses hasta haber realizado los pasos; no envía órdenes. El libro manual sigue disponible para importes distintos, valoraciones y confirmaciones parciales. Desde **Movimientos → Ver registro → Editar fecha e importe** puedes corregir después esos dos datos; tipo, activos, claves y vínculos no cambian. La vista **Operaciones** agrupa una aportación guiada por sus destinos reales —fondos y monetario— sin mostrar solicitud y confirmación como si fueran dos operaciones económicas. **Auditoría completa** conserva todos los asientos técnicos, IDs, vínculos y la edición individual. El libro completo se revalida y cualquier inconsistencia revierte la edición. Solicitudes y confirmaciones mantienen importes propios y el efectivo no se suma dos veces.
- **PAPER:** compras, patrimonio y aportes son simulados. No deben copiarse a MANUAL como si fueran operaciones personales.
- **Ajustes:** cambios de aporte/núcleo/estrategia son prospectivos y conservan historial. No reescriben el pasado.
- **Rendimiento:** PORTFOLIO es historia simulada PAPER desde apertura; MANUAL no inventa TWR/XIRR personal. RESEARCH es backtest con configuración actual sobre mercado descargado, no tu inversión previa. Las métricas sin base suficiente se muestran no disponibles, no cero.

DCA limita el riesgo de **cada nueva aportación**, no obliga a mantener un 25 % de la cartera total en efectivo. Aportes elevan patrimonio, no rentabilidad. Los importes de planes son aproximaciones con proxies de índices; no valores liquidativos reales, costes garantizados ni asesoramiento.

## Datos: copia completa y restauración

1. Entra en Datos y **exporta JSON**. Guarda el archivo fuera del navegador, en un lugar privado; contiene información financiera y no está cifrado por la aplicación.
2. Repite periódicamente y antes de restaurar, cambiar de origen o borrar datos. Conserva varias versiones.
3. Para recuperar, selecciona **importar copia JSON** y confirma el reemplazo. Se validan todas las carteras, revisiones, libro y mercado antes de sustituir nada. Un error debe dejar intactos los datos actuales.
4. La restauración **reemplaza todo**; no mezcla dos dispositivos. Los resultados derivados se recalculan con el motor, no se importan como un snapshot antiguo de pantalla.

**CSV no es una copia restaurable.** Exportar CSV del libro sirve para consulta/hoja de cálculo, no recupera configuraciones, mercado ni todo el espacio de trabajo.

## Cambiar de equipo, navegador u origen

Exporta JSON en el original, transfiérelo de forma privada e impórtalo en el destino. No hay nube ni sincronización automática. Si ambos equipos se editan, debes elegir manualmente la copia autoritativa; no existe fusión de cambios. Las pestañas del mismo origen detectan cambios concurrentes: si hay conflicto, recarga antes de seguir.

El almacenamiento depende de protocolo, dominio, puerto, navegador y perfil. Cambiar `http` por `https`, de puerto o dominio abre otro espacio; cambiar solo ruta dentro del mismo origen no lo separa. Borrar datos del sitio, el modo privado, políticas de almacenamiento/cuota o pérdida del equipo pueden hacerlos desaparecer. No existe contraseña/email con que recuperarlos. Tu JSON externo es la copia de recuperación.

Si IndexedDB no puede abrirse o persistir, la aplicación muestra el error. Reintenta o utiliza un navegador con almacenamiento permitido; no confíes en que una pantalla visible significa que se ha guardado. No hay fallback silencioso a memoria que sustituya una copia durable.

## Migrar datos de la instalación antigua

En el equipo que tiene SQLite:

```bash
pnpm migrate:local --file data/stable-funds.sqlite --output data/browser-backup.json
```

Se lee la base antigua en modo solo lectura; queda intacta. Importa el JSON resultante en Datos. No se trasladan usuarios, contraseñas ni sesiones; ya no hay login. No subas el JSON al hosting ni lo llames `market.json`. Conserva la base antigua hasta revisar tus carteras y tu libro migrados.

## Privacidad y límites

No se envían carteras, movimientos ni backups al hosting; solo se piden archivos de la aplicación/feed opcional. Eso no es cifrado: quien acceda al perfil del navegador puede ver los datos, y el JavaScript del mismo origen tiene acceso a ellos. Usa un origen confiable, HTTPS y un dispositivo protegido. No compartas backups públicamente.

La app no funciona como un proceso diario cuando está cerrada: la importación/actualización y el cálculo son locales al abrirla y actuar. Un feed antiguo no se vuelve fresco por recargar. Los proveedores pueden fallar, imponer CORS o no permitir redistribución; el feed es opcional, no una promesa de actualización diaria. Para generación offline y despliegue: [Operaciones](OPERATIONS.md).
