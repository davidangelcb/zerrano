# Zerrano Automation

Automatización de descarga, procesamiento, enriquecimiento y envío de movimientos del Kardex del sistema Zerrano, desarrollada con Node.js.

Actualmente, los eventos se envían a un simulador local mediante una API REST. El objetivo es preparar los datos para su integración con un collector y su posterior análisis.

## Requisitos

- Windows.
- Node.js y npm.
- Acceso al sistema Zerrano.
- El proyecto `signoz-simulator` ejecutándose en local para las pruebas de envío.

## Estructura del proyecto

```text
zerrano-automation/
├── src/
│   ├── 01_descargar_kardex.js
│   ├── 02_procesar_kardex.js
│   ├── 02_5_enriquecer_ventas.js
│   ├── 03_enviar_kardex.js
│   └── 04_carga_inicial_kardex.js
├── data/
│   ├── raw/
│   ├── processed/
│   └── state/
├── logs/
├── .env
├── .gitignore
└── README.md
```

## Procesos

### 1. Descargar el Kardex

Archivo: `src/01_descargar_kardex.js`

Inicia sesión en Zerrano y descarga el Excel del Kardex correspondiente al día actual.

Archivo generado:

`data/raw/kardex_YYYY-MM-DD.xlsx`

Si se vuelve a ejecutar durante el mismo día, se sobrescribe el archivo de esa fecha.

### 2. Procesar el Kardex

Archivo: `src/02_procesar_kardex.js`

Lee el Excel y genera eventos JSON.

Funciones principales:

- Excluye las filas de subtotal.
- Normaliza los datos de los movimientos.
- Genera una clave de identificación llamada `movement_key`.
- Calcula resúmenes de entradas, salidas, mermas y costos provisionales.
- Genera el archivo completo de eventos.
- Compara los eventos con el estado local para identificar movimientos pendientes.
- Asigna un identificador alternativo a los movimientos cuyo `COD. INTERNO` está vacío.
- Identifica información de comprobantes y códigos de venta cuando está disponible.

Archivos generados:

- `data/processed/eventos_kardex_YYYY-MM-DD.json`
- `data/processed/eventos_nuevos_kardex_YYYY-MM-DD.json`

El segundo archivo contiene los eventos que continuarán por el flujo de enriquecimiento y envío.

### 2.5. Enriquecer las ventas

Archivo: `src/02_5_enriquecer_ventas.js`

Este proceso complementa los eventos del Kardex con información obtenida directamente del módulo de Logística de Zerrano.

Su objetivo es calcular el ingreso bruto atribuible a cada insumo utilizado en una venta.

#### Funcionamiento

Para los movimientos correspondientes a ventas:

1. Identifica el comprobante asociado al movimiento.
2. Busca el comprobante en el módulo de Ventas.
3. Obtiene el detalle de los productos vendidos y sus importes.
4. Identifica el producto y su presentación o receta.
5. Consulta la composición de la presentación o receta.
6. Distribuye el importe de venta entre los elementos correspondientes.
7. Calcula el ingreso bruto atribuible al insumo.

#### Reglas de cálculo

- **Producto individual:** se atribuye el 100 % del importe de la línea al producto.
- **Presentación con varios elementos:** se distribuye el importe según la participación de la valorización de cada elemento respecto a la valorización total.
- **Receta con un único elemento:** se distribuye el importe según la participación de las cantidades físicas de sus ingredientes respecto a la cantidad total.
- **Subrecetas:** no se descomponen recursivamente. Se consideran como un elemento de la receta principal.

El importe utilizado corresponde al importe de la línea del comprobante, sin realizar ajustes adicionales por impuestos o descuentos.

#### Movimientos no aplicables

Algunos eventos no requieren consultar ventas:

- Movimientos que no corresponden a una venta.
- Movimientos identificados con el tipo `(M)`.

En estos casos se asigna:

- `gross_revenue: 0`
- `enrichment_status: "not_applicable"`

También se registra `enrichment_reason` para identificar el motivo por el que no corresponde realizar el enriquecimiento.

#### Estados del enriquecimiento

| Estado | Descripción |
|---|---|
| `pending` | El evento todavía no ha sido procesado por este proceso. |
| `done` | El enriquecimiento terminó correctamente. |
| `not_applicable` | El evento no requiere enriquecimiento de ventas. |
| Otros estados de error | El proceso no pudo completar el enriquecimiento y requiere revisión. |

El proceso conserva la información original del evento y actualiza el archivo `eventos_nuevos_kardex_YYYY-MM-DD.json`.

Los resultados se guardan periódicamente durante la ejecución para reducir el riesgo de perder el progreso si ocurre un error.

**Importante:** los eventos con errores deben revisarse antes de considerar completo el enriquecimiento de la jornada.

### 3. Enviar los eventos

Archivo: `src/03_enviar_kardex.js`

Envía los movimientos pendientes al simulador local mediante HTTP POST.

Endpoint de pruebas:

`http://localhost:8095/v1/inventory/events`

Antes de enviar, consulta `data/state/movimientos_enviados.json` y filtra los eventos cuya `movement_key` ya figura como enviada.

Los eventos se envían en lotes de hasta 100. Después de confirmar cada lote, el proceso registra las claves de los movimientos enviados.

#### Campos enviados

El proceso conserva los datos enriquecidos y excluye del cuerpo del POST los siguientes campos internos:

- `enrichment_stage`
- `enrichment_attempts`
- `enrichment_reason`
- `enrichment_status`
- `observation`
- `sale_cost`

Estos campos se mantienen en el archivo JSON original; únicamente se excluyen del objeto enviado al simulador.

El resto de las propiedades del evento, incluyendo `movement_key`, `gross_revenue` y la información del comprobante cuando esté disponible, se conservan en el envío.

#### Confirmación y control de envíos

El proceso verifica que la respuesta del simulador confirme la recepción de todos los eventos del lote.

Se validan los siguientes valores:

- `recibidos`
- `nuevos`
- `duplicadosOmitidos`

Un lote solamente se registra como enviado cuando la respuesta es correcta y la confirmación coincide con la cantidad de eventos enviados.

Archivo de estado:

`data/state/movimientos_enviados.json`

Este archivo permite mantener el control entre ejecuciones y evitar volver a enviar movimientos que ya están registrados localmente.

**Importante:** no eliminar ni reiniciar este archivo durante la operación normal. Contiene el historial local de movimientos confirmados como enviados.

### 4. Carga histórica inicial (ejecución única)

Archivo: `src/04_carga_inicial_kardex.js`

Este proceso se utiliza para realizar la carga inicial del histórico del Kardex antes de comenzar con las ejecuciones recurrentes.

En la prueba inicial se configuró:

```env
KARDEX_DIAS=30
```

La descarga obtuvo los últimos 30 días calendario, finalizando el día anterior a la ejecución. El archivo generado fue:

`data/raw/kardex_2026-10-28.xlsx`

#### Objetivo

- Descargar el histórico disponible del periodo configurado.
- Procesar todos los movimientos del archivo.
- Identificar cuáles ya estaban registrados como enviados.
- Preparar los movimientos pendientes.
- Enviar los eventos históricos al colector de pruebas.

#### Ejecución

Ejecutar desde la raíz del proyecto:

```powershell
node src/04_carga_inicial_kardex.js
```

En la prueba histórica original, una vez descargado el archivo, el flujo de procesamiento y envío utilizado fue:

```powershell
node src/02_procesar_kardex.js
node src/03_enviar_kardex.js
```

Para una carga histórica que requiera el cálculo de ingresos brutos, el enriquecimiento debe ejecutarse antes del envío:

```powershell
node src/02_procesar_kardex.js
node src/02_5_enriquecer_ventas.js
node src/03_enviar_kardex.js
```

**Nota:** el proceso 4 realiza la descarga histórica. El procesamiento, enriquecimiento y envío se ejecutan mediante los procesos 2, 2.5 y 3, respectivamente. No se debe asumir que el proceso 4 ejecuta automáticamente todos los pasos.

#### Resultado de la carga histórica del 28/10/2026

| Indicador | Resultado |
|---|---:|
| Filas originales | 54,892 |
| Filas de subtotal excluidas | 764 |
| Eventos generados | 54,128 |
| Movimientos que ya figuraban como enviados | 1,469 |
| Movimientos pendientes de envío | 52,659 |
| Eventos almacenados al finalizar | 52,659 |
| Eventos nuevos en el último envío | 2,459 |
| Duplicados omitidos en el último envío | 0 |

Durante la carga se detectaron tres movimientos de `FIDEO CANUTO (PERSONAL)` sin `COD. INTERNO`. Se corrigió el procesamiento para asignarles un identificador alternativo y los tres fueron aceptados por el simulador.

Estos resultados corresponden a la prueba histórica original y no implican que todos esos eventos hayan pasado por el proceso de enriquecimiento 2.5.

#### Reglas para la carga inicial

- La carga histórica debe realizarse una sola vez por entorno de destino, salvo que se haya planificado una recarga controlada.
- No ejecutar repetidamente la carga inicial sin revisar primero el estado y el contenido del simulador.
- No borrar `data/state/movimientos_enviados.json` para intentar resolver errores de envío.
- No vaciar el simulador mientras se conserva el estado local de envíos, ni reiniciar el estado mientras se conservan los eventos del simulador, sin un procedimiento de recuperación coordinado.
- Si un lote falla, revisar el error y reanudar con el estado existente. No marcar como enviados los eventos de un lote que no fue confirmado.
- La deduplicación local utiliza `movement_key`. El comportamiento de deduplicación del colector definitivo debe validarse por separado.

## 5. Automatización de costos unitarios y ventas detalladas

Esta segunda cadena de automatización procesa los costos unitarios de los productos y los utiliza para enriquecer las ventas detalladas obtenidas desde Zerrano.

A diferencia del flujo de Kardex, este proceso trabaja directamente con los reportes de costos por área y el reporte detallado de ventas.

Su objetivo es generar eventos por cada línea de producto vendido, incorporando el costo unitario correspondiente y enviándolos a un endpoint independiente del simulador.

### 5.1. Flujo de costos unitarios

**Archivos:**
- `src/costos/01_descargar_costos.js`
- `src/costos/02_procesar_costos.js`

**Funcionamiento**

1. Inicia sesión en Zerrano.
2. Descarga los reportes Excel de las seis áreas configuradas.
3. Guarda los archivos originales en `data/raw/costos/`.
4. Procesa los archivos descargados.
5. Identifica los productos y sus respectivos costos unitarios.
6. Consolida la información de las diferentes áreas.
7. Actualiza el master de costos unitarios.

Archivo generado:

`data/processed/costos_productos.json`

Este archivo contiene los productos organizados por área, nombre, adicional y costo unitario.

Ejemplo:

```json
[
  {
    "area": "COCINA",
    "nombre": "Croqueta De Manchego",
    "adicional": "",
    "costo": 1.68
  },
  {
    "area": "BARRA",
    "nombre": "Evian",
    "adicional": "Con Gas",
    "costo": 6.707
  }
]
```

**Reglas de procesamiento**

- Los costos se identifican mediante el área, nombre del producto y adicional.
- Los nombres se normalizan para facilitar las coincidencias.
- Se conserva el histórico de productos del master.
- El procesamiento incremental compara los archivos mediante SHA-256 para identificar cambios.
- Se procesa el Excel más reciente de cada área cuando corresponde actualizar la información.
- Los productos con adicionales se separan en nombre y adicional.

El master constituye la fuente de referencia utilizada posteriormente por el proceso de ventas.

### 5.2. Descargar las ventas detalladas

**Archivo:** `src/costos/03_descargar_ventas.js`

Inicia sesión en Zerrano y descarga el reporte detallado de ventas correspondiente a la fecha actual.

Archivo generado:

`data/raw/ventas/ventas_detalladas_YYYY-MM-DD.xlsx`

El reporte contiene información de comprobantes, pagos, productos, cantidades, importes, áreas de producción, clientes y otros campos disponibles en Zerrano.

El proceso utiliza la fecha local de Lima para identificar el archivo del día.

### 5.3. Procesar las ventas y agregar costos unitarios

**Archivo:** `src/costos/04_procesar_ventas.js`

Lee el Excel de ventas detalladas y el master de costos unitarios para generar eventos JSON por cada línea de producto vendido.

**Funcionamiento**

1. Lee el Excel de ventas correspondiente al día.
2. Identifica las líneas de productos vendidos.
3. Completa los campos generales del comprobante que aparecen únicamente en la primera línea de cada venta.
4. Conserva los campos específicos de cada producto.
5. Busca el costo unitario del producto en `costos_productos.json`.
6. Agrega el campo `costo_unitario` a cada línea.
7. Genera una clave única de identificación llamada `sale_key`.
8. Compara las claves con el estado histórico de envíos.
9. Separa las líneas procesadas de las que todavía están pendientes de envío.

**Asignación del costo unitario**

La búsqueda del costo utiliza los siguientes campos:

| Excel de ventas | Master de costos |
|---|---|
| `Area de produccion` | `area` |
| `Producto` | `nombre` |
| Adicional extraído de `Producto` | `adicional` |

Cuando existe una coincidencia única, se asigna el costo correspondiente.

Cuando no existe coincidencia o hay más de una coincidencia, el campo `costo_unitario` queda como `null`. No se asignan costos arbitrarios.

**Importante:** este proceso no calcula descuentos, impuestos, IGV, RC, márgenes ni utilidades. Los importes originales del reporte se conservan. El único dato adicional calculado previamente e incorporado al evento es el costo unitario obtenido del master.

**Archivos generados**

- `data/processed/ventas/eventos_ventas_YYYY-MM-DD.json`
- `data/processed/ventas/eventos_nuevos_ventas_YYYY-MM-DD.json`

El primer archivo contiene todas las líneas procesadas.

El segundo contiene únicamente las líneas que todavía no figuran como enviadas.

**Clave única de identificación**

La clave `sale_key` se construye utilizando:

- Tipo de documento.
- Serie del documento.
- Número del documento.
- ID del producto.
- Fecha del pedido.

Ejemplo:

```json
{
  "sale_key": "[\"Boleta\",\"B001\",\"00022101\",\"605\",\"26-11-2026 12:52:03\"]"
}
```

La clave permite identificar individualmente cada línea de venta y evitar que se vuelva a enviar durante las siguientes ejecuciones.

El archivo de estado utilizado es:

`data/state/ventas_enviadas.json`

El proceso 04 consulta este archivo para identificar las líneas pendientes, pero no modifica el estado de envíos.

### 5.4. Enviar las ventas al colector

**Archivo:** `src/costos/05_enviar_ventas.js`

Envía las líneas de venta pendientes al simulador local mediante HTTP POST.

Endpoint de pruebas:

`http://localhost:8095/v1/sales/events`

**Funcionamiento**

1. Lee `eventos_nuevos_ventas_YYYY-MM-DD.json`.
2. Consulta el estado `ventas_enviadas.json`.
3. Filtra las líneas cuyas claves ya figuran como enviadas.
4. Organiza los eventos en lotes de hasta 100 registros.
5. Envía cada lote mediante HTTP POST.
6. Valida la respuesta del simulador.
7. Registra las claves únicamente después de recibir una confirmación completa.

**Confirmación del colector**

Se validan los siguientes campos:

- `recibidos`
- `nuevos`
- `duplicadosOmitidos`

El proceso exige que:

- La cantidad recibida coincida con el tamaño del lote.
- Los campos `nuevos` y `duplicadosOmitidos` sean números enteros.
- La suma de ambos coincida con la cantidad enviada.

Si la confirmación es correcta, las claves del lote se guardan en el estado local.

Archivo de estado:

`data/state/ventas_enviadas.json`

Este archivo mantiene el historial de líneas de venta confirmadas como enviadas, incluso cuando cambia el día y se procesa un nuevo Excel.

**Importante:** el proceso no modifica el archivo de estado cuando el colector no confirma correctamente un lote.

### 5.5. Deduplicación y ejecuciones durante el día

El reporte detallado de ventas puede descargarse varias veces durante una misma jornada y contener nuevas líneas que no estaban presentes en la descarga anterior.

Por ejemplo:

| Ejecución | Líneas del Excel | Líneas nuevas por enviar |
|---|---:|---:|
| 08:00 | 10 | 10 |
| 10:00 | 25 | 15 |
| 12:00 | 35 | 10 |

El sistema compara las claves de cada línea con el historial de envíos y transmite únicamente las que todavía no han sido enviadas.

Al día siguiente se utiliza un nuevo Excel y nuevos archivos de procesamiento, pero se conserva el mismo estado histórico de envíos.

Esto permite mantener la continuidad del proceso sin mezclar los archivos diarios ni perder el historial.

### 5.6. Ejecución manual

Los procesos se ejecutan desde la raíz del proyecto.

**Flujo de costos:**

```powershell
node src/costos/01_descargar_costos.js
node src/costos/02_procesar_costos.js
```

**Flujo de ventas:**

```powershell
node src/costos/03_descargar_ventas.js
node src/costos/04_procesar_ventas.js
node src/costos/05_enviar_ventas.js
```

El proceso de costos debe ejecutarse antes del procesamiento de ventas para disponer de un master actualizado.

### 5.7. Frecuencia de ejecución prevista

La programación automática se plantea de la siguiente manera:

| Proceso | Frecuencia prevista |
|---|---|
| Descarga de costos | Una o dos veces al día |
| Procesamiento de costos | Después de cada descarga |
| Descarga de ventas | Seis veces al día |
| Procesamiento de ventas | Después de cada descarga |
| Envío de ventas | Después del procesamiento |

La programación mediante Cron todavía debe configurarse y validarse.

### 5.8. Pruebas realizadas

Se ejecutó una prueba con el archivo de ventas del 26/11/2026.

**Resultado del procesamiento:**

| Indicador | Resultado |
|---|---:|
| Filas de ventas procesadas | 65 |
| Comprobantes identificados | 7 |
| Campos generales completados | 1,160 |
| Costos unitarios encontrados | 65 |
| Costos pendientes | 0 |
| Costos ambiguos | 0 |
| Claves válidas | 65 |
| Claves duplicadas | 0 |

**Resultado del primer envío:**

| Indicador | Resultado |
|---|---:|
| Eventos recibidos | 65 |
| Eventos nuevos almacenados | 65 |
| Duplicados omitidos | 0 |

**Prueba de repetición:**

Se ejecutó nuevamente el proceso de envío sin modificar los archivos.

Resultado:

`Todas las ventas ya figuran como enviadas.`

La prueba confirmó el funcionamiento del estado local y la deduplicación entre ejecuciones.

### 5.9. Archivos y almacenamiento del simulador

El simulador mantiene endpoints y archivos independientes para cada flujo:

| Flujo | Endpoint | Archivo de almacenamiento |
|---|---|---|
| Kardex | `/v1/inventory/events` | `data/eventos.json` |
| Ventas | `/v1/sales/events` | `data/ventas.json` |

Las ventas se identifican mediante `sale_key`, mientras que los movimientos del Kardex utilizan su propia clave de identificación.

**Importante:** ambos flujos mantienen separados sus datos y estados de envío. No se debe reiniciar un estado local ni eliminar datos del simulador sin coordinar previamente ambos lados.

## 6. Carga histórica inicial de costos y ventas (ejecución única)

Esta etapa permite inicializar el sistema con información histórica de costos unitarios y ventas detalladas antes de comenzar con las ejecuciones diarias.

A diferencia de los procesos diarios, los scripts históricos utilizan el prefijo `06_` para identificarse y mantenerse separados de la operación recurrente.

**IMPORTANTE: LA CARGA HISTÓRICA DEBE EJECUTARSE UNA SOLA VEZ POR ENTORNO DE DESTINO.**

No debe ejecutarse nuevamente durante la operación normal. Una segunda carga podría volver a procesar información histórica y generar duplicados o inconsistencias si no se coordina previamente una recarga controlada.

### 6.1. Configuración del período histórico

Los períodos de descarga se configuran desde el archivo `.env`, ubicado en la raíz del proyecto.

Agregar o verificar las siguientes variables:

```env
COSTOS_DIAS=32
VENTAS_DIAS=30
```

| Variable | Descripción |
|---|---|
| `COSTOS_DIAS` | Cantidad de días que se utiliza para determinar el período histórico de costos. |
| `VENTAS_DIAS` | Cantidad de días que se utiliza para determinar el período histórico de ventas. |

Los valores son configurables y deben modificarse únicamente en `.env`.

**No es necesario editar las fechas ni modificar el código fuente de los scripts para cambiar el período histórico.**

Los procesos utilizan la fecha local de Lima y calculan automáticamente el rango correspondiente, tomando como fecha final el día anterior a la ejecución.

Ejemplo de los períodos utilizados durante la carga inicial de pruebas:

- Costos: 24/10/2026 al 25/11/2026.
- Ventas: 26/10/2026 al 25/11/2026.

Los rangos pueden ser diferentes porque cada proceso tiene su propia variable de configuración.

### 6.2. Scripts históricos

Los scripts históricos se encuentran en `src/costos/`.

| Archivo | Función |
|---|---|
| `06_1_descargar_costos_historicos.js` | Descarga los reportes históricos de costos de las seis áreas. |
| `06_2_procesar_costos_historicos.js` | Procesa los Excel históricos y genera el master de costos. |
| `06_3_descargar_ventas_historicas.js` | Descarga el reporte histórico detallado de ventas. |
| `06_4_procesar_ventas_historicas.js` | Procesa las ventas y asocia los costos unitarios del master. |
| `06_5_enviar_ventas_historicas.js` | Envía los eventos históricos al simulador y registra la finalización de la carga. |

La nomenclatura `06_` permite identificar todos los procesos que corresponden exclusivamente a la inicialización histórica.

### 6.3. Orden de ejecución

La carga histórica debe realizarse desde la raíz del proyecto y respetando estrictamente el siguiente orden.

**Primera etapa: descarga y procesamiento de costos**

```powershell
node src/costos/06_1_descargar_costos_historicos.js
node src/costos/06_2_procesar_costos_historicos.js
```

Esta etapa descarga los reportes de las seis áreas configuradas:

- COCINA
- BARRA
- CALIENTES
- CAVA
- Sevilla
- Cocina_Sevilla

Posteriormente, procesa los archivos y genera el master oficial:

`data/processed/costos_productos.json`

Este master será utilizado como fuente de referencia para asociar los costos unitarios a las líneas de venta.

**Segunda etapa: descarga y procesamiento de ventas**

```powershell
node src/costos/06_3_descargar_ventas_historicas.js
node src/costos/06_4_procesar_ventas_historicas.js
```

El procesamiento de ventas:

- Lee el Excel histórico descargado.
- Completa los campos generales de los comprobantes.
- Conserva los datos individuales de cada producto.
- Busca los costos unitarios en el master generado anteriormente.
- Genera las claves únicas `sale_key`.
- Consulta el estado local de ventas enviadas.
- Separa los eventos completos de los eventos pendientes.

Archivos generados:

- `data/processed/ventas/historico/eventos_ventas_PERIODO.json`
- `data/processed/ventas/historico/eventos_nuevos_ventas_PERIODO.json`

El archivo completo conserva todas las líneas procesadas. El archivo de pendientes contiene únicamente las líneas que todavía no figuran como enviadas.

**Tercera etapa: envío histórico**

```powershell
node src/costos/06_5_enviar_ventas_historicas.js
```

Este proceso envía las ventas pendientes al endpoint:

`http://localhost:8095/v1/sales/events`

El envío se realiza en lotes de hasta 100 eventos.

Después de cada confirmación correcta del simulador, se actualiza el estado local de ventas enviadas.

### 6.4. Protección contra una segunda ejecución histórica

El proceso `06_5_enviar_ventas_historicas.js` incorpora un mecanismo de protección para evitar que la carga histórica vuelva a ejecutarse accidentalmente.

Al finalizar correctamente, genera el siguiente archivo:

`data/state/ventas_historicas_completadas.json`

Este archivo registra:

- Período histórico procesado.
- Cantidad de días configurados.
- Total de eventos procesados.
- Total de eventos recibidos por el simulador.
- Total de eventos nuevos almacenados.
- Total de duplicados omitidos.
- Fecha y hora de finalización.

En las siguientes ejecuciones, el script verifica la existencia de este registro y, si encuentra una carga histórica completada, detiene el proceso sin realizar otro envío.

**REGLAS IMPORTANTES:**

- No eliminar `ventas_historicas_completadas.json` durante la operación normal.
- No volver a ejecutar la carga histórica como parte de la rutina diaria.
- No borrar `ventas_enviadas.json` para intentar repetir la carga.
- No vaciar `data/ventas.json` del simulador mientras se conserva el estado local de envíos.
- No modificar manualmente el registro de carga completada.
- Si se necesita realizar una recarga histórica, debe planificarse como una operación extraordinaria, revisando previamente los archivos, estados y datos almacenados en el simulador.

La protección de ejecución única está implementada en el proceso de envío histórico de ventas. La carga y el procesamiento histórico de costos también deben tratarse como operaciones de inicialización y no repetirse sin una decisión controlada.

### 6.5. Archivos de estado utilizados

La carga histórica utiliza los mismos estados que posteriormente se mantienen durante la operación diaria.

| Archivo | Función |
|---|---|
| `data/state/ventas_enviadas.json` | Registra las claves `sale_key` confirmadas como enviadas. |
| `data/state/ventas_historicas_completadas.json` | Registra que la carga histórica de ventas finalizó correctamente. |
| `data/processed/costos_productos.json` | Master oficial de costos unitarios. |

El archivo `ventas_enviadas.json` es compartido entre la carga histórica y el proceso diario. Por este motivo, no debe reemplazarse ni reiniciarse al comenzar las ejecuciones diarias.

### 6.6. Resultado de la carga histórica realizada

En la inicialización de pruebas se completaron las descargas, el procesamiento y el envío de costos y ventas.

**Resultado del histórico de costos:**

| Indicador | Resultado |
|---|---:|
| Áreas procesadas | 6 |
| Filas leídas | 446 |
| Productos incorporados | 423 |
| Duplicados omitidos | 17 |
| Incidencias | 0 |

Master generado:

`data/processed/costos_productos.json`

**Resultado del histórico de ventas:**

| Indicador | Resultado |
|---|---:|
| Período | 26/10/2026 al 25/11/2026 |
| Líneas procesadas | 11,499 |
| Comprobantes identificados | 1,543 |
| Campos generales completados | 198,143 |
| Costos encontrados | 11,499 |
| Costos pendientes | 0 |
| Costos ambiguos | 0 |
| Claves válidas | 11,499 |
| Eventos pendientes de envío | 11,499 |

**Resultado del envío histórico:**

| Indicador | Resultado |
|---|---:|
| Eventos recibidos | 11,499 |
| Eventos nuevos almacenados | 11,449 |
| Duplicados omitidos | 50 |
| Histórico marcado como completado | Sí |

Los 50 duplicados fueron identificados por el simulador y omitidos durante el almacenamiento.

### 6.7. Transición hacia la operación diaria

Una vez completada la carga histórica, no se deben volver a ejecutar los scripts `06_1` a `06_5` durante la operación normal.

A partir de ese momento, se utilizan exclusivamente los procesos diarios:

**Costos diarios:**

```powershell
node src/costos/01_descargar_costos.js
node src/costos/02_procesar_costos.js
```

**Ventas diarias:**

```powershell
node src/costos/03_descargar_ventas.js
node src/costos/04_procesar_ventas.js
node src/costos/05_enviar_ventas.js
```

El procesamiento diario de ventas debe ejecutarse después de actualizar los costos para utilizar el master más reciente.

El estado `data/state/ventas_enviadas.json` continúa acumulando las claves históricas y diarias, permitiendo identificar las ventas que ya fueron enviadas y evitar duplicaciones.

**La carga histórica es una etapa de inicialización. Los procesos diarios son los únicos que deben mantenerse activos durante la operación recurrente.**

## Instalación

Clonar el repositorio:

```powershell
git clone https://github.com/davidangelcb/zerrano.git
cd zerrano
```

Instalar las dependencias declaradas en el proyecto:

```powershell
npm install
```

Configurar las variables de entorno requeridas por el proyecto en un archivo `.env` local. No publicar credenciales, contraseñas ni tokens.

Variables utilizadas:

| Variable | Descripción |
|---|---|
| `ZERRANO_URL` | URL de acceso al sistema Zerrano. |
| `ZERRANO_USER` | Usuario de acceso. |
| `ZERRANO_PASSWORD` | Contraseña de acceso. |
| `HEADLESS` | Define si Playwright ejecuta el navegador en segundo plano. |
| `KARDEX_DIAS` | Cantidad de días para la descarga histórica. |
| `VENTAS_DIAS` | Cantidad de días para la descarga Ventas maximo 32 dias luego falla. |
| `COSTOS_DIAS` | Cantidad de días para la descarga costos unitarios maximo 32 dias luego falla. |

## Ejecución manual recurrente

Una vez terminada la carga histórica inicial, ejecutar los comandos desde la raíz del proyecto en este orden.

### Paso 1: descargar

```powershell
node src/01_descargar_kardex.js
```

### Paso 2: procesar

```powershell
node src/02_procesar_kardex.js
```

### Paso 3: enriquecer las ventas

```powershell
node src/02_5_enriquecer_ventas.js
```

Este proceso consulta la información de ventas y recetas en Zerrano y actualiza los eventos con el ingreso bruto atribuible a cada insumo.

### Paso 4: comprobar el simulador

```powershell
Invoke-RestMethod http://localhost:8095/health
```

La respuesta esperada debe indicar que el servicio está operativo.

### Paso 5: enviar

```powershell
node src/03_enviar_kardex.js
```

Si no existen movimientos pendientes, el proceso termina con el mensaje:

`No hay movimientos pendientes de envío.`

Las ejecuciones recurrentes deben utilizar el mismo archivo de estado y el mecanismo de deduplicación existente.

**Importante:** si se ejecuta nuevamente el proceso 2.5 sobre eventos ya enriquecidos, se debe revisar el comportamiento de los estados y resultados antes de realizar el envío. No se debe asumir que una ejecución repetida equivale a una nueva descarga o a un nuevo movimiento.

## Verificación del simulador

Para consultar el estado del servicio:

```powershell
Invoke-RestMethod http://localhost:8095/health
```

Para consultar el número de eventos almacenados, desde la terminal de Node.js o PowerShell:

```powershell
node -e "const d=require('C:/signoz-simulator/data/eventos.json'); console.log('Total almacenado:',Array.isArray(d)?d.length:'Revisar estructura del JSON')"
```

El resultado de referencia después de la carga histórica fue:

`Total almacenado: 52659`

Este número corresponde a la ejecución de prueba del 28/10/2026 y no debe considerarse un total permanente.

## Pruebas realizadas

### Prueba diaria del 20/10/2026

Con el archivo `kardex_2026-10-20.xlsx`:

| Indicador | Resultado |
|---|---:|
| Filas originales | 1,716 |
| Filas de subtotal excluidas | 247 |
| Eventos generados | 1,469 |
| Eventos enviados al simulador | 1,469 |
| Eventos nuevos almacenados | 1,469 |
| Duplicados omitidos en el primer envío | 0 |
| Pendientes al repetir el procesamiento | 0 |

También se ejecutó nuevamente el proceso de envío y no se encontraron movimientos pendientes.

### Prueba de carga histórica del 28/10/2026

Se descargó y procesó un histórico de 30 días. Tras corregir tres movimientos sin código interno, se completó el envío de 52,659 eventos en total, de acuerdo con el estado y los resultados del simulador.

### Pruebas del enriquecimiento de ventas

Se probaron distintos escenarios del módulo de Ventas y Recetas:

- Movimientos que no corresponden a ventas.
- Movimientos identificados con `(M)`.
- Productos individuales.
- Productos con presentaciones que contienen varios elementos.
- Productos asociados a recetas.
- Distribución del importe de venta entre los ingredientes de una receta.

En una prueba de cinco eventos se obtuvieron los siguientes resultados:

- Los movimientos no correspondientes a ventas fueron clasificados como `not_applicable`.
- El movimiento `(M)` fue clasificado como `not_applicable`.
- `PESCA BEURRE BLANC` obtuvo un `gross_revenue` de 4.50.
- `TARTAR DE LOMO` obtuvo un `gross_revenue` de 0.14.

Estos resultados validan los escenarios probados, pero no representan una validación exhaustiva de todos los productos y recetas del sistema.

Las pruebas se realizaron en el entorno local utilizado. La integración definitiva y la deduplicación en el collector de producción deben probarse por separado.

## Estado del proyecto

### Implementado y probado

- Descarga del Excel del Kardex.
- Descarga histórica de 30 días mediante el proceso 4.
- Procesamiento y normalización de filas.
- Exclusión de subtotales.
- Generación de eventos JSON.
- Asignación de identificadores alternativos cuando falta `COD. INTERNO`.
- Identificación de información de comprobantes y códigos de venta.
- Consulta de comprobantes, productos, presentaciones y recetas en Zerrano.
- Cálculo y distribución del ingreso bruto atribuible a los insumos en los escenarios probados.
- Clasificación de movimientos que no requieren enriquecimiento.
- Envío HTTP por lotes de hasta 100 eventos.
- Exclusión de campos internos del cuerpo enviado al simulador.
- Registro local de movimientos enviados.
- Detección de cero movimientos pendientes al repetir el envío.
- Carga histórica inicial completada en el simulador local.

### Pendiente de validación o implementación

- Verificar la deduplicación del simulador usando `movement_key`.
- Probar nuevas descargas con movimientos agregados y cambios en el orden de las filas.
- Validar que dos movimientos diferentes no generen la misma clave.
- Revisar los casos de enriquecimiento que presenten errores.
- Validar la repetición del proceso 2.5 y el tratamiento de eventos previamente enriquecidos.
- Programar las ejecuciones automáticas durante el día.
- Integrar el collector definitivo.
- Completar la validación de las reglas de costos y clasificación de uso del stock.
- Definir un procedimiento de recuperación ante fallos y recargas históricas.

## Consideraciones importantes

- No eliminar `data/state/movimientos_enviados.json` durante la operación normal.
- No publicar archivos `.env` ni otros archivos con credenciales.
- El simulador local es un entorno de pruebas, no la integración definitiva con SigNoz.
- La carga histórica inicial ya se realizó en el entorno de pruebas. No debe repetirse sin una decisión explícita y una revisión previa del estado.
- Antes de programar ejecuciones automáticas, validar el comportamiento ante fallos de red y nuevas descargas del Kardex.
- Los costos calculados son provisionales hasta confirmar la interpretación de los campos del reporte y las reglas de negocio.
- El `gross_revenue` representa el ingreso bruto distribuido entre los insumos según las reglas de enriquecimiento; no debe interpretarse como utilidad neta.
- La información de enriquecimiento se conserva en los archivos JSON, aunque algunos campos internos se excluyan del envío al simulador.