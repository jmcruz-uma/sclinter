import Parser from "web-tree-sitter";
import { tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { memoriaDeString } from "./memoriaDeString";
import { LECTURAS } from "./funcionesDeES";
import { MAS_SOBRE_STRING } from "./memcpyStringDataProhibited";

// Regla de NORMATIVA (no heurística), hermana de memcpy-string-data-prohibido
// pero para read/read_n/recv/recvfrom/write/write_n/send/sendto: el
// buffer (siempre segundo argumento) no puede ser std::string.data(),
// da igual que el string se haya redimensionado antes o no.
//
// Motivo del profesor: en el contexto de la asignatura es especialmente
// peligroso porque el alumnado no maneja bien resize() ni el problema
// del terminador de cadena — exactamente el mismo motivo que llevó a
// prohibirlo para memcpy.
//
// El string se reconoce en cualquiera de las formas de checkers/memoriaDeString.ts
// (variable, campo, elemento de un contenedor, puntero; `.data()` o `&s[i]`).

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const IO_FUNCS = LECTURAS;
// Solo se prohíbe donde el string es DESTINO (algo escribe dentro de su
// buffer). En write/write_n/send/sendto el string es ORIGEN: solo se lee
// para mandarlo, no requiere resize() previo ni arrastra el mismo riesgo
// — ahí SÍ está permitido .data(). (Corregido: la primera versión
// prohibía las ocho por igual, sin justificación técnica para las
// cuatro de escritura.)

export function findIoStringDataProhibitedIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  let tipos: Map<string, TipoDeEstructura> | null = null;

  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (func && bare && IO_FUNCS.includes(bare)) {
        const args = n.childForFieldName("arguments");
        const buf = args?.namedChildren[1];
        tipos ??= tiposDeEstructura(tree.rootNode);
        const destino = buf ? memoriaDeString(buf, tipos) : null;
        if (buf && destino) {
          findings.push({
            startIndex: buf.startIndex,
            endIndex: buf.endIndex,
            message:
              `${bare}() con ${destino.text} como destino escribe directamente en la ` +
              `memoria interna de un std::string, ` + MAS_SOBRE_STRING,
          });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
