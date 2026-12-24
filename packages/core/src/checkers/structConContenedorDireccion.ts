import Parser from "web-tree-sitter";
import { ES_COMPLETA, papelesDeLlamada, Sentido } from "./funcionesDeES";
import { estructurasEnLlamadas, tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { elementosConDirecciones } from "./elementosConDirecciones";

// Regla: memcpy/write_n/read_n/send/sendto/recv/recvfrom/read/write, o el
// read/readsome/write de un flujo de C++, con una estructura entera de un tipo DEFINIDO EN EL FICHERO que tiene algún campo
// std::string o std::vector. Volcar los bytes crudos de la estructura
// completa serializa los punteros internos a memoria dinámica, no el
// contenido — mismo problema de fondo que memcpy-direccion-contenedor e
// io-container-direccion, pero ahí solo se detectaba la variable
// std::string/std::vector directa, no una estructura propia que la contiene.
//
// También cuenta un campo puntero crudo (`char* dom;`): enviarlo manda la
// dirección, que al otro lado no significa nada. Es el mismo error, y en un
// examen se vio escrito de las dos formas.
//
// Las formas en que la estructura llega a la llamada (&x, casts, punteros,
// arrays, .data(), &v[i]), los nombres de tipo con sus typedef y la
// resolución de ámbito están en checkers/estructurasEnLlamadas.ts, compartido
// con struct-sin-static-assert.
//
// Requiere que la estructura esté definida en el propio fichero (no puede
// mirar dentro de una declarada en una cabecera que no ve).
//
// El mismo error sin estructura de por medio: el búfer de la llamada apunta
// a varios std::string, std::vector o punteros, como el `.data()` de un
// `std::array<std::string, N>`. Las formas están en
// checkers/elementosConDirecciones.ts. Aquí solo se mira el búfer (destino y
// origen de memcpy, el búfer de la E/S; ver papelesDeLlamada() en
// funcionesDeES.ts). Un
// array de C de punteros lleva un mensaje propio, porque puede ser un búfer
// de caracteres mal declarado, y calla si el tamaño de la misma llamada es su
// sizeof, porque eso ya lo avisa sizeof-puntero.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const FUNCS = ["memcpy", ...ES_COMPLETA];

// El verbo sale del sentido de la llamada, no de su nombre: un write() puede
// ir a un socket, a una tubería o a un fichero, y la herramienta no sabe a
// cuál.
function verbo(sentido: Sentido, plural: boolean): string {
  const n = plural ? "n" : "";
  return sentido === "copia" ? `se copia${n}`
    : sentido === "lee" ? `se recibe${n} o se lee${n}`
      : `se envía${n} o se escribe${n}`;
}

function infinitivo(sentido: Sentido): string {
  return sentido === "copia" ? "copiar" : sentido === "lee" ? "recibir o leer" : "enviar o escribir";
}

export function findStructConContenedorDireccionIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const todos = tiposDeEstructura(tree.rootNode);
  const tipos = new Map([...todos].filter(([, t]) => t.motivo !== null));
  avisaDeElementos(tree.rootNode, todos, findings);

  for (const e of estructurasEnLlamadas(tree.rootNode, tipos, FUNCS)) {
    const t = e.nombreDelTipo;
    const f = e.nombre;
    const s = e.sentido;
    const varias = e.forma === "array" || e.forma === "puntero";
    const campo = e.tipo.motivo === "contenedor" ? "algún campo std::string o std::vector" : "algún campo puntero";

    const inicio =
      e.forma === "direccion" || e.forma === "elemento"
        ? `&${e.expresion} es un ${t}, que tiene ${campo}, y ${verbo(s, false)} entero con ${f}.`
        : e.forma === "array"
          ? `${e.expresion} apunta a estructuras ${t}, que tienen ${campo}, y ${verbo(s, true)} enteras con ${f}.`
          : `${e.expresion} apunta a una o varias estructuras ${t}, que tienen ${campo}, y ${verbo(s, true)} ` +
            `enteras con ${f}.`;

    const consecuencia =
      e.tipo.motivo === "contenedor"
        ? s === "lee"
          ? "Así los bytes recibidos o leídos caen encima de los punteros internos de ese campo, no en su contenido."
          : `Así ${verbo(s, true)} los punteros internos de ese campo, no su contenido.`
        : s === "lee"
          ? "Así ese puntero recibe una dirección que viene de fuera del programa y que aquí no " +
            "significa nada."
          : s === "escribe"
            ? "Así se envía o se escribe la dirección que guarda ese puntero, no aquello a lo que apunta, y esa " +
              "dirección no significa nada para quien la lea."
            : "Así se copia la dirección que guarda ese puntero, no aquello a lo que apunta.";

    const cierre = `Hay que ${infinitivo(s)} ${varias ? "cada estructura" : "la estructura"} campo a campo, ` +
      `no entera de una vez.`;

    findings.push({
      startIndex: e.argumento.startIndex,
      endIndex: e.argumento.endIndex,
      message: `${inicio} ${consecuencia} ${cierre}`,
    });
  }

  return findings;
}

/** Avisos de los búferes que apuntan a varios std::string, std::vector o
 * punteros. */
function avisaDeElementos(
  root: Parser.SyntaxNode,
  tipos: Map<string, TipoDeEstructura>,
  findings: Finding[]
) {
  (function walk(n: Parser.SyntaxNode) {
    const papeles = papelesDeLlamada(n);
    if (papeles) {
      const f = papeles.nombre;
      const s = papeles.sentido;
      const buferes = [papeles.destino, papeles.origen].filter((b): b is Parser.SyntaxNode => b !== null);
      for (const arg of buferes) {
        const r = elementosConDirecciones(arg, tipos);
        if (!r) continue;
        // Un array de punteros cuyo tamaño se pide aquí con sizeof ya lo
        // avisa sizeof-puntero, señalando la declaración.
        if (r.arrayDePunteros && esSizeofDe(papeles.tamano ?? undefined, r.expresion.text)) continue;
        const inicio = r.arrayDePunteros
          ? `${r.expresion.text} está declarado como un array de punteros (${r.arrayDePunteros.declaracion}), ` +
            `y ${verbo(s, true)} enteros con ${f}.`
          : `${r.expresion.text} apunta a ${r.varios ? "varios" : "uno o varios"} ${r.elemento}, y ` +
            `${verbo(s, true)} enteros con ${f}.`;
        const consecuencia =
          r.motivo === "contenedor"
            ? `Cada ${r.elemento} guarda por dentro un puntero a la memoria donde están sus datos, así ` +
              (s === "lee"
                ? "que los bytes recibidos o leídos caen encima de esos punteros, no en los datos, y los objetos quedan inservibles."
                : s === "escribe"
                  ? "que se envían o se escriben esos punteros, no los datos, y no significan nada para quien los lea."
                  : "que se copian esos punteros, no los datos.")
            : s === "lee"
              ? "Así cada puntero recibe una dirección que viene de fuera del programa y que aquí no " +
                "significa nada."
              : s === "escribe"
                ? "Así se envían o se escriben las direcciones que guardan esos punteros, no aquello a lo que " +
                  "apuntan, y esas direcciones no significan nada para quien las lea."
                : "Así se copian las direcciones que guardan esos punteros, no aquello a lo que apuntan.";
        const cierre = r.arrayDePunteros
          ? `Si querías ${BYTES.has(r.arrayDePunteros.base) ? "un búfer de caracteres" : `un array de ${r.arrayDePunteros.base}`}, ` +
            `sobra el asterisco en la declaración; si de verdad son punteros, hay que ${infinitivo(s)} el ` +
            `contenido de cada uno por separado.`
          : `Hay que ${infinitivo(s)} el contenido de cada elemento por separado, no los elementos enteros.`;
        findings.push({
          startIndex: arg.startIndex,
          endIndex: arg.endIndex,
          message: `${inicio} ${consecuencia} ${cierre}`,
        });
      }
    }
    for (const c of n.namedChildren) walk(c);
  })(root);
}

const BYTES = new Set(["char", "unsignedchar", "signedchar", "uint8_t", "int8_t", "u_char", "u_int8_t"]);

/** Si `n` es `sizeof(x)` o `sizeof x`, con x escrito como `texto`. */
function esSizeofDe(n: Parser.SyntaxNode | undefined, texto: string): boolean {
  if (n?.type !== "sizeof_expression") return false;
  let v: Parser.SyntaxNode | null = n.childForFieldName("value") ?? n.namedChildren[0] ?? null;
  while (v?.type === "parenthesized_expression") v = v.namedChildren[0] ?? null;
  return v?.text.replace(/\s+/g, "") === texto.replace(/\s+/g, "");
}
