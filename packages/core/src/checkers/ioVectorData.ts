import Parser from "web-tree-sitter";
import { funcionContenedora } from "./scopeResolution";
import { papelesDeLlamada } from "./funcionesDeES";
import { quitarCasts } from "./estructurasEnLlamadas";

// Regla (nivel 1, mecánico — a diferencia de io-string-data, que es
// normativa): escribir bytes recibidos o leídos sobre el buffer de un
// std::vector VACÍO es comportamiento indefinido. `v.data()` de un vector
// recién default-construido (tamaño 0) no apunta a memoria escribible; leer
// ahí con read/read_n/recv/recvfrom o con el read/readsome de un flujo de C++,
// o copiar ahí con memcpy, desborda. El papel de cada argumento lo da
// papelesDeLlamada() de funcionesDeES.ts, y el `.data()` se reconoce también
// dentro de un cast, que con los flujos y un vector de uint8_t o std::byte es
// obligatorio.
//
// A DIFERENCIA de std::string, recibir a un std::vector<char> (o
// <uint8_t>/<std::byte>) SÍ es el patrón recomendado en la asignatura —
// pero solo si el vector está dimensionado antes. Por eso esta regla
// avisa ÚNICAMENTE cuando el vector está vacío/sin dimensionar, y calla
// si se dimensionó.
//
// Dimensionar de verdad: `v.resize(n)`, el constructor con tamaño
// (`std::vector<char> v(n)`), o una asignación (`v = ...`, `v.assign(...)`).
// TRAMPA: `v.reserve(n)` cambia la CAPACIDAD, no el tamaño — tras un
// reserve el vector sigue vacío y escribir en data() sigue siendo UB, así
// que reserve NO cuenta como dimensionar.
//
// Solo se consideran vectores DECLARADOS aquí como default-construidos.
// Un vector recibido por referencia como parámetro pudo dimensionarlo
// quien llama (no lo vemos) — no se avisa, para no dar falsos positivos
// (coherente con el límite intra-función del proyecto).

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

// Tipos de elemento que corresponden a un buffer de bytes (texto del tipo
// ya normalizado sin espacios).
const BYTE_ELEM = new Set([
  "char",
  "unsignedchar",
  "signedchar",
  "uint8_t",
  "std::uint8_t",
  "int8_t",
  "std::int8_t",
  "byte",
  "std::byte",
]);

function isByteVectorType(typeText: string): boolean {
  const t = typeText.replace(/\s+/g, "");
  const m = t.match(/^(?:std::)?vector<(.+)>$/);
  return m ? BYTE_ELEM.has(m[1]) : false;
}

/** Vectores de bytes DECLARADOS en la función como default-construidos
 * (declarador es un identificador pelado: `std::vector<char> v;`), que por
 * tanto arrancan vacíos. Excluye parámetros y declaraciones con tamaño o
 * inicializador (`v(n)`, `v = ...`), que ya vienen dimensionados. Una
 * declaración puede tener varios declaradores (`std::vector<char> a, b;`), y
 * cada uno es un campo `declarator` distinto. */
function emptyByteVectorNames(functionNode: Parser.SyntaxNode): Set<string> {
  const names = new Set<string>();
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "declaration") {
      const typeNode = n.childForFieldName("type");
      if (typeNode && isByteVectorType(typeNode.text)) {
        for (const declNode of n.childrenForFieldName("declarator")) {
          if (declNode.type === "identifier") names.add(declNode.text);
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(functionNode);
  return names;
}

/** ¿Hay antes de `beforeIndex` una operación que dimensiona `name`
 * (resize/assign o una asignación `name = ...`)? reserve NO cuenta.
 * Se exporta porque `memcpyInvertidoAlExtraer` necesita la misma pregunta
 * sobre el contenedor que hace de ORIGEN de una copia. */
export function hasSizingBefore(functionNode: Parser.SyntaxNode, name: string, beforeIndex: number): boolean {
  let found = false;
  function walk(n: Parser.SyntaxNode) {
    if (found) return;
    if (n.startIndex < beforeIndex) {
      if (n.type === "call_expression") {
        const func = n.childForFieldName("function");
        if (func?.type === "field_expression") {
          const obj = func.childForFieldName("argument");
          const field = func.childForFieldName("field")?.text;
          if (obj?.type === "identifier" && obj.text === name && (field === "resize" || field === "assign")) {
            found = true;
            return;
          }
        }
      }
      if (n.type === "assignment_expression" && n.childForFieldName("operator")?.text === "=") {
        const left = n.childForFieldName("left");
        if (left?.type === "identifier" && left.text === name) {
          found = true;
          return;
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(functionNode);
  return found;
}

/** Si `node` es IDENT.data() con IDENT en `vectors`, devuelve IDENT. */
function vectorDataTarget(node: Parser.SyntaxNode, vectors: Set<string>): string | null {
  if (node.type !== "call_expression") return null;
  const func = node.childForFieldName("function");
  if (func?.type !== "field_expression") return null;
  const obj = func.childForFieldName("argument");
  const field = func.childForFieldName("field");
  if (field?.text !== "data" || obj?.type !== "identifier") return null;
  return vectors.has(obj.text) ? obj.text : null;
}

export function findIoVectorDataIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  const findings: Finding[] = [];

  function walk(n: Parser.SyntaxNode) {
    const papeles = papelesDeLlamada(n);
    if (papeles) {
      // Las lecturas y memcpy escriben en el destino; las escrituras no tienen.
      const dest = papeles.destino;

      if (dest) {
        const fn = funcionContenedora(n);
        if (fn) {
          const vectors = emptyByteVectorNames(fn);
          const name = vectorDataTarget(quitarCasts(dest), vectors);
          if (name && !hasSizingBefore(fn, name, n.startIndex)) {
            findings.push({
              startIndex: dest.startIndex,
              endIndex: dest.endIndex,
              message:
                `${name}.data() se usa como destino de ${papeles.nombre}, pero ${name} es un ` +
                `std::vector vacío, con tamaño 0, así que su .data() no apunta a memoria en la ` +
                `que se pueda escribir. Dimensiónalo antes con ${name}.resize(n) o constrúyelo ` +
                `con tamaño (std::vector<...> ${name}(n)).`,
            });
          }
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
