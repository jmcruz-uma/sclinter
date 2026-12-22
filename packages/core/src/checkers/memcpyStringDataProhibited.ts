import Parser from "web-tree-sitter";
import { consulta } from "./consultas";
import { tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { memoriaDeString } from "./memoriaDeString";

// Regla de NORMATIVA de la asignatura, no de detección de bug: escribir
// con memcpy en std::string.data() está prohibido siempre, exista o no
// riesgo real de desbordamiento. Motivo (criterio del profesor, no una
// limitación técnica): std::string está pensado para gestionar su
// terminador y su tamaño internamente; escribir en su buffer por detrás
// con memcpy es un fallo de concepto sobre para qué existe el contenedor,
// independientemente de si en este caso concreto "funcionaría".
//
// A diferencia de otras reglas del catálogo, esta no intenta estimar si
// hay peligro real (no mira si hubo resize() antes) — dispara siempre
// que ve el patrón, porque la política es "no se hace, punto".
//
// Solo se comprueba el DESTINO (arg0), no el origen. Corregido: la
// primera versión también prohibía usar .data() como ORIGEN de memcpy
// (leer de un string ya poblado para copiarlo a otro sitio), pero eso
// no tiene el mismo riesgo — no requiere resize() previo, solo se lee
// contenido que ya existe. Prohibirlo ahí no tenía base técnica, era
// aplicar la norma "por igual" sin pensar en qué rol jugaba el string.
//
// El string se reconoce en cualquiera de las formas de checkers/memoriaDeString.ts
// (variable, campo, elemento de un contenedor, puntero; `.data()` o `&s[i]`).

/** Final común de los avisos de SC20 y SC21: por qué no se escribe en la
 * memoria de un std::string y qué usar en su lugar. */
export const MAS_SOBRE_STRING =
  `que gestiona por su cuenta su tamaño y su terminador. Esto es muy propenso a ` +
  `errores aunque haya espacio para la copia. Para recibir, leer o copiar bytes usa un ` +
  `std::vector<char> (con espacio suficiente) o un std::array<char, N>.`;

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const MEMCPY_QUERY = `
(call_expression
  function: (_) @func
  arguments: (argument_list
    . (_) @arg0
    . (_) @arg1
    . (_) @arg2
    .)
) @call
`;

export function findMemcpyStringDataProhibitedIssues(
  tree: Parser.Tree,
  language: Parser.Language
): Finding[] {
  const query = consulta(language, MEMCPY_QUERY);
  const findings: Finding[] = [];
  let tipos: Map<string, TipoDeEstructura> | null = null;

  for (const match of query.matches(tree.rootNode)) {
    const funcNode = match.captures.find((c) => c.name === "func")?.node;
    const arg0 = match.captures.find((c) => c.name === "arg0")?.node;
    const arg1 = match.captures.find((c) => c.name === "arg1")?.node;
    const callNode = match.captures.find((c) => c.name === "call")?.node;
    if (!funcNode || !arg0 || !arg1 || !callNode) continue;
    if (!/(^|::)memcpy$/.test(funcNode.text)) continue;

    // Solo se comprueba el destino — ver comentario de cabecera.
    tipos ??= tiposDeEstructura(tree.rootNode);
    const destino = memoriaDeString(arg0, tipos);
    if (destino) {
      findings.push({
        startIndex: arg0.startIndex,
        endIndex: arg0.endIndex,
        message:
          `memcpy() con ${destino.text} como destino escribe directamente en la memoria ` +
          `interna de un std::string, ` + MAS_SOBRE_STRING,
      });
    }
  }

  return findings;
}
