# R24: apertura y cierre de caja por sede

## Alcance

Exclusivo para R24 PADEL, con las sedes ya configuradas en `stock_locations`.
Padel Center conserva el funcionamiento de caja general.

- Cada sede puede abrir una caja aunque la otra ya tenga una abierta.
- Apertura, movimientos manuales, arqueo, cierre, edición, eliminación lógica y reapertura actúan sobre la caja de la sede seleccionada.
- Solo puede existir una caja abierta por sede.
- Reservas y ventas usan la sede guardada en su operación.
- Los pagos de cuenta corriente permiten elegir la sede física donde se recibe el dinero. La deuda del jugador sigue siendo general.
- Una caja cerrada no acepta cobros ni ajustes. La existencia de una caja abierta en otra sede no habilita el cobro.
- Al cambiar de sede una operación ya cobrada se revierte el importe en la sede anterior y se registra en la nueva. Ambas cajas deben estar abiertas; un error revierte toda la operación.
- Los empleados solo consultan y operan las cajas de las sedes a las que tienen acceso, conservando los permisos de caja existentes.
- El CSV y el reporte imprimible identifican la sede.

## Historial y transición

Las cajas generales anteriores conservan sus importes, fechas, movimientos y auditoría. No se reparten ni se asignan a una sede sin indicación expresa. Las que permanecen sin sede no se pueden reabrir. El selector de caja contiene únicamente las sedes físicas.

Antes de instalar la migración hay que cerrar la caja general existente mediante el circuito normal de arqueo. La migración rechaza su instalación si esa caja continúa abierta. No realiza un cierre automático ni inventa un arqueo.

Los pagos históricos de cuenta corriente que no tenían sede no reciben una sede inferida. Para corregir un cobro histórico sin sede, un administrador debe indicar primero dónde corresponde registrar su ajuste.

## Instalación y publicación

Migración específica: `supabase/client-migrations/r24-padel/20261218120000_cash_by_location.sql`.

Se mantiene fuera del directorio de migraciones compartidas para no instalarla por accidente en Padel Center. Requiere las migraciones previas de caja, permisos y stock por sede. La interfaz se habilita únicamente para la marca R24 con sedes activas.

No ejecutar esta migración en bases remotas ni publicar la aplicación sin autorización expresa del usuario. La actualización de R24 debe coordinar la migración específica y la interfaz. El comando general `release-clients.mjs migrate` no incluye este archivo. Antes de aplicarlo, comprobar el destino R24 y el estado de su caja general, y conservar respaldo de esquema y datos. La pantalla consulta explícitamente la nueva columna para que una base antigua no se utilice silenciosamente como caja general.

El 18/12/2026 el usuario autorizó expresamente cerrar la caja actual de prueba, aplicar esta migración y publicar R24. El cierre técnico se realizó por el saldo esperado de $57.000, con diferencia cero y fondo reservado cero; la observación aclara que se utilizó el saldo del sistema sin arqueo físico. La migración se registró como `20261218120000_cash_by_location` en el proyecto R24 y la publicación quedó disponible en `https://r24padel.netlify.app` (despliegue `6b25417bf2f85a3a344ee9a9`).

Se conservó un respaldo local previo en `dev/release.local/`. La verificación transaccional en la base publicada comprobó dos aperturas simultáneas, bloqueo de duplicación en una misma sede y cierres independientes. Todas las operaciones de prueba se revirtieron, sin agregar cajas ni movimientos permanentes. Las nuevas cajas por sede quedan para apertura del usuario con el fondo real que corresponda.

Posteriormente el usuario aclaró que la caja cerrada por $57.000 corresponde a CAAM. La corrección específica está en `scripts/r24-assign-cash-caam.mjs`: asigna únicamente esa sesión, conserva el cierre y sus cuatro movimientos y agrega un evento de auditoría `assign_location`. El identificador de sesión no cambia, por lo que los movimientos y la auditoría anterior quedan asociados al historial de CAAM. Las reservas de origen ya estaban asignadas a CAAM y no requieren modificaciones.

Con nueva autorización expresa del usuario, se publicó el selector con las sedes físicas R24 y CAAM, sin la opción de historial general, el 18/12/2026 (despliegue `6b25432adf48210ba6e7fc6c`). Se verificó nuevamente que la caja de $57.000 permanece en CAAM con sus cuatro movimientos y diferencia cero.

## Verificación local

`node scripts/test-cash-locations.mjs` usa PostgreSQL embebido con PGlite en `tmp/stock-test/node_modules/@electric-sql/pglite`, igual que las pruebas existentes de stock por sede. No utiliza credenciales ni conexiones remotas.

Cubre preservación de cajas anteriores, dos cajas abiertas, duplicación por sede, cierre y reapertura independientes, cobros por origen, pagos de cuenta corriente, cambios de sede, reversas, rollback, aislamiento de empleados, reportes y selectores exclusivos de R24.

Verificado en esta modificación:

- Prueba específica de cajas por sede: correcta.
- Pruebas existentes de filas, detalles y presentación de caja: correctas.
- Compilación habitual y compilación con marca R24 y sedes activas: correctas.
- Comparación de TypeScript contra los archivos originales de Git: ningún error nuevo; el proyecto ya tenía errores anteriores (62 antes, 61 después de retirar una importación sin uso).
- La prueba anterior `test-cash-zero-payments.mjs` no pudo ejecutarse porque Docker no estaba iniciado. La nueva prueba usa PostgreSQL embebido y valida el cobro por reserva con pagos divididos sin requerir Docker.
