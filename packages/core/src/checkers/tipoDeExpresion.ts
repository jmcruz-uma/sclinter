import Parser from "web-tree-sitter";
import { declaracionVigente } from "./scopeResolution";
import type { TipoDeEstructura } from "./estructurasEnLlamadas";

// Helper COMPARTIDO (no es una regla): el tipo de una expresión formada por
// nombres, campos, subíndices y desreferencias (`x`, `s.campo`, `p->campo`,
// `v[i]`, `*p`, `s.lista[i].campo`…), y los tipos de los parámetros y del
// valor devuelto de una definición de función. Los nombres se resuelven contra la declaración
// vigente (checkers/scopeResolution.ts) y los campos contra las estructuras
// definidas en el fichero (checkers/estructurasEnLlamadas.ts). Un campo de una
// estructura que no está en el fichero, como `sin_port` de sockaddr_in, no se
// puede resolver y devuelve null: ante la duda, silencio.

/** Un tipo: el nombre del tipo base (sin espacios ni `std::`), y cuántos
 * niveles de array y de puntero tiene encima. `char nombre[10]` es
 * {base: "char", dimensiones: 1, punteros: 0}. Un std::array<T, N> o un
 * std::vector<T> se queda en su base, y al indexarlo se pasa a T. */
export interface TipoResuelto {
  base: string;
  dimensiones: number;
  punteros: number;
  /** El tamaño de cada dimensión de array, de la más exterior a la más
   * interior (`char m[2][10]` da [2, 10]); null en la que no se escribe con un
   * número literal. Tiene tantas posiciones como `dimensiones`. */
  tamanos?: (number | null)[];
}

const esEstructura = (n: Parser.SyntaxNode | null | undefined) =>
  n?.type === "struct_specifier" || n?.type === "class_specifier";

/** Nombre del tipo base escrito en `typeNode`: el de la estructura si es
 * `struct X`, o el texto sin espacios ni `std::`. La palabra `struct` o `class`
 * dentro de una plantilla (`array<struct pdu, 4>`) se quita antes que los
 * espacios, que es cuando aún se distingue de un nombre como `structure_t`. */
function baseDe(typeNode: Parser.SyntaxNode): string | null {
  return esEstructura(typeNode)
    ? typeNode.childForFieldName("name")?.text ?? null
    : typeNode.text
        .replace(/\b(?:struct|class)\s+/g, "")
        .replace(/\s+/g, "")
        .replace(/^std::/, "");
}

/** Nombre que introduce un declarador y el tipo que le da sobre `base`. */
function recorreDeclarador(
  declarador: Parser.SyntaxNode,
  base: string
): { nombre: string; tipo: TipoResuelto } | null {
  let cur: Parser.SyntaxNode | null = declarador;
  let punteros = 0;
  let dimensiones = 0;
  // El declarador más exterior es el de la última dimensión.
  const tamanos: (number | null)[] = [];
  while (cur && cur.type !== "identifier" && cur.type !== "field_identifier") {
    if (cur.type === "pointer_declarator") punteros++;
    if (cur.type === "array_declarator") {
      dimensiones++;
      const size = cur.childForFieldName("size");
      const n = size?.type === "number_literal" ? Number(size.text) : NaN;
      tamanos.unshift(Number.isInteger(n) ? n : null);
    }
    cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
  }
  return cur ? { nombre: cur.text, tipo: { base, dimensiones, punteros, tamanos } } : null;
}

/** Tipo con el que una declaración (variable, parámetro o campo) declara el
 * nombre `nombre`, o null si no lo declara. */
function tipoDeclarado(decl: Parser.SyntaxNode, nombre: string): TipoResuelto | null {
  const typeNode = decl.childForFieldName("type");
  const base = typeNode ? baseDe(typeNode) : null;
  if (!base) return null;
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) !== "declarator") continue;
    const r = recorreDeclarador(decl.child(i)!, base);
    if (r?.nombre === nombre) return r.tipo;
  }
  return null;
}

/** El parámetro número `indice` (desde 0) de una definición de función: su
 * nombre y su tipo. Null si no existe, si no tiene nombre o si a partir de él
 * los parámetros son variables (`...`). */
export function parametroDeFuncion(
  definicion: Parser.SyntaxNode,
  indice: number
): { nombre: string; tipo: TipoResuelto } | null {
  const lista = definicion.childForFieldName("declarator")?.childForFieldName("parameters");
  if (!lista) return null;
  let i = 0;
  for (const p of lista.namedChildren) {
    if (p.type === "comment") continue;
    if (p.type !== "parameter_declaration" && p.type !== "optional_parameter_declaration") return null;
    if (i++ !== indice) continue;
    const typeNode = p.childForFieldName("type");
    const base = typeNode ? baseDe(typeNode) : null;
    const declarador = p.childForFieldName("declarator");
    return base && declarador ? recorreDeclarador(declarador, base) : null;
  }
  return null;
}

/** Tipo que devuelve una definición de función, o null si devuelve un puntero
 * o una referencia, o si no se puede saber. */
export function tipoQueDevuelve(definicion: Parser.SyntaxNode): TipoResuelto | null {
  if (definicion.childForFieldName("declarator")?.type !== "function_declarator") return null;
  const typeNode = definicion.childForFieldName("type");
  const base = typeNode ? baseDe(typeNode) : null;
  return base ? { base, dimensiones: 0, punteros: 0 } : null;
}

/** Tipo de los elementos de un `array<T, N>` o un `vector<T>` (ya sin std:: ni
 * espacios, como los deja baseDe). T es el primer argumento de la plantilla y puede ser a su vez una
 * plantilla (`array<vector<uint32_t>,2>`), así que se cuentan los `<` y `>`
 * para encontrar la coma que lo cierra. */
export function elementoDeContenedor(base: string): string | null {
  const m = /^(array|vector)</.exec(base);
  if (!m || !base.endsWith(">")) return null;
  let nivel = 0;
  let fin = -1;
  for (let i = m[0].length; i < base.length - 1; i++) {
    const c = base[i];
    if (c === "<" || c === "(") nivel++;
    else if (c === ">" || c === ")") nivel--;
    else if (c === "," && nivel === 0) {
      fin = i;
      break;
    }
  }
  // Un vector no lleva más argumentos; un array tiene que llevar el tamaño.
  if (m[1] === "array" && fin < 0) return null;
  const e = base.slice(m[0].length, fin < 0 ? base.length - 1 : fin);
  return e ? e.replace(/^std::/, "") : null;
}

/** El tipo de `expr`, o null si no se puede saber. */
export function tipoDeExpresion(
  expr: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>
): TipoResuelto | null {
  switch (expr.type) {
    case "identifier": {
      const decl = declaracionVigente(expr, expr.text);
      return decl ? tipoDeclarado(decl, expr.text) : null;
    }
    case "pointer_expression": {
      // `*p`: un nivel de puntero o de array menos.
      const t =
        expr.childForFieldName("operator")?.text === "*"
          ? tipoDeExpresion(expr.childForFieldName("argument")!, tipos)
          : null;
      if (!t) return null;
      if (t.punteros > 0) return { ...t, punteros: t.punteros - 1 };
      if (t.dimensiones > 0) return { ...t, dimensiones: t.dimensiones - 1, tamanos: t.tamanos?.slice(1) };
      return null;
    }
    case "parenthesized_expression":
      return expr.namedChildCount === 1 ? tipoDeExpresion(expr.namedChildren[0], tipos) : null;
    case "field_expression": {
      const obj = expr.childForFieldName("argument");
      const campo = expr.childForFieldName("field");
      const flecha = expr.child(1)?.text === "->";
      const t = obj ? tipoDeExpresion(obj, tipos) : null;
      // `s.campo` necesita una estructura; `p->campo`, un puntero a ella o
      // un array de ellas.
      if (!t || !campo) return null;
      if (flecha ? t.punteros + t.dimensiones !== 1 : t.punteros + t.dimensiones !== 0) return null;
      const estructura = tipos.get(t.base);
      if (!estructura) return null;
      for (const f of estructura.cuerpo.namedChildren) {
        if (f.type !== "field_declaration") continue;
        const r = tipoDeclarado(f, campo.text);
        if (r) return r;
      }
      return null;
    }
    case "subscript_expression": {
      const v = expr.childForFieldName("argument");
      const t = v ? tipoDeExpresion(v, tipos) : null;
      if (!t) return null;
      if (t.dimensiones > 0) return { ...t, dimensiones: t.dimensiones - 1, tamanos: t.tamanos?.slice(1) };
      if (t.punteros > 0) return { ...t, punteros: t.punteros - 1 };
      const elemento = elementoDeContenedor(t.base);
      return elemento ? { base: elemento, dimensiones: 0, punteros: 0 } : null;
    }
    default:
      return null;
  }
}

/** El nombre del tipo de `expr` si es un valor (ni array ni puntero), o null. */
export function tipoEscalar(expr: Parser.SyntaxNode, tipos: Map<string, TipoDeEstructura>): string | null {
  const t = tipoDeExpresion(expr, tipos);
  return t && t.dimensiones === 0 && t.punteros === 0 ? t.base : null;
}
