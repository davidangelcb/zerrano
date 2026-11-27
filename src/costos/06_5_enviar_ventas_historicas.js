
require('dotenv').config();

const fs = require('fs');
const path = require('path');

const VENTAS_DIAS = Number(process.env.VENTAS_DIAS || 30);

function obtenerPeriodoHistorico() {
    if (!Number.isInteger(VENTAS_DIAS) || VENTAS_DIAS < 1) {
        throw new Error(
            'VENTAS_DIAS debe ser un número entero mayor que cero.'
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
        inicio.getUTCDate() - VENTAS_DIAS
    );

    const formatoFecha = fecha =>
        fecha.toISOString().slice(0, 10);

    return {
        inicio: formatoFecha(inicio),
        fin: formatoFecha(ayer),
        periodo: `${formatoFecha(inicio)}_al_${formatoFecha(ayer)}`
    };
}

const { periodo } = obtenerPeriodoHistorico();

const directorioHistorico = path.join(
    __dirname,
    '..',
    '..',
    'data',
    'processed',
    'ventas',
    'historico'
);

const directorioEstado = path.join(
    __dirname,
    '..',
    '..',
    'data',
    'state'
);

const archivoEntrada = path.join(
    directorioHistorico,
    `eventos_nuevos_ventas_${periodo}.json`
);

const archivoEstado = path.join(
    directorioEstado,
    'ventas_enviadas.json'
);

const archivoHistoricoCompletado = path.join(
    directorioEstado,
    'ventas_historicas_completadas.json'
);

const URL_COLECTOR = 'http://localhost:8095/v1/sales/events';
const TAMANO_LOTE = 100;

function guardarEstado(estado) {
    fs.mkdirSync(directorioEstado, { recursive: true });

    const temporal = `${archivoEstado}.tmp`;

    fs.writeFileSync(
        temporal,
        JSON.stringify(estado, null, 2),
        'utf8'
    );

    fs.renameSync(temporal, archivoEstado);
}

async function main() {
    console.log('======================================');
    console.log('ENVÍO HISTÓRICO DE VENTAS');
    console.log('======================================');
    console.log(`Período: ${periodo}`);
    console.log(`Días configurados: ${VENTAS_DIAS}`);


    if (fs.existsSync(archivoHistoricoCompletado)) {
        const registro = JSON.parse(
            fs.readFileSync(archivoHistoricoCompletado, 'utf8')
        );

        console.log('\n======================================');
        console.log('HISTÓRICO YA COMPLETADO');
        console.log('======================================');
        console.log(`Período registrado: ${registro.periodo}`);
        console.log(`Eventos procesados: ${registro.totalEventos}`);
        console.log('No se realizará un nuevo envío.');

        return;
    }

    if (!fs.existsSync(archivoEntrada)) {
        throw new Error(`No existe el archivo: ${archivoEntrada}`);
    }

    const eventos = JSON.parse(
        fs.readFileSync(archivoEntrada, 'utf8')
    );

    if (!Array.isArray(eventos)) {
        throw new Error(
            'El archivo no contiene una lista válida de ventas.'
        );
    }

    if (eventos.length === 0) {
        console.log('No hay ventas históricas pendientes.');
        return;
    }

    for (const [indice, evento] of eventos.entries()) {
        if (!evento.sale_key) {
            throw new Error(
                `La venta de la posición ${indice} no tiene sale_key.`
            );
        }
    }

    let estado = { enviados: [] };

    if (fs.existsSync(archivoEstado)) {
        estado = JSON.parse(
            fs.readFileSync(archivoEstado, 'utf8')
        );
    }

    if (!Array.isArray(estado.enviados)) {
        throw new Error(
            'El archivo de estado no contiene una lista válida de enviados.'
        );
    }

    const clavesEnviadas = new Set(estado.enviados);

    const pendientes = eventos.filter(
        evento => !clavesEnviadas.has(evento.sale_key)
    );

    if (pendientes.length === 0) {
        console.log('Todas las ventas históricas ya figuran como enviadas.');
        return;
    }

    console.log(`Archivo: ${archivoEntrada}`);
    console.log(`Eventos históricos: ${eventos.length}`);
    console.log(`Ventas pendientes por enviar: ${pendientes.length}`);

    let totalRecibidos = 0;
    let totalNuevos = 0;
    let totalDuplicados = 0;

    for (let i = 0; i < pendientes.length; i += TAMANO_LOTE) {
        const lote = pendientes.slice(i, i + TAMANO_LOTE);

        const numeroLote = Math.floor(i / TAMANO_LOTE) + 1;

        const respuesta = await fetch(URL_COLECTOR, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(lote)
        });

        const textoRespuesta = await respuesta.text();

        let resultado;

        try {
            resultado = JSON.parse(textoRespuesta);
        } catch {
            throw new Error(
                `El lote ${numeroLote} recibió una respuesta que no es JSON. ` +
                'No se marcará como enviado.'
            );
        }

        if (!respuesta.ok) {
            throw new Error(
                `Falló el lote ${numeroLote}: ${textoRespuesta}. ` +
                'No se marcará como enviado.'
            );
        }

        const recibidos = resultado.recibidos;
        const nuevos = resultado.nuevos;
        const duplicados = resultado.duplicadosOmitidos;

        if (
            recibidos !== lote.length ||
            !Number.isInteger(nuevos) ||
            !Number.isInteger(duplicados) ||
            nuevos + duplicados !== lote.length
        ) {
            throw new Error(
                `El lote ${numeroLote} no tiene una confirmación completa. ` +
                `Esperados: ${lote.length}. Respuesta: ${textoRespuesta}. ` +
                'No se marcará este lote como enviado.'
            );
        }

        for (const evento of lote) {
            clavesEnviadas.add(evento.sale_key);
        }

        estado.enviados = [...clavesEnviadas];
        guardarEstado(estado);

        totalRecibidos += recibidos;
        totalNuevos += nuevos;
        totalDuplicados += duplicados;

        console.log(
            `Lote ${numeroLote}: ${recibidos} recibidos, ` +
            `${nuevos} nuevos, ${duplicados} duplicados omitidos. ` +
            'Estado guardado.'
        );
    }

    console.log('\nEnvío histórico terminado.');
    console.log(`Total recibido por el simulador: ${totalRecibidos}`);
    console.log(`Eventos nuevos almacenados: ${totalNuevos}`);
    console.log(`Duplicados omitidos: ${totalDuplicados}`);
    console.log(`Claves registradas en: ${archivoEstado}`);

    guardarEstado(estado);

    fs.writeFileSync(
        archivoHistoricoCompletado,
        JSON.stringify({
            periodo,
            diasConfigurados: VENTAS_DIAS,
            totalEventos: eventos.length,
            totalRecibidos,
            totalNuevos,
            totalDuplicados,
            fechaCompletado: new Date().toISOString()
        }, null, 2),
        'utf8'
    );

    console.log('Histórico marcado como completado.');
}

main().catch(error => {
    console.error('\nError durante el envío:', error.message);
    process.exitCode = 1;
});
