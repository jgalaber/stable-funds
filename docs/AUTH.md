# Autenticación retirada — referencia histórica

El contrato anterior de cuentas, Argon2, cookies, propiedad de carteras y claves de instalación quedó retirado con el corte a web 100 % estática. No forma parte del runtime vigente y no debe reimplantarse para seguir instrucciones antiguas. No hay login, recuperación de contraseña, API financiera ni mantenimiento de usuarios.

Los informes fechados que mencionan ese sistema se conservan como evidencia histórica, no como guía de despliegue. Los secretos de una instalación antigua no se compilan ni exportan al navegador. El migrador SQLite solo extrae inputs financieros y excluye credenciales/sesiones.

Seguridad vigente: almacenamiento del navegador y del origen, copias JSON privadas, HTTPS/CSP y confianza en el código servido. Véanse [Arquitectura](ARCHITECTURE.md#privacidad-y-límite-de-seguridad), [Operaciones](OPERATIONS.md#política-de-seguridad-implementada) y [Datos personales y copias](../README.md#datos-personales-y-copias).
