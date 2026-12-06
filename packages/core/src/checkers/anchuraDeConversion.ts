import Parser from "web-tree-sitter";
import { tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { parametroDeFuncion, tipoEscalar, TipoResuelto, tipoQueDevuelve } from "./tipoDeExpresion";

// Regla: la conversión de orden de bytes no encaja con la anchura del dato.
// Ocho formas, todas silenciosas para el compilador. Las cuatro primeras
// destruyen datos, la quinta deja los bytes convertidos en una posición que
// depende de la máquina, y las tres últimas son fallos de concepto que hoy
// funcionan.
//
//   (A) red = htons(red);            // red es uint32_t: htons convierte 2 de
//                                    // sus 4 bytes y los otros dos SE PIERDEN.
//   (B) cabecera = htons(cabecera);  // cabecera es uint8_t: htons devuelve 2
//                                    // bytes y al guardarlos SE TRUNCA. Caso
//                                    // real (Eval3): htons(5)=1280 → cabecera
//                                    // vale 0 y la línea siguiente lee ese 0
//                                    // como longitud del payload.
//   (D1) sin_port = std::byteswap(puerto);  // puerto es int: la PLANTILLA
//                                    // deduce int, intercambia 4 bytes y al
//                                    // guardarlo en un campo de 2 queda 0.
//   (B') c = std::byteswap(v32);     // c es uint16_t: byteswap devuelve los 4
//                                    // bytes de v32 y al guardarlo SE TRUNCA.
//   (E) uint32_t x = htons(v);       // x es de 4 bytes: htons devuelve 2 ya en
//                                    // el orden de la red, y su posición
//                                    // dentro de x depende de la máquina.
//   (C) tipo = std::byteswap(tipo);  // tipo es de 1 byte: NO HACE NADA.
//   (D2) sin_port = htons(puerto);   // puerto es int: FUNCIONA, pero por el
//                                    // prototipo, no por diseño.
//   (D3) int l = htons(nt);          // el resultado en un int: funciona en
//                                    // little-endian por casualidad. Solo con
//                                    // htons/htonl: tras ntohs/ntohl el valor
//                                    // ya está en el orden de la máquina, y
//                                    // guardarlo en un int es correcto.
//
// ---------------------------------------------------------------------------
// EL CRITERIO, Y LAS TRES VECES QUE LAS PRUEBAS LO CORRIGIERON
// ---------------------------------------------------------------------------
//
// 1er intento: "el tipo del ARGUMENTO no cuadra". Falso positivo inmediato:
//    `uint16_t n = htons(argc)` es correcto y `argc` es int.
// 2º intento: "la anchura del DESTINO no cuadra". Mejor —explicaba por qué
//    `sin_port = htons(puerto)` calla sin excepciones— pero `int l = htons(nt)`
//    con `nt` de 2 bytes no pierde nada, solo ensancha: ese aviso sería falso.
// 3er intento: mirar LAS DOS PUNTAS y avisar solo con pérdida demostrable.
//    Correcto para (A) y (B), pero dejaba fuera el caso más grave de todos.
//
// Lo que faltaba lo señaló el profesor: los tipos SIN anchura declarada. Y ahí
// hay dos cosas distintas que conviene no confundir, comprobadas compilando
// con -Wall -Wextra, que no dice una palabra:
//
//     int puerto = 4950;
//     a.sin_port = std::byteswap(puerto);   →  sin_port = 0      DESTRUCTIVO
//     b.sin_port = htons(puerto);           →  sin_port = 22035  correcto
//
// Es la MISMA asimetría que motivó `byteswap-sobre-valor-sin-tipo`: `htons`
// tiene prototipo `uint16_t htons(uint16_t)` y estrecha el argumento solo;
// `std::byteswap` es una plantilla y deduce. Aquella regla persigue el caso en
// que el tipo NO SE VE (literal desnudo o macro); este es el caso en que el
// tipo se ve perfectamente y es el equivocado, así que no lo cubría.
//
// (D2) y (D3) no rompen nada, y entran igual por decisión del profesor: un
// `htons` sobre un `int` no distingue entre "quería dos bytes" y "quería
// cuatro y me equivoqué de función", así que oculta el desastre conceptual
// aunque suene la flauta. Su mensaje NO puede hablar de pérdida de datos,
// porque no la hay: dice que `int` no tiene un tamaño conocido de antemano y
// que los campos de un protocolo se declaran con enteros de longitud fija.
//
// (E) es (D3) con un destino de anchura fija, pero más ancho que la
// conversión. En little-endian, `uint32_t x = htons(80)` deja en memoria
// 00 50 00 00: si se envían los 4 bytes, el otro extremo lee 5242880, y si se
// envían 2, llega 80 solo porque los dos bytes buenos han caído al principio.
// Como (D3), solo con htons/htonl: tras ntohs/ntohl el valor ya está en el
// orden de la máquina y ensancharlo es correcto.
//
// SOLO SON DE ANCHURA CONOCIDA los `uintN_t`/`intN_t` y `char` (que mide 1 por
// definición). `int`, `short`, `long` y sus variantes sin signo no lo son —
// el estándar solo fija mínimos—, y son justo las que disparan (D1/D2/D3).
//
// El argumento y el destino pueden ser una variable, un campo (`s.campo`,
// `p->campo`), un elemento (`v[i]`, `s.lista[i]`) o a lo que apunta un
// puntero (`*p`), y su tipo se resuelve con checkers/tipoDeExpresion.ts contra
// las estructuras definidas en el fichero. El resultado puede guardarse con
// `=` o con un operador compuesto (`|=`, `+=`…, pero no `<<=` ni `>>=`, cuyo
// operando derecho es un número de posiciones). El destino también puede ser
// el tipo que devuelve la función, en `return conv(...)`, o el del parámetro,
// en `f(conv(...))`, si `f` está definida en el fichero y una sola vez: con
// sobrecargas no se sabe a cuál se llama. Un return dentro de una lambda no
// cuenta, porque el tipo que devuelve la lambda no está escrito. Un campo de
// un struct del sistema (`sin_port`) no se puede resolver: como destino no
// cuenta y se calla. Ante la duda, silencio.
//
// El destino se mira aunque el argumento no se pueda resolver
// (`int n = htons(strlen(s))`): lo que se avisa entonces depende solo del
// destino.
//
// Con std::byteswap el destino solo se mira para (B'). Que el destino sea MÁS
// ANCHO que el argumento, o un int, solo rompe el dato si la conversión iba de
// la máquina a la red y ese destino se envía después; de la red a la máquina
// es correcto (`uint32_t total = std::byteswap(longitud_recibida)`). Y
// std::byteswap, a diferencia de htons/ntohs, no dice en qué sentido va, así
// que la conversión sola no da evidencia para avisar.
//
// CONTROL: las soluciones oficiales del profesor siguen a CERO. No es
// casualidad — declaran siempre la anchura (`uint16_t puerto = std::stoi(...)`,
// `const uint16_t PUERTO = 4321`, `uint32_t info`, `uint8_t tipo`), que es
// exactamente la doctrina que esta regla defiende.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

/** Tipos cuya anchura está fijada por el propio nombre. `char` entra porque
 * `sizeof(char)` es 1 por definición. */
const ANCHURA_CONOCIDA: Record<string, number> = {
  uint8_t: 1,
  int8_t: 1,
  char: 1,
  signedchar: 1,
  unsignedchar: 1,
  uint16_t: 2,
  int16_t: 2,
  uint32_t: 4,
  int32_t: 4,
  uint64_t: 8,
  int64_t: 8,
};

/** Tipos enteros cuya anchura el estándar no fija (solo pone mínimos). */
const ANCHURA_NO_DECLARADA = new Set([
  "int",
  "signed",
  "signedint",
  "unsigned",
  "unsignedint",
  "short",
  "shortint",
  "unsignedshort",
  "long",
  "longint",
  "unsignedlong",
  "longlong",
  "size_t",
  "ssize_t",
]);

const ANCHURA_DE_LA_CONVERSION: Record<string, number> = {
  htons: 2,
  ntohs: 2,
  htonl: 4,
  ntohl: 4,
};

const CONSEJO = "Para los campos de un mensaje usa enteros de longitud fija (uint16_t, uint32_t...).";

function pelado(node: Parser.SyntaxNode | null): string {
  return node ? node.text.replace(/\s+/g, "").replace(/^.*::/, "") : "";
}

const DESTINOS = ["identifier", "field_expression", "subscript_expression", "pointer_expression"];

/** Operadores de asignación cuyo operando derecho acaba guardado en el
 * izquierdo. En `x <<= n` y `x >>= n` el operando derecho es un número de
 * posiciones, no un valor que se guarde. */
const ASIGNACIONES = new Set(["=", "|=", "&=", "^=", "+=", "-=", "*=", "/=", "%="]);

/** Adónde va a parar el resultado de la conversión y con qué tipo. */
type Destino =
  | { clase: "variable"; texto: string; tipo: string | null }
  | { clase: "retorno"; funcion: string; tipo: string | null }
  | { clase: "parametro"; funcion: string; parametro: string; tipo: string | null };

const escalar = (t: TipoResuelto | null) => (t && t.dimensiones === 0 && t.punteros === 0 ? t.base : null);

/** El destino de una llamada de conversión: `x = conv(...)` (también con
 * `s.campo`, `v[i]`, `*p` o un operador compuesto como `|=`), `T x = conv(...)`,
 * `return conv(...)` o `f(conv(...))` cuando `f` es una función propia
 * definida una sola vez en el fichero. */
function destinoDe(
  llamada: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>,
  funciones: Map<string, Parser.SyntaxNode[]>
): Destino | null {
  let n: Parser.SyntaxNode = llamada;
  while (n.parent?.type === "parenthesized_expression" || n.parent?.type === "cast_expression") {
    n = n.parent;
  }
  const p = n.parent;
  if (!p) return null;
  if (p.type === "assignment_expression" && ASIGNACIONES.has(p.childForFieldName("operator")?.text ?? "")) {
    const izq = p.childForFieldName("left");
    if (!izq || izq.id === n.id || !DESTINOS.includes(izq.type)) return null;
    return { clase: "variable", texto: izq.text, tipo: tipoEscalar(izq, tipos) };
  }
  if (p.type === "init_declarator") {
    const d = p.childForFieldName("declarator");
    return d?.type === "identifier" ? { clase: "variable", texto: d.text, tipo: tipoEscalar(d, tipos) } : null;
  }
  if (p.type === "return_statement") {
    // La función que contiene el return; dentro de una lambda no se sabe.
    let f: Parser.SyntaxNode | null = p.parent;
    while (f && f.type !== "function_definition" && f.type !== "lambda_expression") f = f.parent;
    if (f?.type !== "function_definition") return null;
    const nombre = f.childForFieldName("declarator")?.childForFieldName("declarator")?.text;
    return nombre ? { clase: "retorno", funcion: nombre, tipo: escalar(tipoQueDevuelve(f)) } : null;
  }
  if (p.type === "argument_list" && p.parent?.type === "call_expression") {
    const nombre = p.parent.childForFieldName("function");
    const defs = nombre?.type === "identifier" ? funciones.get(nombre.text) : undefined;
    if (!defs || defs.length !== 1) return null;
    const indice = p.namedChildren.findIndex((a) => a.id === n.id);
    const param = indice >= 0 ? parametroDeFuncion(defs[0], indice) : null;
    return param
      ? { clase: "parametro", funcion: nombre!.text, parametro: param.nombre, tipo: escalar(param.tipo) }
      : null;
  }
  return null;
}

/** Primera parte del aviso de truncación: la conversión devuelve `ancho`
 * bytes y el destino tiene menos. */
function truncacion(conversion: string, ancho: number, d: Destino, tipoDest: string, anchoDest: number): string {
  return (
    `${conversion} devuelve ${ancho} bytes y ` +
    (d.clase === "variable"
      ? `${d.texto} solo tiene ${anchoDest}, así que el valor se trunca al guardarlo. `
      : d.clase === "retorno"
        ? `${d.funcion}() devuelve un ${tipoDest}, que solo tiene ${anchoDest}, así que ` +
          `el valor se trunca al devolverlo. `
        : `el parámetro ${d.parametro} de ${d.funcion}() solo tiene ${anchoDest}, así ` +
          `que el valor se trunca al pasarlo. `)
  );
}

/** Definiciones de funciones propias por nombre. Con varias del mismo nombre
 * (sobrecargas) no se sabe cuál se llama. */
function funcionesPropias(root: Parser.SyntaxNode): Map<string, Parser.SyntaxNode[]> {
  const defs = new Map<string, Parser.SyntaxNode[]>();
  (function walk(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") {
      const d = n.childForFieldName("declarator");
      const nombre = d?.type === "function_declarator" ? d.childForFieldName("declarator") : null;
      if (nombre?.type === "identifier") defs.set(nombre.text, [...(defs.get(nombre.text) ?? []), n]);
    }
    for (const h of n.namedChildren) walk(h);
  })(root);
  return defs;
}

export function findAnchuraDeConversionIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const avisar = (n: Parser.SyntaxNode, message: string) =>
    findings.push({ startIndex: n.startIndex, endIndex: n.endIndex, message });
  const tipos: Map<string, TipoDeEstructura> = tiposDeEstructura(tree.rootNode);
  const funciones = funcionesPropias(tree.rootNode);

  (function recorre(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const fn = pelado(n.childForFieldName("function"));
      const arg = n.childForFieldName("arguments")?.namedChildren[0];
      const tipoArg = arg ? tipoEscalar(arg, tipos) : null;
      const anchoArg = tipoArg ? ANCHURA_CONOCIDA[tipoArg] : undefined;

      if (fn === "byteswap" && arg && tipoArg) {
        if (anchoArg === 1) {
          // (C) No-op: un byte no tiene orden.
          avisar(
            n,
            `${arg.text} ocupa un solo byte, así que no tiene orden de bytes que cambiar: ` +
              `esta conversión no hace nada. El orden de bytes solo importa en los campos de ` +
              `2 bytes o más.`
          );
        } else if (ANCHURA_NO_DECLARADA.has(tipoArg)) {
          // (D1) La plantilla deduce el tipo: intercambia los 4 bytes de un int.
          avisar(
            n,
            `std::byteswap deduce el tipo de su argumento y, como ${arg.text} es ` +
            `${tipoArg}, se van a intercambiar los bytes que tiene ese tipo. Si luego ` +
            `intentas guardar menos bytes, se truncan los que hay y te quedas con bytes ` +
            `erróneos. ${CONSEJO}`
          );
        } else if (anchoArg !== undefined) {
          // (B) con std::byteswap: devuelve tantos bytes como tiene su
          // argumento, y el destino tiene menos.
          const destino = destinoDe(n, tipos, funciones);
          const tipoDest = destino?.tipo ?? null;
          const anchoDest = tipoDest ? ANCHURA_CONOCIDA[tipoDest] : undefined;
          if (anchoDest !== undefined && anchoDest < anchoArg) {
            avisar(
              n,
              truncacion("std::byteswap()", anchoArg, destino!, tipoDest!, anchoDest) +
                (anchoDest === 1
                  ? "Un campo de un byte no necesita conversión de orden de bytes."
                  : `Para un campo de ${anchoDest} bytes, lo que se le pasa a std::byteswap ` +
                    `tiene que ser de ${anchoDest} bytes.`)
            );
          }
        }
        for (const h of n.namedChildren) recorre(h);
        return;
      }

      const anchoConv = ANCHURA_DE_LA_CONVERSION[fn];
      if (anchoConv && arg) {
        const destino = destinoDe(n, tipos, funciones);
        const tipoDest = destino?.tipo ?? null;
        const anchoDest = tipoDest ? ANCHURA_CONOCIDA[tipoDest] : undefined;

        if (anchoArg !== undefined && anchoArg > anchoConv) {
          // (A) El argumento se trunca ANTES de convertir.
          avisar(
            n,
            `${arg.text} ocupa ${anchoArg} bytes, pero ${fn}() solo convierte ${anchoConv}: ` +
              `los otros ${anchoArg - anchoConv} se pierden por el camino. Para un campo de ` +
              `${anchoArg} bytes la conversión que toca es la de ${anchoArg} bytes ` +
              `(${anchoConv === 2 ? "htonl/ntohl" : "htons/ntohs"}).`
          );
        } else if (anchoDest !== undefined && anchoDest < anchoConv) {
          // (B) El resultado no cabe en el destino.
          avisar(
            n,
            truncacion(`${fn}()`, anchoConv, destino!, tipoDest!, anchoDest) +
              (anchoDest === 1
                ? "Un campo de un byte no necesita conversión de orden de bytes."
                : `Para un campo de ${anchoDest} bytes usa la conversión de ${anchoDest} bytes.`)
          );
        } else if (fn.startsWith("hton") && anchoDest !== undefined && anchoDest > anchoConv) {
          // (E) El resultado, ya en el orden de la red, va a un destino de
          // anchura fija más ancho que la conversión.
          const d = destino!;
          const tipoCampo = anchoConv === 2 ? "uint16_t" : "uint32_t";
          avisar(
            n,
            `${fn}() devuelve ${anchoConv} bytes ya en el orden de la red, pero ` +
              (d.clase === "variable"
                ? `${d.texto} tiene ${anchoDest}, así que la posición de esos ${anchoConv} bytes ` +
                  `dentro de ${d.texto}`
                : d.clase === "retorno"
                  ? `${d.funcion}() devuelve un ${tipoDest}, que tiene ${anchoDest}, así que la ` +
                    `posición de esos ${anchoConv} bytes dentro del valor devuelto`
                  : `el parámetro ${d.parametro} de ${d.funcion}() tiene ${anchoDest}, así que la ` +
                    `posición de esos ${anchoConv} bytes dentro de ${d.parametro}`) +
              ` depende de la máquina, y si se envían sus ${anchoDest} bytes el otro extremo lee ` +
              `otro número. Si el campo es de ${anchoConv} bytes, usa un ${tipoCampo}. ` +
              (anchoDest === 4
                ? `Si es de 4, la conversión que toca es htonl().`
                : `Si es de ${anchoDest}, hace falta una conversión de ${anchoDest} bytes.`)
          );
        } else if (tipoArg && ANCHURA_NO_DECLARADA.has(tipoArg)) {
          // (D2) Funciona por el prototipo, no por diseño.
          avisar(
            n,
            `${arg.text} es de tipo ${tipoArg}, que no tiene un tamaño conocido de antemano, ` +
              `así que no se ve si la conversión que corresponde es ${fn}() u otra de distinto ` +
              `tamaño. ${CONSEJO}`
          );
        } else if (fn.startsWith("hton") && tipoDest && ANCHURA_NO_DECLARADA.has(tipoDest)) {
          // (D3) El resultado convertido al orden de red acaba en un entero sin
          // anchura declarada. Con ntohs/ntohl no: el valor ya está en el orden
          // de la máquina y es un número como otro cualquiera.
          const d = destino!;
          avisar(
            n,
            (d.clase === "variable"
              ? `el resultado de ${fn}() se guarda en ${d.texto}, de tipo ${tipoDest}, que no ` +
                `tiene un tamaño conocido de antemano: `
              : d.clase === "retorno"
                ? `${d.funcion}() devuelve el resultado de ${fn}() como ${tipoDest}, un tipo que ` +
                  `no tiene un tamaño conocido de antemano: `
                : `el resultado de ${fn}() se pasa a ${d.funcion}() en el parámetro ` +
                  `${d.parametro}, de tipo ${tipoDest}, que no tiene un tamaño conocido de ` +
                  `antemano: `) +
              `cuántos de sus bytes son el campo y en qué posición quedan depende de la ` +
              `máquina. ${CONSEJO}`
          );
        }
      }
    }
    for (const hijo of n.namedChildren) recorre(hijo);
  })(tree.rootNode);

  return findings;
}
