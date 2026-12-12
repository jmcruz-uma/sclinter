import Parser from "web-tree-sitter";
import { ES_COMPLETA } from "./funcionesDeES";
import { accionDe, estructurasEnLlamadas, tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { elementosConDirecciones } from "./elementosConDirecciones";

// Regla: memcpy/write_n/read_n/send/sendto/recv/recvfrom/read/write con una
// estructura entera de un tipo DEFINIDO EN EL FICHERO que tiene algún campo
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
// checkers/elementosConDirecciones.ts. Aquí solo se mira el búfer (los dos
// primeros argumentos de memcpy, el segundo de las funciones de E/S). Un
// array de C de punteros lleva un mensaje propio, porque puede ser un búfer
// de caracteres mal declarado, y calla si el tamaño de la misma llamada es su
// sizeof, porque eso ya lo avisa sizeof-puntero.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const FUNCS = ["memcpy", ...ES_COMPLETA];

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
    const f = e.funcion;
    const accion = accionDe(f);
    const varias = e.forma === "array" || e.forma === "puntero";
    const campo = e.tipo.motivo === "contenedor" ? "algún campo std::string o std::vector" : "algún campo puntero";

    const inicio =
      e.forma === "direccion" || e.forma === "elemento"
        ? `&${e.expresion} es un ${t}, que tiene ${campo}, y se ${accion} entero con ${f}().`
        : e.forma === "array"
          ? `${e.expresion} apunta a estructuras ${t}, que tienen ${campo}, y se ${accion}n enteras con ${f}().`
          : `${e.expresion} apunta a una o varias estructuras ${t}, que tienen ${campo}, y se ${accion}n ` +
            `enteras con ${f}().`;

    const consecuencia =
      e.tipo.motivo === "contenedor"
        ? accion === "recibe"
          ? "Así los bytes recibidos caen encima de los punteros internos de ese campo, no en su contenido."
          : `Así se ${accion}n los punteros internos de ese campo, no su contenido.`
        : accion === "recibe"
          ? "Así ese puntero recibe una dirección que viene del otro extremo y que en este programa no " +
            "significa nada."
          : accion === "envía"
            ? "Así se envía la dirección que guarda ese puntero, no a lo que apunta, y esa dirección no " +
              "significa nada en el otro extremo."
            : "Así se copia la dirección que guarda ese puntero, no a lo que apunta.";

    const infinitivo = accion === "copia" ? "copiar" : accion === "recibe" ? "recibir" : "enviar";
    const cierre = `Hay que ${infinitivo} ${varias ? "cada estructura" : "la estructura"} campo a campo, ` +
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
    if (n.type === "call_expression") {
      const f = n.childForFieldName("function")?.text.replace(/^.*::/, "") ?? "";
      const args = n.childForFieldName("arguments")?.namedChildren ?? [];
      const buferes = f === "memcpy" ? args.slice(0, 2) : FUNCS.includes(f) ? args.slice(1, 2) : [];
      for (const arg of buferes) {
        const r = elementosConDirecciones(arg, tipos);
        if (!r) continue;
        // Un array de punteros cuyo tamaño se pide aquí con sizeof ya lo
        // avisa sizeof-puntero, señalando la declaración.
        if (r.arrayDePunteros && esSizeofDe(args[2], r.expresion.text)) continue;
        const accion = accionDe(f);
        const infinitivo = accion === "copia" ? "copiar" : accion === "recibe" ? "recibir" : "enviar";
        const inicio = r.arrayDePunteros
          ? `${r.expresion.text} está declarado como un array de punteros (${r.arrayDePunteros.declaracion}), ` +
            `y se ${accion}n enteros con ${f}().`
          : `${r.expresion.text} apunta a ${r.varios ? "varios" : "uno o varios"} ${r.elemento}, y se ` +
            `${accion}n enteros con ${f}().`;
        const consecuencia =
          r.motivo === "contenedor"
            ? `Cada ${r.elemento} guarda por dentro un puntero a la memoria donde están sus datos, así ` +
              (accion === "recibe"
                ? "que los bytes recibidos caen encima de esos punteros, no en los datos, y los objetos quedan inservibles."
                : accion === "envía"
                  ? "que se envían esos punteros, no los datos, y en el otro extremo no significan nada."
                  : "que se copian esos punteros, no los datos.")
            : accion === "recibe"
              ? "Así cada puntero recibe una dirección que viene del otro extremo y que en este programa no " +
                "significa nada."
              : accion === "envía"
                ? "Así se envían las direcciones que guardan esos punteros, no aquello a lo que apuntan, y esas " +
                  "direcciones no significan nada en el otro extremo."
                : "Así se copian las direcciones que guardan esos punteros, no aquello a lo que apuntan.";
        const cierre = r.arrayDePunteros
          ? `Si querías ${BYTES.has(r.arrayDePunteros.base) ? "un búfer de caracteres" : `un array de ${r.arrayDePunteros.base}`}, ` +
            `sobra el asterisco en la declaración; si de verdad son punteros, hay que ${infinitivo} el ` +
            `contenido de cada uno por separado.`
          : `Hay que ${infinitivo} el contenido de cada elemento por separado, no los elementos enteros.`;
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
