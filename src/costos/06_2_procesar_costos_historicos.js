
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
require('dotenv').config();

const COSTOS_DIAS = Number(process.env.COSTOS_DIAS || 30);

const ROOT = path.resolve(__dirname, '../..');

const DIR_RAW = path.join(
    ROOT, 'data', 'raw', 'costos', 'historico', 'costos'
);

const DIR_PROCESSED = path.join(
    ROOT, 'data', 'processed'
);

const ARCHIVO_SALIDA = path.join(
    DIR_PROCESSED,
    'costos_productos.json'
);

const ARCHIVO_INCIDENCIAS = path.join(
    DIR_PROCESSED,
    'incidencias_costos_historicos.json'
);

const AREAS = [
    'COCINA',
    'BARRA',
    'CALIENTES',
    'CAVA',
    'Sevilla',
    'Cocina_Sevilla'
];

function obtenerPeriodoHistorico() {
    if (!Number.isInteger(COSTOS_DIAS) || COSTOS_DIAS < 1) {
        throw new Error(
            'COSTOS_DIAS debe ser un número entero mayor que cero.'
        );
    }

    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());

    const obtener = tipo =>
        Number(partes.find(p => p.type === tipo).value);

    const ayer = new Date(Date.UTC(
        obtener('year'),
        obtener('month') - 1,
        obtener('day') - 1
    ));

    const inicio = new Date(ayer);

    inicio.setUTCDate(
        inicio.getUTCDate() - COSTOS_DIAS
    );

    const formatoFecha = fecha =>
        fecha.toISOString().slice(0, 10);

    return `${formatoFecha(inicio)}_al_${formatoFecha(ayer)}`;
}

const PERIODO = obtenerPeriodoHistorico();

function normalizarTexto(valor) {
    return String(valor ?? '')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizarEncabezado(valor) {
    return normalizarTexto(valor)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function convertirNumero(valor) {
    if (typeof valor === 'number') {
        return Number.isFinite(valor) ? valor : 0;
    }

    let texto = normalizarTexto(valor);

    if (!texto) return 0;

    const negativo =
        texto.startsWith('(') && texto.endsWith(')');

    texto = texto
        .replace(/[()]/g, '')
        .replace(/\s/g, '')
        .replace(/,/g, '');

    const numero = Number(texto);

    if (!Number.isFinite(numero)) return 0;

    return negativo ? -numero : numero;
}

function separarProducto(productoOriginal) {
    const texto = normalizarTexto(productoOriginal);

    const posicion = texto.lastIndexOf(' -');

    if (posicion === -1) {
        return {
            nombre: texto,
            adicional: ''
        };
    }

    return {
        nombre: normalizarTexto(
            texto.substring(0, posicion)
        ),
        adicional: normalizarTexto(
            texto.substring(posicion + 2)
        )
    };
}

function calcularCostoUnitario({
    cantidadVendida,
    precioVenta,
    cantidadPrecioVenta,
    utilidadBruta
}) {
    if (cantidadVendida === 0) return 0;

    let costoUnitario = 0;

    if (precioVenta > 0) {
        costoUnitario =
            (cantidadPrecioVenta - utilidadBruta) /
            cantidadVendida;
    } else if (utilidadBruta < 0) {
        costoUnitario =
            Math.abs(utilidadBruta) /
            cantidadVendida;
    }

    return Math.max(
        0,
        Number(costoUnitario.toFixed(4))
    );
}

function guardarJson(archivo, contenido) {
    fs.mkdirSync(path.dirname(archivo), {
        recursive: true
    });

    const temporal = `${archivo}.tmp`;

    fs.writeFileSync(
        temporal,
        JSON.stringify(contenido, null, 2),
        'utf8'
    );

    fs.renameSync(temporal, archivo);
}

function buscarExcelHistorico(area) {
    const nombreArchivo =
        `costos_${area}_${PERIODO}.xls`;

    const archivo = path.join(
        DIR_RAW,
        area,
        nombreArchivo
    );

    if (!fs.existsSync(archivo)) {
        throw new Error(
            `Falta el Excel histórico del área ${area}: ${archivo}`
        );
    }

    const info = fs.statSync(archivo);

    if (info.size === 0) {
        throw new Error(
            `El Excel histórico está vacío: ${archivo}`
        );
    }

    return archivo;
}

function leerReporte(archivo, area) {
    const libro = XLSX.readFile(archivo);

    if (!libro.SheetNames.length) {
        throw new Error(
            `El Excel no contiene hojas: ${archivo}`
        );
    }

    const hoja = libro.Sheets[libro.SheetNames[0]];

    const filas = XLSX.utils.sheet_to_json(hoja, {
        header: 1,
        defval: ''
    });

    const indiceEncabezado = filas.findIndex(fila => {
        const encabezados = fila.map(normalizarEncabezado);

        return (
            encabezados.includes('producto') &&
            encabezados.includes('cantidad vendida') &&
            encabezados.includes('utilidad bruta')
        );
    });

    if (indiceEncabezado === -1) {
        throw new Error(
            `No se encontraron los encabezados esperados en ${archivo}`
        );
    }

    const encabezados = filas[indiceEncabezado]
        .map(normalizarEncabezado);

    const indices = {
        producto: encabezados.indexOf('producto'),
        cantidadVendida: encabezados.indexOf('cantidad vendida'),
        precioVenta: encabezados.indexOf('precio venta'),
        cantidadPrecioVenta: encabezados.indexOf('cantidad x p.v'),
        utilidadBruta: encabezados.indexOf('utilidad bruta')
    };

    for (const [campo, indice] of Object.entries(indices)) {
        if (indice === -1) {
            throw new Error(
                `Falta la columna ${campo} en ${archivo}`
            );
        }
    }

    return filas.slice(indiceEncabezado + 1).map(fila => ({
        area,
        productoOriginal: normalizarTexto(
            fila[indices.producto]
        ),
        cantidadVendida: convertirNumero(
            fila[indices.cantidadVendida]
        ),
        precioVenta: convertirNumero(
            fila[indices.precioVenta]
        ),
        cantidadPrecioVenta: convertirNumero(
            fila[indices.cantidadPrecioVenta]
        ),
        utilidadBruta: convertirNumero(
            fila[indices.utilidadBruta]
        )
    }));
}

async function main() {
    console.log('====================================');
    console.log('CARGA INICIAL HISTÓRICA DE COSTOS');
    console.log('====================================');
    console.log('Período:', PERIODO);

    // No sobrescribir accidentalmente un master existente.
    if (fs.existsSync(ARCHIVO_SALIDA)) {
        throw new Error(
            `Ya existe el master: ${ARCHIVO_SALIDA}. ` +
            'No se sobrescribirá automáticamente.'
        );
    }

    // Validar los seis archivos antes de procesar.
    const archivos = {};

    for (const area of AREAS) {
        archivos[area] = buscarExcelHistorico(area);
        console.log(
            `Excel validado: ${path.basename(archivos[area])}`
        );
    }

    const productosMap = new Map();
    const incidencias = [];

    let totalFilas = 0;
    let totalNuevos = 0;
    let totalDuplicados = 0;
    let totalInvalidos = 0;

    for (const area of AREAS) {
        console.log(`\nProcesando área: ${area}`);

        const archivo = archivos[area];
        const filas = leerReporte(archivo, area);

        let nuevosArea = 0;
        let duplicadosArea = 0;
        let invalidosArea = 0;

        const productosDelExcel = new Set();

        for (const fila of filas) {
            totalFilas++;

            const {
                productoOriginal,
                cantidadVendida,
                precioVenta,
                cantidadPrecioVenta,
                utilidadBruta
            } = fila;

            if (!productoOriginal) continue;

            if (
                normalizarEncabezado(productoOriginal) === 'totales'
            ) {
                continue;
            }

            const { nombre, adicional } =
                separarProducto(productoOriginal);

            if (!nombre) {
                invalidosArea++;
                totalInvalidos++;

                incidencias.push({
                    archivo: path.basename(archivo),
                    area,
                    producto_original: productoOriginal,
                    motivo: 'nombre_producto_vacio'
                });

                continue;
            }

            const clave = JSON.stringify([
                area,
                nombre,
                adicional
            ]);

            if (productosDelExcel.has(clave)) {
                duplicadosArea++;
                totalDuplicados++;
                continue;
            }

            productosDelExcel.add(clave);

            const costo = calcularCostoUnitario({
                cantidadVendida,
                precioVenta,
                cantidadPrecioVenta,
                utilidadBruta
            });

            productosMap.set(clave, {
                area,
                nombre,
                adicional,
                costo
            });

            nuevosArea++;
            totalNuevos++;
        }

        console.log(`Filas leídas: ${filas.length}`);
        console.log(`Productos nuevos: ${nuevosArea}`);
        console.log(`Duplicados omitidos: ${duplicadosArea}`);
        console.log(`Nombres inválidos: ${invalidosArea}`);
    }

    const productosFinales = Array.from(
        productosMap.values()
    );

    if (productosFinales.length === 0) {
        throw new Error(
            'No se encontraron productos. No se generó el master.'
        );
    }

    // Crear el master oficial.
    guardarJson(
        ARCHIVO_SALIDA,
        productosFinales
    );

    guardarJson(
        ARCHIVO_INCIDENCIAS,
        incidencias
    );

    console.log('\n====================================');
    console.log('CARGA HISTÓRICA FINALIZADA');
    console.log('====================================');
    console.log(`Filas leídas: ${totalFilas}`);
    console.log(`Productos en master: ${productosFinales.length}`);
    console.log(`Productos incorporados: ${totalNuevos}`);
    console.log(`Duplicados omitidos: ${totalDuplicados}`);
    console.log(`Incidencias: ${totalInvalidos}`);
    console.log(`Master: ${ARCHIVO_SALIDA}`);
}

main().catch(error => {
    console.error('\nError procesando costos históricos:');
    console.error(error.message);
    process.exitCode = 1;
});
