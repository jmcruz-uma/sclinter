import Parser from "web-tree-sitter";
import { ES_COMPLETA } from "./funcionesDeES";
import { accionDe, estructurasEnLlamadas, tiposDeEstructura } from "./estructurasEnLlamadas";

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
  const tipos = new Map([...tiposDeEstructura(tree.rootNode)].filter(([, t]) => t.motivo !== null));
  if (tipos.size === 0) return findings;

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
            ? "Así se envía la dirección que guarda ese puntero, no lo que hay detrás, y esa dirección no " +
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
