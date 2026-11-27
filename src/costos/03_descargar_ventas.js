
require('dotenv').config();

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL_LOGIN = process.env.ZERRANO_URL_MAIN;
const USUARIO = process.env.ZERRANO_USER;
const PASSWORD = process.env.ZERRANO_PASSWORD;
const HEADLESS = process.env.HEADLESS === 'true';

const DIR_RAW = path.resolve('data/raw');

function fechaLocal() {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const obtener = (tipo) =>
    partes.find(parte => parte.type === tipo).value;

  const anio = obtener('year');
  const mes = obtener('month');
  const dia = obtener('day');

  return {
    iso: `${anio}-${mes}-${dia}`,
    visible: `${dia}/${mes}/${anio}`,
  };
}


async function cerrarModales(page) {
    const botonesCerrar = page.locator(
        'button.modal-close.close'
    );

    // Cerrar todos los modales visibles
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


async function descargarDetalleVentas() {
  if (!URL_LOGIN || !USUARIO || !PASSWORD) {
    throw new Error('Faltan ZERRANO_URL_MAIN, ZERRANO_USER o ZERRANO_PASSWORD en .env');
  }

  fs.mkdirSync(DIR_RAW, { recursive: true });

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();

  page.setDefaultTimeout(20000);

  try {
    await iniciarSesion(page);


    await cerrarModales(page);
    // Entrar directamente al módulo Kardex.
    await page.goto(
      'http://zerrano.restaurant.pe/restaurant/#!/informes/ventas/todas',
      { waitUntil: 'domcontentloaded' }
    );
 

 

     await page.waitForTimeout(5000);
 
  // seleccionar rango y descargar
  // Abrir selector de fechas
 // Abrir selector
 // Abrir calendario
await page.locator('button[date-range-picker]').click();

await page.waitForSelector('.daterangepicker.show-calendar');

// Mover calendario derecho de diciembre a noviembre
await page.locator(
    '.daterangepicker .calendar.right th.prev'
).click();

await page.waitForTimeout(500);

const fechaInicio = page.locator(
  'input[name="daterangepicker_start"]'
);

const fechaFin = page.locator(
  'input[name="daterangepicker_end"]'
);

// Cambiar fecha inicial
await fechaInicio.fill('26/11/2026 12:00 AM');
await fechaInicio.press('Tab');

await page.waitForTimeout(500);

// Cambiar fecha final
await fechaFin.fill('26/11/2026 11:59 PM');
await fechaFin.press('Tab');

await page.waitForTimeout(1000);

// Diagnóstico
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
  await page.locator('button[date-range-picker]').getAttribute('value')
);

console.log(
  'Texto del botón:',
  await page.locator('button[date-range-picker]').innerText()
);
// Preparar carpeta de ventas
const DIR_VENTAS = path.join(DIR_RAW, 'ventas');
fs.mkdirSync(DIR_VENTAS, { recursive: true });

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
  page.waitForEvent('download'),
  botonExcel.click()
]);

const archivoDestino = path.join(
  DIR_VENTAS,
  `ventas_detalladas_${fechaLocal().iso}.xlsx`
);

await download.saveAs(archivoDestino);

console.log('Excel descargado correctamente:');
console.log(archivoDestino);
await page.waitForTimeout(1000); 

  

  } catch (error) {
    const captura = path.resolve('logs', 'error_reporteVentas.png');
    await page.screenshot({ path: captura, fullPage: true }).catch(() => {});
    console.error('Error al descargar el reporte:', error.message);
    console.error('Captura de diagnóstico:', captura);
    throw error;
  } finally {
    await browser.close();
  }
}

descargarDetalleVentas().catch(() => {
  process.exitCode = 1;
});
