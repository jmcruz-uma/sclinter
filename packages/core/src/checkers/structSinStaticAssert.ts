import Parser from "web-tree-sitter";
import { ES_COMPLETA } from "./funcionesDeES";
import { estructurasEnLlamadas, tamanosAfirmados, tiposDeEstructura } from "./estructurasEnLlamadas";
import { Sentido } from "./funcionesDeES";

// Regla: memcpy/read/write/..., o el read/readsome/write de un flujo de C++,
// con una estructura entera de un tipo
// definido en el fichero, sin campos std::string, std::vector ni punteros
// (esas no se pueden enviar enteras y las avisa struct-con-contenedor-
// direccion, cuyo consejo es el que sirve), SIN que exista en el fichero un
// static_assert(sizeof(Tipo) == N) que verifique su tamaño. Las formas en que
// la estructura llega a la llamada y la resolución de nombres están en
// checkers/estructurasEnLlamadas.ts, compartido con esa regla.
//
// Motivo: aunque la estructura no tenga memoria dinámica por dentro, el
// compilador puede insertar bytes de relleno entre campos por alineación —
// sizeof(estructura) puede no coincidir con la suma de sus campos, y ese
// relleno es basura no inicializada que viajaría por la red. Un static_assert no arregla el
// problema solo, pero OBLIGA a que el estudiante se enfrente a él en
// tiempo de compilación (si hay relleno inesperado, el assert falla) en
// vez de que se cuele en silencio. No hace falta que el checker sepa
// cuál es el tamaño "correcto" del protocolo — solo que exista la
// verificación.
//
// No exige que el static_assert aparezca ANTES de la llamada en el
// fichero — basta con que exista en algún punto, porque su efecto
// (fallar la compilación si el tamaño no cuadra) no depende del orden.
//
// Un mismo tipo puede tener varios nombres (el de la estructura y los de sus
// typedef), y un static_assert sobre cualquiera de ellos lo verifica.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const FUNCS = ["memcpy", ...ES_COMPLETA];

export function findStructSinStaticAssertIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  // Solo los tipos sin campos que guarden direcciones y sin static_assert.
  const asserted = new Set(tamanosAfirmados(tree.rootNode).keys());
  const tipos = new Map(
    [...tiposDeEstructura(tree.rootNode)].filter(
      ([, t]) => t.motivo === null && ![...t.nombres].some((n) => asserted.has(n))
    )
  );
  if (tipos.size === 0) return findings;

  // El verbo no depende de la llamada: un write() puede ir a un socket, a una
  // tubería o a un fichero, y la herramienta no sabe a cuál.
  const verbo = (sentido: Sentido, plural: boolean) => {
    const n = plural ? "n" : "";
    return sentido === "copia" ? `se copia${n}`
      : sentido === "lee" ? `se recibe${n} o se lee${n}`
        : `se envía${n} o se escribe${n}`;
  };
  const imperativo = (sentido: Sentido) =>
    sentido === "copia" ? "Copia" : sentido === "lee" ? "Recibe o lee" : "Envía o escribe";
  const finDeMensaje = (type: string, sentido: Sentido, plural: boolean) =>
    `El compilador puede meter bytes de relleno entre ` +
    `${plural ? `los campos de ${type}` : "sus campos"}, así que sizeof(${type}) puede no ` +
    `coincidir con los N bytes que debe ocupar el mensaje. ${imperativo(sentido)} los ` +
    `campos uno a uno, o añade static_assert(sizeof(${type}) == N) tras la definición de ` +
    `${type}, que hace que el programa no compile si su tamaño no es exactamente N bytes.`;

  for (const e of estructurasEnLlamadas(tree.rootNode, tipos, FUNCS, true)) {
    const t = e.nombreDelTipo;
    const s = e.sentido;
    const message =
      e.forma === "direccion" || e.forma === "elemento"
        ? `&${e.expresion} es un ${t} y ${verbo(s, false)} entero con ${e.nombre}. ` +
          finDeMensaje(t, s, false)
        : e.forma === "array"
          ? `${e.expresion} apunta a estructuras ${t} que ${verbo(s, true)} enteras con ${e.nombre}. ` +
            finDeMensaje(t, s, true)
          : // Un puntero puede apuntar a una sola estructura o al principio de varias.
            `${e.expresion} apunta a una o varias estructuras ${t} que ${verbo(s, true)} enteras con ` +
            `${e.nombre}. ` + finDeMensaje(t, s, true);
    findings.push({ startIndex: e.argumento.startIndex, endIndex: e.argumento.endIndex, message });
  }

  return findings;
}
