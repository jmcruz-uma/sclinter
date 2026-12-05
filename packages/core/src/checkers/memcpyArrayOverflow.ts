import Parser from "web-tree-sitter";

// Regla: memcpy(array.data(), ..., n) o memcpy(..., array.data(), n)
// donde `array` es un std::array<T, N> declarado en la misma función,
// y n es un literal mayor que el tamaño del array en BYTES, N * sizeof(T).
//
// El tamaño de T solo se conoce cuando el tipo tiene anchura fija
// (uint8_t, uint16_t, uint32_t, char, float...). Con int, long, size_t o
// una estructura el tamaño en bytes depende de la plataforma o no se ve
// desde aquí, y la regla calla: N elementos ocupan AL MENOS N bytes, así
// que comparar n con N no demuestra ningún desbordamiento.
//
// A diferencia de std::string o std::vector, el tamaño de std::array
// es un parámetro de plantilla — se conoce en tiempo de compilación,
// literalmente escrito en la declaración. Por eso esta regla SÍ es
// completamente estática y fiable, mientras que "capacity() de un
// contenedor cualquiera" en general no lo es (esa es información en
// tiempo de ejecución que puede cambiar con resize/reserve, y un
// checker sintáctico no puede seguirle la pista sin ejecutar el código).

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const MEMCPY_QUERY = `
(call_expression
  function: (_) @func
  arguments: (argument_list
    . (_) @arg0
    . (_) @arg1
    . (_) @arg2
    .)
) @call
`;

function enclosingFunction(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

/** Bytes que ocupa cada tipo de anchura fija. El texto llega sin espacios y
 * sin el prefijo `std::` (salvo `std::byte`). */
const BYTES_POR_TIPO = new Map<string, number>([
  ["char", 1], ["signedchar", 1], ["unsignedchar", 1], ["char8_t", 1],
  ["uint8_t", 1], ["int8_t", 1], ["u_int8_t", 1], ["u_char", 1],
  ["std::byte", 1], ["byte", 1],
  ["uint16_t", 2], ["int16_t", 2], ["u_int16_t", 2], ["char16_t", 2],
  ["uint32_t", 4], ["int32_t", 4], ["u_int32_t", 4], ["char32_t", 4], ["float", 4],
  ["uint64_t", 8], ["int64_t", 8], ["u_int64_t", 8], ["double", 8],
]);

function bytesDeTipo(tipo: string): number | null {
  const t = tipo === "std::byte" ? tipo : tipo.replace(/^std::/, "");
  return BYTES_POR_TIPO.get(t) ?? null;
}

interface InfoArray {
  elementos: number;
  tipo: string;
  bytesPorElemento: number;
}

/** Mapa nombre -> datos de los std::array<T, N> declarados en la función
 * cuyo tipo de elemento tiene anchura fija. */
function arraySizes(functionNode: Parser.SyntaxNode): Map<string, InfoArray> {
  const sizes = new Map<string, InfoArray>();

  function walk(n: Parser.SyntaxNode) {
    if (n.type === "declaration" || n.type === "parameter_declaration") {
      const typeNode = n.childForFieldName("type");
      const declNode = n.childForFieldName("declarator");
      if (typeNode && declNode) {
        // std::array<char, 2>  ->  namespace_identifier + template_type
        const m = typeNode.text.replace(/\s+/g, "").match(/^(std::)?array<(.+),(\d+)>$/);
        const bytes = m ? bytesDeTipo(m[2]) : null;
        if (m && bytes !== null) {
          let cur: Parser.SyntaxNode | null = declNode;
          while (cur && cur.type !== "identifier") {
            cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
          }
          if (cur) sizes.set(cur.text, { elementos: parseInt(m[3], 10), tipo: m[2], bytesPorElemento: bytes });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }

  walk(functionNode);
  return sizes;
}

/** Si `node` es `IDENT.data()` o `&IDENT`, devuelve IDENT; si no, null. */
function arrayIdentBehind(node: Parser.SyntaxNode): string | null {
  if (node.type === "pointer_expression") {
    const target = node.childForFieldName("argument");
    return target?.type === "identifier" ? target.text : null;
  }
  if (node.type === "call_expression") {
    const func = node.childForFieldName("function");
    if (func?.type === "field_expression") {
      const obj = func.childForFieldName("argument");
      const field = func.childForFieldName("field");
      if (field?.text === "data" && obj?.type === "identifier") return obj.text;
    }
  }
  return null;
}

export function findMemcpyArrayOverflowIssues(
  tree: Parser.Tree,
  language: Parser.Language
): Finding[] {
  const query = language.query(MEMCPY_QUERY);
  const findings: Finding[] = [];

  for (const match of query.matches(tree.rootNode)) {
    const funcNode = match.captures.find((c) => c.name === "func")?.node;
    const arg0 = match.captures.find((c) => c.name === "arg0")?.node;
    const arg1 = match.captures.find((c) => c.name === "arg1")?.node;
    const arg2 = match.captures.find((c) => c.name === "arg2")?.node;
    const callNode = match.captures.find((c) => c.name === "call")?.node;
    if (!funcNode || !arg0 || !arg1 || !arg2 || !callNode) continue;
    if (!/(^|::)memcpy$/.test(funcNode.text)) continue;

    if (arg2.type !== "number_literal") continue;
    const n = parseInt(arg2.text, 10);
    if (Number.isNaN(n)) continue;

    const fn = enclosingFunction(callNode);
    if (!fn) continue;
    const sizes = arraySizes(fn);

    for (const [argNode, role] of [
      [arg0, "destino"],
      [arg1, "origen"],
    ] as const) {
      const ident = arrayIdentBehind(argNode);
      if (!ident) continue;
      const info = sizes.get(ident);
      if (info === undefined) continue;
      const total = info.elementos * info.bytesPorElemento;
      if (n > total) {
        const tamano =
          info.bytesPorElemento === 1
            ? `${info.elementos} elementos`
            : `${info.elementos} elementos de tipo ${info.tipo} (${total} bytes)`;
        findings.push({
          startIndex: argNode.startIndex,
          endIndex: argNode.endIndex,
          message:
            `${ident} es un std::array de ${tamano}, pero este memcpy usa ${n} ` +
            `bytes como ${role}. Se produce un desbordamiento del array.`,
        });
      }
    }
  }

  return findings;
}
