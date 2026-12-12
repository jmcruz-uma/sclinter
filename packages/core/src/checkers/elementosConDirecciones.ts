import Parser from "web-tree-sitter";
import { desenvuelveConversion } from "./punterosAlBufer";
import { declaracionVigente } from "./scopeResolution";
import type { TipoDeEstructura } from "./estructurasEnLlamadas";
import { elementoDeContenedor, tipoDeExpresion, TipoResuelto } from "./tipoDeExpresion";

// Helper COMPARTIDO (no es una regla) por struct-con-contenedor-direccion y
// size-contenedor-no-byte-sin-aritmetica: reconocer un argumento que apunta a
// varios elementos que guardan direcciones de memoria, es decir, std::string,
// std::vector o punteros. Copiar, enviar o recibir sus bytes mueve esas
// direcciones, no los datos a los que apuntan.
//
// FORMAS. El `.data()` de un std::array o un std::vector de esos elementos,
// la dirección de uno de ellos (`&v[i]`), un array de C de ellos pasado sin &
// (`nombres`, `char *cadena[10]`) o un puntero a ellos (`ps`, `char **pp`),
// también con un
// desplazamiento o dentro de un cast. El tipo se resuelve con
// checkers/tipoDeExpresion.ts, así que el contenedor puede ser una variable
// local, un parámetro, una global, un campo o un elemento; si no se puede
// saber, no se avisa. Las estructuras con campos de esos tipos no entran
// aquí: las trata checkers/estructurasEnLlamadas.ts.

/** Por qué un tipo guarda direcciones: porque es un std::string o un
 * std::vector, o porque es un puntero. null si no guarda ninguna. */
export function guardaDirecciones(tipo: string): "contenedor" | "puntero" | null {
  const t = tipo.replace(/\s+/g, "").replace(/^const/, "").replace(/^std::/, "");
  if (t.endsWith("*")) return "puntero";
  if (t === "string" || /^vector<.+>$/.test(t)) return "contenedor";
  return null;
}

export interface ElementosConDirecciones {
  /** La expresión que apunta a los elementos, para nombrarla en el aviso. */
  expresion: Parser.SyntaxNode;
  /** El tipo de los elementos, como se escribiría en C++ (`std::string`). */
  elemento: string;
  motivo: "contenedor" | "puntero";
  /** Si seguro que son varios (`.data()`, array de C) o pueden ser uno solo
   * (`&v[i]`, un puntero). */
  varios: boolean;
  /** Si es un array de C de punteros, cómo está declarado (`char *cadena[10]`)
   * y el tipo base (`char`): puede ser un búfer mal declarado. */
  arrayDePunteros?: { declaracion: string; base: string };
}

/** Nombre legible de un tipo con `punteros` asteriscos encima. */
function nombreDeTipo(base: string, punteros: number): string {
  let b = /^(string|vector<)/.test(base) ? "std::" + base : base;
  // `char*` como elemento de una plantilla se escribe `char *`.
  const m = /^(.*?)(\*+)$/.exec(b);
  if (m) {
    b = m[1];
    punteros += m[2].length;
  }
  return punteros > 0 ? `${b} ${"*".repeat(punteros)}` : b;
}

/** Si `arg` apunta a elementos que guardan direcciones, cuáles; si no, null. */
export function elementosConDirecciones(
  arg: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>
): ElementosConDirecciones | null {
  const e = desenvuelveConversion(arg);
  if (e.type === "binary_expression" && ["+", "-"].includes(e.childForFieldName("operator")?.text ?? "")) {
    const izq = e.childForFieldName("left");
    const der = e.childForFieldName("right");
    return (izq && elementosConDirecciones(izq, tipos)) ?? (der && elementosConDirecciones(der, tipos)) ?? null;
  }

  // El tipo de cada elemento al que apunta `arg`.
  let elemento: TipoResuelto | null = null;
  let varios = false;
  let arrayDePunteros: ElementosConDirecciones["arrayDePunteros"];
  if (e.type === "call_expression") {
    // `v.data()` de un std::array o un std::vector.
    const f = e.childForFieldName("function");
    const obj = f?.type === "field_expression" ? f.childForFieldName("argument") : null;
    if (f?.childForFieldName("field")?.text === "data" && obj && f.child(1)?.text === ".") {
      const t = tipoDeExpresion(obj, tipos);
      const base = t && t.dimensiones === 0 && t.punteros === 0 ? elementoDeContenedor(t.base) : null;
      if (base) elemento = { base, dimensiones: 0, punteros: 0 };
      varios = true;
    }
  } else if (e.type === "pointer_expression" && e.child(0)?.text === "&") {
    // `&v[i]`: el elemento es lo que hay en v[i].
    const s = desenvuelveConversion(e.childForFieldName("argument")!);
    if (s.type === "subscript_expression") elemento = tipoDeExpresion(s, tipos);
  } else if (e.type === "identifier" || e.type === "field_expression") {
    // Un array de C sin & o un puntero: el elemento tiene un nivel menos. Un
    // array de C de punteros (`char *cadena[10]`) se marca aparte, porque
    // puede ser un búfer de caracteres mal declarado.
    const t = tipoDeExpresion(e, tipos);
    if (t?.dimensiones === 1) {
      elemento = { base: t.base, dimensiones: 0, punteros: t.punteros };
      varios = true;
      // Un array declarado como parámetro (`char *argv[]`) es un puntero: ahí
      // no cabe un búfer mal declarado.
      const parametro =
        e.type === "identifier" && declaracionVigente(e, e.text)?.type === "parameter_declaration";
      if (parametro) varios = false;
      if (t.punteros > 0 && !parametro) {
        const nombre = e.type === "field_expression" ? e.childForFieldName("field")?.text : e.text;
        const tam = t.tamanos?.[0] ?? "";
        arrayDePunteros = { declaracion: `${t.base} ${"*".repeat(t.punteros)}${nombre}[${tam}]`, base: t.base };
      }
    } else if (t && t.dimensiones === 0 && t.punteros > 0) {
      elemento = { base: t.base, dimensiones: 0, punteros: t.punteros - 1 };
    }
  }
  if (!elemento || elemento.dimensiones > 0) return null;

  const motivo = elemento.punteros > 0 ? "puntero" : guardaDirecciones(elemento.base);
  if (!motivo) return null;
  return { expresion: e, elemento: nombreDeTipo(elemento.base.replace(/^std::/, ""), elemento.punteros), motivo, varios, arrayDePunteros };
}
