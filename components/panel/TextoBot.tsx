import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Respuesta del bot tal como la ve el cliente (negritas, listas, separadores),
// para leerla en el panel sin los asteriscos ni guiones del markdown.
export function TextoBot({ texto }: { texto: string }) {
  return (
    <div className="space-y-1.5 break-words text-sm leading-relaxed text-gray-800">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: (props) => <p {...props} />,
          strong: (props) => <strong className="font-semibold text-gray-900" {...props} />,
          ul: (props) => <ul className="ml-4 list-disc space-y-0.5" {...props} />,
          ol: (props) => <ol className="ml-4 list-decimal space-y-0.5" {...props} />,
          h1: (props) => <p className="font-bold text-gray-900" {...props} />,
          h2: (props) => <p className="font-bold text-gray-900" {...props} />,
          h3: (props) => <p className="font-semibold text-gray-900" {...props} />,
          hr: () => <hr className="my-2 border-gray-100" />,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-[#0066cc] underline">
              {children}
            </a>
          ),
          table: (props) => (
            <div className="overflow-x-auto">
              <table className="my-1 w-full text-xs" {...props} />
            </div>
          ),
          th: (props) => <th className="border-b border-gray-200 px-2 py-1 text-left font-semibold" {...props} />,
          td: (props) => <td className="border-b border-gray-100 px-2 py-1" {...props} />,
        }}
      >
        {texto}
      </ReactMarkdown>
    </div>
  );
}

/** Texto plano de una respuesta, para las vistas previas de una o dos líneas. */
export function textoPlano(md: string): string {
  return md
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/^\s*(-{3,}|\*{3,})\s*$/gm, " ")
    .replace(/^\s*[-*]\s+/gm, "· ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
