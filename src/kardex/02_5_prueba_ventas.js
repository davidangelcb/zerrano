
require('dotenv').config();

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL_LOGIN = process.env.ZERRANO_URL;
const URL_VENTAS = 'http://zerrano.restaurant.pe/restaurant/logistica.html#!/ventas';

const USUARIO = process.env.ZERRANO_USER;
const PASSWORD = process.env.ZERRANO_PASSWORD;
const HEADLESS = process.env.HEADLESS === 'true';

const ARCHIVO_PRUEBA = path.resolve(
  'data/processed/prueba_venta_kardex.json'
);

function normalizarBusqueda(valor) {
  return normalizarTexto(valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ñ/gi, 'n');
}

function normalizarTexto(valor) {
  return String(valor || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function errorNoEncontrado(mensaje) {
  const error = new Error(mensaje);
  error.code = 'NOT_FOUND';
  return error;
}

function numeroDesdeTexto(valor) {
  const limpio = String(valor || '')
    .replace(/[^\d,.-]/g, '')
    .replace(/,/g, '');

  const resultado = Number(limpio);
  return Number.isFinite(resultado) ? resultado : 0;
}

function obtenerComprobante(evento) {
  const texto = evento.sale_code ||
    evento.observation ||
    evento.document_reference ||
    '';

  const coincidencia = normalizarTexto(texto).match(
    /([A-Z]\d{3})\s*-\s*(\d{1,10})/i
  );

  if (coincidencia) {
    return {
      serie: coincidencia[1].toUpperCase(),
      numero: coincidencia[2].padStart(8, '0')
    };
  }

  if (evento.sale_code && evento.document_reference) {
    return {
      serie: evento.sale_code.split('-')[0].trim(),
      numero: String(evento.document_reference).trim().padStart(8, '0')
    };
  }

  throw new Error('No se pudo identificar la serie y número de la boleta.');
}

async function iniciarSesion(page) {
  await page.goto(URL_LOGIN, {
    waitUntil: 'domcontentloaded'
  });

  await page.waitForTimeout(1500);

  if (page.url().includes('#!/login')) {
    const campoPassword = page.locator('input[type="password"]').first();

    await page.fill('#username', USUARIO);
    await campoPassword.fill(PASSWORD);

    const botonLogin = page.getByRole('button', {
      name: /iniciar sesión|iniciar sesion|ingresar|entrar|login/i
    }).first();

    await botonLogin.click();
    await page.waitForTimeout(3000);
  }

  if (page.url().includes('#!/login')) {
    throw new Error('No se pudo completar el inicio de sesión.');
  }

  console.log('Sesión iniciada correctamente.');
}

async function buscarVenta(page, serie, numero) {
  await page.goto(URL_VENTAS, {
    waitUntil: 'domcontentloaded'
  });

  await page.waitForTimeout(2000);

  // Abrir filtros
await page.locator(
  'button[ng-click="vm.fnAbrirModalFiltros()"]:visible'
).filter({
  hasText: 'Filtros'
}).click();

  // Introducir serie y número
  await page.locator('#serie').fill(serie);
  await page.locator('#numero').fill(numero);

  // Aplicar filtros
  await page.locator(
    'button[ng-click="vm.fnPrepararFiltrosParaCargarCompras(true)"]'
  ).click();

  await page.waitForTimeout(2000);

  // Buscar la fila que coincida con el comprobante
  const filas = page.locator('tr.has-resticon-preview');

  const fila = filas.filter({
    hasText: numero
  }).filter({
    hasText: serie
  }).first();

  await fila.waitFor({
    state: 'visible',
    timeout: 15000
  });

  const datosFila = await fila.evaluate(elemento => ({
    texto: elemento.innerText,
    html: elemento.outerHTML
  }));

  console.log('\nFila de venta encontrada:');
  console.log(normalizarTexto(datosFila.texto));

  // Obtener el ID interno desde el icono del ojo
  const botonOjo = fila.locator('i[onclick*="abrirModalVenta"]');

if (await botonOjo.count() === 0) {
  console.log(datosFila.html);
  throw new Error('No se encontró el botón para abrir el detalle de la venta.');
}

const onclick = await botonOjo.getAttribute('onclick');
const coincidencia = onclick.match(/abrirModalVenta\((\d+)\)/);

if (!coincidencia) {
  throw new Error(`No se pudo obtener el ID de la venta: ${onclick}`);
}

const idVenta = coincidencia[1];

console.log('ID de venta encontrado:', idVenta);

await page.evaluate((id) => {
  abrirModalVenta(Number(id));
}, idVenta);

await page.locator('#modal-body').waitFor({
  state: 'visible',
  timeout: 15000
});

await page.locator('#modal-title').waitFor({
  state: 'visible'
});

 
  // Esperar el modal
  await page.locator('#modal-body').waitFor({
    state: 'visible',
    timeout: 15000
  });

  await page.locator('#modal-title').waitFor({
    state: 'visible'
  });

  console.log('Modal de venta abierto correctamente.');
}

async function extraerDetalleVenta(page) {
  // Desplegar todos los productos
  const enlaceVerMas = page.locator(
    '#modal-body a[ng-click*="limitTo"]'
  );

  if (await enlaceVerMas.count() > 0) {
    await enlaceVerMas.click();
    await page.waitForTimeout(300);
  }

  console.log(
  'Enlace Ver toda la lista:',
  await enlaceVerMas.count()
);

console.log(
  'Texto del enlace:',
  await enlaceVerMas.allTextContents()
);

console.log(
  'Filas de productos encontradas:',
  await page.locator(
    '#modal-body tr[ng-repeat*="detalleventa"]'
  ).count()
);

  // Datos generales
  const datosGenerales = await page.locator(
    '#modal-body .mb-1 p'
  ).evaluateAll(elementos =>
    elementos.map(elemento => {
      const partes = elemento.innerText.split(':');

      return {
        campo: partes.shift()?.trim(),
        valor: partes.join(':').trim()
      };
    })
  );

  // Productos
  const productos = await page.locator(
    '#modal-body tr[ng-repeat*="detalleventa"]'
  ).evaluateAll(filas =>
    filas.map(fila => {
      const columnas = fila.querySelectorAll('td');

      const elementoProducto = fila.querySelector('.rp-item');

      const modificadores = [
        ...fila.querySelectorAll(
          'span[ng-repeat*="modificadorseleccion"]'
        )
      ].map(elemento => elemento.innerText.trim());

      const componentes = [
        ...fila.querySelectorAll(
          'span[ng-repeat*="productocombo"], span[ng-repeat*="adicionalcombo"]'
        )
      ].map(elemento => elemento.innerText.trim());

      return {
        codigo: columnas[0]?.innerText.trim() || '',
        cantidad: columnas[1]?.innerText.trim() || '',
        producto: elementoProducto?.innerText.trim() || '',
        tipo: elementoProducto?.getAttribute('rp-item-tipo') || '',
        presentacion: columnas[3]?.innerText.trim() || '',
        precio: columnas[4]?.innerText.trim() || '',
        descuento: columnas[5]?.innerText.trim() || '',
        importe: columnas[6]?.innerText.trim() || '',
        modificadores,
        componentes
      };
    })
  );

  // Totales de la venta
  const totales = await page.locator(
    '#modal-body .hot-footer-totals .total-row'
  ).evaluateAll(filas =>
    filas.map(fila => ({
      concepto: fila.querySelector('.total-label')?.innerText.trim() || '',
      importe: fila.querySelector('.total-value')?.innerText.trim() || ''
    }))
  );

  return {
    datos_generales: datosGenerales,
    cantidad_productos: productos.length,
    productos,
    totales
  };
}



async function buscarProducto(page, nombreProducto, adicional = null) {
  // 1. Cerrar el detalle de la boleta
  const botonCerrar = page.locator(
    'button[ng-click="vm.fnCerrarModalDetalleventa()"]'
  );

  if (await botonCerrar.isVisible()) {
    await botonCerrar.click();
    await page.waitForTimeout(500);
  }

  console.log('Detalle de la boleta cerrado.');

  const URL_PRODUCTOS =
    'http://zerrano.restaurant.pe/restaurant/logistica.html#!/productos';

  await page.goto(URL_PRODUCTOS, {
    waitUntil: 'domcontentloaded'
  });

  // 2. Esperar la carga de Productos
  await page.waitForFunction(() => {
    const campo = document.querySelector('#descripcion');

    return campo &&
      !campo.disabled &&
      campo.getAttribute('ng-disabled') !== 'true';
  }, { timeout: 20000 });

  await page.waitForTimeout(2000);

  const buscador = page.locator('#descripcion');

  console.log('Producto recibido:', nombreProducto);
  console.log('Adicional recibido:', adicional);

  const nombreBusqueda = normalizarBusqueda(nombreProducto);

await buscador.fill(nombreBusqueda);
  await page.waitForTimeout(2500);

  console.log(
    'Valor final del buscador:',
    await buscador.inputValue()
  );

  // 3. Buscar el producto exacto
  const filas = page.locator('table.htCore tbody tr');

  const productoEncontrado = await filas.evaluateAll(
    (filas, nombreBuscado) => {
      const normalizar = texto =>
        texto.trim().toLowerCase();

      return filas.map(fila => {
        const columnas = fila.querySelectorAll('td');

        return {
          producto: columnas[0]?.innerText.trim() || '',
          transformado: columnas[1]?.innerText.trim() || '',
          estado: columnas[2]?.innerText.trim() || ''
        };
      }).find(fila =>
        normalizar(fila.producto) ===
        normalizar(nombreBuscado)
      ) || null;
    },
    nombreProducto
  );

  console.log('\n========== PRODUCTO SELECCIONADO ==========');
  console.log(JSON.stringify(productoEncontrado, null, 2));

  if (!productoEncontrado) {
    throw errorNoEncontrado(`Producto no encontrado: ${nombreProducto}`);
  }

  // 4. Abrir la ficha del producto
  const celdaProducto = page.locator(
    'table.htCore span.hot-cell-truncate'
  ).filter({
    hasText: new RegExp(
      `^${productoEncontrado.producto}$`,
      'i'
    )
  });

  await celdaProducto.click();
  await page.waitForTimeout(1500);

  // 5. Seleccionar la presentación correspondiente
  const presentacionBuscada = adicional || 'Sin Presentación';

  console.log('\n========== PRESENTACIÓN BUSCADA ==========');
  console.log(presentacionBuscada);

  const filasPresentacion = page.locator(
    'tr.has-resticon-preview'
  );

  const indicePresentacion = await filasPresentacion.evaluateAll(
    (filas, nombreBuscado) => {
      const normalizar = texto =>
        texto.trim().toLowerCase();

      return filas.findIndex(fila => {
        const texto = fila.querySelector('td span.hot-cell-truncate')
          ?.innerText || '';

        return normalizar(texto) === normalizar(nombreBuscado);
      });
    },
    presentacionBuscada
  );

  if (indicePresentacion === -1) {
    const presentacionesDisponibles = await filasPresentacion.evaluateAll(
      filas => filas.map(fila =>
        fila.querySelector('td span.hot-cell-truncate')
          ?.innerText.trim() || ''
      )
    );

    throw errorNoEncontrado(
      `No se encontró la presentación "${presentacionBuscada}". ` +
      `Presentaciones disponibles: ${presentacionesDisponibles.join(', ')}`
    );
  }

  console.log('Índice de presentación:', indicePresentacion);

  await filasPresentacion
    .nth(indicePresentacion)
    .locator('td')
    .first()
    .click();

  await page.waitForTimeout(1500);

  // 6. Extraer todos los elementos de la lista
  const elementos = await page.locator(
    'span.rp-item'
  ).evaluateAll(spans => {
    return spans.map(span => {
      const fila = span.closest('tr');
      const columnas = fila?.querySelectorAll('td');

      return {
        insumo: span.innerText.trim(),
        tipoProducto: span.getAttribute('rp-item-subtipo'),
        cantidad: columnas?.[1]?.innerText.trim() || '',
        unidad: columnas?.[2]?.innerText.trim() || '',
        equivalencia: columnas?.[3]?.innerText.trim() || '',
        unidadEquivalencia: columnas?.[4]?.innerText.trim() || '',
        participacion: columnas?.[6]?.innerText.trim() || '',
        valorizacion: columnas?.[7]?.innerText.trim() || ''
      };
    }).filter(elemento => elemento.insumo);
  });

  console.log('\n========== ELEMENTOS ENCONTRADOS ==========');
  console.log(JSON.stringify(elementos, null, 2));

  if (elementos.length === 0) {
    throw new Error('No se encontraron elementos en la lista.');
  }

  // 7. Si hay más de un elemento, utilizar valorizaciones
  if (elementos.length > 1) {
    console.log(
      '\nSe encontraron varios elementos. Se utilizará el flujo de valorización.'
    );

    return {
      flujo: 'valorizacion',
      elementos
    };
  }

  // 8. Si hay un solo elemento, mantener el flujo I/R
  const tipoProducto = elementos[0].tipoProducto;

  console.log('\n========== TIPO DE PRODUCTO ==========');
  console.log(
    tipoProducto === '0' ? 'INSUMO (I)' :
    tipoProducto === '1' ? 'RECETA (R)' :
    'TIPO DESCONOCIDO'
  );

  if (tipoProducto !== '0' && tipoProducto !== '1') {
    throw new Error(
      `Tipo de producto desconocido: ${tipoProducto}`
    );
  }

  // 9. Insumo individual
  if (tipoProducto === '0') {
    console.log(
      '\nProducto individual. No necesita búsqueda de receta.'
    );

    return {
      flujo: 'individual',
      tipoProducto,
      ingredientes: []
    };
  }

  // 10. Receta: conservar extracción actual
  await page.evaluate(() => {
    abrirModalIngrediente(0);
  });

  await page.waitForTimeout(1000);

  const ingredientes = await page.locator(
    'table[ng-if*="insumosreceta"] tbody tr[ng-repeat]'
  ).evaluateAll(filas => {
    return filas.map(fila => {
      const columnas = fila.querySelectorAll('td');

      return {
        cantidad: Number(columnas[0]?.innerText.trim()),
        unidad: columnas[1]?.innerText.trim(),
        insumo: columnas[2]?.innerText
          .replace(/\s+/g, ' ')
          .trim(),
        holgura: columnas[3]?.innerText.trim(),
        merma: columnas[4]?.innerText.trim()
      };
    });
  });

  console.log('\n========== INGREDIENTES DE LA RECETA ==========');
  console.log(JSON.stringify(ingredientes, null, 2));

  return {
    flujo: 'receta',
    tipoProducto,
    ingredientes
  };
}

async function main() {
  let browser;
  let etapaActual = 'leer_archivo';
  let evento = null;

  try {
    if (!fs.existsSync(ARCHIVO_PRUEBA)) {
      throw new Error(
        `No existe el archivo: ${ARCHIVO_PRUEBA}`
      );
    }

    evento = JSON.parse(
        fs.readFileSync(ARCHIVO_PRUEBA, 'utf8')
    );

    // Caso especial: movimiento tipo M
const observacion1 = normalizarTexto(evento.observation || '');

if (/\(M\)/i.test(observacion1)) {
  const resultado = {
    ...evento,
    gross_revenue: 0, 
    enrichment_status: 'not_applicable',
    enrichment_reason: 'movement_type_M'
  };

  console.log('\n========== MOVIMIENTO NO APLICABLE ==========');
  console.log(resultado);

  return;
}
    
    etapaActual = 'identificar_comprobante';
    const comprobante = obtenerComprobante(evento);

    console.log('\n========== MOVIMIENTO KARDEX ==========');
    console.log(JSON.stringify(evento, null, 2));

    console.log('\n========== COMPROBANTE BUSCADO ==========');
    console.log(comprobante);

    etapaActual = 'iniciar_navegador';
    browser = await chromium.launch({
      headless: HEADLESS
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    etapaActual = 'iniciar_sesion';
    await iniciarSesion(page);

    // 1. Buscar la boleta
    etapaActual = 'buscar_factura';
    await buscarVenta(
      page,
      comprobante.serie,
      comprobante.numero
    );

    // 2. Extraer los productos de la factura
    etapaActual = 'extraer_detalle_factura';
    const venta = await extraerDetalleVenta(page);

    // 3. Extraer nombre del producto y adicional
    etapaActual = 'identificar_producto_venta';
const observacion = normalizarTexto(evento.observation || '');

let nombreProducto = null;
let adicional = null;

// FORMATO 1:
// VENTA, BOLETA B001-00021560, PLATO: ENSALADA ZERRANO - (RF ENSALADA ZERRANO)

const partePlato = observacion.split(/PLATO:/i)[1];

if (partePlato) {
  const partes = partePlato.split(' - ');

  nombreProducto = normalizarTexto(partes[0]);

  if (partes.length > 1) {
    adicional = normalizarTexto(
      partes.slice(1)
        .join(' - ')
        .split('(')[0]
    ) || null;
  }
}

// FORMATO 2:
// VENTA, FACTURA F001-00002625 (M) VERDURAS SALTEADAS (RF VERDURAS SALTEADAS)

if (!nombreProducto) {
  const coincidencia = observacion.match(
    /\(M\)\s*(.+?)(?:\s*\(RF\b|$)/i
  );

  if (coincidencia) {
    nombreProducto = normalizarTexto(coincidencia[1]);
  }
}

if (!nombreProducto) {
  throw new Error(
    'No se pudo identificar el nombre del producto.'
  );
}

console.log('\n========== PRODUCTO Y ADICIONAL ==========');
console.log({
  nombreProducto,
  adicional
});
 

    // 4. Identificar el producto en la factura
    const productoRelacionado = venta.productos.filter(producto =>
      normalizarTexto(producto.producto)
        .toLowerCase()
        .includes(nombreProducto.toLowerCase())
    );
    etapaActual = 'productos_en_la_factura_0';
    if (venta.cantidad_productos === 0) {
      throw new Error(
        'No se encontraron productos en la factura.'
      );
    }

        etapaActual = 'No_se_encontró_el_producto '
    if (productoRelacionado.length === 0) {
      throw new Error(
        `No se encontró el producto ${nombreProducto} en la factura.`
      );
    }

    console.log(
      'Extracción de productos completada correctamente.'
    );

    const productoVenta = productoRelacionado[0];

    const importeVenta = numeroDesdeTexto(productoVenta.importe);
    const cantidadVendida = numeroDesdeTexto(productoVenta.cantidad);

    console.log('\n========== PRODUCTO DE LA FACTURA ==========');
    console.log(JSON.stringify(productoVenta, null, 2));

    console.log('\n========== VALORES NUMÉRICOS ==========');
    console.log({
      importeVenta,
      cantidadVendida
    });

    // 5. Buscar el producto en el catálogo
    const resultadoProducto = await buscarProducto(
  page,
  nombreProducto,
  adicional
);

    const ingredientes = resultadoProducto.ingredientes;
    const elementos = resultadoProducto.elementos;
    const flujo = resultadoProducto.flujo;

    let resultadoFinal;

    // 6. Nuevo flujo: varios elementos con valorización
    if (flujo === 'valorizacion') {

      const elementosValorizados = elementos.map(elemento => ({
        ...elemento,
        valorizacion_numero: numeroDesdeTexto(elemento.valorizacion)
      }));

      const valorizacionTotal = elementosValorizados.reduce(
        (total, elemento) =>
          total + elemento.valorizacion_numero,
        0
      );

      if (valorizacionTotal <= 0) {
        throw new Error(
          'La suma de las valorizaciones no es válida.'
        );
      }

      console.log('\n========== TOTAL DE VALORIZACIONES ==========');
      console.log({
        valorizacionTotal
      });

      const elementoEncontrado = elementosValorizados.find(
        elemento =>
          normalizarTexto(elemento.insumo).toLowerCase() ===
          normalizarTexto(evento.item_name).toLowerCase()
      );

      if (!elementoEncontrado) {
        throw new Error(
          `No se encontró ${evento.item_name} en la lista de elementos.`
        );
      }

      const participacion =
        elementoEncontrado.valorizacion_numero /
        valorizacionTotal;

      resultadoFinal = {
        insumo: elementoEncontrado.insumo,
        valorizacion: elementoEncontrado.valorizacion_numero,
        valorizacion_total: Number(valorizacionTotal.toFixed(2)),
        participacion: Number((participacion * 100).toFixed(2)),
        ingreso_bruto: Number(
          (importeVenta * participacion).toFixed(2)
        )
      };

    }

    // 7. Flujo anterior: un solo elemento (I)
    else if (flujo === 'individual') {

      resultadoFinal = {
        insumo: evento.item_name,
        cantidad: evento.quantity_out,
        participacion: 100,
        ingreso_bruto: Number(importeVenta.toFixed(2))
      };

    }

    // 8. Flujo anterior: un solo elemento (R)
    else if (flujo === 'receta') {

      const cantidadTotalReceta = ingredientes.reduce(
        (total, ingrediente) =>
          total + ingrediente.cantidad,
        0
      );

      if (cantidadTotalReceta <= 0) {
        throw new Error(
          'La receta no contiene cantidades válidas.'
        );
      }

      const distribucionIngresos = ingredientes.map(ingrediente => {
        const participacion =
          ingrediente.cantidad / cantidadTotalReceta;

        return {
          insumo: ingrediente.insumo,
          cantidad: ingrediente.cantidad,
          participacion: Number(
            (participacion * 100).toFixed(2)
          ),
          ingreso_bruto: Number(
            (importeVenta * participacion).toFixed(2)
          )
        };
      });

      resultadoFinal = distribucionIngresos.find(
        ingrediente =>
          normalizarTexto(ingrediente.insumo).toLowerCase() ===
          normalizarTexto(evento.item_name).toLowerCase()
      );

      if (!resultadoFinal) {
        throw new Error(
          `No se encontró ${evento.item_name} en la receta`
        );
      }

    } else {
      throw new Error(`Flujo desconocido: ${flujo}`);
    }

    // 9. Resultado final
const resultado = {
  ...evento,
  gross_revenue: resultadoFinal.ingreso_bruto ?? 0,
  enrichment_status: 'done',
  enrichment_stage: 'completed',
  enrichment_attempts: 1
};

console.log('\n========== RESULTADO FINAL ==========');
console.log(resultado);

  } catch (error) {

  const estado = error.code === 'NOT_FOUND'
    ? 'not_found'
    : 'fail';

  const resultadoError = {
    ...(evento || {}),
    enrichment_status: estado,
    enrichment_stage: etapaActual,
    enrichment_error: error.message,
    enrichment_attempts: 1
  };

  console.error('\n========== ERROR EN EL ENRIQUECIMIENTO ==========');
  console.error(JSON.stringify(resultadoError, null, 2));

  console.error('\nDETALLE TÉCNICO:');
  console.error(error.stack);
} finally {
    if (browser) {
      await browser.close();
    }
  }
}


main();
