import Parser from "web-tree-sitter";
import { declaracionVigente } from "./scopeResolution";
import { LECTURAS, papelesDeLlamada, Sentido } from "./funcionesDeES";
import { elementoDeContenedor } from "./tipoDeExpresion";

// Helper COMPARTIDO (no es una regla): encontrar las estructuras de tipos
// definidos en el fichero que se pasan enteras a una llamada (memcpy, E/S…),
// para que cada regla decida qué le interesa de ellas. Lo usan
// struct-sin-static-assert (estructuras sin campos que guarden direcciones,
// cuyo tamaño hay que verificar) y struct-con-contenedor-direccion
// (estructuras con campos std::string, std::vector o puntero, que no se
// pueden enviar enteras). Así las dos reglas reconocen siempre las mismas
// formas.
//
// TIPOS. Un mismo tipo puede tener varios nombres: el de la estructura y los
// de sus typedef (`typedef struct pdu {…} PDU;`, `typedef struct pdu PDU;`),
// o solo el del typedef si la estructura es anónima (`typedef struct {…}
// PDU;`). Todos ellos forman un único tipo. Solo se conocen las estructuras
// definidas en el propio fichero: de una declarada en una cabecera no se ven
// los campos.
//
// FORMAS. La estructura llega a la llamada como `&x` (también dentro de un
// cast, `(char *)&x` o `reinterpret_cast<char*>(&x)`), como `&v[i]`, como un
// puntero a ella pasado tal cual (`p`), o como un array de estructuras: un
// array de C pasado sin & (`v`) o el `.data()` de un std::array o un
// std::vector. El nombre se resuelve contra la declaración vigente en ese
// punto (checkers/scopeResolution.ts), así que una variable local sombrea a
// otra de un bloque exterior o a una global.

/** Por qué una estructura no se puede enviar entera: porque tiene un
 * contenedor (que guarda un puntero a memoria dinámica) o un puntero crudo.
 * null si no tiene ninguno de los dos. */
export type MotivoDeRiesgo = "contenedor" | "puntero" | null;

/** Un tipo de estructura con todos sus nombres. */
export interface TipoDeEstructura {
  nombres: Set<string>;
  motivo: MotivoDeRiesgo;
  /** La lista de campos (`field_declaration_list`). */
  cuerpo: Parser.SyntaxNode;
}

/** Contenedor manda sobre puntero cuando hay de los dos, porque su mensaje
 * es el más específico. Un campo ARRAY (`char buf[10]`) sí se puede enviar y
 * no cuenta: se distingue por el declarador (`pointer_declarator` frente a
 * `array_declarator`). En `char *a, *b;` basta con que uno sea puntero. */
function motivoDeLosCampos(body: Parser.SyntaxNode): MotivoDeRiesgo {
  let motivo: MotivoDeRiesgo = null;
  for (const field of body.namedChildren) {
    if (field.type !== "field_declaration") continue;
    const typeText = field.childForFieldName("type")?.text.replace(/\s+/g, "") ?? "";
    if (typeText === "std::string" || typeText === "string" || /^(std::)?vector<.+>$/.test(typeText)) {
      return "contenedor";
    }
    if (field.namedChildren.some((c) => c.type === "pointer_declarator")) motivo = "puntero";
  }
  return motivo;
}

/** Nombres que introduce un typedef (`typedef … PDU, *PPDU;` → solo PDU). */
function nombresDeTypedef(def: Parser.SyntaxNode): string[] {
  const out: string[] = [];
  for (let i = 0; i < def.childCount; i++) {
    const c = def.child(i)!;
    if (def.fieldNameForChild(i) === "declarator" && c.type === "type_identifier") out.push(c.text);
  }
  return out;
}

const esEstructura = (n: Parser.SyntaxNode | null | undefined) =>
  n?.type === "struct_specifier" || n?.type === "class_specifier";

/** Tipos de estructura del fichero, indexados por cada uno de sus nombres. */
export function tiposDeEstructura(root: Parser.SyntaxNode): Map<string, TipoDeEstructura> {
  const porNombre = new Map<string, TipoDeEstructura>();

  // Primero las definiciones con cuerpo, con nombre propio o dentro de un typedef.
  function walk(n: Parser.SyntaxNode) {
    if (esEstructura(n)) {
      const body = n.childForFieldName("body");
      if (body) {
        const info: TipoDeEstructura = { nombres: new Set(), motivo: motivoDeLosCampos(body), cuerpo: body };
        const name = n.childForFieldName("name")?.text;
        if (name) info.nombres.add(name);
        if (n.parent?.type === "type_definition" && n.parent.childForFieldName("type")?.id === n.id) {
          for (const alias of nombresDeTypedef(n.parent)) info.nombres.add(alias);
        }
        for (const nombre of info.nombres) porNombre.set(nombre, info);
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);

  // Después los typedef sin cuerpo de una estructura ya conocida.
  for (const def of root.descendantsOfType("type_definition")) {
    const t = def.childForFieldName("type");
    if (!esEstructura(t) || t!.childForFieldName("body")) continue;
    const info = porNombre.get(t!.childForFieldName("name")?.text ?? "");
    if (!info) continue;
    for (const alias of nombresDeTypedef(def)) {
      info.nombres.add(alias);
      porNombre.set(alias, info);
    }
  }
  return porNombre;
}

/** Cómo declara una declaración el nombre `name`: el nombre del tipo y si es
 * un valor, un array de C o un puntero. null si lo declara de otra forma
 * (puntero a puntero, array de punteros, varias dimensiones, estructura
 * anónima sin typedef) o no lo declara. */
function formaDeclarada(
  decl: Parser.SyntaxNode,
  name: string
): { tipo: string; forma: "valor" | "array" | "puntero" } | null {
  const typeNode = decl.childForFieldName("type");
  if (!typeNode) return null;
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) !== "declarator") continue;
    let cur: Parser.SyntaxNode | null = decl.child(i);
    let punteros = 0;
    let dimensiones = 0;
    while (cur && cur.type !== "identifier") {
      if (cur.type === "pointer_declarator") punteros++;
      if (cur.type === "array_declarator") dimensiones++;
      cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
    }
    if (cur?.text !== name) continue;
    if (punteros + dimensiones > 1) return null;
    // `struct T {...} var;` y `struct T var;`: el nodo `type` es un
    // struct_specifier y el nombre del tipo está en su hijo `name`. En
    // `T var;` el `type` ya es el nombre.
    const tipo = esEstructura(typeNode)
      ? typeNode.childForFieldName("name")?.text ?? null
      : typeNode.text.replace(/\b(?:struct|class)\s+/g, "").replace(/\s+/g, "");
    if (!tipo) return null;
    return { tipo, forma: dimensiones === 1 ? "array" : punteros === 1 ? "puntero" : "valor" };
  }
  return null;
}


const CASTS_DE_CXX = ["reinterpret_cast", "static_cast", "const_cast"];

/** Lo que queda dentro de un cast: `(char *)&pdu`, `reinterpret_cast<char*>(&pdu)`. */
export function quitarCasts(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let cur = n;
  for (;;) {
    if (cur.type === "cast_expression") {
      const v = cur.childForFieldName("value");
      if (!v) return cur;
      cur = v;
    } else if (cur.type === "parenthesized_expression" && cur.namedChildCount === 1) {
      cur = cur.namedChildren[0];
    } else if (cur.type === "call_expression") {
      const f = cur.childForFieldName("function");
      const nombre = f?.type === "template_function" ? f.childForFieldName("name")?.text : undefined;
      const dentro = cur.childForFieldName("arguments")?.namedChildren[0];
      if (!nombre || !CASTS_DE_CXX.includes(nombre) || !dentro) return cur;
      cur = dentro;
    } else {
      return cur;
    }
  }
}

/** Cómo llega la estructura a la llamada:
 * - "direccion": `&x` (expresion = "x").
 * - "elemento":  `&v[i]` (expresion = "v[i]").
 * - "array":     `v` o `v.data()`, varias estructuras (expresion = el texto).
 * - "puntero":   `p`, una o varias estructuras (expresion = "p"). */
export type FormaDePaso = "direccion" | "elemento" | "array" | "puntero";

export interface EstructuraEnLlamada {
  /** El argumento tal como está escrito, que es donde se pone el aviso. */
  argumento: Parser.SyntaxNode;
  expresion: string;
  forma: FormaDePaso;
  /** El nombre del tipo tal como se usa en la declaración. */
  nombreDelTipo: string;
  tipo: TipoDeEstructura;
  /** Nombre de la función llamada, sin espacio de nombres. */
  funcion: string;
  /** Cómo se cita la llamada en un aviso: `write()`, `salida.write()`. */
  nombre: string;
  /** Si la llamada lee, escribe o copia los bytes. */
  sentido: Sentido;
}

/** Todas las estructuras de los tipos de `tipos` que se pasan enteras a una
 * llamada a alguna de las funciones de `funciones`, o, con `conMetodos`, a los
 * métodos binarios de un flujo de C++ (read, readsome y write; ver
 * papelesDeLlamada() en funcionesDeES.ts). */
export function estructurasEnLlamadas(
  root: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>,
  funciones: readonly string[],
  conMetodos = false
): EstructuraEnLlamada[] {
  const out: EstructuraEnLlamada[] = [];
  if (tipos.size === 0) return out;

  const declarada = (uso: Parser.SyntaxNode, name: string) => {
    const decl = declaracionVigente(uso, name);
    return decl ? formaDeclarada(decl, name) : null;
  };
  /** Tipo de los elementos de `nombre`, si es un array de C, un std::array o
   * un std::vector de estructuras conocidas. */
  const elementoDe = (uso: Parser.SyntaxNode, nombre: string): string | null => {
    const d = declarada(uso, nombre);
    const elemento = d?.forma === "array" ? d.tipo : d?.forma === "valor" ? elementoDeContenedor(d.tipo.replace(/^std::/, "")) : null;
    return elemento && tipos.has(elemento) ? elemento : null;
  };

  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const papeles = papelesDeLlamada(n);
      const metodo = conMetodos && papeles?.esMetodo ? papeles : null;
      const funcion = metodo ? metodo.funcion : func?.text.replace(/^.*::/, "");
      if (funcion && (metodo || funciones.includes(funcion))) {
        const nombre = metodo ? metodo.nombre : `${funcion}()`;
        const sentido: Sentido =
          papeles?.sentido ?? (funcion === "memcpy" ? "copia" : LECTURAS.includes(funcion) ? "lee" : "escribe");
        for (const arg of n.childForFieldName("arguments")?.namedChildren ?? []) {
          const e = quitarCasts(arg);
          let hallada: { expresion: string; forma: FormaDePaso; nombreDelTipo: string } | null = null;

          if (e.type === "pointer_expression" && e.child(0)?.text === "&") {
            const target = e.childForFieldName("argument");
            if (target?.type === "identifier") {
              const d = declarada(arg, target.text);
              if (d?.forma === "valor" && tipos.has(d.tipo)) {
                hallada = { expresion: target.text, forma: "direccion", nombreDelTipo: d.tipo };
              }
            } else if (target?.type === "subscript_expression") {
              const v = target.childForFieldName("argument");
              const elemento = v?.type === "identifier" ? elementoDe(arg, v.text) : null;
              if (elemento) hallada = { expresion: target.text, forma: "elemento", nombreDelTipo: elemento };
            }
          } else if (e.type === "call_expression") {
            const f = e.childForFieldName("function");
            const obj = f?.type === "field_expression" ? f.childForFieldName("argument") : null;
            if (f?.childForFieldName("field")?.text === "data" && obj?.type === "identifier") {
              const elemento = elementoDe(arg, obj.text);
              if (elemento) hallada = { expresion: e.text, forma: "array", nombreDelTipo: elemento };
            }
          } else if (e.type === "identifier") {
            const d = declarada(arg, e.text);
            if (d && (d.forma === "array" || d.forma === "puntero") && tipos.has(d.tipo)) {
              hallada = { expresion: e.text, forma: d.forma, nombreDelTipo: d.tipo };
            }
          }

          if (hallada) {
            out.push({ argumento: arg, ...hallada, tipo: tipos.get(hallada.nombreDelTipo)!, funcion, nombre, sentido });
          }
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return out;
}

/** Qué hace la función con los bytes: memcpy copia, las lecturas reciben y
 * las escrituras envían. */
export function accionDe(funcion: string): "copia" | "recibe" | "envía" {
  return funcion === "memcpy" ? "copia" : LECTURAS.includes(funcion) ? "recibe" : "envía";
}

/** Los static_assert(sizeof(Nombre) == N) de cualquier punto del fichero:
 * para cada nombre comprobado, N si es un número literal, o null si es otra
 * expresión. Si el programa compila, sizeof(Nombre) vale exactamente N. */
export function tamanosAfirmados(root: Parser.SyntaxNode): Map<string, number | null> {
  const names = new Map<string, number | null>();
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
        const enLaIzquierda = sizeofTarget(left!);
        const target = enLaIzquierda ?? sizeofTarget(right!);
        const otro = enLaIzquierda ? right : left;
        const n = otro?.type === "number_literal" ? Number(otro.text) : NaN;
        if (target && (Number.isInteger(n) || !names.has(target))) {
          names.set(target, Number.isInteger(n) ? n : (names.get(target) ?? null));
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return names;
}
