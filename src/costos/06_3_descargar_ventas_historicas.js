
require('dotenv').config();

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL_LOGIN = process.env.ZERRANO_URL_MAIN;
const USUARIO = process.env.ZERRANO_USER;
const PASSWORD = process.env.ZERRANO_PASSWORD;
const HEADLESS = process.env.HEADLESS === 'true';
const VENTAS_DIAS = Number(process.env.VENTAS_DIAS || 30);

function obtenerPeriodoHistorico() {
    if (!Number.isInteger(VENTAS_DIAS) || VENTAS_DIAS < 1) {
        throw new Error('VENTAS_DIAS debe ser un número entero mayor que cero.');
    }

    const hoy = new Date();

    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(hoy);

    const obtener = (tipo) =>
        Number(partes.find(p => p.type === tipo).value);

    // Fecha local de Lima, sin depender de la zona horaria de Windows
    const ayer = new Date(Date.UTC(
        obtener('year'),
        obtener('month') - 1,
        obtener('day') - 1
    ));

    const inicio = new Date(ayer);
    inicio.setUTCDate(inicio.getUTCDate() - VENTAS_DIAS);

    const formatoFecha = (fecha) =>
        fecha.toISOString().slice(0, 10);

    const formatoVisible = (fecha) => {
        const [anio, mes, dia] = formatoFecha(fecha).split('-');
        return `${dia}/${mes}/${anio}`;
    };

    return {
        fechaInicio: `${formatoVisible(inicio)} 12:00 AM`,
        fechaFin: `${formatoVisible(ayer)} 11:59 PM`,
        periodo: `${formatoFecha(inicio)}_al_${formatoFecha(ayer)}`
    };
}

const DIR_RAW = path.resolve('data/raw');
const DIR_VENTAS = path.join(DIR_RAW, 'ventas', 'historico');

async function cerrarModales(page) {
    const botonesCerrar = page.locator('button.modal-close.close');

    for (let i = 0; i < 5; i++) {
        const cantidad = await botonesCerrar.count();

        if (cantidad === 0) break;

        let cerrado = false;

        for (let j = 0; j < cantidad; j++) {
            const boton = botonesCerrar.nth(j);

            if (await boton.isVisible()) {
                await boton.click();
                await page.waitForTimeout(500);
                cerrado = true;
                break;
            }
        }

        if (!cerrado) break;
    }

    console.log('Modales pendientes:', await botonesCerrar.count());
}

async function iniciarSesion(page) {
    await page.goto(URL_LOGIN, {
        waitUntil: 'domcontentloaded'
    });

    await page.waitForTimeout(1500);

    if (page.url().includes('#!/login')) {
        const campoUsuario = page.locator(
            'input[name="usuario_nick"]'
        );

        const campoPassword = page.locator(
            'input[type="password"]'
        );

        await campoUsuario.waitFor({
            state: 'visible',
            timeout: 15000
        });

        await campoUsuario.fill(USUARIO);
        await campoPassword.fill(PASSWORD);

        const botonLogin = page.getByRole('button', {
            name: /iniciar sesión|iniciar sesion|ingresar|entrar|login/i
        }).first();

        await botonLogin.click();
        await page.waitForTimeout(3000);
    }

    console.log('Página después del inicio de sesión:', page.url());

    if (page.url().includes('#!/login')) {
        throw new Error('El inicio de sesión no se completó.');
    }
}

async function descargarVentasHistoricas() {
    if (!URL_LOGIN || !USUARIO || !PASSWORD) {
        throw new Error(
            'Faltan ZERRANO_URL_MAIN, ZERRANO_USER o ZERRANO_PASSWORD en .env'
        );
    }

    fs.mkdirSync(DIR_VENTAS, { recursive: true });
    fs.mkdirSync(path.resolve('logs'), { recursive: true });

    const browser = await chromium.launch({
        headless: HEADLESS
    });

    const context = await browser.newContext({
        acceptDownloads: true
    });

    const page = await context.newPage();
    page.setDefaultTimeout(20000);

    try {
        const { fechaInicio: FECHA_INICIO, fechaFin: FECHA_FIN, periodo: PERIODO } =
    obtenerPeriodoHistorico();
    
        console.log('====================================');
        console.log('DESCARGA HISTÓRICA DE VENTAS');
        console.log('====================================');
        console.log('Período:', PERIODO);

        await iniciarSesion(page);
        await cerrarModales(page);

        await page.goto(
            'http://zerrano.restaurant.pe/restaurant/#!/informes/ventas/todas',
            { waitUntil: 'domcontentloaded' }
        );

        await page.waitForTimeout(5000);

        // Abrir selector de fechas
        await page.locator('button[date-range-picker]').click();

        await page.waitForSelector('.daterangepicker.show-calendar');

        const fechaInicio = page.locator(
            'input[name="daterangepicker_start"]'
        );

        const fechaFin = page.locator(
            'input[name="daterangepicker_end"]'
        );

        // Establecer fecha inicial
        await fechaInicio.fill(FECHA_INICIO);
        await fechaInicio.press('Tab');

        // Establecer fecha final
        await fechaFin.fill(FECHA_FIN);
        await fechaFin.press('Tab');

        await page.waitForTimeout(1000);

        // Diagnóstico del rango
        console.log(
            'Fecha inicial:',
            await fechaInicio.inputValue()
        );

        console.log(
            'Fecha final:',
            await fechaFin.inputValue()
        );

        console.log(
            'Aplicar habilitado:',
            await page.locator('.daterangepicker .applyBtn').isEnabled()
        );

        await page.locator('.daterangepicker .applyBtn').click();

        await page.waitForTimeout(2000);

        console.log(
            'Rango aplicado:',
            await page.locator('button[date-range-picker').getAttribute('value')
                .catch(() => null)
        );

        console.log(
            'Texto del botón:',
            await page.locator('button[date-range-picker]').innerText()
        );

        // Abrir menú Descargar
        const botonDescargar = page.locator(
            'button[uib-dropdown-toggle]'
        ).filter({ hasText: 'Descargar' });

        await botonDescargar.click();
        await page.waitForTimeout(500);

        // Seleccionar Detallado por venta
        const botonExcel = page.locator(
            'a[ng-click="vm.fnDescargarNuevoInformeVentasDetallado(\'excel\')"]'
        );

        await botonExcel.waitFor({
            state: 'visible',
            timeout: 10000
        });

        console.log('Opción Detallado por venta visible');

        // Descargar Excel
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 120000 }),
            botonExcel.click()
        ]);

        const archivoDestino = path.join(
            DIR_VENTAS,
            `ventas_detalladas_${PERIODO}.xlsx`
        );

        await download.saveAs(archivoDestino);

        console.log('Excel histórico descargado correctamente:');
        console.log(archivoDestino);

    } catch (error) {
        const captura = path.resolve(
            'logs',
            'error_ventas_historicas.png'
        );

        await page.screenshot({
            path: captura,
            fullPage: true
        }).catch(() => {});

        console.error('Error al descargar ventas históricas:', error.message);
        console.error('Captura de diagnóstico:', captura);

        throw error;

    } finally {
        await browser.close();
    }
}

descargarVentasHistoricas().catch(() => {
    process.exitCode = 1;
});
