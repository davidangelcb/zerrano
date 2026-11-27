
require('dotenv').config();

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL_LOGIN = process.env.ZERRANO_URL_MAIN;
const USUARIO = process.env.ZERRANO_USER;
const PASSWORD = process.env.ZERRANO_PASSWORD;
const HEADLESS = process.env.HEADLESS === 'true';

const DIR_RAW = path.resolve('data/raw/costos/historico');

function obtenerRangoHistorico() {
    const partes = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const obtener = tipo =>
        Number(partes.find(p => p.type === tipo).value);

    // Hoy, calculado usando la fecha local de Lima
    const hoy = new Date(Date.UTC(
        obtener('year'),
        obtener('month') - 1,
        obtener('day')
    ));

    // El período termina ayer
    const fin = new Date(hoy);
    fin.setUTCDate(fin.getUTCDate() - 1);

    // 30 días calendario, incluyendo ayer
    const inicio = new Date(fin);
    inicio.setUTCDate(inicio.getUTCDate() - 29);

    const formato = fecha => {
        const dia = String(fecha.getUTCDate()).padStart(2, '0');
        const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
        const anio = fecha.getUTCFullYear();

        return {
            iso: `${anio}-${mes}-${dia}`,
            visible: `${dia}/${mes}/${anio}`,
        };
    };

    return {
        inicio: formato(inicio),
        fin: formato(fin),
    };
}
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

function obtenerRangoHistorico() {
    const partes = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const obtener = tipo =>
        Number(partes.find(p => p.type === tipo).value);

    // Hoy, calculado usando la fecha local de Lima
    const hoy = new Date(Date.UTC(
        obtener('year'),
        obtener('month') - 1,
        obtener('day')
    ));

    // El período termina ayer
    const fin = new Date(hoy);
    fin.setUTCDate(fin.getUTCDate() - 1);

    // 30 días calendario, incluyendo ayer
    const COSTOS_DIAS = Number(process.env.COSTOS_DIAS || 30);

    if (!Number.isInteger(COSTOS_DIAS) || COSTOS_DIAS < 1) {
        throw new Error('COSTOS_DIAS debe ser un número entero mayor que cero.');
    }

    const inicio = new Date(fin);
    inicio.setUTCDate(inicio.getUTCDate() - COSTOS_DIAS);

    const formato = fecha => {
        const dia = String(fecha.getUTCDate()).padStart(2, '0');
        const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
        const anio = fecha.getUTCFullYear();

        return {
            iso: `${anio}-${mes}-${dia}`,
            visible: `${dia}/${mes}/${anio}`,
        };
    };

    return {
        inicio: formato(inicio),
        fin: formato(fin),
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


async function descargarVentasPorArea() {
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
      'http://zerrano.restaurant.pe/restaurant/#!/informes/ventas/area',
      { waitUntil: 'domcontentloaded' }
    );
 

 

     await page.waitForTimeout(5000);

     const rango = obtenerRangoHistorico();

console.log('Rango histórico:');
console.log('Desde:', rango.inicio.visible);
console.log('Hasta:', rango.fin.visible);

// Abrir calendario
await page.locator('button[date-range-picker]').click();

await page.waitForSelector('.daterangepicker.show-calendar');

const fechaInicio = page.locator(
    'input[name="daterangepicker_start"]'
);

const fechaFin = page.locator(
    'input[name="daterangepicker_end"]'
);

// Llenar fechas directamente
await fechaInicio.fill(`${rango.inicio.visible} 12:00 AM`);
await fechaInicio.press('Tab');

await fechaFin.fill(`${rango.fin.visible} 11:59 PM`);
await fechaFin.press('Tab');

// Diagnóstico
console.log('Fecha inicial:', await fechaInicio.inputValue());
console.log('Fecha final:', await fechaFin.inputValue());

console.log(
    'Aplicar habilitado:',
    await page.locator('.daterangepicker .applyBtn').isEnabled()
);

// Aplicar
await page.locator('.daterangepicker .applyBtn').click();

await page.waitForTimeout(2000);
  // Abrir selector de áreas
 
const AREAS = [
    { nombre: 'COCINA', id: '1' },
    { nombre: 'BARRA', id: '2' },
    { nombre: 'CALIENTES', id: '3' },
    { nombre: 'CAVA', id: '4' },
    { nombre: 'Sevilla', id: '9' },
    { nombre: 'Cocina_Sevilla', id: '10' }
];

// Activar incluir costos
const checkboxCostos = page.locator(
    'input[ng-model="vm.filtroCostos"]'
);

const contenedorCheckbox = checkboxCostos.locator('xpath=..');

if (!(await checkboxCostos.isChecked())) {
    await contenedorCheckbox.click();
}

await page.waitForFunction(() => {
    const checkbox = document.querySelector(
        'input[ng-model="vm.filtroCostos"]'
    );

    return checkbox && checkbox.checked;
});

console.log('Inclusión de costos activada');

// Preparar carpeta de descargas
const fecha = `${rango.inicio.iso}_al_${rango.fin.iso}`;

for (const area of AREAS) {

    console.log(`\nProcesando área: ${area.nombre}`);

    // Seleccionar área
    await page.locator('.ui-select-toggle').nth(2).click();

    await page.getByRole('link', {
        name: area.nombre,
        exact: true
    }).click();

    const areaSeleccionada = await page
        .locator('.ui-select-match-text')
        .nth(2)
        .innerText();

    console.log('Área seleccionada:', areaSeleccionada);

    if (!areaSeleccionada.toLowerCase().includes(
        area.nombre.toLowerCase()
    )) {
        throw new Error(
            `No se pudo seleccionar el área ${area.nombre}`
        );
    }

    // Verificar que incluir costos siga activado
    if (!(await checkboxCostos.isChecked())) {
        await contenedorCheckbox.click();
    }

    // Generar informe
    await page.getByRole('button', {
        name: 'Generar informe'
    }).click();

    console.log('Generando informe...');

    await page.waitForTimeout(5000);

    // Abrir menú de descarga
    await page.getByRole('button', {
        name: /descargar/i
    }).click();

    // Obtener enlace Excel
    const enlaceExcel = page.locator(
        'a[href*="type=excel"]'
    );

    await enlaceExcel.waitFor({
        state: 'visible',
        timeout: 15000
    });

    const urlExcel = await enlaceExcel.getAttribute('href');

    const urlCompleta = new URL(
        urlExcel,
        'http://zerrano.restaurant.pe'
    );

    const parametros = urlCompleta.searchParams;

    // Validaciones
    if (parametros.get('area') !== area.id) {
        throw new Error(
            `ID de área incorrecto para ${area.nombre}`
        );
    }

    if (parametros.get('obtenerCosto') !== '1') {
        throw new Error(
            `El reporte de ${area.nombre} no incluye costos`
        );
    }

    if (parametros.get('type') !== 'excel') {
        throw new Error(
            `Formato incorrecto para ${area.nombre}`
        );
    }

    // Crear carpeta del área
    const DIR_COSTOS = path.join(
        DIR_RAW,
        'costos',
        area.nombre
    );

    fs.mkdirSync(DIR_COSTOS, {
        recursive: true
    });

    const destino = path.join(
        DIR_COSTOS,
        `costos_${area.nombre}_${fecha}.xls`
    );

    // Descargar
    console.log('Enlace Excel encontrado. Iniciando descarga...');

const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    enlaceExcel.click()
]);

console.log('Descarga detectada:', download.suggestedFilename());
 

    await download.saveAs(destino);

    // Verificar archivo
    const info = fs.statSync(destino);

    if (info.size === 0) {
        throw new Error(
            `El archivo de ${area.nombre} está vacío`
        );
    }

    console.log('Descarga completada:', destino);
    console.log('Tamaño:', info.size, 'bytes');
}

console.log('\nTodas las áreas fueron descargadas.');

  

  } catch (error) {
    const captura = path.resolve('logs', 'error_reporte.png');
    await page.screenshot({ path: captura, fullPage: true }).catch(() => {});
    console.error('Error al descargar el reporte:', error.message);
    console.error('Captura de diagnóstico:', captura);
    throw error;
  } finally {
    await browser.close();
  }
}

descargarVentasPorArea().catch(() => {
  process.exitCode = 1;
});
