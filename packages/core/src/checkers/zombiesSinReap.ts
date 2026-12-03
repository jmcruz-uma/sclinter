import Parser from "web-tree-sitter";
import { definicionesDeFuncionesPropias } from "./aliasTracking";

// Regla: el fichero llama a fork() en algún punto pero no hay ningún
// wait()/waitpid() que ejecute el padre, ni un signal(SIGCHLD/SIGCLD,
// SIG_IGN).
//
// Importante: un wait()/waitpid() dentro de la propia rama del hijo
// (`if (pid == 0) { wait(...); ... }`) NO cuenta como reaping válido —
// el hijo esperando a sus propios hijos (que normalmente no tiene) no
// evita que EL PADRE deje zombis al hijo actual. Se detectó este caso
// como falso negativo real durante el desarrollo y se corrigió: antes
// solo comprobaba presencia en cualquier punto de la función, sin mirar
// en qué rama estaba.
//
// EXCEPCIÓN (falso positivo real observado): recoger a
// los hijos DENTRO de la manejadora de SIGCHLD es un modo válido —y de
// hecho el más idiomático— de evitar zombis, aunque el wait()/waitpid()
// quede en otra función distinta de la que hace el fork():
//   void manejadora(int){ wait(0); }
//   ...
//   signal(SIGCHLD, manejadora);
//   pid_t pid = fork();
// Antes se avisaba aquí porque la regla solo buscaba wait/waitpid dentro
// de la función del fork, y el mensaje ("no se ve wait()/waitpid()") era
// además factualmente falso. Ahora: si hay un signal(SIGCHLD/SIGCLD, H)
// donde H es una manejadora definida en el fichero cuyo cuerpo llama a
// wait()/waitpid(), no se avisa. MATIZ conocido y aceptado (decisión del
// profesor, 2026-07-25): un wait(0) suelto en la manejadora, sin bucle
// con WNOHANG, puede recoger menos hijos que señales lleguen coalescidas
// —un bug más fino—, pero eso es harina de otro costal que "no hay
// reaping en absoluto"; ante la duda, silencio antes que ruido. Solo se
// reconoce el registro vía signal(); sigaction() queda fuera de alcance,
// coherente con el resto de la regla.
//
// WAIT EN OTRA FUNCIÓN PROPIA: es habitual repartir el padre en funciones
// (`main` hace el fork() y llama a `padre()`, que llama a wait(); o
// `padre()` llama a `crearHijo()`, que hace el fork(), y luego a wait()).
// Un wait()/waitpid() o un signal(SIGCHLD, SIG_IGN) en otra función propia
// cuenta, con estas excepciones:
//   - la función la ejecuta SOLO EL HIJO: todas sus llamadas están dentro
//     de una rama del hijo, o dentro de otra función que ejecuta solo el
//     hijo. Es el mismo caso que el wait() escrito en la propia rama:
//       void atender(int c) { ...; wait(NULL); exit(0); }
//       ... if (pid == 0) atender(c);      // el padre no espera nunca
//   - la función no se usa en ningún sitio del fichero (y no es `main`), o
//     solo se usa desde funciones que tampoco ejecuta el padre: el padre
//     no llega a ejecutar ese wait().
//   - la función es la manejadora de una señal distinta de SIGCHLD
//     (`signal(SIGTERM, h)`): se ejecuta cuando llega esa señal, que no
//     tiene relación con que termine un hijo, así que un wait() ahí no
//     espera a los hijos de forma fiable (la manejadora de SIGCHLD tiene su
//     propio tratamiento, más arriba).
//     Caso real: el padre hace kill(pid, SIGTERM) y la manejadora, que
//     ejecuta el hijo, llama a wait() sin tener hijos que esperar.
// Si la función se usa de cualquier otra forma sin llamarla directamente
// (como puntero, o pasada a un hilo), no se puede saber quién la ejecuta y
// su wait() cuenta.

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

function findCalls(root: Parser.SyntaxNode, names: string[]): Parser.SyntaxNode[] {
  const calls: Parser.SyntaxNode[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (bare && names.includes(bare)) calls.push(n);
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return calls;
}

function hasSigchldIgnore(root: Parser.SyntaxNode): boolean {
  let found = false;
  function walk(n: Parser.SyntaxNode) {
    if (found) return;
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (bare === "signal") {
        const args = n.childForFieldName("arguments");
        const a0 = args?.namedChildren[0];
        const a1 = args?.namedChildren[1];
        if (
          a0?.type === "identifier" && ["SIGCHLD", "SIGCLD"].includes(a0.text) &&
          a1?.type === "identifier" && a1.text === "SIG_IGN"
        ) {
          found = true;
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return found;
}

/** Nombre de una definición de función (el identificador de su declarador). */
function functionDefName(fnDef: Parser.SyntaxNode): string | null {
  let cur: Parser.SyntaxNode | null = fnDef.childForFieldName("declarator");
  while (cur && cur.type !== "identifier") {
    cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
  }
  return cur?.type === "identifier" ? cur.text : null;
}

/** Nombres de manejadora registrados para SIGCHLD/SIGCLD vía signal(SIG, H),
 * excluyendo SIG_IGN/SIG_DFL (que no son funciones propias). */
function sigchldHandlerNames(root: Parser.SyntaxNode): Set<string> {
  const names = new Set<string>();
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (bare === "signal") {
        const args = n.childForFieldName("arguments");
        const a0 = args?.namedChildren[0];
        const a1 = args?.namedChildren[1];
        if (
          a0?.type === "identifier" && ["SIGCHLD", "SIGCLD"].includes(a0.text) &&
          a1?.type === "identifier" && !["SIG_IGN", "SIG_DFL"].includes(a1.text)
        ) {
          names.add(a1.text);
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return names;
}

/** ¿Hay una manejadora de SIGCHLD (registrada con signal) cuyo cuerpo llama
 * a wait()/waitpid()? Recoger en la manejadora es reaping válido aunque la
 * llamada esté en otra función distinta de la del fork(). */
function hasSigchldHandlerThatReaps(root: Parser.SyntaxNode): boolean {
  const handlers = sigchldHandlerNames(root);
  if (handlers.size === 0) return false;
  let reaps = false;
  function walk(n: Parser.SyntaxNode) {
    if (reaps) return;
    if (n.type === "function_definition") {
      const name = functionDefName(n);
      if (name && handlers.has(name) && findCalls(n, ["wait", "waitpid"]).length > 0) {
        reaps = true;
        return;
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return reaps;
}

/** Nombres asignados desde fork() dentro de la función. */
function forkVarNames(functionNode: Parser.SyntaxNode): Set<string> {
  const names = new Set<string>();
  function isForkCall(n: Parser.SyntaxNode | null): boolean {
    if (!n || n.type !== "call_expression") return false;
    const func = n.childForFieldName("function");
    return !!func && /(^|::)fork$/.test(func.text);
  }
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "init_declarator") {
      const declarator = n.childForFieldName("declarator");
      const value = n.childForFieldName("value");
      if (declarator?.type === "identifier" && isForkCall(value)) names.add(declarator.text);
    }
    if (n.type === "assignment_expression") {
      const left = n.childForFieldName("left");
      const right = n.childForFieldName("right");
      if (left?.type === "identifier" && isForkCall(right)) names.add(left.text);
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(functionNode);
  return names;
}

function isChildCondition(ifStmt: Parser.SyntaxNode, name: string): boolean {
  const clause = ifStmt.childForFieldName("condition");
  const inner = clause?.namedChildren[0];
  if (!inner) return false;
  const text = inner.text.replace(/\s+/g, "");
  return text === `${name}==0` || text === `0==${name}` || text === `!${name}`;
}

/** ¿Está `node` anidado dentro de una rama de hijo (if (pid==0) {...}) para alguno de `forkVars`? */
function isInsideChildBranch(node: Parser.SyntaxNode, forkVars: Set<string>): boolean {
  let n: Parser.SyntaxNode | null = node.parent;
  while (n) {
    if (n.type === "if_statement") {
      const consequence = n.childForFieldName("consequence");
      // ¿node cuelga de la rama "then" (no de un "else")? Los objetos Node
      // de web-tree-sitter no tienen identidad de referencia estable entre
      // distintas llamadas a .parent/childForFieldName (=== puede fallar
      // para "el mismo" nodo sintáctico) — se compara por posición.
      let isInConsequence = false;
      if (consequence) {
        let m: Parser.SyntaxNode | null = node;
        while (m) {
          if (m.startIndex === consequence.startIndex && m.endIndex === consequence.endIndex) {
            isInConsequence = true;
            break;
          }
          if (m.startIndex === n.startIndex && m.endIndex === n.endIndex) break; // llegamos al propio if sin encontrarlo
          m = m.parent;
        }
      }
      if (isInConsequence) {
        for (const name of forkVars) {
          if (isChildCondition(n, name)) return true;
        }
      }
    }
    n = n.parent;
  }
  return false;
}

/** ¿Hay en `fn` un wait()/waitpid() fuera de la rama del hijo, o un
 * signal(SIGCHLD, SIG_IGN)? */
function esperaALosHijosEn(fn: Parser.SyntaxNode): boolean {
  const forkVars = forkVarNames(fn);
  return (
    findCalls(fn, ["wait", "waitpid"]).some((w) => !isInsideChildBranch(w, forkVars)) ||
    hasSigchldIgnore(fn)
  );
}

/** ¿Es `id` la manejadora en un `signal(S, id)` con S distinta de SIGCHLD? */
function esManejadoraDeOtraSenal(id: Parser.SyntaxNode): boolean {
  const args = id.parent;
  const llamada = args?.parent;
  if (args?.type !== "argument_list" || llamada?.type !== "call_expression") return false;
  const nombre = llamada.childForFieldName("function")?.text.replace(/^.*::/, "");
  if (nombre !== "signal") return false;
  const [senal, manejadora] = args.namedChildren;
  return (
    manejadora?.startIndex === id.startIndex &&
    !!senal &&
    !["SIGCHLD", "SIGCLD"].includes(senal.text)
  );
}

/** ¿Puede ejecutar el padre cada función propia del fichero? Ver el
 * comentario de cabecera, WAIT EN OTRA FUNCIÓN PROPIA. */
function clasificadorDeUso(
  root: Parser.SyntaxNode,
  definiciones: Map<string, Parser.SyntaxNode>
): (nombre: string) => boolean {
  // Apariciones de cada nombre de función propia que no son su declarador
  // (ni en la definición ni en un prototipo).
  const usos = new Map<string, Parser.SyntaxNode[]>();
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "identifier" && definiciones.has(n.text) && n.parent?.type !== "function_declarator") {
      const lista = usos.get(n.text) ?? [];
      lista.push(n);
      usos.set(n.text, lista);
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);

  const memo = new Map<string, boolean>();
  function puedeEjecutarlaElPadre(nombre: string): boolean {
    const previo = memo.get(nombre);
    if (previo !== undefined) return previo;
    // Mientras se calcula (recursión), ante la duda, la puede ejecutar el padre.
    memo.set(nombre, true);
    const resultado =
      nombre === "main" ||
      (usos.get(nombre) ?? []).some((id) => {
        const llamada = id.parent;
        const esLlamadaDirecta =
          llamada?.type === "call_expression" &&
          llamada.childForFieldName("function")?.startIndex === id.startIndex;
        if (!esLlamadaDirecta) {
          // Manejadora de otra señal: su wait() no espera a los hijos de forma fiable.
          // Cualquier otro uso (puntero, hilo...): no se sabe quién la ejecuta.
          return !esManejadoraDeOtraSenal(id);
        }
        const contenedora = enclosingFunction(llamada!);
        if (!contenedora) return true;
        if (isInsideChildBranch(llamada!, forkVarNames(contenedora))) return false;
        const nombreContenedora = functionDefName(contenedora);
        if (!nombreContenedora || !definiciones.has(nombreContenedora)) return true;
        return puedeEjecutarlaElPadre(nombreContenedora);
      });
    memo.set(nombre, resultado);
    return resultado;
  }
  return puedeEjecutarlaElPadre;
}

export function findZombiesSinReapIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const forkCalls = findCalls(tree.rootNode, ["fork"]);

  // El reaping en una manejadora de SIGCHLD es global al proceso: se
  // comprueba una sola vez sobre todo el fichero, no por función.
  const handlerReaps = hasSigchldHandlerThatReaps(tree.rootNode);

  // wait()/waitpid() o signal(SIGCHLD, SIG_IGN) en otra función propia que
  // puede ejecutar el padre.
  const definiciones = definicionesDeFuncionesPropias(tree.rootNode);
  const puedeEjecutarlaElPadre = clasificadorDeUso(tree.rootNode, definiciones);
  const funcionesQueEsperan = [...definiciones]
    .filter(([nombre, def]) => puedeEjecutarlaElPadre(nombre) && esperaALosHijosEn(def))
    .map(([, def]) => def.startIndex);

  const byFunction = new Map<number, Parser.SyntaxNode[]>();
  for (const call of forkCalls) {
    const fn = enclosingFunction(call);
    if (!fn) continue;
    const list = byFunction.get(fn.startIndex) ?? [];
    list.push(call);
    byFunction.set(fn.startIndex, list);
  }

  for (const [, calls] of byFunction) {
    const fn = enclosingFunction(calls[0])!;
    const esperaOtraFuncion = funcionesQueEsperan.some((inicio) => inicio !== fn.startIndex);
    if (esperaALosHijosEn(fn) || esperaOtraFuncion || handlerReaps) continue;

    for (const forkCall of calls) {
      findings.push({
        startIndex: forkCall.startIndex,
        endIndex: forkCall.endIndex,
        message:
          "No se ha encontrado ninguna llamada a wait(), waitpid() o signal(SIGCHLD, " +
          "SIG_IGN) que ejecute el proceso padre. Es posible que los procesos hijos " +
          "queden zombies.",
      });
    }
  }

  return findings;
}
