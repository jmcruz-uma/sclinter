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

  // La herramienta no sabe a qué canal va la llamada: un write() o un send()
  // sirven para TCP, para UDP después de connect(), para una tubería o para un
  // fichero. Por eso el mensaje dice de qué depende que valga la primera forma.
  // De la estructura completa dice «solo si», porque el static_assert no basta
  // cuando un campo guarda un texto de longitud variable.
  const formasSeguras = (sentido: Sentido, completa: string) =>
    sentido === "copia"
      ? `Hay dos formas seguras de hacerlo. Una es copiar los campos uno a uno. La otra es copiar ${completa}`
      : sentido === "lee"
        ? `Hay tres formas seguras de hacerlo. La primera es recibir o leer los campos uno a uno, si el canal es de ` +
          `flujo de bytes (no es posible si el canal es orientado a mensajes, porque cada recepción o lectura se ` +
          `lleva un mensaje entero, y lo que no se lee se pierde). La segunda es recibir o leer los datos de una ` +
          `vez en un búfer auxiliar, y copiar desde él los campos uno a uno. La tercera es recibir o leer ${completa}`
        : `Hay tres formas seguras de hacerlo. La primera es enviar o escribir los campos uno a uno, si el canal es ` +
          `de flujo de bytes (no es posible si el canal es orientado a mensajes, porque cada envío o escritura ` +
          `daría lugar a un mensaje diferente). La segunda es copiar los campos, uno a uno, en un búfer auxiliar y ` +
          `enviarlo o escribirlo de una vez. La tercera es enviar o escribir ${completa}`;

  for (const e of estructurasEnLlamadas(tree.rootNode, tipos, FUNCS)) {
    const t = e.nombreDelTipo;
    const una = e.forma === "direccion" || e.forma === "elemento";
    const inicio = una
      ? `&${e.expresion} es la dirección de una estructura ${t} entera, y usarla así en ${e.nombre}`
      : e.forma === "array"
        ? `${e.expresion} apunta a estructuras ${t} enteras, y usarlo así en ${e.nombre}`
        : // Un puntero puede apuntar a una sola estructura o al principio de varias.
          `${e.expresion} apunta a una o varias estructuras ${t} enteras, y usarlo así en ${e.nombre}`;
    const completa = una
      ? `la estructura completa de una vez, con sizeof(${t})`
      : `las estructuras completas, con sizeof(${t}) bytes por cada una`;
    const message =
      `${inicio} es peligroso, porque el compilador puede meter bytes de relleno entre los campos. ` +
      `${formasSeguras(e.sentido, completa)}, pero solo si se añade static_assert(sizeof(${t}) == N) ` +
      `tras la definición de ${t}, siendo N la suma de los tamaños de todos los campos. Si al compilar no se ` +
      `cumple, es que hay relleno, y ${e.sentido === "copia" ? "hay que usar la otra forma" : "hay que usar una de las otras dos formas"}.`;
    findings.push({ startIndex: e.argumento.startIndex, endIndex: e.argumento.endIndex, message });
  }

  return findings;
}
