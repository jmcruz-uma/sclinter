import Parser from "web-tree-sitter";
import { quitarCasts } from "./estructurasEnLlamadas";
import { declaracionVigente } from "./scopeResolution";

// Regla: `if (sd = socket(...) < 0)`, sin los paréntesis de la asignación. La
// comparación tiene más precedencia que la asignación, así que en sd no se
// guarda el descriptor, sino el resultado de comparar, que es 0 o 1. Si
// socket() funciona, sd vale 0, que es la entrada estándar, y todo lo que se
// lea después de sd se queda esperando al teclado. Con fork() el pid queda a 0
// en los dos procesos, y no se puede distinguir al padre del hijo.
//
// Nivel 1, bug mecánico: el mensaje explica el problema entero. El compilador
// ayuda poco. g++ sin opciones no dice nada, y con -Wall solo avisa si no hay
// ningún paréntesis de más: calla con `if ((sd = socket(...) < 0))` y con
// `int sd = socket(...) < 0;`.
//
// SOLO LLAMADAS QUE DEVUELVEN UN DESCRIPTOR O UN PID. Ese valor hace falta
// después, y al guardar el resultado de comparar se pierde siempre, así que no
// hay que adivinar qué se quería hacer. Quedan fuera a propósito:
//   - bind(), listen(), connect() y las demás que solo dicen si han fallado:
//     guardar 0 o 1 y mirarlo después funciona (`int mal = bind(...) < 0;`);
//   - read(), write() y sus variantes: `int ok = read_n(...) == 4;` es
//     correcto, y distinguirlo de `while ((n = read(...) > 0))`, que pierde el
//     número de bytes, exigiría mirar para qué se usa n.
//
// Si el destino es un bool, no faltan unos paréntesis, pero el descriptor se
// pierde igual, y el mensaje aconseja guardarlo antes en otra variable. Con
// fork() y un bool no avisa esta regla, porque ya lo hace SC56, que trata el
// resultado de fork() que se compara sin guardarlo.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const DEVUELVEN_DESCRIPTOR = new Set(["socket", "accept", "accept4", "open", "dup"]);
const COMPARACIONES: Record<string, (a: number, b: number) => boolean> = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

/** Una comparación de una llamada cuyo resultado se guarda en `destino`. */
export interface ComparacionGuardada {
  /** La asignación o el declarador, que es donde se coloca el aviso. */
  asignacion: Parser.SyntaxNode;
  destino: Parser.SyntaxNode;
  comparacion: Parser.SyntaxNode;
  esBool: boolean;
}

function sinParentesis(n: Parser.SyntaxNode | null): Parser.SyntaxNode | null {
  let cur = n;
  while (cur?.type === "parenthesized_expression" && cur.namedChildCount === 1) cur = cur.namedChildren[0];
  return cur;
}

function nombreLlamado(call: Parser.SyntaxNode): string {
  return (call.childForFieldName("function")?.text ?? "").replace(/\s+/g, "").replace(/^(::|std::)/, "");
}

/** ¿Declara `decl` una variable de tipo bool? */
const declaraBool = (decl: Parser.SyntaxNode | null) =>
  /^(bool|_Bool)$/.test(decl?.childForFieldName("type")?.text ?? "");

/** Si `n` guarda el resultado de una comparación (`v = a < b`, o la
 * declaración `int v = a < b`), con o sin paréntesis alrededor de la
 * comparación, la devuelve. */
export function comparacionGuardada(n: Parser.SyntaxNode): ComparacionGuardada | null {
  let destino: Parser.SyntaxNode | null = null;
  let valor: Parser.SyntaxNode | null = null;
  let esBool = false;
  if (n.type === "assignment_expression" && n.childForFieldName("operator")?.text === "=") {
    destino = n.childForFieldName("left");
    valor = n.childForFieldName("right");
    if (destino?.type === "identifier") esBool = declaraBool(declaracionVigente(n, destino.text));
  } else if (n.type === "init_declarator") {
    destino = n.childForFieldName("declarator");
    valor = n.childForFieldName("value");
    esBool = declaraBool(n.parent);
  }
  const comparacion = sinParentesis(valor);
  if (!destino || comparacion?.type !== "binary_expression") return null;
  if (!((comparacion.childForFieldName("operator")?.text ?? "") in COMPARACIONES)) return null;
  return { asignacion: n, destino, comparacion, esBool };
}

/** El valor de un literal entero pequeño (`0`, `-1`), o NaN. */
function literal(n: Parser.SyntaxNode): number {
  const t = n.text.replace(/[\s()]/g, "");
  return /^-?\d$/.test(t) ? Number(t) : NaN;
}

export function findComparacionGuardadaComoDescriptorIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  const findings: Finding[] = [];

  function revisa(n: Parser.SyntaxNode) {
    const g = comparacionGuardada(n);
    if (!g) return;
    const izq = g.comparacion.childForFieldName("left");
    const der = g.comparacion.childForFieldName("right");
    if (!izq || !der) return;
    const llamadaEn = (x: Parser.SyntaxNode) => {
      const c = quitarCasts(x);
      if (c.type !== "call_expression") return null;
      const f = nombreLlamado(c);
      return DEVUELVEN_DESCRIPTOR.has(f) || f === "fork" ? f : null;
    };
    const aLaIzquierda = llamadaEn(izq);
    const f = aLaIzquierda ?? llamadaEn(der);
    if (!f || (f === "fork" && g.esBool)) return;

    const v = g.destino.text;
    const op = g.comparacion.childForFieldName("operator")!.text;
    const otro = aLaIzquierda ? der : izq;
    const k = literal(otro);
    // Lo que queda guardado si la llamada devuelve `valor`.
    const guardado = (valor: number) =>
      Number(aLaIzquierda ? COMPARACIONES[op](valor, k) : COMPARACIONES[op](k, valor));

    let consecuencia = "";
    if (f === "fork") {
      // El padre recibe un pid, que siempre es mayor que el literal; el hijo, 0.
      consecuencia =
        !Number.isNaN(k) && guardado(1000) === guardado(0)
          ? ` Si fork() funciona, ${v} vale ${guardado(0)} en el padre y en el hijo, así que después no se puede ` +
            `distinguir a uno del otro.`
          : ` El padre se queda sin el identificador del hijo y no podrá esperarlo con waitpid() ni enviarle ` +
            `señales con kill().`;
    } else if (!Number.isNaN(k) && k <= 2 && !g.esBool) {
      // Los descriptores 0, 1 y 2 ya están ocupados: el nuevo es 3 o más.
      consecuencia =
        guardado(3) === 0
          ? ` Si ${f}() funciona, ${v} vale 0, que es la entrada estándar, normalmente el teclado.`
          : ` Si ${f}() funciona, ${v} vale 1, que es la salida estándar, normalmente la pantalla.`;
    }

    const que = f === "fork" ? "el identificador de proceso" : "el descriptor";
    const suelta = n.type === "init_declarator" || n.parent?.type === "expression_statement";
    const corregida = `(${v} = ${f}(${f === "fork" ? "" : "..."}))`;
    const arreglo = g.esBool
      ? `Para no perderlo, guarda primero en una variable int lo que devuelve ${f}() y compárala después.`
      : suelta
        ? `Guarda primero en ${v} lo que devuelve ${f}() y compara ${v} después, en otra instrucción.`
        : `Para guardar ${que} y compararlo después, pon la asignación entre paréntesis: ` +
          (aLaIzquierda ? `${corregida} ${op} ${otro.text}.` : `${otro.text} ${op} ${corregida}.`);

    findings.push({
      startIndex: n.startIndex,
      endIndex: n.endIndex,
      message:
        `La comparación se hace antes que la asignación, así que ${v} no guarda ${que} que devuelve ${f}(), ` +
        `sino el resultado de comparar.${consecuencia} ${arreglo}`,
    });
  }

  (function walk(n: Parser.SyntaxNode) {
    revisa(n);
    for (const h of n.namedChildren) walk(h);
  })(tree.rootNode);
  return findings;
}
