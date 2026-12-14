# Stable Funds

Seguimiento y simulación de fondos indexados, **100 % web estática**. Las carteras, configuraciones, movimientos y datos importados permanecen en IndexedDB de tu navegador. No hay backend, API financiera, usuarios, login, servidor SQLite ni conexión bancaria. No se envían órdenes a ningún bróker.

La interfaz única reúne **Pasos**, **Mi cartera**, **Señales**, **Análisis**, **Instrumentos**, **Proyección** y **Datos**. Permite declarar saldos iniciales y primeras compras por fondo, distinguiendo coste invertido y valor actual. La interfaz antigua se ha retirado sin borrar sus datos locales. La web utiliza el [motor V9 congelado](docs/V9.md) en el núcleo del 60 %. Se conservan las referencias de investigación anteriores en los [contratos financieros implementados](docs/CONTRACTS.md), [variante N15](docs/NASDAQ15.md) y [guía de uso](docs/USER_GUIDE.md). No se redistribuyen los documentos normativos originales.

Código público: [github.com/jgalaber/stable-funds](https://github.com/jgalaber/stable-funds). URL prevista de GitHub Pages: [jgalaber.github.io/stable-funds](https://jgalaber.github.io/stable-funds/); su disponibilidad depende de completar el despliegue. El hosting gratuito sirve solo la aplicación: no almacena carteras ni incluye un feed de mercado autorizado.

## Empezar

Requisitos de desarrollo: Node **26.15.0**, pnpm **12.28.0**. Con [fnm](https://github.com/Schniz/fnm):

```bash
bash scripts/bootstrap.sh
eval "$(fnm env --shell bash)" # zsh: --shell zsh
fnm use 26.15.0
hash -r
pnpm web
```

Abre `http://localhost:4200`. No se necesita `.env`, clave de instalación ni cuenta. Crea una cartera y entra en **Datos** para actualizar el feed de mercado o recuperar una copia. Sin cotizaciones verificadas suficientes no hay valoración ni señales inventadas. PAPER simula; MANUAL registra hechos confirmados y no convierte un backtest en tu rentabilidad personal.

## Datos personales y copias

- **Exportar JSON** desde Datos guarda una copia completa versionada de carteras, revisiones de configuración y libro. No incluye `market.json`; el feed se descarga del mismo origen. Los derivados se reconstruyen al restaurar. No contiene cuentas, contraseñas ni sesiones.
- **Importar JSON** reemplaza todo el espacio local, tras confirmación y validación íntegra. Exporta antes la copia actual. No es una fusión entre dispositivos.
- **Exportar CSV** genera el libro para consulta/hoja de cálculo. **No es un backup restaurable** ni contiene toda la configuración/mercado.
- La información está ligada al **navegador, perfil y origen** (protocolo, dominio y puerto). Borrar datos del sitio, usar modo privado, cambiar de origen o perder el dispositivo puede perderla. No hay recuperación por email ni sincronización automática.
- Para otro equipo: exporta JSON, transfiérelo por un canal privado e impórtalo allí. Evita editar dos copias en paralelo; la más reciente debe elegirse manualmente. Guarda varias copias fuera del navegador; los archivos JSON no están cifrados por la aplicación.

Migrar una instalación anterior, dejando SQLite original intacta:

```bash
pnpm migrate:local --file data/stable-funds.sqlite --output data/browser-backup.json
```

El migrador lee SQLite en modo solo lectura y crea un JSON privado (nunca assets). Importa ese archivo desde Datos en la web. No migra secretos de cuentas. Conserva la base antigua como archivo privado; la web no la utiliza.

## Mercado: feed estático opcional

El navegador no consulta directamente Yahoo/MSCI/FRED: las restricciones CORS y derechos de uso no se resuelven cambiando de hosting. La herramienta local descarga fuentes reales y conserva procedencia:

```bash
pnpm worker help
pnpm worker download --start 1998-01-01 --end 2026-12-08 --output data/market.json
```

La web no acepta archivos de mercado adjuntos. `pnpm worker download` crea un `MarketDataset` con procedencia para backtests locales o para publicarse como `market.json` junto a `index.html`. El navegador obtiene automáticamente ese feed del mismo origen y permite reintentar desde **Datos**. Los CSV con metadatos y el JSON N15 congelado no son importables desde la interfaz. Ausencia de fuentes, errores de red o datos caducados no se sustituyen por datos demo.

Al abrir la aplicación, después de cargar IndexedDB, se intenta automáticamente un GET de `market.json` junto al `index.html`; también se puede reintentar desde Datos. La URL es del mismo origen y respeta el `base href` en subdirectorios. Un 404/error muestra aviso, conserva los datos previos y no crea una señal fresca. El feed contiene solo mercado/procedencia, nunca carteras, saldos ni backups personales.

**La descarga local no publica nada.** En `jgalaber/stable-funds`, el feed se activó tras la confirmación de redistribución del titular del repositorio; en nuevas copias permanece desactivado por defecto. Nasdaq 100 procede de FRED como fuente primaria, sin contraste Yahoo/FRED y con esa limitación explícita. SPY y QQQ proceden de Yahoo; MSCI aporta World NETR EUR y World Price EUR/USD. Las respuestas originales, hashes y advertencias se conservan. Un acceso HTTP no otorga por sí solo derechos de redistribución. [Operaciones](docs/OPERATIONS.md#feed-público-opcional) documenta la activación y los límites.

## Backtest offline

`pnpm worker` se conserva como alias de **herramientas locales**, no como proceso residente. Solo ofrece `download`, `n15-import`, `backtest` y ayuda; no abre SQLite.

```bash
pnpm worker backtest --file data/market.json --strategy V3_SIMPLE_75 --output reports/simple-ideal --monthly 150
pnpm worker backtest --file data/market.json --strategy V3_SIMPLE_75 --output reports/simple-transit4 --monthly 150 --transit 4
pnpm worker n15-import --file /ruta/V3_Nasdaq15_Auditoria_Robustez.zip --output data/n15-research.json
pnpm worker backtest --file data/n15-research.json --strategy V3_N15 --output reports/n15 --monthly 400 --transit 4
```

N15 comprueba el CSV congelado; el ZIP se verifica por hash y requiere `unzip` local. El paquete original no se distribuye: estos comandos requieren una copia local obtenida con permiso de su titular. Backtest produce `result.json`, `nav.csv`, `executions.csv`, `comparison.csv` y `audit.json`, todos privados en `reports/`. La réplica con destinos congelados **no es una auditoría independiente del motor**. No usar `--ndx-policy REPORT`, reconstrucción World pre-2001 ni warmup permisivo para anunciar señales operativas; son convenciones de investigación. [N15 y límites de auditoría](docs/NASDAQ15.md#límites-de-auditoría-y-evolución).

## Desplegar estáticos

```bash
pnpm build
# Publicar únicamente apps/web/dist/web/browser/
```

Sirve ese directorio en cualquier hosting HTTPS con fallback de rutas SPA a `index.html`. Para subdirectorio, compila con `pnpm --filter @stable-funds/web build --base-href /mi-ruta/`. [Guía de despliegue y CSP](docs/OPERATIONS.md).

Alternativa Docker:

```bash
docker compose up --build -d
# http://localhost:8080
```

Compose arranca **solo nginx/web**: sin API, worker, volúmenes de datos ni credenciales. `.env.example` solo ofrece el puerto opcional. El contexto Docker excluye `data/`, privados, informes, backups y secretos. La imagen final contiene únicamente nginx y el build web. `/api` y `/api/*` devuelven 404, no rutas financieras.

## Mantener y evolucionar

- [Desarrollo](docs/DEVELOPMENT.md): mapa para cambiar código y preservar reglas.
- [Arquitectura](docs/ARCHITECTURE.md): IndexedDB, motor único y fronteras de confianza.
- [Contrato de aplicación/backup](docs/APPLICATION_CONTRACTS.md), [guía de uso](docs/USER_GUIDE.md), [operativa guiada](docs/GUIDED_OPERATIONS.md).
- [Verificación](docs/VERIFICATION.md): qué comprueba cada gate; no acredita ejecuciones no realizadas.
- Los informes históricos locales no se publican: pueden contener datos/capturas o referencias a material de terceros sin permiso de redistribución. No son requisitos para compilar ni usar la aplicación con datos propios autorizados.

### Cambio de contrato: corte estático

Se retiran servidor HTTP financiero, login/usuarios, scheduler, notificaciones y persistencia SQLite operativa. Se incorpora persistencia local transaccional, backup JSON completo y mercado opcional de solo lectura. No hay sincronización multiusuario ni mantenimiento de DB/cuentas. Las reglas implementadas se documentan en los contratos públicos; los originales normativos permanecen exclusivamente en la copia local.

## Licencia y contenido excluido

El código original nuevo y la documentación propia publicados se ofrecen bajo [licencia MIT](LICENSE), copyright **2026 stable-funds contributors**. No implica autoría ni licencia MIT sobre material preexistente o de terceros. Las dependencias mantienen sus licencias y avisos respectivos; los nombres de proveedores e índices se citan solo para identificar las fuentes, sin afiliación.

La licencia del proyecto **no incluye** datos de mercado, payloads, capturas, series importadas, informes privados, código C++ de terceros ni documentos normativos aportados por el usuario cuya procedencia o permiso de redistribución no estén verificados. En particular, los archivos locales `docs/Estrategia_V3_especificacion.md`, `docs/V3_Nasdaq15_Estrategia_Congelada.md`, el paquete `V3_Nasdaq15_Auditoria_Robustez.zip` y los informes históricos están excluidos por `.gitignore`; no se borran ni se enlazan como recursos públicos.

Publica únicamente fuentes propias y el build estático. No añadas con `git add -f` archivos ignorados ni subas `.env`, `data/`, `reports/`, copias personales o capturas a commits, releases, artefactos de CI o Pages. Las fixtures sintéticas son ejemplos de pruebas, no cotizaciones ni un feed. Obtener o importar datos para uso local no autoriza a compartirlos: cualquier redistribución futura requiere verificar titular, licencia y atribución de **cada** fuente antes de activar el feed.
