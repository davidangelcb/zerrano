
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');

// ======================================================
// 1. DIRECTORIOS
// ======================================================

const directorioVentas = path.resolve(
    __dirname, '../../data/raw/ventas'
);

const directorioCostos = path.resolve(
    __dirname, '../../data/processed'
);

const directorioSalida = path.resolve(
    __dirname, '../../data/processed/ventas'
);

const directorioEstado = path.resolve(
    __dirname, '../../data/state'
);

// ======================================================
// 2. FECHA DE PROCESAMIENTO
// ======================================================

const fechaHoy = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
}).format(new Date());

// ======================================================
// 3. ARCHIVOS
// ======================================================

const rutaExcel = path.join(
    directorioVentas,
    `ventas_detalladas_${fechaHoy}.xlsx`
);

const rutaCostos = path.join(
    directorioCostos,
    'costos_productos.json'
);

const archivoEventos = path.join(
    directorioSalida,
    `eventos_ventas_${fechaHoy}.json`
);

const archivoPendientes = path.join(
    directorioSalida,
    `eventos_nuevos_ventas_${fechaHoy}.json`
);

const archivoEstado = path.join(
    directorioEstado,
    'ventas_enviadas.json'
);

// Crear directorios si no existen
fs.mkdirSync(directorioSalida, { recursive: true });
fs.mkdirSync(directorioEstado, { recursive: true });

console.log('Fecha de procesamiento:', fechaHoy);
console.log('Excel:', rutaExcel);
console.log('Costos:', rutaCostos);
console.log('Eventos:', archivoEventos);
console.log('Pendientes:', archivoPendientes);

// ======================================================
// 4. VERIFICAR ARCHIVOS
// ======================================================

if (!fs.existsSync(rutaExcel)) {
    throw new Error(`No se encontró el Excel: ${rutaExcel}`);
}

if (!fs.existsSync(rutaCostos)) {
    throw new Error(`No se encontró el JSON de costos: ${rutaCostos}`);
}

// ======================================================
// 5. FUNCIONES AUXILIARES
// ======================================================

function texto(valor) {
    return String(valor ?? '').trim();
}

function normalizar(valor) {
    return texto(valor)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ');
}

function estaVacio(valor) {
    return valor === null ||
        valor === undefined ||
        String(valor).trim() === '';
}

// ======================================================
// 6. LEER EXCEL
// ======================================================

console.log('\nLeyendo Excel de ventas...');

const libro = XLSX.readFile(rutaExcel);

const hoja = libro.Sheets[libro.SheetNames[0]];

const filas = XLSX.utils.sheet_to_json(hoja, {
    defval: ''
});

console.log('Filas encontradas:', filas.length);

if (filas.length === 0) {
    throw new Error('El Excel no contiene filas de ventas.');
}

// ======================================================
// 7. LEER COSTOS
// ======================================================

console.log('\nLeyendo costos de productos...');

const costos = JSON.parse(
    fs.readFileSync(rutaCostos, 'utf8')
);

if (!Array.isArray(costos)) {
    throw new Error('El JSON de costos no contiene una lista válida.');
}

console.log('Productos con costo:', costos.length);

// ======================================================
// 8. CONSTRUIR ÍNDICE DE COSTOS
// ======================================================

const indiceCostos = new Map();

for (const costo of costos) {
    const clave = JSON.stringify([
        normalizar(costo.area),
        normalizar(costo.nombre),
        normalizar(costo.adicional)
    ]);

    if (!indiceCostos.has(clave)) {
        indiceCostos.set(clave, []);
    }

    indiceCostos.get(clave).push(costo);
}

// ======================================================
// 9. PROPAGAR DATOS GENERALES DEL COMPROBANTE
// ======================================================

console.log('\nPropagando datos generales de comprobantes...');

const columnasGenerales = [
    'Efectivo',
    'Efectivo Soles',
    'TC Soles',
    'Efectivo DOLARES',
    'TC DOLARES',
    'Visa',
    'Mastercard',
    'Yape',
    'Plin',
    'AMEX',
    'Propina',
    'Total pagado',
    'Venta (excl. impuestos)',
    'IGV 10.5%',
    'RC 10%',
    'Impuestos',
    'Venta (incl. impuestos)',
    'Descuento en venta',
    'Tipo descuento',
    'Método de Pago',
    'Fecha Facturación'
];

// Identificar cada comprobante
function obtenerClaveComprobante(fila) {
    return JSON.stringify([
        texto(fila['Tipo doc.']),
        texto(fila['Seri doc.']),
        texto(fila['Num. doc'])
    ]);
}

// Guardar los valores generales de cada comprobante
const datosComprobantes = new Map();

for (const fila of filas) {
    const clave = obtenerClaveComprobante(fila);

    if (!datosComprobantes.has(clave)) {
        datosComprobantes.set(clave, {});
    }

    const datos = datosComprobantes.get(clave);

    for (const columna of columnasGenerales) {
        if (
            estaVacio(datos[columna]) &&
            !estaVacio(fila[columna])
        ) {
            datos[columna] = fila[columna];
        }
    }
}

// Completar solamente los campos vacíos
let camposCompletados = 0;

const filasCompletas = filas.map(fila => {
    const nuevaFila = { ...fila };

    const clave = obtenerClaveComprobante(fila);

    const datos = datosComprobantes.get(clave);

    for (const columna of columnasGenerales) {
        if (
            estaVacio(nuevaFila[columna]) &&
            !estaVacio(datos[columna])
        ) {
            nuevaFila[columna] = datos[columna];
            camposCompletados++;
        }
    }

    return nuevaFila;
});

console.log('Comprobantes identificados:', datosComprobantes.size);
console.log('Campos generales completados:', camposCompletados);

// ======================================================
// 10. ASOCIAR COSTO UNITARIO
// ======================================================

console.log('\nAsociando costos unitarios...');

let costosEncontrados = 0;
let costosPendientes = 0;
let costosAmbiguos = 0;

const eventos = filasCompletas.map(fila => {
    const productoOriginal = texto(fila['Producto']);

    const partesProducto = productoOriginal.split(':');

    const nombreProducto = texto(partesProducto.shift());

    const adicionalProducto = texto(partesProducto.join(':'));

    const area = texto(fila['Area de produccion']);

    
const claveCosto = JSON.stringify([
    normalizar(area),
    normalizar(nombreProducto),
    normalizar(adicionalProducto)
]);

const coincidencias = indiceCostos.get(claveCosto) || [];

let costoUnitario = 0;

if (coincidencias.length === 1) {
    const valor = Number(coincidencias[0].costo);

    if (Number.isFinite(valor)) {
        costoUnitario = valor;
        costosEncontrados++;
    } else {
        costosPendientes++;
    }
} else if (coincidencias.length > 1) {
    costosPendientes++;
    costosAmbiguos++;
} else {
    costosPendientes++;
}


    // ==================================================
    // 11. CLAVE ÚNICA DE CADA LÍNEA DE VENTA
    // ==================================================
 

        const fechaPedido = texto(fila['Fecha pedido']) ||
            (
                texto(fila['Fecha']) && texto(fila['Hora'])
                    ? `${texto(fila['Fecha'])} ${texto(fila['Hora'])}`
                    : ''
            );

        const idProducto = texto(fila['ID Producto']) || 'EMPTYID';

        const claveVenta = JSON.stringify([
            texto(fila['Tipo doc.']),
            texto(fila['Seri doc.']),
            texto(fila['Num. doc']),
            idProducto,
            fechaPedido
        ]);

        return {
            ...fila,
            'ID Producto': idProducto,
            'Fecha pedido': fechaPedido,
            costo_unitario: costoUnitario,
            sale_key: claveVenta
        };
});

console.log('Costos encontrados:', costosEncontrados);
console.log('Costos pendientes:', costosPendientes);
console.log('Costos ambiguos:', costosAmbiguos);

// ======================================================
// 12. VALIDAR CLAVES DE VENTA
// ======================================================

console.log('\nValidando claves de ventas...');

const clavesInvalidas = eventos.filter(evento =>
    !texto(evento['Tipo doc.']) ||
    !texto(evento['Seri doc.']) ||
    !texto(evento['Num. doc']) ||
    !texto(evento['ID Producto']) ||
    !texto(evento['Fecha pedido'])
);

if (clavesInvalidas.length > 0) {
    console.log('Filas con claves incompletas:', clavesInvalidas.length);

    throw new Error(
        'Hay líneas de venta sin todos los campos necesarios para generar su clave.'
    );
}

console.log('Claves válidas:', eventos.length);

// ======================================================
// 13. LEER ESTADO DE VENTAS ENVIADAS
// ======================================================

console.log('\nLeyendo estado de ventas enviadas...');

let estado = {
    enviados: []
};

if (fs.existsSync(archivoEstado)) {
    estado = JSON.parse(
        fs.readFileSync(archivoEstado, 'utf8')
    );
}

if (
    !estado ||
    !Array.isArray(estado.enviados)
) {
    throw new Error(
        'El archivo ventas_enviadas.json no tiene una estructura válida.'
    );
}

const clavesEnviadas = new Set(
    estado.enviados.map(clave => String(clave))
);

console.log('Ventas previamente enviadas:', clavesEnviadas.size);

// ======================================================
// 14. IDENTIFICAR EVENTOS PENDIENTES
// ======================================================

const eventosPendientes = eventos.filter(evento =>
    !clavesEnviadas.has(evento.sale_key)
);

console.log('\nResultado del procesamiento:');
console.log('Total de líneas procesadas:', eventos.length);
console.log('Líneas previamente enviadas:', eventos.length - eventosPendientes.length);
console.log('Líneas pendientes de envío:', eventosPendientes.length);

// ======================================================
// 15. GUARDAR EVENTOS COMPLETOS
// ======================================================

fs.writeFileSync(
    archivoEventos,
    JSON.stringify(eventos, null, 2),
    'utf8'
);

console.log('\nEventos completos guardados correctamente.');

// ======================================================
// 16. GUARDAR EVENTOS PENDIENTES
// ======================================================

fs.writeFileSync(
    archivoPendientes,
    JSON.stringify(eventosPendientes, null, 2),
    'utf8'
);

console.log('Eventos pendientes guardados correctamente.');

// ======================================================
// 17. RESUMEN FINAL
// ======================================================

console.log('\n======================================');
console.log('PROCESAMIENTO DE VENTAS FINALIZADO');
console.log('======================================');

console.log('Total de eventos:', eventos.length);
console.log('Costos encontrados:', costosEncontrados);
console.log('Costos pendientes:', costosPendientes);
console.log('Eventos pendientes:', eventosPendientes.length);

console.log('\nArchivo completo:');
console.log(archivoEventos);

console.log('\nArchivo de pendientes:');
console.log(archivoPendientes);

console.log('\nEl estado de ventas enviadas NO fue modificado.');
