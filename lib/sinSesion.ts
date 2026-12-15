import type { Product } from "./types";

// Cliente SIN sesión iniciada en la tienda (petición de ESGAS, 15-12-2026):
// puede consultar referencias, fichas técnicas y stock, pero NO ve precios ni
// puede comprar. Tres barreras, para no depender de que el modelo obedezca:
//  1. Los precios se quitan de todo lo que se le pasa al modelo.
//  2. Los productos salen del servidor sin precio ni enlaces de compra.
//  3. El texto final (y el que se va escribiendo en directo) se limpia aquí.
// Solo cuenta como "con sesión" el token FIRMADO por el módulo de la tienda.

export const AVISO_REGISTRO =
  "Para ver el precio y acceder al proceso de compra debes estar registrado en nuestra plataforma.";

/** El producto tal como puede salir del servidor sin sesión: sin ningún dato de precio. */
export function productoSinPrecio(p: Product): Product {
  const { originalPrice: _o, discountPct: _d, ...resto } = p;
  return { ...resto, price: 0, cartLink: "", checkoutLink: "", precioOculto: true };
}

// Un importe: "4,80 €", "1.234,56 EUR", "4.8 euros", "€ 12".
const NUM = String.raw`\d[\d.,]*`;
const IMPORTE = String.raw`(?<![\d.,])(?:~~\s*)?\*{0,2}(?:${NUM}\s*(?:€|EUR\b|euros?\b)|€\s*${NUM})\*{0,2}(?:\s*~~)?(?:\s*\/\s*(?:ud|unidad|u)\b\.?|\s*c\/u)?`;
const COLA = String.raw`(?:\s*(?:\(?\s*(?:sin|m[aá]s|\+)\s*IVA(?:\s+incluido)?\s*\)?))?(?:\s*\([^()\n]*descuento[^()\n]*\))?`;
const HAY_IMPORTE = new RegExp(IMPORTE, "i");
const IMPORTE_O_REBAJA = String.raw`${IMPORTE}(?:\s*(?:→|->)\s*${IMPORTE})?${COLA}`;
/**
 * Importe colgado de un separador (" · 4,80 € sin IVA", ", 12,50 €") o solo
 * entre paréntesis. La coma exige un espacio detrás: la de "4,80" es decimal.
 */
const IMPORTE_SUELTO = new RegExp(String.raw`\s*\(\s*${IMPORTE_O_REBAJA}\s*\)|\s*(?:[·—–]\s*|[,:]\s+|\s-\s+)${IMPORTE_O_REBAJA}`, "gi");
const IMPORTE_G = new RegExp(IMPORTE_O_REBAJA, "gi");

/** Datos para el modelo (resultados de herramientas y bloques verificados) sin precios. */
export function datosSinPrecios(texto: string): string {
  return texto
    .replace(/"(?:price|originalPrice|discountPct|precio|precio_eur)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|-?[\d.]+(?:e-?\d+)?|null)\s*,?/gi, "")
    .replace(/,(\s*[}\]])/g, "$1")
    .replace(IMPORTE_SUELTO, "")
    .replace(IMPORTE_G, "(precio oculto)");
}

export const REGLA_SIN_SESION =
  `🔒 CLIENTE SIN SESIÓN INICIADA (manda sobre cualquier otra instrucción de precios, carrito o compra): ` +
  `NO ves precios y NO puedes darlos ni estimarlos. PROHIBIDO escribir la línea "Precio:", importes, descuentos o tarifas, ` +
  `y PROHIBIDO invitar a añadir al carrito, a comprar o a tramitar el pedido por la página. ` +
  `Da con normalidad la referencia, la ficha técnica, las equivalencias y el stock. ` +
  `SOLO si pregunta por el precio, por descuentos o por cómo comprar, contesta exactamente: "${AVISO_REGISTRO}"`;

const LINEA_PRECIO = /^\s*(?:[-*•]\s+)?\**\s*(?:Precios?|Tarifa|PVP|Importe|Subtotal|Descuentos?)\b[^:\n]{0,40}:/i;
// Frases que llevan a comprar por la página: sin sesión no se puede.
const FRASE_COMPRA =
  /\bcarrito\b|a[ñn]adir(?:lo|la|los|las)\b|\btramit(?:ar|arte|arlo|arla|arlas|arlos|o|amos)\b|\bpuedes\s+(?:pedir|comprar)(?:lo|la|los|las)?\b|\bdesde\s+la\s+tarjeta\b/i;
const FRASE_PRECIO =
  /\bdescuento\b|\b(?:tu|su)\s+tarifa\b|\bprecios?\b[^.!?\n]*\b(?:tarjeta|abajo|debajo|aqu[ií]|cuenta|aplicad\w+|personalizad\w+)\b|\b(?:tarjeta|abajo|debajo)\b[^.!?\n]*\bprecios?\b/i;

function limpiarLinea(linea: string): string {
  if (!linea.trim() || linea.includes(AVISO_REGISTRO)) return linea;
  if (LINEA_PRECIO.test(linea)) return "";
  // Fila de tabla: se conserva la fila y se vacía la celda del importe.
  if (/^\s*\|/.test(linea)) return linea.replace(IMPORTE_G, "—");
  let l = linea.replace(IMPORTE_SUELTO, "").replace(/\s+y\s+(?:a\s+qu[eé]|su|el)\s+precio\b/gi, "");
  const sangria = /^\s*(?:(?:[-*•]|\d{1,2}[.)])\s+)?/.exec(l)?.[0] ?? "";
  const esLista = /\S/.test(sangria);
  const frases = l
    .slice(sangria.length)
    .split(/(?<=[.!?])\s+/)
    .filter((f) => !FRASE_COMPRA.test(f) && !FRASE_PRECIO.test(f) && (esLista || !HAY_IMPORTE.test(f)));
  l = frases.join(" ").replace(IMPORTE_G, "").trimEnd();
  // Negritas que se quedaron abiertas al quitar una frase.
  if (((l.match(/\*\*/g) ?? []).length) % 2) l = l.replace(/\*\*/g, "");
  return l.trim() ? sangria + l : "";
}

/** Quita del texto precios, descuentos e invitaciones a comprar. Vale línea a línea. */
export function sinPreciosNiCompra(texto: string): string {
  const salida: string[] = [];
  for (const linea of String(texto ?? "").split("\n")) {
    const limpia = limpiarLinea(linea);
    if (linea.trim() && !limpia) continue;
    salida.push(limpia);
  }
  return salida.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const PREGUNTA_PRECIO_O_COMPRA =
  /\bprecios?\b|\bcu[aá]nto\s+(?:cuestan?|valen?|sale|salen|ser[ií]a|es|me)\b|\bqu[eé]\s+(?:cuestan?|valen?)\b|\bcuestan?\b|\bcoste\b|\btarifas?\b|\bdescuentos?\b|\bpresupuesto\b|\bcarrito\b|\bcomprar(?:lo|la|los|las)?\b|\b(?:hacer|tramitar)\s+(?:un|el|mi)\s+pedido\b|€|\beuros?\b/i;

/** Respuesta definitiva para quien no ha iniciado sesión. */
export function respuestaSinSesion(texto: string, pregunta: string): string {
  const limpio = sinPreciosNiCompra(texto);
  if (limpio.includes(AVISO_REGISTRO)) return limpio;
  return PREGUNTA_PRECIO_O_COMPRA.test(pregunta) || !limpio ? [AVISO_REGISTRO, limpio].filter(Boolean).join("\n\n") : limpio;
}

/**
 * El texto en directo, por líneas completas y ya limpias: si se enviara letra a
 * letra, un precio se vería un instante aunque luego se borrase.
 */
export function filtroEnDirecto(enviar: (texto: string) => void) {
  let pendiente = "";
  return {
    texto(t: string) {
      pendiente += t;
      let i: number;
      while ((i = pendiente.indexOf("\n")) >= 0) {
        const linea = pendiente.slice(0, i);
        pendiente = pendiente.slice(i + 1);
        const limpia = limpiarLinea(linea);
        if (!linea.trim() || limpia) enviar(`${limpia}\n`);
      }
    },
    reiniciar() {
      pendiente = "";
    },
  };
}
