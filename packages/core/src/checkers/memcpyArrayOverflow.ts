import Parser from "web-tree-sitter";
import { declaracionVigente, funcionContenedora } from "./scopeResolution";
import { ESCRITURAS, LECTURAS } from "./funcionesDeES";
import { tamanosAfirmados, tiposDeEstructura } from "./estructurasEnLlamadas";
import { tipoDeExpresion, TipoResuelto } from "./tipoDeExpresion";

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
//
// SEGUNDA PARTE: el mismo desbordamiento con cualquier objeto de tamaño
// conocido, en memcpy y en las funciones de lectura y escritura (read,
// read_n, recv, recvfrom, write, write_n, send, sendto, con sus variantes).
// El objeto es una variable de un tipo de anchura fija, un array de C con
// todas sus dimensiones escritas con números, un std::array, un campo de una
// estructura del fichero o lo que haya detrás de `*p`, `p->campo` o
// `m[1]` (checkers/tipoDeExpresion.ts). Llega a la llamada como `&x`, como
// el nombre de un array, como `x.data()` o como `&a[k]` con k literal, y
// entonces cuenta lo que queda desde a[k] hasta el final de a. Calla:
//   - con un puntero pasado tal cual, porque no se sabe cuánto mide lo que
//     hay detrás;
//   - con `&a[i]` y un índice que no es un literal;
//   - con un parámetro declarado como array (`char buf[10]`), que en
//     realidad es un puntero;
//   - con una estructura, porque su tamaño depende del relleno, salvo que el
//     fichero tenga un static_assert(sizeof(Tipo) == N): si el programa
//     compila, la estructura ocupa exactamente N bytes. Enviar o recibir una
//     estructura sin ese static_assert ya lo vigila struct-sin-static-assert.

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

    const fn = funcionContenedora(callNode);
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

  findings.push(...desbordamientosDeObjetos(tree.rootNode, new Set(findings.map((f) => f.startIndex))));
  return findings;
}

/** El nombre de un tipo base tal como lo deja tipoDeExpresion, legible. */
function tipoLegible(base: string): string {
  if (base === "unsignedchar") return "unsigned char";
  if (base === "signedchar") return "signed char";
  const m = base.match(/^array<(.+),(\d+)>$/);
  return m ? `std::array<${m[1]}, ${m[2]}>` : base;
}

/** Bytes de una estructura según su static_assert, o null si no tiene. */
type TamanoDeEstructura = (nombre: string) => number | null;

/** Bytes de un valor del tipo base: un tipo de anchura fija, una estructura
 * con su static_assert, o un std::array de cualquiera de ellos. */
function bytesDeBase(base: string, estructura: TamanoDeEstructura): number | null {
  const m = base.match(/^array<(.+),(\d+)>$/);
  if (m) {
    const e = bytesDeTipo(m[1]) ?? estructura(m[1]);
    return e === null ? null : e * parseInt(m[2], 10);
  }
  return bytesDeTipo(base) ?? estructura(base);
}

/** Bytes que ocupa un objeto del tipo `t` y su descripción, o null si no se
 * conocen (puntero, estructura, tipo sin anchura fija o array con alguna
 * dimensión sin número). */
function bytesDeObjeto(t: TipoResuelto, estructura: TamanoDeEstructura): { bytes: number; tipo: string } | null {
  if (t.punteros > 0) return null;
  const elemento = bytesDeBase(t.base, estructura);
  if (elemento === null) return null;
  if (t.dimensiones === 0) return { bytes: elemento, tipo: tipoLegible(t.base) };
  const tamanos = t.tamanos ?? [];
  if (tamanos.length !== t.dimensiones || tamanos.some((n) => n === null)) return null;
  const dims = tamanos as number[];
  return {
    bytes: dims.reduce((a, n) => a * n, elemento),
    tipo: tipoLegible(t.base) + dims.map((n) => `[${n}]`).join(""),
  };
}

function sinConversiones(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let cur = n;
  for (;;) {
    const dentro =
      cur.type === "cast_expression"
        ? cur.childForFieldName("value")
        : cur.type === "parenthesized_expression" && cur.namedChildCount === 1
          ? cur.namedChild(0)
          : null;
    if (!dentro) return cur;
    cur = dentro;
  }
}

/** ¿Es `x` el nombre de un parámetro declarado como array, que en realidad
 * es un puntero? */
function esParametroArray(x: Parser.SyntaxNode): boolean {
  return x.type === "identifier" && declaracionVigente(x, x.text)?.type === "parameter_declaration";
}

interface Alcance {
  /** El objeto cuyo tamaño se compara, como se escribe en el código. */
  objeto: string;
  tipo: string;
  /** Bytes disponibles desde la dirección que se pasa. */
  disponibles: number;
  /** Si la dirección es la de una casilla `a[k]`, su texto. */
  desde: string | null;
}

/** El objeto que hay detrás de la dirección `arg` y cuántos bytes quedan
 * desde ella hasta su final, o null si no se puede saber. */
function alcanceDe(
  arg: Parser.SyntaxNode,
  tipos: ReturnType<typeof tiposDeEstructura>,
  estructura: TamanoDeEstructura
): Alcance | null {
  const a = sinConversiones(arg);

  // x.data() con x un std::array.
  if (a.type === "call_expression") {
    const f = a.childForFieldName("function");
    const obj = f?.type === "field_expression" ? f.childForFieldName("argument") : null;
    if (f?.childForFieldName("field")?.text !== "data" || !obj) return null;
    const t = tipoDeExpresion(obj, tipos);
    if (!t || t.dimensiones > 0 || !/^array</.test(t.base)) return null;
    const o = bytesDeObjeto(t, estructura);
    return o ? { objeto: obj.text, tipo: o.tipo, disponibles: o.bytes, desde: null } : null;
  }

  // &x, o &a[k] con k literal.
  if (a.type === "pointer_expression" && a.childForFieldName("operator")?.text === "&") {
    const x = a.childForFieldName("argument");
    if (!x) return null;
    if (x.type === "subscript_expression") {
      const base = x.childForFieldName("argument");
      const lista = x.childForFieldName("indices");
      const k = lista?.namedChildCount === 1 ? lista.namedChild(0) : null;
      if (!base || k?.type !== "number_literal" || esParametroArray(base)) return null;
      const t = tipoDeExpresion(base, tipos);
      if (!t || t.punteros > 0) return null;
      const total = bytesDeObjeto(t, estructura);
      if (!total) return null;
      // Las casillas de un array de C, o los elementos de un std::array.
      let casillas: number | null = null;
      if (t.dimensiones > 0) casillas = t.tamanos?.[0] ?? null;
      else casillas = parseInt(t.base.match(/^array<.+,(\d+)>$/)?.[1] ?? "", 10) || null;
      const indice = parseInt(k.text, 10);
      if (casillas === null || Number.isNaN(indice) || indice >= casillas) return null;
      const porCasilla = total.bytes / casillas;
      return { objeto: base.text, tipo: total.tipo, disponibles: (casillas - indice) * porCasilla, desde: x.text };
    }
    if (esParametroArray(x) && (tipoDeExpresion(x, tipos)?.dimensiones ?? 0) > 0) return null;
    const t = tipoDeExpresion(x, tipos);
    const o = t ? bytesDeObjeto(t, estructura) : null;
    return o ? { objeto: sinConversiones(x).text, tipo: o.tipo, disponibles: o.bytes, desde: null } : null;
  }

  // El nombre de un array, o un campo que es un array.
  if (a.type === "identifier" || a.type === "field_expression" || a.type === "subscript_expression") {
    if (esParametroArray(a)) return null;
    const t = tipoDeExpresion(a, tipos);
    if (!t || t.dimensiones === 0) return null;
    const o = bytesDeObjeto(t, estructura);
    return o ? { objeto: a.text, tipo: o.tipo, disponibles: o.bytes, desde: null } : null;
  }
  return null;
}

/** Las llamadas a memcpy y a las funciones de E/S con un tamaño literal
 * mayor que lo que queda del objeto. `yaAvisados` son los argumentos que la
 * primera parte de la regla ya ha avisado. */
function desbordamientosDeObjetos(raiz: Parser.SyntaxNode, yaAvisados: Set<number>): Finding[] {
  const findings: Finding[] = [];
  const tipos = tiposDeEstructura(raiz);
  const afirmados = tamanosAfirmados(raiz);
  // Una estructura puede tener varios nombres (el suyo y los de sus typedef),
  // y el static_assert puede usar cualquiera.
  const estructura: TamanoDeEstructura = (nombre) => {
    for (const n of tipos.get(nombre)?.nombres ?? []) {
      const v = afirmados.get(n);
      if (typeof v === "number") return v;
    }
    return null;
  };
  for (const call of raiz.descendantsOfType("call_expression")) {
    const nombre = call.childForFieldName("function")?.text.replace(/^(std)?::/, "") ?? "";
    const args = call.childForFieldName("arguments")?.namedChildren ?? [];
    // [argumento, true si la función escribe en él]
    let punteros: [Parser.SyntaxNode, boolean][];
    if (nombre === "memcpy" && args.length === 3) punteros = [[args[0], true], [args[1], false]];
    else if (LECTURAS.includes(nombre) && args.length >= 3) punteros = [[args[1], true]];
    else if (ESCRITURAS.includes(nombre) && args.length >= 3) punteros = [[args[1], false]];
    else continue;
    const tam = args[2];
    if (tam.type !== "number_literal") continue;
    const n = parseInt(tam.text, 10);
    if (Number.isNaN(n)) continue;

    for (const [arg, escribe] of punteros) {
      if (yaAvisados.has(arg.startIndex)) continue;
      const al = alcanceDe(arg, tipos, estructura);
      if (!al || n <= al.disponibles) continue;
      const dir = sinConversiones(arg).text;
      const queda = al.desde
        ? `pero ${al.objeto} es un ${al.tipo} y desde ${al.desde} solo quedan ${al.disponibles}.`
        : `pero ${al.objeto} es un ${al.tipo} y solo ocupa ${al.disponibles}.`;
      findings.push({
        startIndex: arg.startIndex,
        endIndex: arg.endIndex,
        message: escribe
          ? `${nombre}() podría escribir hasta ${n} bytes en ${dir}, ${queda} Eso desbordaría la ` +
            `memoria asignada, corrompiendo una zona que no le corresponde.`
          : `${nombre}() podría leer hasta ${n} bytes de ${dir}, ${queda} Eso leería fuera de la ` +
            `memoria asignada, en una zona que no le corresponde.`,
      });
    }
  }
  return findings;
}
