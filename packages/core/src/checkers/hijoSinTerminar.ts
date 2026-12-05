import Parser from "web-tree-sitter";
import { definicionesDeFuncionesPropias } from "./aliasTracking";

// Regla: la rama del hijo (`if (pid == 0) { ... }`, `if (!pid)`, etc.,
// donde `pid` viene de fork()) no termina con exit()/_exit()/return como
// última sentencia. Si además ese `if` está anidado dentro de un bucle
// que contiene la propia llamada a fork(), es un error grave: el hijo
// puede volver a la cabecera del bucle y llamar otra vez a fork() (bomba
// de procesos, jerarquía completamente descontrolada).
//
// Si el `if` NO está dentro de ese tipo de bucle, depende de qué encuentre
// el hijo al salir de su rama (ver `loQueSigue`):
//   - si lo primero que encuentra es exit()/_exit() (con cualquier argumento
//     que no llame a otra función), NO se avisa, esté o no en main: el proceso
//     termina sin ejecutar nada más. Una función propia que no vuelve NO cuenta
//     aquí, aunque sí cuente dentro de la rama: antes de terminar puede ejecutar
//     otro código (un close(), un printf()...), y detrás del `if` ese código
//     no es del hijo;
//   - en main, tampoco si lo primero que encuentra es un `return` sin llamadas
//     o el final de main;
//   - si encuentra código (cualquier sentencia, incluido un close() o un
//     `return` que llama a una función), se avisa diciendo desde qué línea lo
//     ejecutará también el hijo;
//   - en otro caso (vuelve a quien llamó a la función, o el `if` está dentro
//     de algo que no se modela), se avisa con un mensaje más suave.
//
// ANÁLISIS DE TERMINACIÓN (`alwaysExits`): no basta con mirar la última
// sentencia — se comprueba recursivamente si la rama del hijo termina por
// TODOS los caminos. Cuenta como terminación:
//   - exit()/_exit()/return (y lo que venga detrás es código muerto);
//   - un if/else CON else donde todas las ramas terminan (cadenas else-if
//     incluidas);
//   - un bucle infinito sin break que escape: while(1)/while(true),
//     for(;;), do{...}while(1) — el hijo nunca cae por el final.
// Se IGNORAN los comentarios: en tree-sitter son nodos `comment` dentro de
// `namedChildren`, y sin filtrarlos un `exit(0); // ...` tomaba el comentario
// como última sentencia y avisaba de más (falso positivo real del conjunto de pruebas).
//   - una llamada a una función PROPIA del fichero que no vuelve nunca
//     (`hijo(...)` cuyo cuerpo acaba en exit() o en un bucle infinito).
//     Para decidir si una función vuelve se usa el mismo análisis con dos
//     cambios, porque dentro de una función auxiliar `return` VUELVE a quien
//     la llamó: un return no cuenta como terminación, y un bucle infinito
//     solo cuenta si no tiene ningún return dentro. Se memoriza por nombre;
//     mientras se calcula (recursión), se da por hecho que la función vuelve.
// LÍMITE DELIBERADO: un bucle CON condición (while(cond)/for(cond)) se
// considera que puede caer por el final. Es a propósito: si el hijo sirve y
// luego cae al bucle de fork del padre, es justo el fork-bomb que hay que
// cazar. No se modela si la condición es siempre cierta ni la alcanzabilidad
// real de un break.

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

/** ¿La condición de este if_statement identifica la rama del hijo para `name`? */
function isChildCondition(ifStmt: Parser.SyntaxNode, name: string): boolean {
  const clause = ifStmt.childForFieldName("condition");
  const inner = clause?.namedChildren[0];
  if (!inner) return false;
  const text = inner.text.replace(/\s+/g, "");
  return (
    text === `${name}==0` ||
    text === `0==${name}` ||
    text === `!${name}`
  );
}

/** namedChildren sin los nodos `comment` (tree-sitter los incluye). */
function realChildren(node: Parser.SyntaxNode): Parser.SyntaxNode[] {
  return node.namedChildren.filter((c) => c.type !== "comment");
}

/** Contexto del análisis de terminación.
 *  - `aceptaReturn`: true en la rama del hijo (un return termina el proceso
 *    en el caso que se analiza); false al decidir si una función auxiliar
 *    vuelve (ahí un return vuelve a quien la llamó).
 *  - `noVuelve`: ¿la función propia con ese nombre no vuelve nunca? */
interface Contexto {
  aceptaReturn: boolean;
  noVuelve: (nombre: string) => boolean;
}

/** ¿Es una sentencia de terminación directa (return, exit()/_exit() o una
 * llamada a una función propia que no vuelve nunca)? */
function isTermination(stmt: Parser.SyntaxNode, ctx: Contexto): boolean {
  if (stmt.type === "return_statement") return ctx.aceptaReturn;
  if (stmt.type === "expression_statement") {
    const expr = realChildren(stmt)[0];
    if (expr?.type === "call_expression") {
      const func = expr.childForFieldName("function");
      if (func && /(^|::)(exit|_exit)$/.test(func.text)) return true;
      if (func?.type === "identifier" && ctx.noVuelve(func.text)) return true;
    }
  }
  return false;
}

/** ¿Hay algún return dentro de este subárbol? (Las lambdas no cuentan: su
 * return sale de la lambda, no de la función que se analiza.) */
function contieneReturn(node: Parser.SyntaxNode): boolean {
  if (node.type === "return_statement") return true;
  if (node.type === "lambda_expression") return false;
  return node.namedChildren.some(contieneReturn);
}

/** ¿Hay un break que escape de ESTE bucle (no dentro de un bucle/switch
 * anidado, que lo capturaría antes)? */
function hasEscapingBreak(loopBody: Parser.SyntaxNode): boolean {
  let found = false;
  function walk(n: Parser.SyntaxNode, depth: number) {
    if (found) return;
    if (n.type === "break_statement" && depth === 0) {
      found = true;
      return;
    }
    const anida = ["while_statement", "for_statement", "do_statement", "for_range_loop", "switch_statement"].includes(
      n.type
    );
    for (const child of n.namedChildren) walk(child, depth + (anida ? 1 : 0));
  }
  walk(loopBody, 0);
  return found;
}

/** ¿Bucle infinito del que el hijo no sale cayendo por el final?
 * while(1)/while(true), for(;;), do{...}while(1), sin break que escape. */
function isInfiniteLoop(stmt: Parser.SyntaxNode): boolean {
  const body = stmt.childForFieldName("body");
  if (!body || hasEscapingBreak(body)) return false;
  const condIsTrue = (): boolean => {
    const cond = stmt.childForFieldName("condition");
    const value = cond?.namedChildren[0];
    const t = value?.text.replace(/\s+/g, "");
    return t === "true" || t === "1";
  };
  if (stmt.type === "while_statement" || stmt.type === "do_statement") return condIsTrue();
  if (stmt.type === "for_statement") return !stmt.childForFieldName("condition"); // for(;;)
  return false;
}

/** ¿Este nodo termina por TODOS los caminos (el hijo no cae por el final)? */
function alwaysExits(node: Parser.SyntaxNode, ctx: Contexto): boolean {
  switch (node.type) {
    case "compound_statement":
      // Si alguna sentencia termina incondicionalmente, lo que sigue es
      // código muerto y el bloque entero termina.
      return realChildren(node).some((c) => alwaysExits(c, ctx));
    case "return_statement":
      return ctx.aceptaReturn;
    case "expression_statement":
      return isTermination(node, ctx);
    case "if_statement": {
      const consequence = node.childForFieldName("consequence");
      const alternative = node.childForFieldName("alternative");
      if (!consequence || !alternative) return false; // sin else, un camino cae
      const cuerpoElse =
        alternative.type === "else_clause" ? realChildren(alternative)[0] : alternative;
      return !!cuerpoElse && alwaysExits(consequence, ctx) && alwaysExits(cuerpoElse, ctx);
    }
    case "while_statement":
    case "for_statement":
    case "do_statement":
      return isInfiniteLoop(node) && (ctx.aceptaReturn || !contieneReturn(node));
    default:
      return false;
  }
}

/** ¿Es `fn` la función main? */
function esMain(fn: Parser.SyntaxNode): boolean {
  let d: Parser.SyntaxNode | null = fn.childForFieldName("declarator");
  while (d && d.type !== "identifier") d = d.childForFieldName("declarator");
  return d?.text === "main";
}

/** ¿Es una sentencia vacía (`;`) o un comentario? */
function esVacia(n: Parser.SyntaxNode): boolean {
  return n.type === "comment" || (n.type === "expression_statement" && n.namedChildCount === 0);
}

const BUCLES = ["while_statement", "for_statement", "do_statement", "for_range_loop"];

/** Qué encuentra el hijo al salir de su rama sin terminar:
 *  - "termina": exit()/_exit() (ver `terminaElProceso`), en cualquier
 *    función; o, si la función es main, un `return` sin llamadas o el final
 *    de main. El proceso acaba sin ejecutar nada más.
 *  - un nodo: lo primero que ejecuta después de su rama. Es una sentencia
 *    posterior al `if`, un `return` que llama a alguna función (la llamada
 *    también la hace el hijo), o la cabecera de un bucle que lo contiene.
 *  - "vuelve": llega al final de una función que no es main, o a un `return`
 *    sin llamadas en ella, y vuelve a quien la llamó.
 *  - "desconocido": el `if` está dentro de algo que no se modela (un `switch`,
 *    un `try`, una lambda...).
 * Al terminar la rama termina también la cadena if/else entera, y si esa
 * cadena está dentro de otro `if` o de un bloque, se sigue por lo que venga
 * detrás de ellos. */
function loQueSigue(
  ifStmt: Parser.SyntaxNode,
  fn: Parser.SyntaxNode,
  terminaElProceso: (stmt: Parser.SyntaxNode) => boolean
): "termina" | "vuelve" | "desconocido" | Parser.SyntaxNode {
  const enMain = esMain(fn);
  let cur = ifStmt;
  for (;;) {
    const p = cur.parent;
    if (!p) return "desconocido";
    if (p.type === "function_definition") return enMain ? "termina" : "vuelve";
    if (p.type === "if_statement" || p.type === "else_clause") {
      cur = p;
      continue;
    }
    if (BUCLES.includes(p.type)) return p;
    if (p.type !== "compound_statement") return "desconocido";
    const hermanos = p.namedChildren;
    const i = hermanos.findIndex((h) => h.startIndex === cur.startIndex && h.endIndex === cur.endIndex);
    const siguiente = hermanos.slice(i + 1).find((h) => !esVacia(h));
    if (!siguiente) {
      cur = p;
      continue;
    }
    if (siguiente.type === "return_statement" && !contieneLlamada(siguiente)) {
      return enMain ? "termina" : "vuelve";
    }
    if (terminaElProceso(siguiente)) return "termina";
    return siguiente;
  }
}

function contieneLlamada(n: Parser.SyntaxNode): boolean {
  if (n.type === "call_expression") return true;
  return n.namedChildren.some(contieneLlamada);
}

function findAncestorLoops(node: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const loops: Parser.SyntaxNode[] = [];
  let n: Parser.SyntaxNode | null = node.parent;
  while (n) {
    if (["while_statement", "for_statement", "do_statement"].includes(n.type)) loops.push(n);
    n = n.parent;
  }
  return loops;
}

function containsForkCall(root: Parser.SyntaxNode): boolean {
  let found = false;
  function walk(n: Parser.SyntaxNode) {
    if (found) return;
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      if (func && /(^|::)fork$/.test(func.text)) found = true;
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return found;
}

export function findHijoSinTerminarIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  // ¿Una función propia no vuelve nunca a quien la llama?
  const definiciones = definicionesDeFuncionesPropias(tree.rootNode);
  const memoNoVuelve = new Map<string, boolean>();
  function noVuelve(nombre: string): boolean {
    const previo = memoNoVuelve.get(nombre);
    if (previo !== undefined) return previo;
    memoNoVuelve.set(nombre, false);
    const cuerpo = definiciones.get(nombre)?.childForFieldName("body");
    const resultado = !!cuerpo && alwaysExits(cuerpo, { aceptaReturn: false, noVuelve });
    memoNoVuelve.set(nombre, resultado);
    return resultado;
  }
  const ctxRamaDelHijo: Contexto = { aceptaReturn: true, noVuelve };
  // exit()/_exit() como sentencia suelta y sin otras llamadas en sus argumentos
  // (`exit(limpiar())` ejecutaría limpiar() también en el hijo). El `return` se
  // trata aparte, porque solo termina el proceso en main.
  function terminaElProceso(stmt: Parser.SyntaxNode): boolean {
    if (stmt.type !== "expression_statement") return false;
    const llamada = realChildren(stmt)[0];
    if (llamada?.type !== "call_expression") return false;
    const func = llamada.childForFieldName("function");
    if (!func || !/(^|::)(exit|_exit)$/.test(func.text)) return false;
    const args = llamada.childForFieldName("arguments");
    return !args || !contieneLlamada(args);
  }

  function walkFunctions(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") {
      const forkVars = forkVarNames(n);
      if (forkVars.size > 0) {
        function walkIfs(m: Parser.SyntaxNode) {
          if (m.type === "if_statement") {
            for (const name of forkVars) {
              if (!isChildCondition(m, name)) continue;
              const consequence = m.childForFieldName("consequence");
              if (!consequence) continue;
              if (alwaysExits(consequence, ctxRamaDelHijo)) continue;

              const dangerousLoop = findAncestorLoops(m).some((loop) => containsForkCall(loop));
              const sigue = dangerousLoop ? "desconocido" : loQueSigue(m, n, terminaElProceso);
              // El hijo cae al return de main (o al final de main) sin ejecutar
              // nada más: el proceso termina igual.
              if (sigue === "termina") continue;
              let message: string;
              if (dangerousLoop) {
                message =
                  `El hijo (rama donde ${name} es 0) no termina explícitamente y este ` +
                  `bloque está dentro de un bucle que hace fork(), por lo que el hijo ` +
                  `puede volver también a hacer fork. Añade exit() al final de la rama del ` +
                  `hijo (o return, si estás en main()).`;
              } else if (typeof sigue !== "string") {
                message =
                  `El proceso hijo puede salir de su rama sin pasar por exit() ni por return, ` +
                  `y entonces ejecutará también el código que viene a partir de la línea ` +
                  `${sigue.startPosition.row + 1}. Añade exit() al final de la rama del hijo ` +
                  `(o return, si estás en main()).`;
              } else {
                message =
                  `El hijo (rama donde ${name} es 0) no termina explícitamente con exit() ` +
                  `(o con return, si estás en main()). Revisa si eso es intencionado.`;
              }
              findings.push({
                startIndex: m.startIndex,
                endIndex: m.childForFieldName("condition")!.endIndex,
                message,
              });
            }
          }
          for (const child of m.namedChildren) walkIfs(child);
        }
        walkIfs(n);
      }
    }
    for (const child of n.namedChildren) walkFunctions(child);
  }
  walkFunctions(tree.rootNode);

  return findings;
}
