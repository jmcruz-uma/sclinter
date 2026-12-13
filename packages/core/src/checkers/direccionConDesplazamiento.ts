import Parser from "web-tree-sitter";
import { quitarCasts } from "./estructurasEnLlamadas";
import { declaracionVigente } from "./scopeResolution";
import { elementoDeContenedor, tipoDeExpresion } from "./tipoDeExpresion";

// `&x + k` como búfer de una llamada. El & se aplica antes que la suma, así
// que el desplazamiento no cuenta bytes ni elementos, sino veces el tamaño
// de x entero: con k igual a 1 la dirección ya queda justo detrás del último
// byte de x, sea cual sea su tamaño, y la llamada lee o escribe fuera de él.
// No hace falta conocer el tamaño de x ni el valor de k para saberlo.
//
// No es un error si el cast va antes de la suma: en `(char *)&x + 1` lo que
// se suma es un puntero a char, que avanza bytes.

/** Una dirección `&nombre` con un desplazamiento sumado o restado. */
export interface DireccionDesplazada {
  /** El nodo `&nombre`, que es donde se coloca el aviso. */
  direccion: Parser.SyntaxNode;
  /** El identificador `nombre`. */
  nombre: Parser.SyntaxNode;
  /** La expresión completa, sin los casts que la envuelven y con los espacios
   * normalizados, para citarla en el mensaje (`&PDU + sizeof(uint8_t)`). */
  expresion: string;
}

function quitarParentesis(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let cur = n;
  while (cur.type === "parenthesized_expression" && cur.namedChildCount === 1) cur = cur.namedChildren[0];
  return cur;
}

const operador = (n: Parser.SyntaxNode) => n.childForFieldName("operator")?.text;

/** Si `arg`, quitados los casts y paréntesis que lo envuelven, es una cadena
 * de sumas y restas en la que uno de los sumandos es `&nombre`, devuelve esa
 * dirección. Reconoce `&pdu + 1`, `&pdu + sizeof(a) + sizeof(b)`, `1 + &pdu`,
 * `&pdu - 1` y `(char *)(&pdu + 1)`. Devuelve null si `&nombre` se resta, si
 * lleva un cast propio antes de la suma (`(char *)&pdu + 1`) o si todo lo
 * demás son ceros literales (`&pdu + 0`). */
export function direccionConDesplazamiento(arg: Parser.SyntaxNode): DireccionDesplazada | null {
  const expr = quitarCasts(arg);
  if (expr.type !== "binary_expression") return null;

  // Una cadena de sumas y restas se agrupa por la izquierda:
  // `a + b - c` es `(a + b) - c`.
  const terminos: { nodo: Parser.SyntaxNode; resta: boolean }[] = [];
  let cur: Parser.SyntaxNode = expr;
  while (cur.type === "binary_expression" && (operador(cur) === "+" || operador(cur) === "-")) {
    const izq = cur.childForFieldName("left");
    const der = cur.childForFieldName("right");
    if (!izq || !der) return null;
    terminos.unshift({ nodo: der, resta: operador(cur) === "-" });
    cur = izq;
  }
  if (terminos.length === 0) return null;
  terminos.unshift({ nodo: cur, resta: false });

  let encontrada: DireccionDesplazada | null = null;
  let soloCeros = true;
  for (const t of terminos) {
    const n = quitarParentesis(t.nodo);
    const nombre = n.type === "pointer_expression" && operador(n) === "&" ? n.childForFieldName("argument") : null;
    if (!encontrada && !t.resta && nombre?.type === "identifier") {
      encontrada = { direccion: n, nombre, expresion: expr.text.replace(/\s+/g, " ") };
    } else if (!(n.type === "number_literal" && Number(n.text) === 0)) {
      soloCeros = false;
    }
  }
  return encontrada && !soloCeros ? encontrada : null;
}

const TIPOS_DE_UN_BYTE = new Set([
  "char",
  "signedchar",
  "unsignedchar",
  "uint8_t",
  "int8_t",
  "byte",
  "std::uint8_t",
  "std::int8_t",
  "std::byte",
]);

/** ¿El tipo (sin espacios) ocupa un byte? */
export function esTipoDeUnByte(tipo: string): boolean {
  return TIPOS_DE_UN_BYTE.has(tipo.replace(/\s+/g, ""));
}

/** Cómo está declarado, en ese punto, el nombre de `&nombre`, cuando es un
 * array de C o un parámetro declarado como array:
 * - "array":     `char buf[10];` dentro de una función o fuera de ellas.
 * - "parametro": `void f(char buf[10])`, que en realidad es un puntero.
 * El tipo de los elementos va en `elemento` cuando el array tiene una sola
 * dimensión. null si no es ninguna de las dos cosas. */
export function arrayDeCEnEsePunto(
  nombre: Parser.SyntaxNode
): { forma: "array" | "parametro"; elemento: string | null } | null {
  const t = tipoDeExpresion(nombre, new Map());
  if (!t || t.dimensiones === 0) return null;
  const decl = declaracionVigente(nombre, nombre.text);
  const esParametro =
    decl?.type === "parameter_declaration" || decl?.type === "optional_parameter_declaration";
  const elemento = t.dimensiones === 1 && t.punteros === 0 ? t.base : null;
  return { forma: esParametro ? "parametro" : "array", elemento };
}

/** Tipo de los elementos de un `std::array<T, N>` o un `std::vector<T>`
 * escrito en `tipo`, o null. */
export function elementoDelTipo(tipo: string): string | null {
  return elementoDeContenedor(tipo.replace(/\s+/g, "").replace(/^std::/, ""));
}

/** Lo que hace la llamada con el búfer: escribir en él (memcpy como destino,
 * read, recv...) o leer de él (memcpy como origen, write, send...). */
export type Acceso = "escribe" | "lee";

const primeraFrase = (d: DireccionDesplazada) =>
  `En ${d.expresion}, el & se aplica antes que la suma, así que el desplazamiento no cuenta ` +
  `bytes, sino veces el tamaño de ${d.nombre.text} entero.`;

/** Qué avanza cada unidad del desplazamiento cuando se suma a un puntero a
 * los elementos: nada que añadir si son de un byte. */
function notaDelElemento(elemento: string | null): string {
  if (elemento && esTipoDeUnByte(elemento)) return ".";
  return elemento
    ? `, pero ten en cuenta que entonces cada unidad del desplazamiento avanza un elemento de tipo ${elemento}, no un byte.`
    : ", pero ten en cuenta que entonces cada unidad del desplazamiento avanza un elemento, no un byte.";
}

/** Mensaje para `&a + k` con un std::array. */
export function mensajeStdArray(d: DireccionDesplazada, llamada: string, acceso: Acceso, elemento: string | null): string {
  const n = d.nombre.text;
  return (
    `${primeraFrase(d)} Por eso la dirección queda fuera de ${n}, y ${llamada} ${acceso} fuera de él. ` +
    `Utiliza ${n}.data() y súmale ahí el desplazamiento${notaDelElemento(elemento)}`
  );
}

/** Mensaje para `&a + k` con un array de C o con un parámetro declarado como
 * array. */
export function mensajeArrayDeC(
  d: DireccionDesplazada,
  llamada: string,
  acceso: Acceso,
  forma: "array" | "parametro",
  elemento: string | null
): string {
  const n = d.nombre.text;
  if (forma === "parametro") {
    return (
      `${n} es un parámetro declarado como array, que en realidad es un puntero. En ${d.expresion}, ` +
      `el & se aplica antes que la suma, así que la dirección es la del propio puntero desplazada, ` +
      `no la de los datos a los que apunta, y ${llamada} ${acceso} fuera de ellos. Quita el &, porque ` +
      `sumándole el desplazamiento al propio ${n} ya se avanza dentro de los datos${notaDelElemento(elemento)}`
    );
  }
  return (
    `${primeraFrase(d)} Por eso la dirección queda fuera del array, y ${llamada} ${acceso} fuera de él. ` +
    `Quita el &, porque sumándole el desplazamiento al propio ${n} ya se avanza dentro del ` +
    `array${notaDelElemento(elemento)}`
  );
}

/** Mensaje para `&c + k` con un std::string o un std::vector. `consejo` es la
 * frase final, que depende de la regla y del papel del búfer. */
export function mensajeContenedor(
  d: DireccionDesplazada,
  llamada: string,
  acceso: Acceso,
  tipo: "std::string" | "std::vector",
  consejo: string
): string {
  return (
    `${primeraFrase(d)} Por eso la dirección queda detrás del objeto ${tipo}, ni siquiera dentro ` +
    `de su representación interna, y ${llamada} ${acceso} fuera de él. ${consejo}`
  );
}
