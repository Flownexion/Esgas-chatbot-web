// Pregunta por UN dato técnico de una pieza ("¿cuánto pesa el SNR 6000?",
// "carga dinámica del 6205", "¿y qué medidas tiene?"): la respuesta a ese dato
// se escribe en código, con el valor de la ficha oficial, como primera frase.
//
// Visto el 13-12-2026: a "¿cuánto pesa el SNR 6000?" el bot contestaba con la
// comparativa de variantes (sin stock → alternativas) y el peso no aparecía en
// ningún sitio. Un dato preguntado no puede depender de que el modelo lo copie
// bien ni de que el post-proceso no lo quite.
//
// Fichero puro (sin red): lo prueba scripts/test-kb.ts.

import { extractQueryCandidates, findTechnicalInfo, medidasDelMensaje, type TechInfo } from "./kb";
import { fichasDeConversacion, partirReferencia } from "./variantes";

export type CampoDato = "peso" | "cdin" | "cest" | "vlim" | "vref" | "medidas";

const PATRONES: Array<[CampoDato, RegExp]> = [
  ["peso", /(cu[aá]nto pesa|\bpesa\b|\bpeso\b)/i],
  ["cdin", /(carga|capacidad)( de carga)? din[aá]mica|\bC\s?din\b/i],
  ["cest", /(carga|capacidad)( de carga)? est[aá]tica|\bC0\b/i],
  ["vlim", /velocidad (l[ií]mite|m[aá]xima)|(rpm|revoluciones|vueltas) m[aá]xim/i],
  ["vref", /velocidad de referencia/i],
  ["medidas", /(qu[eé]|sus|las|cu[aá]les son las) medidas|\bmedidas (del?|de la)\b|\bdimensiones\b|cu[aá]nto mide|qu[eé] (di[aá]metro|ancho)/i],
];

const CLAVE: Record<Exclude<CampoDato, "medidas">, { re: RegExp; nombre: string; unidad: string }> = {
  peso: { re: /^Peso/i, nombre: "peso", unidad: "g" },
  cdin: { re: /^Capacidad de carga dinámica/i, nombre: "carga dinámica (C)", unidad: "kN" },
  cest: { re: /^Capacidad de carga estática/i, nombre: "carga estática (C0)", unidad: "kN" },
  vlim: { re: /^Velocidad límite/i, nombre: "velocidad límite", unidad: "rpm" },
  vref: { re: /^Velocidad de referencia/i, nombre: "velocidad de referencia", unidad: "rpm" },
};

/** Datos concretos que pide el mensaje (vacío si no pide ninguno). */
export function camposPreguntados(mensaje: string): CampoDato[] {
  const m = String(mensaje ?? "");
  // Una búsqueda por medidas ("rodamiento de 30 de eje…") no es preguntar un dato.
  if (medidasDelMensaje(m)) return [];
  return PATRONES.filter(([, re]) => re.test(m)).map(([c]) => c);
}

const fmt = (n: number) => {
  const [ent, dec] = String(+n.toFixed(3)).split(".");
  return ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (dec ? "," + dec : "");
};
/** "6306ZZC3" → "6306 ZZ C3", como se escribe en la página. */
const bonita = (ref: string) => {
  const p = partirReferencia(ref);
  return !/[/\-.]/.test(ref) && /^[A-Z]{0,4}\d{3,6}$/.test(p.base) && p.sufijos.length && p.sufijos.every((s) => s.length >= 2 || s === "K") && p.base + p.sufijos.join("") === p.completa ? [p.base, ...p.sufijos].join(" ") : ref;
};
const valor = (t: TechInfo, re: RegExp): number | null => {
  const v = Object.entries(t.datos).find(([k]) => re.test(k))?.[1];
  const n = Number(String(v ?? "").replace(",", "."));
  return v !== undefined && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/** La ficha de la pieza por la que se pregunta: del mensaje o, si no la nombra, de la conversación. */
export function fichaPreguntada(mensaje: string, historial: { content: string }[] = []): { ficha: TechInfo; pedida: string } | null {
  const m = String(mensaje ?? "");
  const marca = /\b(SNR|NTN|TL)\b/i.exec(m)?.[1]?.toUpperCase();
  // De la más larga a la más corta: "6214LLUC3/5K" antes que "6214LLUC3" (que
  // daría la ficha de OTRA pieza). Las que llevan la frase pegada ("PESO6214…")
  // no tienen ficha y se saltan solas.
  // Dos piezas en la misma pregunta ("peso del 6205 y del 6305"): eso es una comparativa, no un dato suelto.
  const numeros = new Set((m.match(/(?<![\w/.-])\d{3,6}(?![\w/.-]*\d{3})/g) ?? []));
  if (numeros.size > 1) return null;
  const refs = extractQueryCandidates(m)
    .filter((c) => (c.match(/\d/g) ?? []).length >= 2 && c.length <= 24 && /^[A-Z0-9][A-Z0-9\-/.]*$/.test(c))
    .sort((a, b) => b.length - a.length);
  for (const ref of refs) {
    const buscada = marca && marca !== "TL" ? `${marca} ${ref}` : marca === "TL" ? `TL ${ref}` : ref;
    // La de la marca pedida primero: "SNR 6000 C3" daba la ficha del NTN 6000 C3 (13-12-2026).
    const hits = findTechnicalInfo(buscada).filter((x) => x.coincidencia === "exacta" || x.coincidencia === "equivalente");
    const t = hits.find((x) => marca && x.marca.toUpperCase() === marca && x.coincidencia === "exacta") ?? hits.find((x) => x.coincidencia === "exacta") ?? hits[0];
    if (t) return { ficha: t, pedida: (marca ? marca + " " : "") + ref };
  }
  if (!refs.length && historial.length) {
    const t = fichasDeConversacion(historial).find((x) => /^(SNR|NTN)$/i.test(x.marca));
    if (t) return { ficha: t, pedida: `${t.marca} ${t.referencia}` };
  }
  return null;
}

/**
 * Frase con el dato pedido, sacado de la ficha oficial, o null si el mensaje
 * no pregunta un dato concreto o no hay ficha de la pieza.
 */
export function fraseDato(mensaje: string, historial: { content: string }[] = []): string | null {
  const campos = camposPreguntados(mensaje);
  if (!campos.length) return null;
  const hallada = fichaPreguntada(mensaje, historial);
  if (!hallada) return null;
  const { ficha, pedida } = hallada;
  const partes: string[] = [];
  const faltan: string[] = [];
  for (const c of campos) {
    if (c === "medidas") {
      const [d, D, B] = [/^Diámetro interior/i, /^Diámetro exterior/i, /^Ancho B/i].map((re) => valor(ficha, re));
      if (d && D && B) partes.push(`medidas dØ${fmt(d)} × DØ${fmt(D)} × B${fmt(B)} mm (interior × exterior × ancho)`);
      else faltan.push("las medidas completas");
      continue;
    }
    const k = CLAVE[c];
    const v = valor(ficha, k.re);
    if (v === null) { faltan.push(`la ${k.nombre}`.replace(/^la peso/, "el peso")); continue; }
    const extra = c === "peso" && v >= 1000 ? ` (${fmt(v / 1000)} kg)` : "";
    partes.push(`${k.nombre} ${fmt(v)} ${k.unidad}${extra}`);
  }
  const nombre = `${ficha.marca} ${bonita(ficha.referencia)}`;
  const marcaPedida = /^(SNR|NTN|TL)\b/i.exec(pedida)?.[1]?.toUpperCase();
  const esOtra = (marcaPedida ? marcaPedida !== ficha.marca.toUpperCase() : false) || ficha.coincidencia === "equivalente";
  const origen = esOtra
    ? `Según la ficha oficial de su equivalente **${nombre}** (${marcaPedida === "TL" ? "del TL no tenemos ficha propia" : `la misma pieza con la denominación de ${ficha.marca}`})`
    : `Según la ficha oficial del **${nombre}**`;
  if (!partes.length) return `La ficha oficial del **${nombre}** no trae ${faltan.join(" ni ")}: no te doy una cifra que no esté confirmada; ESGAS te lo puede confirmar por teléfono o e-mail.`;
  return `${origen}: ${partes.join("; ")}.` + (faltan.length ? ` La ficha no trae ${faltan.join(" ni ")}.` : "");
}

/**
 * Decimales con punto ("Ancho B: 46.038 mm") a coma: en español "46.038" se lee
 * cuarenta y seis mil. "N.NNN" es ambiguo (1.520 g son mil quinientos veinte):
 * con tres cifras solo se cambia si ese valor decimal está en las fichas
 * consultadas y el entero no. Visto el 13-12-2026 con el NTN 4T-67388.
 */
export function decimalesEnEspanol(texto: string, fichas: TechInfo[]): string {
  const valores = new Set(
    fichas.flatMap((t) => Object.values(t.datos).map((v) => Number(String(v).replace(",", ".")))).filter((n) => Number.isFinite(n))
  );
  const aComa = (ent: string, dec: string) =>
    dec.length !== 3 || (valores.has(Number(`${ent}.${dec}`)) && !valores.has(Number(ent + dec))) ? `${ent},${dec}` : `${ent}.${dec}`;
  return texto
    .replace(/(?<![\d.,])(\d{1,4})\.(\d{1,4})(?![\d.,])(?=\s*(?:mm|kN|kg|g|°)(?![\wáéíóú]))/g, (_, e, d) => aComa(e, d))
    .replace(/((?:[dD]Ø|×\s*B)\s?)(\d{1,4})\.(\d{1,4})(?![\d.,])/g, (_, p, e, d) => p + aComa(e, d));
}

/**
 * Precios y rpm al estilo español en el texto del bot: "7.62 EUR" → "7,62 €",
 * "2955.51 EUR" → "2.955,51 €", "22000 rpm" → "22.000 rpm". Visto el
 * 13-12-2026: "Precio: 7.62 EUR → 1.34 EUR" y "Velocidad de referencia: 22000 rpm".
 */
export function preciosYRpmEnEspanol(texto: string): string {
  const miles = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return texto
    .replace(/(?<![\d.,])(\d{1,7})[.,](\d{2})\s*(?:EUR\b|€)/g, (_, e, c) => `${miles(e)},${c} €`)
    .replace(/(?<![\d.,])(\d{4,6})(?![\d.,])(?=\s*(?:rpm|r\.p\.m|min-1|min⁻¹))/gi, (n) => miles(n));
}
