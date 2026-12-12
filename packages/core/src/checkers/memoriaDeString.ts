import Parser from "web-tree-sitter";
import { desenvuelveConversion } from "./punterosAlBufer";
import type { TipoDeEstructura } from "./estructurasEnLlamadas";
import { elementoDeContenedor, tipoDeExpresion, TipoResuelto } from "./tipoDeExpresion";

// Helper COMPARTIDO (no es una regla) por io-string-data-prohibido y
// memcpy-string-data-prohibido: reconocer un argumento que apunta a la memoria
// de los caracteres de un std::string, que es donde las dos reglas prohíben
// escribir.
//
// FORMAS. `s.data()` y `&s[i]`, que dan la misma dirección, también con un
// desplazamiento (`s.data() + 4`) o dentro de un cast. `s` puede ser cualquier
// expresión cuyo tipo se sepa: una variable local, un parámetro o una global,
// un campo de una estructura definida en el fichero (`m.texto`, `p->texto`),
// un elemento de un array o de un contenedor de strings (`v[i]`, `v.at(i)`,
// `v.front()`, `v.back()`), o un puntero a string (`ps->data()`). El tipo se
// resuelve con checkers/tipoDeExpresion.ts; si no se puede saber, no se avisa.

const METODOS_DE_ELEMENTO = ["at", "front", "back"];

/** Tipo de `x` como tipoDeExpresion, y además el de `v.at(i)`, `v.front()` y
 * `v.back()`: el de los elementos de `v`. */
function tipoDe(x: Parser.SyntaxNode, tipos: Map<string, TipoDeEstructura>): TipoResuelto | null {
  if (x.type === "call_expression") {
    const f = x.childForFieldName("function");
    const metodo = f?.type === "field_expression" ? f.childForFieldName("field")?.text : undefined;
    const obj = f?.childForFieldName("argument");
    if (!metodo || !METODOS_DE_ELEMENTO.includes(metodo) || !obj || f!.child(1)?.text !== ".") return null;
    const t = tipoDe(obj, tipos);
    const elemento = t && t.dimensiones === 0 && t.punteros === 0 ? elementoDeContenedor(t.base) : null;
    return elemento ? { base: elemento, dimensiones: 0, punteros: 0 } : null;
  }
  return tipoDeExpresion(x, tipos);
}

const esString = (t: TipoResuelto | null, punteros: number) =>
  t !== null && t.base === "string" && t.dimensiones === 0 && t.punteros === punteros;

/** Si `arg` apunta a los caracteres de un std::string, la expresión que lo
 * hace (`s.data()`, `&s[0]`…), para nombrarla en el aviso; si no, null. */
export function memoriaDeString(
  arg: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>
): Parser.SyntaxNode | null {
  const e = desenvuelveConversion(arg);
  if (e.type === "binary_expression" && ["+", "-"].includes(e.childForFieldName("operator")?.text ?? "")) {
    const izq = e.childForFieldName("left");
    const der = e.childForFieldName("right");
    return (izq && memoriaDeString(izq, tipos)) ?? (der && memoriaDeString(der, tipos)) ?? null;
  }
  if (e.type === "call_expression") {
    const f = e.childForFieldName("function");
    const obj = f?.type === "field_expression" ? f.childForFieldName("argument") : null;
    if (f?.childForFieldName("field")?.text !== "data" || !obj) return null;
    const flecha = f.child(1)?.text === "->";
    return esString(tipoDe(obj, tipos), flecha ? 1 : 0) ? e : null;
  }
  if (e.type === "pointer_expression" && e.child(0)?.text === "&") {
    const s = desenvuelveConversion(e.childForFieldName("argument")!);
    const obj = s.type === "subscript_expression" ? s.childForFieldName("argument") : null;
    return obj && esString(tipoDe(obj, tipos), 0) ? e : null;
  }
  return null;
}
