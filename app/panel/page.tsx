import Link from "next/link";
import { headers } from "next/headers";
import { datosPanel, conversacion } from "@/lib/panel";
import { TextoBot, textoPlano } from "@/components/panel/TextoBot";

// Panel privado del chat (usuario y contraseña, ver middleware.ts).
// Dos vistas según quién entra:
// - ESGAS: lo comercial — qué se pregunta, qué acaba en carrito, quién pide
//   contacto y cada conversación leída como la vio el cliente.
// - Flownexion: además, lo que sirve para mejorar el bot — consultas sin
//   resolver, valoraciones, tiempos, errores técnicos y coste.

export const dynamic = "force-dynamic";
export const metadata = { title: "Panel del chat · ESGAS", robots: { index: false, follow: false } };

const fecha = (v: unknown) =>
  new Date(v instanceof Date ? v : String(v)).toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Madrid",
  });
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "—");
const euros = (v: unknown) =>
  Number.isFinite(Number(v)) ? `${Number(v).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : "";
const segundos = (ms: unknown) => `${((Number(ms) || 0) / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} s`;

const esInterno = () => headers().get("x-panel-usuario") === "flownexion";

function Tarjeta({ titulo, valor, nota }: { titulo: string; valor: string | number; nota?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-medium text-gray-500">{titulo}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{valor}</p>
      {nota && <p className="mt-0.5 text-xs text-gray-500">{nota}</p>}
    </div>
  );
}

function Seccion({ titulo, children, extra, nota }: { titulo: string; children: React.ReactNode; extra?: React.ReactNode; nota?: string }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-gray-900">{titulo}</h2>
        {extra}
      </div>
      {nota && <p className="mb-2 text-xs text-gray-500">{nota}</p>}
      {children}
    </section>
  );
}

const Vacio = ({ texto = "Nada en este periodo." }: { texto?: string }) => <p className="text-sm text-gray-400">{texto}</p>;
const Csv = ({ href, texto = "Descargar CSV" }: { href: string; texto?: string }) => (
  <a href={href} className="text-xs font-semibold text-[#0066cc] hover:underline">
    {texto}
  </a>
);
const Etiqueta = ({ children, tono = "gris" }: { children: React.ReactNode; tono?: "gris" | "verde" | "rojo" | "azul" | "ambar" }) => {
  const c = {
    gris: "bg-gray-100 text-gray-600",
    verde: "bg-green-50 text-green-700",
    rojo: "bg-red-50 text-red-700",
    azul: "bg-blue-50 text-[#0066cc]",
    ambar: "bg-amber-50 text-amber-700",
  }[tono];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${c}`}>{children}</span>;
};

export default async function Panel({ searchParams }: { searchParams: { dias?: string; sesion?: string } }) {
  const dias = Math.min(365, Math.max(1, Number(searchParams.dias) || 30));
  const interno = esInterno();

  if (searchParams.sesion) return <VistaConversacion id={searchParams.sesion} dias={dias} interno={interno} />;

  let d: Awaited<ReturnType<typeof datosPanel>> = null;
  let fallo = "";
  try {
    d = await datosPanel(dias);
  } catch (err) {
    fallo = (err as Error).message;
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-6 text-gray-800">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Panel del chat técnico · ESGAS</h1>
            <p className="text-sm text-gray-500">
              {dias === 1 ? "Hoy" : `Últimos ${dias} días`} · datos al momento{interno ? " · vista Flownexion" : ""}
            </p>
          </div>
          <nav className="flex gap-1 text-sm">
            {[1, 7, 30, 90].map((x) => (
              <Link
                key={x}
                href={`/panel?dias=${x}`}
                className={`rounded-lg px-3 py-1.5 font-medium ${x === dias ? "bg-[#0066cc] text-white" : "bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-100"}`}
              >
                {x === 1 ? "Hoy" : `${x} días`}
              </Link>
            ))}
          </nav>
        </header>

        {!d ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            {interno && fallo ? `No se ha podido leer el registro: ${fallo}` : "Los datos del panel no están disponibles en este momento."}
          </p>
        ) : (
          <>
            {/* Lo comercial: lo ven todos */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <Tarjeta titulo="Conversaciones" valor={d.kpi.conversaciones} nota={`${d.kpi.mensajes} preguntas · ${d.kpi.clientes} clientes identificados`} />
              <Tarjeta titulo="Acaban en carrito" valor={pct(d.kpi.sesionesConCarrito, d.kpi.conversaciones)} nota={`${d.kpi.sesionesConCarrito} conversaciones`} />
              <Tarjeta titulo="Unidades al carrito" valor={d.kpi.udsAnadidas} nota={`${d.kpi.lineasAnadidas} productos añadidos`} />
              <Tarjeta titulo="Pulsan «Tramitar pedido»" valor={d.kpi.tramitar} />
              <Tarjeta titulo="Piden contacto" valor={d.kpi.contactos} nota="pulsan llamar o escribir" />
              <Tarjeta titulo="Fichas PDF descargadas" valor={d.kpi.pdfs} />
            </div>

            {/* Para mejorar el bot: solo Flownexion */}
            {interno && (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
                <Tarjeta titulo="Sin resolver" valor={d.kpi.sinRespuesta} nota={`${pct(d.kpi.sinRespuesta, d.kpi.mensajes)} de las preguntas`} />
                <Tarjeta titulo="Ofreció contacto" valor={d.kpi.escalados} nota={`${pct(d.kpi.escalados, d.kpi.mensajes)} de las respuestas`} />
                <Tarjeta titulo="Valoraciones" valor={`👍 ${d.kpi.votosSi} · 👎 ${d.kpi.votosNo}`} />
                <Tarjeta titulo="Tiempo medio de respuesta" valor={segundos(d.kpi.msMedio)} />
                <Tarjeta
                  titulo="Coste OpenAI (estimado)"
                  valor={`${d.kpi.costeUsd.toFixed(2)} $`}
                  nota={`${d.kpi.mensajes ? (d.kpi.costeUsd / d.kpi.mensajes).toFixed(3) : "0"} $ por pregunta · ${d.kpi.pctCache} % en caché`}
                />
              </div>
            )}

            <Seccion titulo="Conversaciones por día">
              {(() => {
                const ultimos = d.porDia.slice(-31);
                const max = Math.max(1, ...ultimos.map((x) => x.conversaciones));
                return (
                  <div className="flex h-28 items-end gap-[3px]">
                    {ultimos.map((x) => (
                      <div key={x.dia} className="flex h-full flex-1 flex-col justify-end" title={`${x.dia}: ${x.conversaciones} conversaciones, ${x.carrito} con carrito`}>
                        <div className="w-full rounded-t-sm bg-[#0066cc]" style={{ height: `${(x.conversaciones / max) * 100}%`, minHeight: x.conversaciones ? 2 : 0 }} />
                      </div>
                    ))}
                  </div>
                );
              })()}
              <p className="mt-1 flex justify-between text-[11px] text-gray-400">
                <span>{d.porDia.slice(-31)[0]?.dia}</span>
                <span>pasa el ratón por una barra para ver el día</span>
                <span>{d.porDia[d.porDia.length - 1]?.dia}</span>
              </p>
            </Seccion>

            <div className="grid gap-4 md:grid-cols-2">
              <Seccion titulo="Productos más consultados">
                {d.productosPreguntados.length ? (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-400">
                        <th className="font-medium">Referencia</th>
                        <th className="text-right font-medium">Veces mostrado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.productosPreguntados.map((p) => (
                        <tr key={p.ref} className="border-t border-gray-100">
                          <td className="py-1.5 font-medium">{p.ref}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">{p.veces}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <Vacio />
                )}
              </Seccion>
              <Seccion titulo="Añadidos al carrito desde el chat">
                {d.productosAnadidos.length ? (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-400">
                        <th className="font-medium">Referencia</th>
                        <th className="text-right font-medium">Veces</th>
                        <th className="text-right font-medium">Uds</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.productosAnadidos.map((p) => (
                        <tr key={p.ref} className="border-t border-gray-100">
                          <td className="py-1.5 font-medium">{p.ref}</td>
                          <td className="py-1.5 text-right tabular-nums">{p.veces}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">{p.uds}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <Vacio />
                )}
              </Seccion>
            </div>

            <Seccion
              titulo="Clientes que quieren hablar con ESGAS"
              nota="Han pulsado llamar o escribir desde el chat. La consulta es el asunto que el chat les propuso."
              extra={<Csv href={`/api/panel/export?tipo=contactos&dias=${dias}`} />}
            >
              {d.contactos.length ? (
                <ul className="divide-y divide-gray-100 text-sm">
                  {d.contactos.map((c, i) => (
                    <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{c.contacto}</span>
                        {c.consulta && <span className="text-gray-600"> · {c.consulta}</span>}
                      </span>
                      <Link href={`/panel?sesion=${encodeURIComponent(c.session_id)}&dias=${dias}`} className="text-xs text-[#0066cc] hover:underline">
                        {fecha(c.ts)} · ver conversación
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <Vacio />
              )}
            </Seccion>

            {interno && (
              <Seccion
                titulo={`Consultas sin resolver (${d.sinRespuesta.length})`}
                nota="Lista de trabajo: cada una es un dato que falta en el glosario o en el catálogo, o una regla que ajustar."
                extra={<Csv href={`/api/panel/export?tipo=sin_respuesta&dias=${dias}`} />}
              >
                {d.sinRespuesta.length ? (
                  <ul className="divide-y divide-gray-100">
                    {d.sinRespuesta.map((x, i) => (
                      <li key={i} className="py-2 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <Link href={`/panel?sesion=${encodeURIComponent(x.session_id)}&dias=${dias}`} className="font-semibold text-gray-900 hover:underline">
                            {x.pregunta}
                          </Link>
                          <span className="text-xs text-gray-400">
                            {fecha(x.ts)}
                            {x.motivo ? ` · ${x.motivo}` : ""}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">{textoPlano(x.respuesta)}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Vacio texto="Ninguna. 👍" />
                )}
              </Seccion>
            )}

            {interno && (
              <Seccion titulo="Respuestas valoradas con 👎">
                {d.valoracionesNo.length ? (
                  <ul className="divide-y divide-gray-100 text-sm">
                    {d.valoracionesNo.map((v, i) => (
                      <li key={i} className="py-1.5">
                        <Link href={`/panel?sesion=${encodeURIComponent(v.session_id)}&dias=${dias}`} className="font-semibold hover:underline">
                          {v.pregunta || "(sin pregunta)"}
                        </Link>
                        <p className="text-xs text-gray-500">
                          {v.comentario ? `«${v.comentario}»` : "Sin comentario"} · {fecha(v.ts)}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Vacio />
                )}
              </Seccion>
            )}

            <Seccion
              titulo="Conversaciones recientes"
              nota="Pulsa una para leerla entera, tal como la vio el cliente."
              extra={<Csv href={`/api/panel/export?tipo=mensajes&dias=${dias}`} texto="Descargar todo (CSV)" />}
            >
              {d.conversaciones.length ? (
                <ul className="divide-y divide-gray-100 text-sm">
                  {d.conversaciones.map((c) => (
                    <li key={c.session_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <Link href={`/panel?sesion=${encodeURIComponent(c.session_id)}&dias=${dias}`} className="min-w-0 flex-1 truncate font-medium text-gray-900 hover:underline">
                        {c.primera}
                      </Link>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
                        {c.carrito && <Etiqueta tono="verde">🛒 carrito</Etiqueta>}
                        {interno && c.sin_respuesta > 0 && <Etiqueta tono="rojo">{c.sin_respuesta} sin resolver</Etiqueta>}
                        {c.cliente && <Etiqueta tono="azul">{c.cliente}</Etiqueta>}
                        <span>
                          {c.turnos} pregunta{c.turnos === 1 ? "" : "s"} · {fecha(c.inicio)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Vacio />
              )}
            </Seccion>

            {interno && (
              <Seccion titulo={`Errores técnicos (${d.errores.length})`}>
                {d.errores.length ? (
                  <ul className="divide-y divide-gray-100 text-sm">
                    {d.errores.map((e, i) => (
                      <li key={i} className="py-1.5">
                        <span className="font-semibold text-red-700">{e.categoria}</span>{" "}
                        <span className="text-xs text-gray-400">
                          {e.ruta} · {fecha(e.ts)}
                        </span>
                        <p className="break-all text-xs text-gray-500">{e.detalle}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Vacio texto="Ninguno." />
                )}
              </Seccion>
            )}
          </>
        )}
      </div>
    </main>
  );
}

// ---------- Una conversación ----------

type Datos = Record<string, unknown>;
type Linea = { ref?: string; uds?: number; precio?: number };

const lineasDe = (d: Datos): Linea[] =>
  Array.isArray(d.lineas) ? (d.lineas as Linea[]) : d.ref ? [{ ref: String(d.ref), uds: Number(d.uds), precio: Number(d.precio) }] : [];
const textoLineas = (ls: Linea[]) =>
  ls.map((l) => `${l.uds ?? "?"} uds de ${l.ref}${l.precio ? ` (${euros(l.precio)}/ud)` : ""}`).join(", ");

/** Lo que hizo el cliente, en una frase. null = no se enseña en esta vista. */
function describirEvento(tipo: string, datos: unknown, interno: boolean): { icono: string; texto: string } | null {
  const d = (datos && typeof datos === "object" ? datos : {}) as Datos;
  switch (tipo) {
    case "anadir_carrito": {
      const ls = textoLineas(lineasDe(d));
      return d.confirmado === false
        ? { icono: "🛒", texto: `Pulsó «Añadir al carrito»: ${ls}${interno ? " · la tienda no lo pudo confirmar (cliente sin sesión iniciada)" : ""}` }
        : { icono: "🛒", texto: `Añadió al carrito ${ls}` };
    }
    case "anadir_error":
      return interno ? { icono: "⚠️", texto: `La tienda no confirmó el añadido: ${textoLineas(lineasDe(d))}` } : null;
    case "tramitar":
      return { icono: "✅", texto: `Pulsó «Tramitar pedido»${d.uds ? ` · ${d.uds} uds` : ""}${d.subtotal ? ` · ${euros(d.subtotal)} sin IVA` : ""}` };
    case "pdf":
      return {
        icono: "📄",
        texto: `Descargó ${d.tipo === "comparativa" ? "la comparativa" : "la ficha técnica"} en PDF${Array.isArray(d.refs) && d.refs.length ? `: ${d.refs.join(", ")}` : ""}`,
      };
    case "contacto_tel":
      return { icono: "📞", texto: `Pulsó llamar${d.consulta ? ` · «${d.consulta}»` : ""}` };
    case "contacto_email":
      return { icono: "✉️", texto: `Pulsó escribir un e-mail${d.consulta ? ` · «${d.consulta}»` : ""}` };
    case "contacto_datos":
      return { icono: "📇", texto: `Dejó sus datos de contacto${d.consulta ? ` · «${d.consulta}»` : ""}` };
    case "valoracion":
      if (!interno) return null;
      return d.voto === "no"
        ? { icono: "👎", texto: `Valoró mal la respuesta${d.comentario ? `: «${d.comentario}»` : ""}` }
        : { icono: "👍", texto: "Valoró bien la respuesta" };
    default:
      return interno ? { icono: "•", texto: `${tipo} ${JSON.stringify(d)}` } : null;
  }
}

async function VistaConversacion({ id, dias, interno }: { id: string; dias: number; interno: boolean }) {
  const c = await conversacion(id);
  const mensajes = c?.mensajes ?? [];
  const ms = (v: unknown) => new Date(v instanceof Date ? v : String(v)).getTime();

  // Cada acción del cliente se enseña debajo de la respuesta que la provocó.
  const eventos = (c?.eventos ?? [])
    .map((e) => ({ ts: ms(e.ts), desc: describirEvento(String(e.tipo), e.datos, interno), tipo: String(e.tipo) }))
    .filter((e): e is { ts: number; desc: { icono: string; texto: string }; tipo: string } => !!e.desc);
  const eventosDe = (i: number) => {
    const desde = i === 0 ? -Infinity : ms(mensajes[i].ts);
    const hasta = i + 1 < mensajes.length ? ms(mensajes[i + 1].ts) : Infinity;
    return eventos.filter((e) => e.ts >= desde && e.ts < hasta);
  };

  const primero = mensajes[0];
  const carritos = (c?.eventos ?? []).filter((e) => String(e.tipo) === "anadir_carrito");
  const hayCarrito = carritos.some((e) => (e.datos as Datos | null)?.confirmado !== false);
  const intentoCarrito = !hayCarrito && carritos.length > 0;
  const hayContacto = eventos.some((e) => e.tipo.startsWith("contacto"));
  const hayTramitar = eventos.some((e) => e.tipo === "tramitar");

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-6 text-gray-800">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href={`/panel?dias=${dias}`} className="text-sm font-semibold text-[#0066cc] hover:underline">
          ← Volver al panel
        </Link>

        {!primero ? (
          <Vacio texto="No hay mensajes de esta conversación." />
        ) : (
          <>
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h1 className="text-base font-bold text-gray-900">Conversación del {fecha(primero.ts)}</h1>
              <p className="mt-0.5 text-sm text-gray-600">
                {primero.cliente ? `Cliente: ${primero.cliente}` : "Cliente sin identificar"} ·{" "}
                {primero.origen === "tienda" ? "desde la tienda b2b.esgas.es" : "desde la web del chat"} · {mensajes.length} pregunta
                {mensajes.length === 1 ? "" : "s"}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {hayCarrito && <Etiqueta tono="verde">🛒 Añadió al carrito</Etiqueta>}
                {intentoCarrito && <Etiqueta tono="ambar">🛒 Pulsó añadir al carrito</Etiqueta>}
                {hayTramitar && <Etiqueta tono="verde">✅ Pulsó tramitar pedido</Etiqueta>}
                {hayContacto && <Etiqueta tono="azul">📞 Quiere contactar</Etiqueta>}
                {!hayCarrito && !intentoCarrito && !hayContacto && !hayTramitar && <Etiqueta>Solo consultó</Etiqueta>}
              </div>
            </section>

            {mensajes.map((m, i) => {
              const productos = Array.isArray(m.productos) ? (m.productos as { ref?: string }[]).map((p) => p.ref).filter(Boolean) : [];
              return (
                <div key={i} className="space-y-2">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#0066cc] px-3 py-2 text-sm text-white">{String(m.pregunta)}</div>
                  </div>
                  <div className={`max-w-[92%] rounded-2xl rounded-bl-md border bg-white px-4 py-3 ${interno && m.sin_respuesta ? "border-red-300" : "border-gray-200"}`}>
                    <TextoBot texto={String(m.respuesta ?? "")} />
                    {productos.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2">
                        <span className="text-[11px] text-gray-400">Productos mostrados:</span>
                        {productos.map((r) => (
                          <Etiqueta key={r} tono="azul">
                            {r}
                          </Etiqueta>
                        ))}
                      </div>
                    )}
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-400">
                      <span>{fecha(m.ts)}</span>
                      {interno && <span>· respondió en {segundos(m.ms)}</span>}
                      {m.escalado && <Etiqueta tono="ambar">Ofreció contacto{interno && m.motivo ? ` · ${m.motivo}` : ""}</Etiqueta>}
                      {interno && m.sin_respuesta && <Etiqueta tono="rojo">Sin resolver</Etiqueta>}
                    </p>
                  </div>
                  {eventosDe(i).map((e, j) => (
                    <p key={j} className="ml-2 flex gap-2 text-xs text-gray-600">
                      <span>{e.desc.icono}</span>
                      <span>
                        <span className="text-gray-400">{fecha(new Date(e.ts))} · </span>
                        {e.desc.texto}
                      </span>
                    </p>
                  ))}
                </div>
              );
            })}
          </>
        )}
      </div>
    </main>
  );
}
