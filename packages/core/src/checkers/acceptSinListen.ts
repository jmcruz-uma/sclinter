import Parser from "web-tree-sitter";
import { definicionesDeFuncionesPropias } from "./aliasTracking";
import { declaracionVigente } from "./scopeResolution";

// Regla: se llama a accept(...) sin que antes se haya llamado a listen(...).
// Comprobación de orden textual: posición de listen() < posición de accept().
//
// Mensaje deliberadamente sutil (a petición expresa): no dice "falta
// listen()", solo indica que el socket no se ha preparado como servidor
// — el estudiante tiene que darse cuenta de qué falta, no que se lo digamos.
//
// Cuenta como listen() previo, además de una llamada directa antes del
// accept() en la misma función:
//
//   - Una llamada anterior a una función PROPIA del fichero que, por sí
//     misma o a través de otras funciones propias, llama a listen():
//       int s = crear_servidor(puerto);   // socket + bind + listen dentro
//       int c = accept(s, ...);
//
//   - Si el socket del accept() es un PARÁMETRO de la función, la
//     preparación la hizo quien llama, y la función no aporta evidencia de
//     que falte. Se calla siempre que el fichero contenga algún listen().
//     Si no hay ninguno en todo el fichero, el olvido sí está demostrado y
//     se avisa:
//       void atender(int lfd) { int c = accept(lfd, ...); ... }
//       ...
//       std::thread(atender, crear_servidor(puerto));

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

function enclosingFunction(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

/** Todas las llamadas a `name` dentro del árbol, con su posición. */
function findCalls(root: Parser.SyntaxNode, name: string): Parser.SyntaxNode[] {
  const calls: Parser.SyntaxNode[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      if (func && new RegExp(`(^|::)${name}$`).test(func.text)) calls.push(n);
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return calls;
}

/** Todas las llamadas dentro del árbol, sea cual sea la función. */
function todasLasLlamadas(root: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const calls: Parser.SyntaxNode[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") calls.push(n);
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return calls;
}

/** Nombre sin prefijo de espacio de nombres de la función llamada. */
function nombreLlamado(call: Parser.SyntaxNode): string | null {
  return call.childForFieldName("function")?.text.replace(/\s+/g, "").replace(/^.*::/, "") ?? null;
}

export function findAcceptSinListenIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const acceptCalls = findCalls(tree.rootNode, "accept");
  if (acceptCalls.length === 0) return findings;

  const definiciones = definicionesDeFuncionesPropias(tree.rootNode);
  const hayListenEnFichero = findCalls(tree.rootNode, "listen").length > 0;

  // ¿La función propia `nombre` llama a listen(), directamente o a través de
  // otras funciones propias? Se memoriza por nombre; marcar `false` antes de
  // recorrer el cuerpo corta la recursión.
  const llamaAListen = new Map<string, boolean>();
  function funcionLlamaAListen(nombre: string): boolean {
    const memo = llamaAListen.get(nombre);
    if (memo !== undefined) return memo;
    llamaAListen.set(nombre, false);
    const def = definiciones.get(nombre);
    let resultado = false;
    if (def) {
      resultado =
        findCalls(def, "listen").length > 0 ||
        todasLasLlamadas(def).some((c) => {
          const n = nombreLlamado(c);
          return !!n && definiciones.has(n) && funcionLlamaAListen(n);
        });
    }
    llamaAListen.set(nombre, resultado);
    return resultado;
  }

  for (const acceptCall of acceptCalls) {
    const fn = enclosingFunction(acceptCall);
    if (!fn) continue;

    const listenAntes = findCalls(fn, "listen").some((c) => c.startIndex < acceptCall.startIndex);
    if (listenAntes) continue;

    const funcionPropiaAntes = todasLasLlamadas(fn).some((c) => {
      if (c.startIndex >= acceptCall.startIndex) return false;
      const n = nombreLlamado(c);
      return !!n && definiciones.has(n) && funcionLlamaAListen(n);
    });
    if (funcionPropiaAntes) continue;

    const socket = acceptCall.childForFieldName("arguments")?.namedChildren[0];
    if (socket?.type === "identifier" && hayListenEnFichero) {
      const decl = declaracionVigente(socket, socket.text);
      if (decl?.type === "parameter_declaration") continue;
    }

    findings.push({
      startIndex: acceptCall.startIndex,
      endIndex: acceptCall.endIndex,
      message: "El socket de conexión no se ha iniciado como servidor.",
    });
  }

  return findings;
}
