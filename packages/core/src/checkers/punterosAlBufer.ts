import Parser from "web-tree-sitter";
import { contiene } from "./ramasExcluyentes";

// Módulo compartido: a qué apunta un puntero en un punto concreto de una
// función. Lo usan byteswapUsoLocalIncorrecto.ts (de dónde viene el dato que
// se extrae) y memcpyInvertidoAlExtraer.ts (sobre qué búfer se escribe).
//
// Es habitual recorrer un búfer con un puntero:
//
//     read_n(sd, buffer.data(), buffer.size());
//     char *p = buffer.data();
//     memcpy(&longitud, p, 2);  p += 2;
//
// Para saber a qué búfer apunta `p` hay que mirarlo EN ESE PUNTO, porque el
// mismo puntero puede reutilizarse después para otro búfer. Se buscan las
// asignaciones del puntero que pueden llegar al uso recorriendo el árbol hacia
// atrás desde él:
//  - la última asignación que se ejecuta siempre antes (una declaración, o una
//    asignación que es una sentencia por sí misma) corta la búsqueda; las
//    condicionales que haya entre ella y el uso también llegan;
//  - si el uso está dentro de un bucle, llegan además las asignaciones del
//    cuerpo, que pueden venir de la vuelta anterior. No llegan si en el cuerpo,
//    antes del uso, hay una asignación incondicional, ni si el puntero se
//    declara dentro del cuerpo (cada vuelta es una variable nueva): en los dos
//    casos la búsqueda se corta antes de alcanzar la cabecera del bucle;
//  - avanzar el puntero (`p += k`, `p++`, `p = p + k`) no lo cambia de búfer y
//    no cuenta como asignación.
// El puntero puede ser una variable o un campo de una estructura (`s.p`,
// `s->p`); un campo no se declara, así que solo cuentan sus asignaciones.
//
// No se modelan `break`, `continue` ni `return`: una asignación en una rama que
// sale antes se cuenta igualmente. Eso solo añade asignaciones al conjunto.

/** Quita los envoltorios que no cambian el valor: paréntesis y casts. Sin
 * esto, `(size_t)longitud` o `(2 + tam)` no se reconocen y el aviso se pierde
 * — casos reales del conjunto de pruebas. */
export function desenvuelve(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let e = n;
  while (e.type === "parenthesized_expression" || e.type === "cast_expression") {
    const sig = e.childForFieldName("value") ?? e.namedChildren[e.namedChildren.length - 1];
    if (!sig) break;
    e = sig;
  }
  return e;
}

export function anyIdentifierIn(node: Parser.SyntaxNode, names: Set<string>): boolean {
  if (node.type === "identifier" && names.has(node.text)) return true;
  for (const c of node.namedChildren) if (anyIdentifierIn(c, names)) return true;
  return false;
}

/** Identificador raíz de una expresión de buffer, atravesando `&`, `.f`,
 * `[i]` y `.data()`: `&mensaje.num` → "mensaje", `almacen.data()+k` no (eso
 * es una suma), pero `almacen.data()` → "almacen", `&x` → "x". Sirve para
 * saber a qué objeto pertenece un dato leído de la red, incluso cuando se
 * lee directamente sobre un campo de una struct. */
export function bufferBaseName(node: Parser.SyntaxNode): string | null {
  switch (node.type) {
    case "identifier":
      return node.text;
    case "pointer_expression":
    case "field_expression":
    case "subscript_expression": {
      const arg = node.childForFieldName("argument");
      return arg ? bufferBaseName(arg) : null;
    }
    case "call_expression": {
      const func = node.childForFieldName("function");
      if (func?.type === "field_expression" && func.childForFieldName("field")?.text === "data") {
        const obj = func.childForFieldName("argument");
        return obj ? bufferBaseName(obj) : null;
      }
      return null;
    }
    default:
      return null;
  }
}

/** Una asignación al puntero: `valor` es lo asignado (null en una declaración
 * sin inicializador) y `nodo` es la declaración o asignación entera. */
export interface Asignacion {
  valor: Parser.SyntaxNode | null;
  nodo: Parser.SyntaxNode;
}

/** Asignaciones que pueden seguir vigentes al terminar una sentencia, y si la
 * sentencia asigna el puntero por todos sus caminos. */
interface Salida {
  asignaciones: Asignacion[];
  siempre: boolean;
}

const SIN_SALIDA: Salida = { asignaciones: [], siempre: false };
export const BUCLES = ["while_statement", "for_statement", "do_statement", "for_range_loop"];
const CONVERSIONES_DE_PLANTILLA = ["reinterpret_cast", "static_cast", "const_cast"];

export function sinComentarios(n: Parser.SyntaxNode): Parser.SyntaxNode[] {
  return n.namedChildren.filter((c) => c.type !== "comment");
}

/** Quita paréntesis, casts de C y `reinterpret_cast`/`static_cast`/`const_cast`. */
export function desenvuelveConversion(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let e = desenvuelve(n);
  while (e.type === "call_expression") {
    const func = e.childForFieldName("function");
    const nombre = func?.type === "template_function" ? func.childForFieldName("name")?.text : undefined;
    const arg = e.childForFieldName("arguments")?.namedChildren[0];
    if (!nombre || !CONVERSIONES_DE_PLANTILLA.includes(nombre) || !arg) break;
    e = desenvuelve(arg);
  }
  return e;
}

/** Identificador que declara un declarador (`p`, `*p`, `p = ...`, `p[4]`). */
export function nombreDeclarado(d: Parser.SyntaxNode | null): string | null {
  let cur = d;
  while (cur && cur.type !== "identifier") {
    const envoltorios = [
      "init_declarator",
      "pointer_declarator",
      "reference_declarator",
      "array_declarator",
      "parenthesized_declarator",
    ];
    if (!envoltorios.includes(cur.type)) return null;
    cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
  }
  return cur ? cur.text : null;
}

/** Si la declaración declara `name`, su asignación. */
export function declaracionDe(decl: Parser.SyntaxNode, name: string): Asignacion | null {
  for (const d of decl.childrenForFieldName("declarator")) {
    if (nombreDeclarado(d) !== name) continue;
    return { valor: d.type === "init_declarator" ? d.childForFieldName("value") : null, nodo: d };
  }
  return null;
}

/** `name = valor` como asignación que cambia el puntero de sitio. Devuelve null
 * si `n` no lo es, y también para `p = p + k`, que solo avanza dentro del
 * mismo búfer. `name` puede ser también un campo (`s.p`, `s->p`). */
export function asignacionSimpleA(n: Parser.SyntaxNode, name: string): Asignacion | null {
  if (n.type !== "assignment_expression" || n.childForFieldName("operator")?.text !== "=") return null;
  const left = n.childForFieldName("left");
  const right = n.childForFieldName("right");
  if (!left || !right || !esLaRuta(left, name)) return null;
  if (mencionaLaRuta(right, name)) return null;
  return { valor: right, nodo: n };
}

/** Texto de una variable o de un campo sin espacios: `s.p`, `s->p`. */
export function rutaDe(n: Parser.SyntaxNode): string {
  return n.text.replace(/\s+/g, "");
}

/** ¿Es `n` la variable o el campo `ruta`? */
function esLaRuta(n: Parser.SyntaxNode, ruta: string): boolean {
  return (n.type === "identifier" || n.type === "field_expression") && rutaDe(n) === ruta;
}

/** ¿Aparece la variable o el campo `ruta` dentro de `n`? */
function mencionaLaRuta(n: Parser.SyntaxNode, ruta: string): boolean {
  if (esLaRuta(n, ruta)) return true;
  return n.namedChildren.some((c) => mencionaLaRuta(c, ruta));
}

/** Todas las asignaciones a `name` dentro de `n`, sin entrar en lambdas. */
export function asignacionesDentro(n: Parser.SyntaxNode, name: string): Asignacion[] {
  const encontradas: Asignacion[] = [];
  function walk(m: Parser.SyntaxNode) {
    if (m.type === "lambda_expression") return;
    const a = asignacionSimpleA(m, name);
    if (a) encontradas.push(a);
    for (const c of m.namedChildren) walk(c);
  }
  walk(n);
  return encontradas;
}

/** La asignación del inicializador de un `for`, si asigna `name`. */
export function asignacionDeInicializador(init: Parser.SyntaxNode, name: string): Asignacion | null {
  return init.type === "declaration" ? declaracionDe(init, name) : asignacionSimpleA(init, name);
}

/** Qué asignaciones a `name` pueden seguir vigentes al terminar `s`. */
export function salidaDe(s: Parser.SyntaxNode, name: string): Salida {
  switch (s.type) {
    case "comment":
      return SIN_SALIDA;
    case "declaration": {
      const a = declaracionDe(s, name);
      return a ? { asignaciones: [a], siempre: true } : { asignaciones: asignacionesDentro(s, name), siempre: false };
    }
    case "expression_statement": {
      const expr = sinComentarios(s)[0];
      const a = expr ? asignacionSimpleA(expr, name) : null;
      return a ? { asignaciones: [a], siempre: true } : { asignaciones: asignacionesDentro(s, name), siempre: false };
    }
    case "compound_statement": {
      let r: Salida = SIN_SALIDA;
      for (const c of sinComentarios(s)) {
        // Declarar `name` dentro del bloque crea otra variable: lo que venga
        // detrás ya no afecta a la de fuera.
        if (c.type === "declaration" && declaracionDe(c, name)) break;
        const rc = salidaDe(c, name);
        r = rc.siempre
          ? { asignaciones: rc.asignaciones, siempre: true }
          : { asignaciones: [...r.asignaciones, ...rc.asignaciones], siempre: r.siempre };
      }
      return r;
    }
    case "if_statement": {
      const cond = s.childForFieldName("condition");
      const cons = s.childForFieldName("consequence");
      const alt = s.childForFieldName("alternative");
      const cuerpoAlt = alt?.type === "else_clause" ? sinComentarios(alt)[0] : alt;
      const rc = cons ? salidaDe(cons, name) : SIN_SALIDA;
      const ra = cuerpoAlt ? salidaDe(cuerpoAlt, name) : SIN_SALIDA;
      return {
        asignaciones: [...(cond ? asignacionesDentro(cond, name) : []), ...rc.asignaciones, ...ra.asignaciones],
        siempre: !!cuerpoAlt && rc.siempre && ra.siempre,
      };
    }
    case "do_statement": {
      // El cuerpo se ejecuta al menos una vez.
      const body = s.childForFieldName("body");
      const rb = body ? salidaDe(body, name) : SIN_SALIDA;
      const cond = s.childForFieldName("condition");
      return { asignaciones: [...rb.asignaciones, ...(cond ? asignacionesDentro(cond, name) : [])], siempre: rb.siempre };
    }
    case "for_statement": {
      const init = s.childForFieldName("initializer");
      // Un puntero declarado en el inicializador es una variable del bucle.
      if (init?.type === "declaration" && declaracionDe(init, name)) return SIN_SALIDA;
      const ai = init ? asignacionDeInicializador(init, name) : null;
      const delBucle: Asignacion[] = [];
      for (const campo of ["condition", "update"]) {
        const n = s.childForFieldName(campo);
        if (n) delBucle.push(...asignacionesDentro(n, name));
      }
      const body = s.childForFieldName("body");
      if (body) delBucle.push(...salidaDe(body, name).asignaciones);
      return ai ? { asignaciones: [ai, ...delBucle], siempre: true } : { asignaciones: delBucle, siempre: false };
    }
    case "while_statement":
    case "for_range_loop": {
      if (s.type === "for_range_loop" && nombreDeclarado(s.childForFieldName("declarator")) === name) {
        return SIN_SALIDA;
      }
      const cond = s.childForFieldName("condition");
      const body = s.childForFieldName("body");
      return {
        asignaciones: [
          ...(cond ? asignacionesDentro(cond, name) : []),
          ...(body ? salidaDe(body, name).asignaciones : []),
        ],
        siempre: false,
      };
    }
    default:
      return { asignaciones: asignacionesDentro(s, name), siempre: false };
  }
}

/** Asignaciones a `name` que pueden llegar a `uso`. `sinCorte` indica que la
 * búsqueda llegó al principio de la función sin encontrar una asignación
 * incondicional: el puntero puede traer además un valor de fuera (un
 * parámetro, una variable global, o ninguno). */
export function asignacionesQueLlegan(
  name: string,
  uso: Parser.SyntaxNode
): { asignaciones: Asignacion[]; sinCorte: boolean } {
  const asignaciones: Asignacion[] = [];
  let hijo = uso;
  let padre = uso.parent;
  while (padre && padre.type !== "function_definition") {
    if (padre.type === "compound_statement") {
      const hermanos = sinComentarios(padre);
      const i = hermanos.findIndex((h) => h.startIndex === hijo.startIndex && h.endIndex === hijo.endIndex);
      for (let k = i - 1; k >= 0; k--) {
        const r = salidaDe(hermanos[k], name);
        asignaciones.push(...r.asignaciones);
        if (r.siempre) return { asignaciones, sinCorte: false };
      }
    }
    if (BUCLES.includes(padre.type)) {
      const body = padre.childForFieldName("body");
      // Lo que se asigna en el cuerpo, la condición o la actualización puede
      // venir de la vuelta anterior.
      if (body && contiene(body, uso)) {
        asignaciones.push(...salidaDe(body, name).asignaciones);
        for (const campo of ["condition", "update"]) {
          const n = padre.childForFieldName(campo);
          if (n) asignaciones.push(...asignacionesDentro(n, name));
        }
      }
      const init = padre.type === "for_statement" ? padre.childForFieldName("initializer") : null;
      if (init && !contiene(init, uso)) {
        const a = asignacionDeInicializador(init, name);
        if (a) {
          asignaciones.push(a);
          return { asignaciones, sinCorte: false };
        }
      }
    }
    hijo = padre;
    padre = padre.parent;
  }
  return { asignaciones, sinCorte: true };
}
