import Parser from "web-tree-sitter";
import { consulta } from "./consultas";
import { declaracionVigente, textoDelTipo } from "./scopeResolution";
import {
  arrayDeCEnEsePunto,
  direccionConDesplazamiento,
  elementoDelTipo,
  mensajeArrayDeC,
  mensajeStdArray,
} from "./direccionConDesplazamiento";

// Regla de ESTILO, no de bug: memcpy(&arr, ...) o memcpy(..., &arr, ...)
// donde `arr` es un std::array es código correcto (comprobado: para
// std::array, &arr == arr.data(), no tiene representación interna oculta,
// a diferencia de std::string/std::vector — ver memcpyContainerAddressDestination.ts).
//
// Se marca de todas formas por decisión pedagógica del profesor: un único
// hábito ("siempre .data() sobre un contenedor, nunca &contenedor") que
// generaliza bien a todos los contenedores de la STL, en vez de que el
// estudiante tenga que recordar cuáles son "seguros" con & y cuáles no.
// El mensaje debe dejar claro que es una norma de estilo, NO un error de
// comportamiento indefinido — sería falso decir lo segundo.
//
// SEGUNDA PARTE, que sí es un error: `&arr + k` como destino u origen, con un
// std::array o con un array de C. El & se aplica antes que la suma, así que la
// dirección queda fuera del array (ver direccionConDesplazamiento.ts). Con un
// array de C, `&arr` sin desplazamiento no se marca, porque da la misma
// dirección que `arr` y no hay ningún .data() que recomendar. Un parámetro
// declarado como array (`char buf[10]`) es un puntero, y `&buf + k` es la
// dirección del propio puntero desplazada: también se marca, con su mensaje.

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

/** ¿El nombre usado en `useNode` corresponde, EN ESE PUNTO, a un std::array?
 * Se resuelve la declaración vigente (ver checkers/scopeResolution.ts) en vez
 * de recoger nombres de la función entera: dos variables distintas pueden
 * compartir nombre si una sombrea a la otra dentro de un bloque. */
function esArrayEnEsePunto(useNode: Parser.SyntaxNode, name: string): boolean {
  const decl = declaracionVigente(useNode, name);
  if (!decl) return false;
  return /^(std::)?array<.+>$/.test(textoDelTipo(decl));
}

export function findMemcpyArrayAddressStyleIssues(
  tree: Parser.Tree,
  language: Parser.Language
): Finding[] {
  const query = consulta(language, MEMCPY_QUERY);
  const findings: Finding[] = [];

  for (const match of query.matches(tree.rootNode)) {
    const funcNode = match.captures.find((c) => c.name === "func")?.node;
    const arg0 = match.captures.find((c) => c.name === "arg0")?.node;
    const arg1 = match.captures.find((c) => c.name === "arg1")?.node;
    const callNode = match.captures.find((c) => c.name === "call")?.node;
    if (!funcNode || !arg0 || !arg1 || !callNode) continue;
    if (!/(^|::)memcpy$/.test(funcNode.text)) continue;

    for (const [argNode, rol] of [
      [arg0, "destino"],
      [arg1, "origen"],
    ] as const) {
      const acceso = rol === "destino" ? "escribe" : "lee";
      const desplazada = direccionConDesplazamiento(argNode);
      if (desplazada) {
        const { direccion, nombre } = desplazada;
        let message: string | null = null;
        const decl = declaracionVigente(direccion, nombre.text);
        const tipo = decl ? textoDelTipo(decl) : "";
        if (/^(std::)?array<.+>$/.test(tipo)) {
          message = mensajeStdArray(desplazada, "memcpy()", acceso, elementoDelTipo(tipo));
        } else {
          const enC = arrayDeCEnEsePunto(nombre);
          if (enC) message = mensajeArrayDeC(desplazada, "memcpy()", acceso, enC.forma, enC.elemento);
        }
        if (message) {
          findings.push({ startIndex: direccion.startIndex, endIndex: direccion.endIndex, message });
        }
        continue;
      }
      if (argNode.type !== "pointer_expression") continue;
      const target = argNode.childForFieldName("argument");
      if (!target || target.type !== "identifier") continue;
      if (!esArrayEnEsePunto(argNode, target.text)) continue;

      findings.push({
        startIndex: argNode.startIndex,
        endIndex: argNode.endIndex,
        message:
          `Aunque &${target.text} da la dirección correcta aquí como ${rol} porque es de ` +
          `tipo std::array, utiliza siempre ${target.text}.data() sobre contenedores por ` +
          `consistencia con std::string y std::vector (donde el & sí sería un error).`,
      });
    }
  }

  return findings;
}
