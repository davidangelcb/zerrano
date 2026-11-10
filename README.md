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