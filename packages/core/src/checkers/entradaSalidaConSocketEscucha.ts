import Parser from "web-tree-sitter";
import { ampliarConAlias, definicionesDeFuncionesPropias } from "./aliasTracking";
import { nombresDeclarados } from "./scopeResolution";
import { VARIANTES_READ_N, VARIANTES_WRITE_N } from "./funcionesDeES";

// Regla: usar el socket de ESCUCHA (el que se le pasa a accept()) para
// leer/escribir con el cliente (read/read_n/write/write_n/send/recv), en
// vez del socket que devuelve accept() para esa conexión concreta.
//
// Diseño clave: no hace falta rastrear cómo se creó el socket de escucha
// (con socket(), recibido por parámetro, variable global...) — basta con
// mirar el PROPIO primer argumento de accept(fd, ...): ese `fd` es, por
// definición, el socket de escucha en esa llamada, venga de donde venga.
//
// AMPLIACIÓN 1 (alias intra-función): si el estudiante copia el
// descriptor a otra variable antes de usarlo mal (`int aux = sd; read(aux,
// ...)`), ahora sí se detecta — se amplía el nombre "peligroso" con copias
// directas de identificador a identificador, después del accept().
//
// AMPLIACIÓN 2 (paso a una función propia): pasar el socket de escucha (o
// un alias suyo) como argumento a una función DEFINIDA en el fichero,
// después del accept(), solo se avisa si esa función lo usa para E/S. Se
// mira dentro de la función llamada: el parámetro que recibe el socket, o
// una copia directa suya, aparece como descriptor en una de las funciones
// de E/S, o se pasa a su vez a otra función propia que lo hace (en cadena,
// memorizado por función y posición del parámetro; mientras se calcula, se
// da por hecho que no hay E/S). Pasarlo solo para compararlo, cerrarlo o
// vigilarlo con poll() no avisa: son usos legítimos del socket de escucha.
// Las funciones de biblioteca (close, poll, setsockopt...) nunca tienen
// function_definition en el fichero, así que no entran en este caso.
// LÍMITE CONOCIDO: si el socket se guarda en un vector, una estructura o una
// variable global y la E/S se hace a través de ahí, no se sigue.
// IMPORTANTE: el orden respecto a accept() se respeta igual que en la
// ampliación 1 — solo se avisa si la llamada ocurre DESPUÉS del accept().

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

interface AcceptCall {
  listenSocketName: string;
  startIndex: number;
}

function findAcceptCalls(root: Parser.SyntaxNode): AcceptCall[] {
  const results: AcceptCall[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      if (func && /(^|::)accept$/.test(func.text)) {
        const args = n.childForFieldName("arguments");
        const first = args?.namedChildren[0];
        if (first?.type === "identifier") {
          results.push({ listenSocketName: first.text, startIndex: n.startIndex });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return results;
}

// Familia B′: un socket de escucha es TCP, así que recvfrom/sendto no pintan aquí.
const IO_FUNCS = ["read", ...VARIANTES_READ_N, "write", ...VARIANTES_WRITE_N, "send", "recv"];

/** Nombre del parámetro en la posición `i` de una definición de función, o
 * null si no existe o no tiene nombre. */
function nombreDeParametro(fnDef: Parser.SyntaxNode, i: number): string | null {
  let decl: Parser.SyntaxNode | null = fnDef.childForFieldName("declarator");
  while (decl && decl.type !== "function_declarator") decl = decl.childForFieldName("declarator");
  const params = (decl?.childForFieldName("parameters")?.namedChildren ?? []).filter(
    (p) => p.type === "parameter_declaration"
  );
  return params[i] ? nombresDeclarados(params[i])[0] ?? null : null;
}

/** Línea (1, 2, ...) de la primera E/S que una función propia hace con su
 * parámetro en la posición `i`, directamente, a través de una copia directa
 * suya o pasándolo a otra función propia que la hace. null si no hay
 * evidencia de E/S. */
function creaUsoParaES(definiciones: Map<string, Parser.SyntaxNode>) {
  const memo = new Map<string, number | null>();
  function usoParaES(nombre: string, i: number): number | null {
    const clave = `${nombre}#${i}`;
    if (memo.has(clave)) return memo.get(clave)!;
    memo.set(clave, null);
    const def = definiciones.get(nombre);
    const parametro = def ? nombreDeParametro(def, i) : null;
    let linea: number | null = null;
    if (def && parametro) {
      const alias = ampliarConAlias(def, new Set([parametro]), -1);
      const esAlias = (n: Parser.SyntaxNode | undefined) => n?.type === "identifier" && alias.has(n.text);
      function walk(n: Parser.SyntaxNode) {
        if (linea !== null) return;
        if (n.type === "call_expression") {
          const llamada = n.childForFieldName("function")?.text.replace(/^.*::/, "");
          const args = n.childForFieldName("arguments")?.namedChildren ?? [];
          if (llamada && IO_FUNCS.includes(llamada) && esAlias(args[0])) {
            linea = n.startPosition.row + 1;
            return;
          }
          if (llamada && definiciones.has(llamada) && !IO_FUNCS.includes(llamada)) {
            for (let k = 0; k < args.length && linea === null; k++) {
              if (esAlias(args[k])) linea = usoParaES(llamada, k);
            }
            if (linea !== null) return;
          }
        }
        for (const child of n.namedChildren) walk(child);
      }
      walk(def);
    }
    memo.set(clave, linea);
    return linea;
  }
  return usoParaES;
}

export function findEntradaSalidaConSocketEscuchaIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const definiciones = definicionesDeFuncionesPropias(tree.rootNode);
  const usoParaES = creaUsoParaES(definiciones);

  function walkFunctions(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") {
      const accepts = findAcceptCalls(n);
      if (accepts.length > 0) {
        const earliestPerName = new Map<string, number>();
        for (const a of accepts) {
          const prev = earliestPerName.get(a.listenSocketName);
          if (prev === undefined || a.startIndex < prev) earliestPerName.set(a.listenSocketName, a.startIndex);
        }

        // Para cada nombre base, su conjunto de alias (incluyéndose a sí
        // mismo) y a qué nombre base / posición de accept() corresponde.
        const aliasANombreBase = new Map<string, { base: string; acceptPos: number }>();
        for (const [base, pos] of earliestPerName) {
          const alias = ampliarConAlias(n, new Set([base]), pos);
          for (const nombre of alias) aliasANombreBase.set(nombre, { base, acceptPos: pos });
        }

        function walkForUsos(m: Parser.SyntaxNode) {
          if (m.type === "call_expression") {
            const func = m.childForFieldName("function");
            const bare = func?.text.replace(/^.*::/, "");
            const args = m.childForFieldName("arguments");

            // Caso 1: lectura/escritura directa (read/write/send/recv...)
            if (func && bare && IO_FUNCS.includes(bare)) {
              const first = args?.namedChildren[0];
              if (first?.type === "identifier") {
                const info = aliasANombreBase.get(first.text);
                if (info && m.startIndex > info.acceptPos) {
                  const nota = first.text !== info.base ? ` (alias de ${info.base})` : "";
                  findings.push({
                    startIndex: first.startIndex,
                    endIndex: first.endIndex,
                    message:
                      `${first.text}${nota} es el socket de conexión, no el socket de datos que habla ` +
                      `con un cliente concreto. Revisa qué descriptor le corresponde a ${bare}() aquí.`,
                  });
                }
              }
            }

            // Caso 2: paso como argumento a una función definida en el
            // fichero que lo usa para E/S (ver AMPLIACIÓN 2).
            if (func && bare && definiciones.has(bare) && !IO_FUNCS.includes(bare)) {
              const argumentos = args?.namedChildren ?? [];
              argumentos.forEach((arg, k) => {
                if (arg.type !== "identifier") return;
                const info = aliasANombreBase.get(arg.text);
                if (!info || m.startIndex <= info.acceptPos) return;
                const linea = usoParaES(bare, k);
                if (linea === null) return;
                const nota = arg.text !== info.base ? ` (alias de ${info.base})` : "";
                findings.push({
                  startIndex: arg.startIndex,
                  endIndex: arg.endIndex,
                  message:
                    `${arg.text}${nota} es el socket de conexión, y ${bare}() lo usa para leer o ` +
                    `escribir (línea ${linea}). Para hablar con el cliente se usa el socket de ` +
                    `datos devuelto por accept().`,
                });
              });
            }
          }
          for (const child of m.namedChildren) walkForUsos(child);
        }
        walkForUsos(n);
      }
    }
    for (const child of n.namedChildren) walkFunctions(child);
  }
  walkFunctions(tree.rootNode);

  return findings;
}
