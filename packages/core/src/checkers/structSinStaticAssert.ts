import Parser from "web-tree-sitter";
import { ES_COMPLETA } from "./funcionesDeES";
import { accionDe, estructurasEnLlamadas, tiposDeEstructura } from "./estructurasEnLlamadas";

// Regla: memcpy/read/write/... con una estructura entera de un tipo
// definido en el fichero, sin campos std::string, std::vector ni punteros
// (esas no se pueden enviar enteras y las avisa struct-con-contenedor-
// direccion, cuyo consejo es el que sirve), SIN que exista en el fichero un
// static_assert(sizeof(Tipo) == N) que verifique su tamaño. Las formas en que
// la estructura llega a la llamada y la resolución de nombres están en
// checkers/estructurasEnLlamadas.ts, compartido con esa regla.
//
// Motivo: aunque la estructura no tenga memoria dinámica por dentro, el
// compilador puede insertar bytes de relleno entre campos por alineación —
// sizeof(estructura) puede no coincidir con la suma de sus campos, y ese
// relleno es basura no inicializada que viajaría por la red. Un static_assert no arregla el
// problema solo, pero OBLIGA a que el estudiante se enfrente a él en
// tiempo de compilación (si hay relleno inesperado, el assert falla) en
// vez de que se cuele en silencio. No hace falta que el checker sepa
// cuál es el tamaño "correcto" del protocolo — solo que exista la
// verificación.
//
// No exige que el static_assert aparezca ANTES de la llamada en el
// fichero — basta con que exista en algún punto, porque su efecto
// (fallar la compilación si el tamaño no cuadra) no depende del orden.
//
// Un mismo tipo puede tener varios nombres (el de la estructura y los de sus
// typedef), y un static_assert sobre cualquiera de ellos lo verifica.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const FUNCS = ["memcpy", ...ES_COMPLETA];

/** Nombres de struct/class con un static_assert(sizeof(Nombre) == N) en cualquier punto del fichero. */
function structsWithSizeAssert(root: Parser.SyntaxNode): Set<string> {
  const names = new Set<string>();
  function sizeofTarget(node: Parser.SyntaxNode): string | null {
    if (node.type !== "sizeof_expression") return null;
    // sizeof(struct pdu) o sizeof(unsigned …): el argumento es un tipo.
    const tipo = node.childForFieldName("type")?.childForFieldName("type");
    if (tipo) {
      if (tipo.type === "struct_specifier" || tipo.type === "class_specifier") {
        return tipo.childForFieldName("name")?.text ?? null;
      }
      return tipo.type === "type_identifier" ? tipo.text : null;
    }
    let value = node.childForFieldName("value");
    if (value?.type === "parenthesized_expression") value = value.namedChildren[0] ?? value;
    return value?.type === "identifier" ? value.text : null;
  }
  function walk(n: Parser.SyntaxNode) {
    // En C11 la palabra clave es _Static_assert, que el analizador lee como
    // una llamada a función.
    const esStaticAssertDeC =
      n.type === "call_expression" && n.childForFieldName("function")?.text === "_Static_assert";
    if (n.type === "static_assert_declaration" || esStaticAssertDeC) {
      const expr = esStaticAssertDeC
        ? n.childForFieldName("arguments")?.namedChildren[0]
        : n.namedChildren[0];
      if (expr?.type === "binary_expression" && expr.childForFieldName("operator")?.text === "==") {
        const left = expr.childForFieldName("left");
        const right = expr.childForFieldName("right");
        const target = sizeofTarget(left!) ?? sizeofTarget(right!);
        if (target) names.add(target);
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return names;
}

export function findStructSinStaticAssertIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  // Solo los tipos sin campos que guarden direcciones y sin static_assert.
  const asserted = structsWithSizeAssert(tree.rootNode);
  const tipos = new Map(
    [...tiposDeEstructura(tree.rootNode)].filter(
      ([, t]) => t.motivo === null && ![...t.nombres].some((n) => asserted.has(n))
    )
  );
  if (tipos.size === 0) return findings;

  const verbo = (funcion: string, plural: boolean) => `se ${accionDe(funcion)}${plural ? "n" : ""}`;
  const finDeMensaje = (type: string) =>
    `pero no hay ningún static_assert(sizeof(${type}) == N) en el fichero. El ` +
    `compilador puede meter relleno entre campos y, sin el static_assert, no ` +
    `hay garantía de que sizeof(${type}) sea el tamaño N correcto del mensaje.`;

  for (const e of estructurasEnLlamadas(tree.rootNode, tipos, FUNCS)) {
    const t = e.nombreDelTipo;
    const f = e.funcion;
    const message =
      e.forma === "direccion" || e.forma === "elemento"
        ? `&${e.expresion} es un ${t} y ${verbo(f, false)} entero con ${f}(), ` + finDeMensaje(t)
        : e.forma === "array"
          ? `${e.expresion} apunta a estructuras ${t} que ${verbo(f, true)} enteras con ${f}(), ` +
            finDeMensaje(t)
          : // Un puntero puede apuntar a una sola estructura o al principio de varias.
            `${e.expresion} apunta a una o varias estructuras ${t} que ${verbo(f, true)} enteras con ` +
            `${f}(), ` + finDeMensaje(t);
    findings.push({ startIndex: e.argumento.startIndex, endIndex: e.argumento.endIndex, message });
  }

  return findings;
}
