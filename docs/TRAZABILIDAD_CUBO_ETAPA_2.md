# Trazabilidad del cubo diario

## Activación gradual

1. Publicar el receptor antes del emisor. Activar `SALES_CUBE_TRACE=true` en la API y el worker para guardar evidencia en `logs_carga.metadata`. El portal obtiene el estado de la API. No se requiere migración.
2. Compilar la web con `VITE_SALES_CUBE_TRACE=true` para editar plazos desde el importador del local. Guardar la configuración del importador tras cada cambio.
3. Activar `SALES_CUBE_DIAGNOSTICS=true` en el backend para mostrar los diagnósticos en la vista diaria y Excel. Desactivar esta variable para volver a la matriz original. Desactivar la traza para volver al contrato anterior en los nuevos registros. No borrar el histórico.

## Evidencia

El período comercial es inclusivo. Los campos `requested_start_date` y `requested_end_date` describen el período efectivamente consultado o declarado. `received_dates` recoge fechas observadas. La fecha de ejecución, el nombre de archivo y los extremos observados no acreditan el período esperado. Las ventas vigentes prevalecen sobre cualquier indicador.

- FTP y SFTP usan el período seleccionado. La opción de todas las fechas no aporta fecha esperada. Una carpeta sin archivos nuevos no acredita SA. Un archivo fuera del único día seleccionado puede dar FD. El filtro de archivos por sí solo no acredita que se recibió todo un rango.
- API y WebService conservan la ventana usada por el proveedor cuando existe. Las consultas parciales, con fechas fallidas o con paginación agotada sin comprobar el final no acreditan FE. Los conteos corresponden a las filas expuestas por cada adaptador. Un error puede afectar varias filas y no equivale a un conteo de rechazos.
- El portal permite declarar un período completo opcional. La ingesta directa admite los campos de formulario opcionales `period_start` y `period_end` en formato AAAA-MM-DD. Solo se vincula automáticamente el lote directo a un local cuando se resuelve uno solo sin errores.
- MsExportador debe declarar un período conocido mediante `job.salesPeriod`. Para evaluar un envío dividido se exige el mismo local, lote, rango y total, todas las partes válidas y la suma de filas esperada. Las pruebas de conexión se excluyen. No se reinterpreta el histórico sin estos datos.

## Plazos y ausencias

En el importador, seleccionar el día comercial y el vencimiento en la zona horaria del navegador. Se guarda en UTC bajo `constants_config._delivery_calendar`. Cada fecha tiene su propio plazo. No se hereda del horario de ejecución. PE corresponde a un plazo vigente sin incidencia documentada. Una vez vencido, registrar la referencia y confirmar la ausencia únicamente después de revisar el historial completo de recepción. La confirmación es manual. Sin confirmación o ante un fallo de lectura, se conserva SH. Editar el plazo retira la confirmación previa.

FE indica un día omitido dentro de una respuesta completa que incluye otros días solicitados. FD indica fechas ajenas al período pendiente. Las respuestas completas vacías dan SD. Sin evidencia concluyente se conserva SH. Esta etapa no concilia importes, reimportaciones ni sustituciones de documentos.
