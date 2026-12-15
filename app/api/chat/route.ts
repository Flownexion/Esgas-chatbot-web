import { NextRequest, NextResponse } from "next/server";
import { runAgent, conPrimeraFrase, LIMITE_DURO_MS, type AgentResult, type EventoAgente } from "@/lib/agent";
import { corsHeaders, preflight, getClientIp, isRateLimited } from "@/lib/http";
import { verifyIdentityToken } from "@/lib/hmac";
import { psGetCustomer } from "@/lib/prestashop";
import { filtroEnDirecto, productoSinPrecio, respuestaSinSesion, sinPreciosNiCompra } from "@/lib/sinSesion";
import { isPromptExtractionAttempt, IDENTITY_DEFLECTION } from "@/lib/guardrails";
import { fichaDesdeKb, fichasParaPdf, pideComparar, sinFichasNiDiferencias, type FichaTecnica } from "@/lib/ficha";
import { piezaDeNombre, piezasAComparar, fichasDeComparativa } from "@/lib/comparar";
import { cantidadPedida, componerRespuesta, conResumen, lineaProductoUnico, diferenciaFrente, diferenciasDe, fichaDeReferencia, sonParecidas, textoComparativa, type DiferenciaPieza } from "@/lib/alternativa";
import { extractQueryCandidates, sinCantidades, pareceReferencia, findBelt } from "@/lib/kb";
import { correaSinLongitudValida } from "@/lib/cercanos";
import { MODEL } from "@/lib/llm";
import { partirPedido } from "@/lib/pedido";
import { fraseDato, decimalesEnEspanol, preciosYRpmEnEspanol } from "@/lib/dato";
import { respuestaDeCortesia } from "@/lib/guardrails";
import { registrarMensaje, registrarError } from "@/lib/registro";
import type { ChatRequest, Message, CartItem, PSCustomer } from "@/lib/types";

const MAX_MESSAGE_LENGTH = 1500;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function OPTIONS(req: NextRequest) {
  return preflight(req);
}

// El cliente se busca en la Webservice en cada mensaje; se guarda 10 min para
// no pagar ese segundo extra en cada turno de la misma conversación.
const clientesCache = new Map<string, { c: PSCustomer | null; ts: number }>();
async function clienteCacheado(clave: string, buscar: () => Promise<PSCustomer | null>): Promise<PSCustomer | null> {
  const hit = clientesCache.get(clave);
  if (hit && Date.now() - hit.ts < 600_000) return hit.c;
  const c = await buscar();
  clientesCache.set(clave, { c, ts: Date.now() });
  if (clientesCache.size > 500) clientesCache.delete(clientesCache.keys().next().value as string);
  return c;
}

/**
 * Quién es el cliente, para aplicar SU descuento. Solo cuenta el token firmado
 * por el módulo nexionchat de la tienda (HMAC), que únicamente existe con la
 * sesión iniciada. Sin él no hay precios ni compra (petición de ESGAS,
 * 15-12-2026). Antes valía también el e-mail sin firmar: cualquiera podía ver
 * los precios de otra cuenta escribiendo su e-mail en la petición.
 * La cuenta de pruebas solo existe en el ordenador de desarrollo (next dev).
 */
async function resolverCliente(body: ChatRequest, origen: "tienda" | "web" | "local") {
  const claims = verifyIdentityToken(body?.identityToken ?? "");
  if (claims) return { customerId: claims.id_customer, groupId: claims.id_group, email: claims.email, firmado: true };

  if (process.env.NODE_ENV === "development" && origen === "web" && process.env.TEST_CUSTOMER_EMAIL?.trim()) {
    const email = process.env.TEST_CUSTOMER_EMAIL.trim();
    const c = await clienteCacheado(`e:${email}`, () => psGetCustomer(email));
    if (c) return { customerId: c.id, groupId: c.groupId, email: undefined, firmado: true };
  }
  return { customerId: undefined, groupId: undefined, email: undefined, firmado: false };
}

// Escalados que NO son "el bot no supo": el cliente lo pidió, o es un pedido
// que hay que ampliar por teléfono. El resto se cuenta como consulta sin
// respuesta en el panel, que es la lista para mejorar el bot.
const ESCALADOS_NORMALES = /peticion_cliente|stock_insuficiente|condiciones_comerciales|alternativa_ofrecida/i;
const NEGATIVA = /no (he podido|he encontrado|tengo (informaci|datos|esa)|dispongo|consta|puedo confirmar)/i;

export async function POST(req: NextRequest) {
  const headers = corsHeaders(req);
  const inicio = Date.now();

  const ip = getClientIp(req);
  if (isRateLimited(ip)) {
    return NextResponse.json(
      { output: "Has hecho demasiadas peticiones. Espera un momento, por favor." },
      { status: 429, headers }
    );
  }

  let body: ChatRequest;
  try {
    body = (await req.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ output: "Petición inválida." }, { status: 400, headers });
  }

  const message = (body?.message ?? "").toString().trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!message) {
    return NextResponse.json(
      { output: "Cuéntame qué necesitas y te ayudo a encontrarlo." },
      { status: 400, headers }
    );
  }
  const sessionId = typeof body?.sessionId === "string" && body.sessionId ? body.sessionId : "sin-sesion";
  const origen = body?.origen === "tienda" || body?.origen === "local" ? body.origen : "web";
  const quiereStream = body?.stream === true;

  // Defensa en profundidad: intercepta los intentos más obvios de extraer
  // el system prompt/identidad del modelo sin gastar una llamada a OpenAI.
  if (isPromptExtractionAttempt(message)) {
    return NextResponse.json({ output: IDENTITY_DEFLECTION, products: [] }, { headers });
  }

  const history: Message[] = Array.isArray(body?.history)
    ? body.history
        .filter(
          (m) =>
            m &&
            (m.role === "user" || m.role === "assistant") &&
            typeof m.content === "string"
        )
        .slice(-20)
    : [];

  // "Gracias" / "adiós": respuesta corta, sin repetir fichas (ver lib/guardrails.ts).
  const cortesiaBase = respuestaDeCortesia(message, history.some((m) => m.role === "assistant"));
  if (cortesiaBase) {
    const cortesia = verifyIdentityToken(body?.identityToken ?? "") ? cortesiaBase : sinPreciosNiCompra(cortesiaBase) || cortesiaBase;
    if (!sessionId.startsWith("prueba-"))
      await registrarMensaje({ sessionId, origen, pregunta: message, respuesta: cortesia, productos: [], escalado: false, sinRespuesta: false, ms: Date.now() - inicio, modelo: "cortesia" });
    return NextResponse.json({ output: cortesia, products: [] }, { headers });
  }

  const cart: CartItem[] | undefined = Array.isArray(body?.cart)
    ? (body.cart as CartItem[]).slice(0, 20)
    : undefined;

  const cliente = await resolverCliente(body, origen);
  // Sin sesión iniciada en la tienda: ni precios ni compra (lib/sinSesion.ts).
  const sinSesion = !cliente.firmado;

  // Límite DURO: esta ruta SIEMPRE tiene que contestar. Si la conversación se
  // pasara de tiempo, sería Vercel quien cortase (maxDuration = 60 s) con su
  // propia página de error, y el cliente se quedaría sin respuesta y sin
  // contacto. runAgent tiene además su propio presupuesto interno (más corto)
  // para cerrar bien la respuesta; esto es solo la red de seguridad final.
  const responder = async (alCliente?: (e: EventoAgente) => void) => {
    // Sin sesión, el texto en directo también sale ya limpio de precios.
    const filtro = sinSesion && alCliente ? filtroEnDirecto((texto) => alCliente({ tipo: "texto", texto })) : null;
    const onEvento: typeof alCliente =
      filtro && alCliente
        ? (e) => {
            if (e.tipo === "texto") return filtro.texto(e.texto);
            if (e.tipo === "reinicio") filtro.reiniciar();
            alCliente(e);
          }
        : alCliente;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    let cortado = false;
    const porTiempo = new Promise<AgentResult>((resolve) => {
      temporizador = setTimeout(() => {
        cortado = true;
        resolve({
          output:
            "Esta consulta me está llevando más de lo normal. Dime la referencia o la medida exacta y lo miro enseguida; " +
            "y si prefieres resolverlo ya, escríbenos por teléfono o e-mail y te atendemos al momento.",
          products: [],
          needsHuman: true,
          humanContext: message.slice(0, 150),
          motivo: "limite_de_tiempo",
        });
      }, LIMITE_DURO_MS);
    });
    // Pedido con varias piezas ("5 rodamientos 6204 zz y 3 correas A 50"):
    // cada línea pasa por el flujo completo, en paralelo, y se responden
    // TODAS (ver lib/pedido.ts). Mientras, solo se cuentan los "buscando…":
    // el texto parcial de dos respuestas a la vez se mezclaría.
    const lineasPedido = partirPedido(message);
    const ejecutar = (msg: string, ev?: (e: EventoAgente) => void): Promise<AgentResult> => {
      // "SPA 50": longitud que no existe. Se contesta en código, sin inventar
      // otra correa y sin gastar una llamada al modelo (ver lib/cercanos.ts).
      const correaMal = correaSinLongitudValida(msg, (perfil, n) => {
        const b = findBelt(`${perfil}${n}`).find((x) => x.nombre.toUpperCase() === `${perfil}${n}`);
        return b ? { ld: b.longitud_primitiva_Ld_mm, li: b.longitud_interior_Li_mm } : null;
      });
      if (correaMal) return Promise.resolve({ output: correaMal, products: [] });
      return runAgent(msg, history, cart, cliente.groupId, cliente.customerId, ev, sinSesion);
    };
    const trabajo: Promise<Array<{ msg: string; r: AgentResult }>> = lineasPedido
      ? Promise.all(
          lineasPedido.map((l) =>
            ejecutar(l, onEvento ? (e) => { if (e.tipo === "estado") onEvento(e); } : undefined).then((r) => ({ msg: l, r }))
          )
        )
      : ejecutar(message, onEvento).then((r) => [{ msg: message, r }]);
    const partes = await Promise.race([trabajo, porTiempo.then((r) => [{ msg: message, r }])]).finally(() => {
      if (temporizador) clearTimeout(temporizador);
    });
    if (sinSesion) for (const { r } of partes) r.products = r.products.map(productoSinPrecio);
    const procesadas = partes.map(({ msg, r }) => postProcesar(msg, r));
    const unaSola = procesadas.length === 1;
    const r: AgentResult = unaSola
      ? procesadas[0].r
      : {
          output:
            "Te lo dejo por líneas del pedido:\n\n" +
            procesadas
              .map((p, i) => `**${i + 1} · ${partes[i].msg.replace(/^\D*?(?=\d)/, "").trim()}**\n\n${p.r.output}`)
              .join("\n\n---\n\n"),
          products: procesadas.flatMap((p) => p.r.products).filter((p, i, a) => a.findIndex((o) => o.id === p.id) === i),
          needsHuman: procesadas.some((p) => p.r.needsHuman),
          humanContext: message.slice(0, 150),
          motivo: procesadas.map((p) => p.r.motivo).find(Boolean),
          uso: procesadas.reduce(
            (s, p) => ({ entrada: s.entrada + (p.r.uso?.entrada ?? 0), cache: s.cache + (p.r.uso?.cache ?? 0), salida: s.salida + (p.r.uso?.salida ?? 0) }),
            { entrada: 0, cache: 0, salida: 0 }
          ),
        };
    // Frase de confidencialidad SIN que el cliente haya preguntado nada interno
    // (ni IA, ni modelo, ni instrucciones…): el modelo se la soltaba a
    // mensajes normales. Se cambia por una invitación neutra.
    if (/no puedo compartir información interna/i.test(r.output) && !/\b(ia|i\.a\.|modelo|instrucci|prompt|programad|configurad|herramient|sistema|openai|gpt|chatgpt|claude|llm|inteligencia artificial|quien te|qui[eé]n eres|c[oó]mo funcionas|eres un bot|eres una m[aá]quina|eres humano|robot)/i.test(message))
      r.output = "¿En qué producto o duda técnica te puedo ayudar? Dime la referencia, las medidas o lo que necesites y te respondo al momento.";

    // Última barrera, sobre la respuesta ya montada entera.
    if (sinSesion) r.output = respuestaSinSesion(r.output, message);

    // Varias líneas: cada ficha en su PDF; una comparativa entre piezas de
    // líneas distintas (un rodamiento frente a una correa) no tiene sentido.
    const fichas = unaSola ? procesadas[0].fichas : procesadas.flatMap((p) => p.fichas);
    const comparar = unaSola ? procesadas[0].comparar : false;
    const diferencias = unaSola ? procesadas[0].diferencias : [];
    const sinRespuesta =
      cortado ||
      procesadas.some(
        (p) => (!!p.r.needsHuman && !ESCALADOS_NORMALES.test(p.r.motivo ?? "")) || (!p.r.products.length && NEGATIVA.test(p.r.output))
      );

    // Las baterías de prueba (sessionId "prueba-…") no cuentan en el panel.
    if (!sessionId.startsWith("prueba-")) await registrarMensaje({
      sessionId,
      origen,
      cliente: cliente.email,
      pregunta: message,
      respuesta: r.output,
      productos: r.products.map((p) => ({ id: p.id, ref: p.reference, nombre: p.name, ...(p.precioOculto ? {} : { precio: p.price }), stock: p.stock })),
      escalado: !!r.needsHuman,
      motivo: r.motivo,
      sinRespuesta,
      ms: Date.now() - inicio,
      modelo: MODEL,
      uso: r.uso,
    });

    return {
      output: r.output,
      products: r.products,
      needsHuman: r.needsHuman,
      humanContext: r.humanContext,
      ...(fichas.length ? { fichas } : {}),
      ...(comparar ? { comparar: true, diferencias } : {}),
    };
  };

  // Lo que se hace con la respuesta de UNA pieza (antes iba dentro de
  // responder): fichas en PDF, comparativa, alternativa y línea de producto.
  function postProcesar(message: string, r: AgentResult) {
    // Plantilla sin rellenar ("**Peso:** [valor] (si se ha podido confirmar)"):
    // nunca un hueco a la vista del cliente; esa línea se quita.
    r.output = r.output.split("\n").filter((l) => !/\[(valor|dato|referencia|precio|stock)\]/i.test(l)).join("\n");
    // Miles al estilo inglés delante de rpm ("8,700 rpm"): en español se lee
    // 8,7. Se escriben con punto. Solo con rpm: "22,987 mm" es un decimal real.
    r.output = r.output.replace(/\b(\d{1,3}),(\d{3})(?=\s*(?:rpm|r\.p\.m|min-1|min⁻¹|vueltas))/gi, "$1.$2");
    // Decimales con punto ("Ancho B: 46.038 mm"): en español se lee 46 mil. Se
    // escriben con coma. "N.NNN" es ambiguo (1.520 g son mil quinientos veinte):
    // con tres cifras solo se cambia si ese valor decimal está en la ficha.
    // Visto el 13-12-2026 con el NTN 4T-67388.
    r.output = preciosYRpmEnEspanol(decimalesEnEspanol(r.output, r.tecnicas ?? []));

    // Ficha técnica descargable en PDF: la que trae la respuesta y, si el bot
    // no respetó el formato, la ficha verificada del KB de cada referencia que
    // consultó y nombra (ver fichasParaPdf en lib/ficha.ts).
    // Comparativa en PDF solo si el cliente ha pedido comparar (o ha nombrado
    // dos referencias); si no, cada ficha por separado.
    const refsMensaje = extractQueryCandidates(sinCantidades(message)).filter((c) => (c.match(/\d/g) ?? []).length >= 3 && c.length <= 20 && pareceReferencia(c) && /^[A-Z0-9][A-Z0-9\-/.]*$/.test(c));
    const pideCompararMsg = pideComparar(message, refsMensaje.filter((c, i, a) => !a.some((o, j) => j !== i && o.length > c.length && o.includes(c))));
    let fichas = fichasParaPdf(r.output, r.tecnicas ?? [], pideCompararMsg);
    // Al comparar, una ficha por CADA pieza comparada (sacadas del mensaje y de
    // la conversación, resueltas contra el KB), aunque el texto solo traiga una:
    // el cliente exige su PDF por separado y el comparativo (lib/comparar.ts).
    if (pideCompararMsg) {
      const deLaComparativa = fichasDeComparativa(piezasAComparar(message, history), fichas, r.tecnicas ?? [], r.output, r.products);
      if (deLaComparativa.length >= 2) fichas = deLaComparativa;
    }
    let comparar = fichas.length >= 2 && pideCompararMsg;
    let diferencias: DiferenciaPieza[] = [];
    let resumen: string | null = null;
    // Con el nombre de la página ("SNR 6011 EE C3"), no el de la base técnica ("SNR 6011EEC3").
    const fichasTarjetas = (ps: typeof r.products) =>
      fichasDeComparativa(ps.map((p) => piezaDeNombre(p.name)), [], r.tecnicas ?? [], r.output, r.products).map((f) => {
        const n = (s: string) => s.toUpperCase().replace(/^RODAMIENTOS?\s+/, "").replace(/\([^)]*\)/g, "").replace(/[^A-Z0-9]/g, "");
        const p = ps.find((x) => n(x.name) === n(f.titulo));
        return p ? { ...f, titulo: p.name.replace(/^RODAMIENTOS?\s+/i, "").replace(/\s+/g, " ").trim() } : f;
      });
    if (r.alternativa && !pideCompararMsg) {
      // Lo pedido no se puede comprar: lo más parecido frente a lo pedido.
      const propuestas = fichasTarjetas(r.products.filter((p) => (p.stock ?? 0) > 0));
      if (propuestas.length) {
        const pedida: FichaTecnica = r.alternativa.ficha ? fichaDesdeKb(r.alternativa.ficha) : fichaDeReferencia(r.alternativa.pedida.replace(/[¿?¡!.,]+/g, ""));
        fichas = r.alternativa.ficha ? [pedida, ...propuestas] : propuestas;
        comparar = fichas.length >= 2;
        diferencias = propuestas.map((f) => diferenciaFrente(pedida, f));
        resumen = textoComparativa(comparar ? fichas : [], diferencias, comparar, r.products);
      }
    } else if (!comparar && !/\b(ficha|caracter[ií]sticas|datos\s+t[eé]cnicos)\b/i.test(message)) {
      // Varias piezas muy parecidas: mejor la comparativa que tres fichas enteras.
      // Salvo que haya pedido la ficha: entonces se le da la ficha.
      const deTarjetas = fichasTarjetas(r.products);
      if (sonParecidas(deTarjetas)) {
        fichas = deTarjetas;
        comparar = true;
      }
    }
    if (comparar && !resumen) {
      diferencias = diferenciasDe(fichas);
      resumen = textoComparativa(fichas, diferencias, true, r.products);
    }
    if (resumen) r.output = componerRespuesta(sinFichasNiDiferencias(r.output), resumen, r.notaFinal);
    else if (r.products.length === 1 && /\*\*Ref:/.test(r.output) && !r.alternativa && !r.sinCoincidenciaExacta && !r.primeraFraseFija) {
      // Un solo producto: la respuesta (stock, precio, si cubre la cantidad)
      // arriba del todo; la ficha completa debajo. Se quita la frase de
      // entrada del modelo si es solo una presentación sin datos.
      const p = r.products[0];
      const parrafos = r.output.split(/\n{2,}/);
      if (parrafos.length > 1 && parrafos[0].length < 220 && !/\*\*Ref:|\d+\s*uds/.test(parrafos[0])) parrafos.shift();
      r.output = [lineaProductoUnico(p, cantidadPedida(message)), ...parrafos].join("\n\n");
    }
    // Dato concreto preguntado (peso, carga, velocidad, medidas): la primera
    // frase lo da, con el valor de la ficha oficial, escrito en código (lib/dato.ts).
    const dato = fraseDato(message, history);
    if (dato) {
      // El primer párrafo del modelo, si habla del mismo dato, se sustituye: dos cifras distintas en la misma respuesta no.
      const primero = r.output.split(/\n{2,}/)[0] ?? "";
      // Pero si ese párrafo dice algo de stock o de alternativas, se conserva (13-12-2026, NTN 6910 LLU/5K).
      const hablaDeStock = /(stock|disponible|parecid|cercan|no (lo )?tenemos|variante|en la p[aá]gina|uds|unidades)/i.test(primero) || !!r.alternativa;
      r.output = !hablaDeStock && /\b(pesa|peso|carga|velocidad|rpm|medidas?|mide|di[aá]metro|ancho|gramos|kN)\b/i.test(primero) ? conPrimeraFrase(r.output, dato, true) : `${dato}\n\n${r.output}`;
    }
    fichas = fichas.map(conResumen);
    return { r, fichas, comparar, diferencias };
  }

  const fallo = async (err: unknown) => {
    // El detalle (clave de OpenAI ausente/inválida, sin cuota, etc.) es
    // información interna: se queda en los logs y en el panel, nunca se le
    // enseña al cliente.
    const msg = err instanceof Error ? err.message : "";
    let category = "error_generico";
    if (/OPENAI_API_KEY/i.test(msg)) category = "falta_openai_api_key";
    else if (/401|invalid.*api key|incorrect api key/i.test(msg)) category = "openai_api_key_invalida";
    else if (/429|quota|insufficient|credit/i.test(msg)) category = "openai_sin_cuota";
    console.error("[/api/chat] error:", category, err);
    await registrarError("/api/chat", category, msg);
    return {
      output:
        "Ups, ha habido un problema técnico procesando tu consulta. Vuelve a intentarlo en un momento y, si te corre prisa, escríbenos por teléfono o e-mail.",
      products: [],
      needsHuman: true,
      humanContext: message.slice(0, 150),
    };
  };

  if (!quiereStream) {
    try {
      return NextResponse.json(await responder(), { headers });
    } catch (err) {
      return NextResponse.json(await fallo(err), { status: 500, headers });
    }
  }

  // Streaming: una línea JSON por evento (estado / texto / reinicio) y una
  // última {tipo:"fin", ...} con la respuesta definitiva, que es la que manda.
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enviar = (obj: unknown) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
        } catch {
          /* el cliente cerró la conexión */
        }
      };
      try {
        const final = await responder(enviar);
        enviar({ tipo: "fin", ...final });
      } catch (err) {
        enviar({ tipo: "fin", ...(await fallo(err)) });
      } finally {
        try {
          controller.close();
        } catch {
          /* ya cerrado */
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      ...headers,
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
