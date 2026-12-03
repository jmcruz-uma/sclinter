import Parser from "web-tree-sitter";

// Regla de NORMATIVA de la asignatura (no heurística de riesgo, como
// memcpy-string-data-prohibido): read(0, ...) o read(STDIN_FILENO, ...)
// está prohibido siempre, sea cual sea el tipo del destino — no solo
// cuando el destino es claramente numérico.
//
// Motivo (criterio del profesor): en esta asignatura, toda entrada por
// teclado se trata como una secuencia de caracteres. Quien llama a
// read(0, ...) quiere leer texto, y para eso se recomienda std::getline()
// (un entero suelto, como la opción de un menú, se lee con std::cin y nadie
// lo haría con read). read() sobre el teclado arrastra fallos típicos,
// medidos en exámenes reales: leer un número como bytes binarios, comparar
// con strcmp sin '\0' o con el '\n' de la línea dentro, o acabar escribiendo
// directamente sobre un std::string (que en esta asignatura también está
// restringido, ver memcpy-string-data-prohibido).
//
// El mensaje repite el descriptor tal como lo escribió el estudiante
// (`0` o `STDIN_FILENO`).
//
// No mira el tipo del destino en absoluto — a propósito, es una
// prohibición de la función sobre ese descriptor, no del tipo del dato.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

function isStdinFd(node: Parser.SyntaxNode): boolean {
  if (node.type === "number_literal" && node.text === "0") return true;
  if (node.type === "identifier" && node.text === "STDIN_FILENO") return true;
  return false;
}

export function findReadDesdeTecladoIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (bare === "read") {
        const args = n.childForFieldName("arguments");
        const fdArg = args?.namedChildren[0];
        if (fdArg && isStdinFd(fdArg)) {
          findings.push({
            startIndex: n.startIndex,
            endIndex: n.endIndex,
            message:
              "La entrada por teclado se trata como una secuencia de caracteres. " +
              `Se recomienda std::getline() en vez de read(${fdArg.text},...).`,
          });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
