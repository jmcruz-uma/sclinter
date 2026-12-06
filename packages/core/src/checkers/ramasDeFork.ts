import Parser from "web-tree-sitter";
import { funcionContenedora } from "./scopeResolution";

// Helper COMPARTIDO (no es una regla): reconocer, dentro de una función, las
// variables que reciben el resultado de fork() y las ramas que ejecuta solo el
// hijo. Lo usan las reglas que necesitan saber si un fragmento de código lo
// ejecuta el padre o solo el hijo.
//
// Cada metodología separa al hijo de una forma, y todas deben reconocerse:
//
//   if (pid == 0) { hijo }            if (!pid) { hijo }
//   if (pid > 0) { padre } else { hijo }
//   if (pid != 0) { padre } else { hijo }      if (pid) { padre } else { hijo }
//   if (pid < 0) { error } else if (pid == 0) { hijo } else { padre }
//   if (pid < 0) { error } else if (pid > 0) { padre } else { hijo }
//   switch (pid) { case 0: hijo ... }
//   if ((pid = fork()) == 0) { hijo }
//   pids[i] = fork(); if (pids[i] == 0) { hijo }      (elemento o campo)
//   if (fork() == 0) { hijo }                         (sin guardar el resultado)
//
// Para ello se recorre la cadena if / else if / else entera llevando la cuenta
// de qué valores de la variable pueden llegar a cada rama: negativo (fork()
// falló y sigue solo el padre), cero (el hijo) o positivo (el padre). Una rama
// es del hijo si puede llegar el cero y no puede llegar ningún positivo. El
// negativo no se exige descartado porque es habitual no comprobar el fallo de
// fork(): en `if (pid > 0) { ... } else { ... }` el else es la rama del hijo.
//
// Una condición que no compara la variable con un número (una condición
// compuesta con && o ||, una llamada...) corta la cuenta: esa rama y las que
// vienen detrás en la cadena no se reconocen, y su código se trata como si
// pudiera ejecutarlo el padre. En un switch, si el case 0 no acaba en break,
// el hijo sigue por el case siguiente; eso lo tiene que tratar quien use la
// rama (el cuerpo es solo el del case 0).

/** Lo que ejecuta solo el hijo. */
export interface RamaDelHijo {
  /** El bloque de la rama: el `then` o el `else` de un if, o el case_statement
   * del `case 0` de un switch. */
  cuerpo: Parser.SyntaxNode;
  /** La sentencia a la que pertenece la rama: el if_statement cuyo then o else
   * es, o el switch_statement. Lo que ejecuta el hijo al salir de la rama es
   * lo que viene detrás de ella (o de la cadena if / else if entera). */
  sentencia: Parser.SyntaxNode;
  /** La variable de fork() que se compara. */
  variable: string;
  /** Dónde se marca un aviso sobre la rama: del `if` al final de su condición,
   * el `else`, o la etiqueta `case 0`. */
  inicio: number;
  fin: number;
}

/** ¿Es `n` una llamada a fork()? */
function esLlamadaAFork(n: Parser.SyntaxNode | null): boolean {
  if (!n || n.type !== "call_expression") return false;
  const func = n.childForFieldName("function");
  return !!func && /(^|::)fork$/.test(func.text);
}

/** ¿Puede `n` guardar el resultado de fork()? Una variable, un elemento de
 * array (`pids[i]`) o un campo (`hijos[i].pid`). */
function esLugar(n: Parser.SyntaxNode): boolean {
  return n.type === "identifier" || n.type === "subscript_expression" || n.type === "field_expression";
}

/** El texto de un lugar sin espacios, para compararlo: `pids [ i ]` y
 * `pids[i]` son el mismo. */
function textoDelLugar(n: Parser.SyntaxNode): string {
  return n.text.replace(/\s+/g, "");
}

/** Nombre que se usa para la propia llamada cuando el resultado de fork() no
 * se guarda y se compara directamente (`if (fork() == 0)`). */
export const FORK_SIN_GUARDAR = "fork()";

/** Nombres de las variables (o elementos o campos) que reciben el resultado
 * de fork() dentro de la función: `pid_t pid = fork();`, `pid = fork();`,
 * `pids[i] = fork();`. */
export function variablesDeFork(funcion: Parser.SyntaxNode): Set<string> {
  const nombres = new Set<string>();
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "init_declarator") {
      const declarator = n.childForFieldName("declarator");
      const value = n.childForFieldName("value");
      if (declarator?.type === "identifier" && esLlamadaAFork(value)) nombres.add(declarator.text);
    }
    if (n.type === "assignment_expression") {
      const left = n.childForFieldName("left");
      const right = n.childForFieldName("right");
      if (left && esLugar(left) && esLlamadaAFork(right)) nombres.add(textoDelLugar(left));
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(funcion);
  return nombres;
}

export type Clase = "negativo" | "cero" | "positivo";
const TODAS: Clase[] = ["negativo", "cero", "positivo"];

/** ¿Es `n` la variable `nombre` (o el elemento o campo con ese texto), sola,
 * entre paréntesis o recibiendo un valor que cumple `esOrigen` (por defecto,
 * el resultado de fork(), como en `(pid = fork())`)? Con FORK_SIN_GUARDAR,
 * ¿es `n` la propia llamada a fork()? */
function esLaVariable(
  n: Parser.SyntaxNode | null,
  nombre: string,
  esOrigen: (valor: Parser.SyntaxNode | null) => boolean = esLlamadaAFork
): boolean {
  while (n?.type === "parenthesized_expression") n = n.namedChildren[0] ?? null;
  if (!n) return false;
  if (nombre === FORK_SIN_GUARDAR) return esLlamadaAFork(n);
  if (esLugar(n)) return textoDelLugar(n) === nombre;
  if (n.type === "assignment_expression" && n.childForFieldName("operator")?.text === "=") {
    const izq = n.childForFieldName("left");
    return !!izq && textoDelLugar(izq) === nombre && esOrigen(n.childForFieldName("right"));
  }
  return false;
}

/** Valor de un literal entero (`0`, `-1`, `1`), o null. */
function valorEntero(n: Parser.SyntaxNode | null): number | null {
  while (n?.type === "parenthesized_expression") n = n.namedChildren[0] ?? null;
  if (!n) return null;
  if (n.type === "number_literal" && /^-?\d+$/.test(n.text)) return Number(n.text);
  if (n.type === "unary_expression" && n.childForFieldName("operator")?.text === "-") {
    const v = valorEntero(n.childForFieldName("argument"));
    return v === null ? null : -v;
  }
  return null;
}

/** ¿Hay algún valor de la clase `c` que cumpla (o, con `cumple` falso, que no
 * cumpla) `x op k`? Cada clase se representa con valores de sus extremos y
 * alrededor de k. */
function claseSatisface(c: Clase, op: string, k: number, cumple: boolean): boolean {
  const candidatos =
    c === "cero" ? [0] : c === "negativo" ? [-1, k - 1, k, k + 1].filter((x) => x < 0) : [1, k - 1, k, k + 1].filter((x) => x > 0);
  if (c === "negativo") candidatos.push(Number.MIN_SAFE_INTEGER);
  if (c === "positivo") candidatos.push(Number.MAX_SAFE_INTEGER);
  const evalua = (x: number) =>
    op === "==" ? x === k : op === "!=" ? x !== k : op === "<" ? x < k : op === "<=" ? x <= k : op === ">" ? x > k : x >= k;
  return candidatos.some((x) => evalua(x) === cumple);
}

const INVERSO: Record<string, string> = { "==": "==", "!=": "!=", "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

/** Clases de valores de `nombre` con las que la condición puede ser cierta y
 * con las que puede ser falsa, o null si la condición no compara `nombre` con
 * un número. Sirve para cualquier variable entera; `esOrigen` dice qué
 * valores asignados dentro de la condición se reconocen, como en
 * `(pid = fork()) == 0` (ver esLaVariable). */
export function clasesDeLaCondicion(
  condicion: Parser.SyntaxNode | null,
  nombre: string,
  esOrigen: (valor: Parser.SyntaxNode | null) => boolean = esLlamadaAFork
): { cierta: Set<Clase>; falsa: Set<Clase> } | null {
  let c = condicion?.type === "condition_clause" ? condicion.namedChildren[0] ?? null : condicion;
  while (c?.type === "parenthesized_expression") c = c.namedChildren[0] ?? null;
  if (!c) return null;
  if (esLaVariable(c, nombre, esOrigen)) {
    return { cierta: new Set(["negativo", "positivo"]), falsa: new Set(["cero"]) };
  }
  if (c.type === "unary_expression" && c.childForFieldName("operator")?.text === "!") {
    if (!esLaVariable(c.childForFieldName("argument"), nombre, esOrigen)) return null;
    return { cierta: new Set(["cero"]), falsa: new Set(["negativo", "positivo"]) };
  }
  if (c.type !== "binary_expression") return null;
  let op = c.childForFieldName("operator")?.text ?? "";
  if (!(op in INVERSO)) return null;
  const izq = c.childForFieldName("left");
  const der = c.childForFieldName("right");
  let k: number | null;
  if (esLaVariable(izq, nombre, esOrigen)) k = valorEntero(der);
  else if (esLaVariable(der, nombre, esOrigen)) {
    k = valorEntero(izq);
    op = INVERSO[op];
  } else return null;
  if (k === null) return null;
  return {
    cierta: new Set(TODAS.filter((cl) => claseSatisface(cl, op, k!, true))),
    falsa: new Set(TODAS.filter((cl) => claseSatisface(cl, op, k!, false))),
  };
}

const esDelHijo = (clases: Set<Clase>) => clases.has("cero") && !clases.has("positivo");
const interseccion = (a: Set<Clase>, b: Set<Clase>) => new Set([...a].filter((x) => b.has(x)));

/** Las ramas de la función que ejecuta solo el hijo, para las variables de
 * fork() `variables` (por defecto, las de la propia función). */
export function ramasDelHijo(funcion: Parser.SyntaxNode, variables = variablesDeFork(funcion)): RamaDelHijo[] {
  const ramas: RamaDelHijo[] = [];
  // Además de las variables, la propia llamada cuando no se guarda.
  const nombres = [...variables, FORK_SIN_GUARDAR];

  function cadena(cabeza: Parser.SyntaxNode, nombre: string) {
    let quedan = new Set<Clase>(TODAS);
    let si: Parser.SyntaxNode | null = cabeza;
    while (si) {
      const condicion = si.childForFieldName("condition");
      const clases = clasesDeLaCondicion(condicion, nombre);
      if (!clases) return;
      const consequence = si.childForFieldName("consequence");
      if (consequence && esDelHijo(interseccion(quedan, clases.cierta))) {
        ramas.push({ cuerpo: consequence, sentencia: si, variable: nombre, inicio: si.startIndex, fin: condicion!.endIndex });
      }
      quedan = interseccion(quedan, clases.falsa);
      const alternativa: Parser.SyntaxNode | null = si.childForFieldName("alternative");
      const cuerpoElse: Parser.SyntaxNode | null =
        alternativa?.namedChildren.find((h: Parser.SyntaxNode) => h.type !== "comment") ?? null;
      if (!alternativa || !cuerpoElse) return;
      if (cuerpoElse.type === "if_statement") {
        // Con fork() sin guardar, cada condición de la cadena que lo llame
        // crearía otro proceso: solo se sigue la primera.
        if (nombre === FORK_SIN_GUARDAR) return;
        si = cuerpoElse;
        continue;
      }
      if (esDelHijo(quedan)) {
        ramas.push({
          cuerpo: cuerpoElse,
          sentencia: si,
          variable: nombre,
          inicio: alternativa.startIndex,
          fin: alternativa.child(0)!.endIndex,
        });
      }
      return;
    }
  }

  function walk(n: Parser.SyntaxNode) {
    // Cabeza de una cadena: un if que no es el `else if` de otro.
    if (n.type === "if_statement" && n.parent?.type !== "else_clause") {
      for (const nombre of nombres) cadena(n, nombre);
    }
    if (n.type === "switch_statement") {
      const valor = n.childForFieldName("condition")?.namedChildren[0] ?? null;
      const nombre = nombres.find((v) => esLaVariable(valor, v));
      const cuerpo = n.childForFieldName("body");
      if (nombre && cuerpo) {
        for (const caso of cuerpo.namedChildren) {
          if (caso.type !== "case_statement" || valorEntero(caso.childForFieldName("value")) !== 0) continue;
          ramas.push({ cuerpo: caso, sentencia: n, variable: nombre, inicio: caso.startIndex, fin: caso.childForFieldName("value")!.endIndex });
        }
      }
    }
    for (const h of n.namedChildren) walk(h);
  }
  walk(funcion);
  return ramas;
}

/** ¿Está `node` dentro de una rama que ejecuta solo el hijo, para alguna de
 * las variables de fork() `variables` de su función? */
export function dentroDeLaRamaDelHijo(node: Parser.SyntaxNode, variables: Set<string>): boolean {
  const funcion = funcionContenedora(node);
  if (!funcion) return false;
  return ramasDelHijo(funcion, variables).some(
    (r) => node.startIndex >= r.cuerpo.startIndex && node.endIndex <= r.cuerpo.endIndex
  );
}

/** ¿Hay alguna llamada a fork() dentro de `raiz`? */
export function contieneFork(raiz: Parser.SyntaxNode): boolean {
  if (esLlamadaAFork(raiz)) return true;
  return raiz.namedChildren.some(contieneFork);
}
