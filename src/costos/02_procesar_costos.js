
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const ROOT = path.resolve(__dirname, '../..');

const DIR_RAW = path.join(ROOT, 'data', 'raw', 'costos');
const DIR_PROCESSED = path.join(ROOT, 'data', 'processed');


const crypto = require('crypto');

const ARCHIVO_ESTADO = path.join(
    ROOT,
    'data',
    'state',
    'costos_estado.json'
);

const ARCHIVO_SALIDA = path.join(
    DIR_PROCESSED,
    'costos_productos.json'
);

const ARCHIVO_INCIDENCIAS = path.join(
    DIR_PROCESSED,
    'incidencias_costos.json'
);

function obtenerHashArchivo(archivo) {
    const contenido = fs.readFileSync(archivo);

    return crypto
        .createHash('sha256')
        .update(contenido)
        .digest('hex');
}

function cargarJson(archivo, valorInicial) {
    if (!fs.existsSync(archivo)) {
        return valorInicial;
    }

    return JSON.parse(
        fs.readFileSync(archivo, 'utf8')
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

const AREAS = [
    'COCINA',
    'BARRA',
    'CALIENTES',
    'CAVA',
    'Sevilla',
    'Cocina_Sevilla'
];

// Normaliza textos y encabezados.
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

// Convierte números del Excel, por ejemplo:
// 12,075.00
// -1,376.59
// 735
function convertirNumero(valor) {
    if (typeof valor === 'number') {
        return Number.isFinite(valor) ? valor : 0;
    }

    let texto = normalizarTexto(valor);

    if (!texto) return 0;

    const negativo = texto.startsWith('(') && texto.endsWith(')');

    texto = texto
        .replace(/[()]/g, '')
        .replace(/\s/g, '')
        .replace(/,/g, '');

    const numero = Number(texto);

    if (!Number.isFinite(numero)) {
        return 0;
    }

    return negativo ? -numero : numero;
}

// Separa el nombre y el adicional.
// El último " - " es el separador.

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
        nombre: normalizarTexto(texto.substring(0, posicion)),
        adicional: normalizarTexto(texto.substring(posicion + 2))
    };
}


// Calcula el costo unitario según las reglas acordadas.
function calcularCostoUnitario({
    cantidadVendida,
    precioVenta,
    cantidadPrecioVenta,
    utilidadBruta
}) {
    if (cantidadVendida === 0) {
        return 0;
    }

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

// Encuentra el Excel más reciente de un área.
function buscarExcel(area) {
    const directorio = path.join(DIR_RAW, area);

    if (!fs.existsSync(directorio)) {
        throw new Error(`No existe el directorio: ${directorio}`);
    }

    const archivos = fs.readdirSync(directorio)
        .filter(nombre => {
            const nombreLower = nombre.toLowerCase();

            return (
                nombreLower.startsWith(`costos_${area.toLowerCase()}_`) &&
                /\.(xls|xlsx)$/i.test(nombre)
            );
        })
        .sort()
        .reverse();

    if (archivos.length === 0) {
        throw new Error(`No se encontró Excel para el área ${area}`);
    }

    return path.join(directorio, archivos[0]);
}

// Lee las filas del Excel y detecta dinámicamente los encabezados.
function leerReporte(archivo, area) {
    const libro = XLSX.readFile(archivo);

    if (!libro.SheetNames.length) {
        throw new Error(`El Excel no contiene hojas: ${archivo}`);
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
        productoOriginal: normalizarTexto(fila[indices.producto]),
        cantidadVendida: convertirNumero(fila[indices.cantidadVendida]),
        precioVenta: convertirNumero(fila[indices.precioVenta]),
        cantidadPrecioVenta: convertirNumero(
            fila[indices.cantidadPrecioVenta]
        ),
        utilidadBruta: convertirNumero(fila[indices.utilidadBruta])
    }));
}


async function main() {
    fs.mkdirSync(DIR_PROCESSED, { recursive: true });
    fs.mkdirSync(path.dirname(ARCHIVO_ESTADO), {
        recursive: true
    });

    // Cargar base maestra existente.
    const productosAnteriores = cargarJson(
        ARCHIVO_SALIDA,
        []
    );

    // Cargar control de Excel procesados.
    const estado = cargarJson(
        ARCHIVO_ESTADO,
        {}
    );

    // Mapa de productos existentes.
    const productosMap = new Map();

    for (const producto of productosAnteriores) {
        const clave = JSON.stringify([
            producto.area,
            producto.nombre,
            producto.adicional
        ]);

        productosMap.set(clave, producto);
    }

    const incidencias = [];
    const estadoNuevo = { ...estado };

    let totalNuevos = 0;
    let totalActualizados = 0;
    let totalOmitidos = 0;

    for (const area of AREAS) {
        console.log(`\nProcesando área: ${area}`);

        const archivo = buscarExcel(area);
        const nombreArchivo = path.basename(archivo);
        const hash = obtenerHashArchivo(archivo);

        const estadoAnterior = estado[area];

        // Si el contenido es idéntico, no recalculamos.
        if (
            estadoAnterior &&
            estadoAnterior.sha256 === hash
        ) {
            console.log(
                `Excel sin cambios: ${nombreArchivo}`
            );

            estadoNuevo[area] = {
                archivo: nombreArchivo,
                sha256: hash,
                procesado_en: estadoAnterior.procesado_en
            };

            continue;
        }

        console.log(`Excel nuevo o modificado: ${nombreArchivo}`);

        const filas = leerReporte(archivo, area);

        let nuevosArea = 0;
        let actualizadosArea = 0;
        let duplicadosArea = 0;
        let invalidosArea = 0;

        // Evita procesar dos veces el mismo producto
        // dentro del mismo Excel.
        const productosDelExcel = new Set();

        for (const fila of filas) {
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

                incidencias.push({
                    archivo: nombreArchivo,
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

            // Duplicados dentro del mismo Excel.
            if (productosDelExcel.has(clave)) {
                duplicadosArea++;
                continue;
            }

            productosDelExcel.add(clave);

            const costo = calcularCostoUnitario({
                cantidadVendida,
                precioVenta,
                cantidadPrecioVenta,
                utilidadBruta
            });

            const productoExistente = productosMap.get(clave);

            const productoNuevo = {
                area,
                nombre,
                adicional,
                costo
            };

            if (productoExistente) {
                if (productoExistente.costo !== costo) {
                    actualizadosArea++;
                    totalActualizados++;
                } else {
                    duplicadosArea++;
                }

                // Actualizar el producto existente.
                productosMap.set(clave, productoNuevo);

            } else {
                // Crear producto nuevo.
                productosMap.set(clave, productoNuevo);

                nuevosArea++;
                totalNuevos++;
            }
        }

        totalOmitidos += duplicadosArea;

        console.log(`Productos nuevos: ${nuevosArea}`);
        console.log(`Productos actualizados: ${actualizadosArea}`);
        console.log(`Duplicados omitidos: ${duplicadosArea}`);
        console.log(`Nombres vacíos: ${invalidosArea}`);

        // Registrar el Excel procesado.
        estadoNuevo[area] = {
            archivo: nombreArchivo,
            sha256: hash,
            procesado_en: new Date().toISOString()
        };
    }

    // Guardar todos los productos, incluidos los que
    // no aparecieron en los Excel de esta ejecución.
    const productosFinales = Array.from(
        productosMap.values()
    );

    guardarJson(
        ARCHIVO_SALIDA,
        productosFinales
    );

    guardarJson(
        ARCHIVO_INCIDENCIAS,
        incidencias
    );

    guardarJson(
        ARCHIVO_ESTADO,
        estadoNuevo
    );

    console.log('\n====================================');
    console.log('ACTUALIZACIÓN DE COSTOS FINALIZADA');
    console.log('====================================');
    console.log(`Total de productos: ${productosFinales.length}`);
    console.log(`Productos nuevos: ${totalNuevos}`);
    console.log(`Productos actualizados: ${totalActualizados}`);
    console.log(`Duplicados omitidos: ${totalOmitidos}`);
    console.log(`Incidencias: ${incidencias.length}`);
}


main().catch(error => {
    console.error('\nError procesando los costos:');
    console.error(error.message);
    process.exitCode = 1;
});
