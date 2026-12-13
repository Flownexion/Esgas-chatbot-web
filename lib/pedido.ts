// Pedidos con VARIAS piezas en un mismo mensaje ("necesito 5 rodamientos 6204
// zz y 3 correas A 50"). Visto el 13-12-2026: el bot contestaba solo los
// rodamientos y se olvidaba de las correas (y encima encabezaba "Estos son los
// datos del fabricante para esa correa"). El flujo del bot está pensado para
// UNA pieza por mensaje, así que aquí se parte el pedido en líneas y cada una
// pasa por el flujo completo, sin que ninguna se pueda perder.
//
// Fichero puro (sin servidor): lo prueba scripts/test-kb.ts.

const FAMILIA =
  String.raw`(?:uds?\.?|unidades|piezas|rodamient\w*|correa\w*|soportes?|ret[eé]n(?:es)?|cadenas?|poleas?|racor(?:es)?|casquillos?|taper\w*|codos?|v[aá]lvulas?|cilindros?|manguitos?|chumaceras?)`;

// Separador ("y", ",", "+", "además", "también") SOLO justo antes de otra pieza:
// una cantidad con su familia ("3 correas…") o una referencia con 3+ cifras
// ("y de 6201 2rs", "y el 6305").
const SEPARADOR = new RegExp(
  String.raw`\s*(?:,|;|\+|\by\b|\be\b|\btambi[eé]n\b|\badem[aá]s\b)\s+(?:(?:tambi[eé]n|adem[aá]s|otr[oa]s?)\s+)?` +
    String.raw`(?=(?:\d{1,5}\s+` + FAMILIA + String.raw`\b)|(?:(?:del?|el|la|los|las)\s+)?(?:[A-Za-z]{1,4}\s?)?\d{3,})`,
  "gi"
);

// Comparar o elegir entre dos piezas NO es un pedido de dos piezas.
const COMPARA =
  /\b(diferencia|diferencias|compar\w*|frente\s+a|versus|vs\.?|mejor|cu[aá]l\s+(?:me|es|de)|o\s+el|o\s+la|entre)\b/i;

const tienePieza = (s: string) => /\d{3,}/.test(s) || new RegExp(String.raw`\d{1,5}\s+` + FAMILIA + String.raw`\b`, "i").test(s) || /\b[A-Z]{1,3}\s?\d{2,4}\b/i.test(s);

/**
 * Líneas del pedido si el mensaje pide 2 o más piezas distintas; null si es
 * una sola pieza (o una comparación). Cada línea queda como un mensaje
 * completo: lo que va delante de la primera pieza ("necesito") se repite en
 * las demás, y si una línea no dice qué es ("y de 6201 2rs"), hereda la
 * cantidad y la familia de la primera ("quiero 20 rodamientos de 6201 2rs").
 */
/** "dime si tienes el rodamiento " → "dime si tienes ": la familia de la primera línea fuera. */
function sinFamilia(verbo: string): string {
  return verbo.replace(new RegExp(String.raw`(?:\b(?:el|la|los|las|un|una|unos|unas)\s+)?` + FAMILIA + String.raw`(?:\s+(?:de|del|para))?\s*$`, "i"), " ");
}

export function partirPedido(mensaje: string): string[] | null {
  const m = String(mensaje ?? "").trim();
  if (m.length > 400 || COMPARA.test(m)) return null;
  // Medidas ("65 de eje, 140 de exterior y 56 de ancho", "100x180x34"): son UNA
  // pieza descrita por sus medidas, nunca varias. Visto el 13-12-2026: el "140"
  // parecía una referencia y el pedido se partía en "65 de eje" y "140 de exterior".
  if (/\b(eje|exterior|interior|ancho|anchura|espesor|di[aá]metro|agujero)\b/i.test(m) || /\d\s*[x×*]\s*\d+(?:[.,]\d+)?\s*[x×*]\s*\d/i.test(m)) return null;
  const trozos = m
    .split(SEPARADOR)
    .map((s) => s.trim().replace(/[.?!¿¡]+$/g, "").trim())
    .filter(Boolean);
  if (trozos.length < 2 || trozos.length > 5 || !trozos.every(tienePieza)) return null;

  const primero = trozos[0];
  // "necesito " / "quiero " / "hola, me hace falta ": lo de antes de la primera cifra.
  const verbo = /^(\D*?)(?=\d)/.exec(primero)?.[1] ?? "";
  // "quiero 20 rodamientos de ": verbo + cantidad + familia, para las líneas sin familia.
  const cabeza = new RegExp(String.raw`^(\D*?\d{1,5}\s+` + FAMILIA + String.raw`(?:\s+(?:de|del|para))?\s+)`, "i").exec(primero)?.[1] ?? verbo;

  const lineas = trozos.map((t, i) => {
    if (i === 0) return t;
    const sinArticulo = t.replace(/^(?:del?|el|la|los|las)\s+/i, "");
    // La línea dice su propia familia ("20 correas spa 50"): no hereda la de la
    // primera. Visto el 13-12-2026: "dime si tienes el rodamiento 6201 zz c3 y
    // 20 correas spa 50" daba "…el rodamiento 20 correas spa 50" y el bot
    // mezclaba rodamientos con la correa.
    if (new RegExp(String.raw`^\d{1,5}\s+` + FAMILIA + String.raw`\b`, "i").test(t)) return `${sinFamilia(verbo)}${t}`.replace(/\s+/g, " ").trim();
    return `${cabeza}${sinArticulo}`.replace(/\s+/g, " ").trim();
  });
  // Dos veces la misma línea no son dos piezas.
  return new Set(lineas.map((l) => l.toLowerCase())).size >= 2 ? lineas : null;
}
