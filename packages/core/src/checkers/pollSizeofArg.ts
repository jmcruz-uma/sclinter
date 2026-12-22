import Parser from "web-tree-sitter";
import { consulta } from "./consultas";

// Regla: el segundo argumento de poll() es el NÚMERO de descriptores a
// vigilar (nfds_t), no un tamaño en bytes. Pasar un sizeof(...) ahí es
// casi con toda seguridad un error, sea lo que sea lo que hay dentro del
// sizeof (si es un array de N elementos, se quiso poner N; si es una
// única estructura pollfd, se quiso poner 1).
//
// También una marca de eventos (POLLIN, POLLOUT…, sola o combinada con |):
// es lo que va en el campo events de cada pollfd. El compilador la acepta
// porque es un entero, pero su valor no tiene relación con cuántos
// descriptores hay.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const POLL_QUERY = `
(call_expression
  function: (_) @func
  arguments: (argument_list
    . (_) @arg0
    . (_) @arg1
    . (_) @arg2
    .)
) @call
`;

const MARCAS_DE_EVENTOS = new Set([
  "POLLIN", "POLLPRI", "POLLOUT", "POLLRDHUP", "POLLERR", "POLLHUP", "POLLNVAL",
  "POLLRDNORM", "POLLRDBAND", "POLLWRNORM", "POLLWRBAND",
]);

/** Una marca de eventos, entre paréntesis o no, o varias unidas con |. */
function esMarcaDeEventos(node: Parser.SyntaxNode): boolean {
  if (node.type === "identifier") return MARCAS_DE_EVENTOS.has(node.text);
  if (node.type === "parenthesized_expression") {
    return node.namedChildCount === 1 && esMarcaDeEventos(node.namedChild(0)!);
  }
  if (node.type === "binary_expression" && node.childForFieldName("operator")?.type === "|") {
    const izq = node.childForFieldName("left");
    const der = node.childForFieldName("right");
    return !!izq && !!der && esMarcaDeEventos(izq) && esMarcaDeEventos(der);
  }
  return false;
}

export function findPollSizeofArgIssues(
  tree: Parser.Tree,
  language: Parser.Language
): Finding[] {
  const query = consulta(language, POLL_QUERY);
  const findings: Finding[] = [];

  for (const match of query.matches(tree.rootNode)) {
    const funcNode = match.captures.find((c) => c.name === "func")?.node;
    const arg1 = match.captures.find((c) => c.name === "arg1")?.node;
    if (!funcNode || !arg1) continue;

    if (!/(^|::)poll$/.test(funcNode.text)) continue;

    if (esMarcaDeEventos(arg1)) {
      findings.push({
        startIndex: arg1.startIndex,
        endIndex: arg1.endIndex,
        message:
          `El segundo argumento de poll() es el número de descriptores a vigilar. "${arg1.text}" ` +
          `es una marca de eventos, que va en el campo events de cada pollfd, y su valor no ` +
          `tiene nada que ver con cuántos descriptores hay.`,
      });
      continue;
    }

    if (!/^sizeof\s*\(/.test(arg1.text)) continue;

    findings.push({
      startIndex: arg1.startIndex,
      endIndex: arg1.endIndex,
      message:
        `El segundo argumento de poll() es el número de descriptores a vigilar, no un tamaño ` +
        `en bytes. "${arg1.text}" probablemente no es lo que quieres pasar aquí.`,
    });
  }

  return findings;
}
