# Guía de uso

Stable Funds funciona en tu navegador, sin cuentas ni backend. Los datos se guardan en IndexedDB de este navegador y este origen. No conecta con banco o bróker ni envía órdenes.

## Empezar: Mi cartera

La aplicación muestra únicamente la cartera global nueva. La interfaz antigua se ha retirado, pero sus datos locales no se borran ni se convierten silenciosamente en posiciones nuevas. El núcleo utiliza [V9](V9.md) desde la actualización de diciembre de 2026. Las copias anteriores se actualizan en el navegador al abrirlas.

En **Mi cartera** (`/cartera`) puedes empezar de dos maneras:

- **Registrar lo que ya tengo**: elige el fondo o instrumento, el importe total invertido (coste acumulado), su valor actual real y la fecha. Solo se admite un saldo inicial por instrumento.
- **Registrar primera aportación**: registra una compra ya ejecutada, directamente en su fondo. Indica el importe invertido y la fecha; el valor de esa compra puede indicarse por separado y, si lo dejas vacío, coincide con el importe de la compra. No modifica ni completa el plan mensual.


Tras registrar una posición o primera compra, desaparecen los bloques de bienvenida de Mi cartera y Pasos. Se mantienen «Registrar otra aportación», «Actualizar valoración» y el registro inicial individual de los instrumentos aún sin saldo.
No registres la misma compra como saldo inicial y como aportación. Tampoco vuelvas a introducir una ejecución ya confirmada en Pasos. Usa **Registrar otra aportación** para compras independientes posteriores.

Cada tarjeta muestra **importe invertido (coste)**, **valor actual** y **fecha del registro**. **Actualizar valoración** cambia solo el valor actual, no registra otra compra ni cambia el coste. Los importes se expresan en EUR: usa los valores en EUR de tu entidad si el instrumento cotiza en otra moneda. Un instrumento sin posición registrada muestra «No disponible», no cero. No se estiman valores liquidativos a partir de los índices.

En **Mi cartera** también puedes consultar un gráfico circular de los pesos por bloque (núcleo V9, stock picking, salud, oro, Europa, emergentes y bitcoin), más el efectivo pendiente y la reserva de stock picking cuando tengan saldo. Solo se muestra con valoraciones completas de los bloques activos; un bloque sin valorar no se trata como cero.

Configura instrumentos adicionales desde **Instrumentos**: nombre, entidad, ISIN, tipo y costes. No se inventan instrumentos ni se generan órdenes ejecutables para productos sin configurar.

Si un paso quedó sin instrumento, la página muestra un asistente: revisa los instrumentos, pulsa **Vincular instrumentos a los pasos** y comprueba Pasos. La vinculación directa solo cambia el instrumento de operaciones sin ejecuciones; conserva activo, importe, estado e historial. Si falta algún instrumento, muestra cuál y no guarda una reparación parcial.

## Pasos: plan mensual

La distribución global es configurable por versión. En instalaciones nuevas, **V2 · Diversificación geográfica** es la predeterminada: 60 % núcleo V9, 13 % stock picking, 5 % salud, 10 % oro, 5 % MSCI Europe, 5 % mercados emergentes y 2 % bitcoin. **V1 · Original** conserva 60/18/10/10/2. Las copias anteriores sin versión se interpretan como V1 y permanecen así al abrirse o restaurarse. Para aplicar V2 en una cartera antigua, seleccione explícitamente V2 en Instrumentos; los planes existentes conservan su versión hasta que se aplique explícitamente la distribución activa.
El cambio de V1 a V2 solo modifica el objetivo prospectivo. No cambia saldos reales ni reescribe los pasos de un mes ya preparado. La página Instrumentos permite elegir la versión y aplicar explícitamente la distribución activa al plan actual; solo se regeneran pasos pendientes. Los pasos enviados o realizados conservan importe e historial. La variante C (8 % stock picking y 10 % salud) es una sensibilidad de investigación, no una opción de producción.
En V2, Europa y emergentes tienen pasos de aportación propios. Configura nombre, entidad, ISIN y tipo de fondo/ETF en Instrumentos; sin instrumento confirmado, el paso permanece pendiente y no ejecutable. El instrumento aparece como tarjeta en Mi cartera cuando se añade a la configuración; una posición real desconocida no se supone cero.

**Pasos** muestra una tarjeta por acción con importe, instrucciones numeradas y botón de marcaje. Marca primero **Enviado** y, cuando se ejecute realmente, **Realizado**. Una ejecución parcial deja el resto pendiente; una tarjeta liquidada muestra un check. Preparar o marcar pasos nunca envía dinero ni órdenes al bróker.

- Sin instrumento confirmado o mercado suficiente, el paso indica qué falta y no ofrece una ejecución ficticia. **Con datos V9 retrasados o ausentes no se genera ninguna suscripción V9 ni se convierte el presupuesto en monetario.** Al recuperar datos actuales, los pasos pendientes se regeneran con el objetivo real.

La fecha mínima de un paso V9 es la sesión siguiente a su **señal del motor**, no la siguiente a la última descarga. Los pasos de salud, oro, Europa, emergentes y bitcoin usan la próxima aportación del calendario.
- Una nueva sesión revisa solo los pasos pendientes; los enviados o ejecutados se conservan. Si un envío fue erróneo y aún no se ha ejecutado, puedes **Cancelarlo**: deja de aparecer en el plan activo, conserva su historial y el plan pendiente se regenera con la señal vigente.
- No se permite registrar una ejecución con fecha futura ni anterior a la mínima del paso.
- Cancelar o marcar fallida requiere un motivo y conserva el historial. Corregir una ejecución liquidada añade un registro, no reescribe los anteriores.
- Stock picking sin acción seleccionada queda como reserva, sin inventar compras. Usa **Marcar como gestionado** si lo gestionas fuera de Stable Funds: muestra un check, se guarda por mes y no crea operaciones ni cambia la reserva. Puedes deshacerlo.
- Bitcoin: el peso usa las valoraciones de todos los bloques, más las reservas de stock y operaciones pendientes de meses empezados; los planes futuros no cuentan. Sin datos suficientes no se estima el peso ni se propone una venta. La reserva fiscal y los costes se excluyen del neto reinvertible; la aplicación no calcula impuestos.
- Un plan cuenta como aportado desde el primer día de su mes; antes solo suma lo ejecutado realmente. Los registros independientes de Mi cartera se contabilizan aparte.

## Señales

**Señales** (`/senales`) muestra el objetivo calculado por el motor: pesos World, S&P 500, Nasdaq y monetario, núcleo seleccionado, volatilidad estimada, escalón de corrección, bloqueo estructural, cierre Nasdaq, MM200, caída desde máximo y motivos del motor. Distingue **último cierre disponible**, **último cambio de señal** y **fecha prevista de ejecución**. Con datos retrasados, la señal anterior es solo referencia y no habilita operaciones nuevas. Es la misma evaluación usada para el reparto del plan, no una señal adicional ni una orden ejecutada.

Al abrir la aplicación se revisa el plan actual con esa evaluación. Solo se sustituyen pasos pendientes; los enviados, ejecutados parcialmente o liquidados se conservan.

## Análisis y proyección

**Análisis** reúne patrimonio, pesos, revisión anual y rendimiento. Los bloques activos sin valor registrado muestran «No disponible», nunca cero. La excepción es stock picking sin acción seleccionada: su posición cuenta como 0 € y cualquier reserva se contabiliza aparte. La revisión anual crea propuestas pendientes y advertencias fiscales, no vende automáticamente.

**Comprobación de desviaciones del núcleo V9** avisa cuando algún activo se desvía del objetivo vigente en al menos **2 puntos porcentuales o 100 €, el mayor**. Requiere mercado actualizado, valoraciones por instrumento de World, S&P 500, Nasdaq y monetario, y ausencia de traspasos pendientes. Si falta alguno, indica que no puede comprobarse; nunca interpreta el hueco como saldo cero. La propuesta usa el patrimonio V9 existente, muestra origen/destino/importe estimado y no registra ni envía operaciones. Es independiente de la aportación DCA100 y distinta de la revisión anual por bloques.

Las proyecciones usan tasas anuales introducidas por ti; no son predicciones ni simulaciones Monte Carlo. Las comparaciones históricas no son resultados reales de tu cartera ni garantías futuras.

## Datos de mercado y copias

**Datos** muestra la última actualización publicada del feed (`asOf`) y el último cierre disponible; permite reintentar la actualización, pero no adjuntar archivos de mercado. Al abrir la aplicación se solicita automáticamente `market.json` del mismo origen, con progreso mientras se valida y guarda. Ante error se conserva el mercado anterior. Si cambia un histórico solapado, puedes revisar la nueva versión y aceptarla explícitamente conservando los hechos personales. El navegador no descarga proveedores externos como alternativa ni inventa cotizaciones. El JSON N15 congelado de investigación no sirve como mercado operativo.

**Descargar copia de mi cartera** genera un JSON con instrumentos, saldos iniciales, aportaciones independientes, valoraciones, planes y ejecuciones. **No incluye los datos de mercado**: estos llegan desde el feed publicado en el mismo origen y no se adjuntan con la copia. Guarda varias versiones fuera del navegador; contienen información financiera y no están cifradas.

Para recuperar, selecciona el archivo en **Restaurar mi cartera**, revisa el aviso y confirma. Se valida antes de sustituir la cartera; un error deja intactos los datos actuales. La restauración reemplaza, no fusiona dispositivos, y no modifica el mercado. Después se actualizan los pasos pendientes con los instrumentos importados; los enviados o ejecutados se conservan. Las copias anteriores del libro global sin saldos por instrumento siguen siendo válidas.

## Privacidad y almacenamiento

No se suben posiciones ni copias al hosting. El almacenamiento depende de protocolo, dominio, puerto, navegador y perfil. Cambiar de origen abre otro espacio; borrar los datos del sitio elimina la cartera si no guardaste una copia externa. Los datos antiguos conservados internamente no aparecen en la interfaz nueva ni se incorporan automáticamente a ella.

No hay sincronización ni recuperación por correo. Las pestañas detectan cambios concurrentes: recarga antes de guardar si aparece un conflicto. Un fallo de IndexedDB se muestra como error, sin sustituir el almacenamiento por memoria volátil.

La aplicación calcula al abrirla y usarla, no cuando está cerrada. Un feed antiguo no se vuelve fresco por recargar. Usa un origen confiable, HTTPS y un dispositivo protegido. Para generación de mercado y despliegue: [Operaciones](OPERATIONS.md).
