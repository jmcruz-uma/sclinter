import Parser from "web-tree-sitter";

// Regla (concepto, perfil «nombra»: el mensaje nombra el concepto sin dar la
// solución): una llamada a poll() o select() que no se vuelve a hacer cuando
// es interrumpida, en un fichero que instala alguna manejadora de señal.
//
// Cuando se ejecuta una manejadora mientras el proceso está bloqueado en
// poll() o select(), la llamada vuelve con -1 y errno == EINTR. Con estas dos
// funciones ocurre siempre, aunque la manejadora se haya instalado con
// SA_RESTART (signal(7)). Sin manejadoras no ocurre nunca: una señal ignorada,
// o cuya acción por defecto es ignorarla, se descarta sin interrumpir, y una
// cuya acción por defecto es terminar el proceso no deja nada que tratar. Por
// eso la regla exige alguna manejadora instalada en el fichero.
//
// TRATAMIENTO CORRECTO: se comprueban las dos cosas (el resultado es -1 y
// errno vale EINTR) y entonces se vuelve a llamar o se retorna de una función
// propia que no sea main (salir de main es terminar el programa). Se reconoce:
//   1. un bucle que contiene la llamada y cuya condición se cumple siempre que
//      se cumplan las dos comprobaciones:
//        do { r = poll(...); } while (r < 0 && errno == EINTR);
//   2. una acción a la que solo se llega cumpliéndose las dos comprobaciones,
//      que pueden estar en un mismo `if`, en `if` anidados o en la condición de
//      un `while`/`for` que la contiene (cualquier anidamiento cuenta como un
//      AND). Las acciones son: volver a llamar a poll()/select(), un `continue`
//      en un bucle que contiene la llamada, o un `return` fuera de main:
//        if (r < 0) { if (errno == EINTR) continue; ... }
//        while (r < 0) { if (errno == EINTR) r = select(...); else ... }
//        if (r < 0 && errno == EINTR) return EVENTO_SENAL;
//   3. la forma negada: dentro de un bucle que contiene la llamada, un `if` sin
//      `else` cuya condición es la negación de las dos comprobaciones, de modo
//      que si hay interrupción no se procesa nada y el bucle vuelve a llamar:
//        while (!fin) { r = poll(...); if (r != -1 || errno != EINTR) {...} }
//        if (!(r == -1 && errno == EINTR)) {...}
//      La negación se reconoce con `||` (`!= -1` o `>= 0`, y `errno != EINTR`,
//      en cualquier orden) o con `!` delante de las dos comprobaciones.
// «El resultado es -1» es `r == -1` o `r < 0` (en cualquier orden, con la
// variable que recibe el resultado, con la propia llamada o con la asignación
// entre paréntesis); «errno vale EINTR» es `errno == EINTR` en cualquier orden.
// En la condición, un `||` vale si alguna alternativa garantiza la repetición, y
// un `&&` con más condiciones que las dos se acepta (beneficio de la duda).
// Mirar solo errno, sin el resultado, no basta: errno conserva su valor aunque
// la llamada termine bien. Cualquier otra cosa (comparar con !=, mencionar EINTR
// sin repetir la llamada) avisa.
//
// Cuenta como manejadora instalada:
//   - signal(S, h) con h distinto de SIG_IGN y SIG_DFL;
//   - sigaction(...), salvo que en el fichero todo lo que se asigna a
//     sa_handler sea SIG_IGN o SIG_DFL y no se use sa_sigaction.
// Se mira el fichero entero, no qué proceso instala la manejadora.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const LLAMADAS = ["poll", "select"];

function nombreLlamado(call: Parser.SyntaxNode): string | undefined {
  return call.childForFieldName("function")?.text.replace(/\s+/g, "").replace(/^.*::/, "");
}

function enclosingFunction(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

function recorrer(root: Parser.SyntaxNode, visita: (n: Parser.SyntaxNode) => void): void {
  visita(root);
  for (const child of root.namedChildren) recorrer(child, visita);
}

function esDisposicionPorDefecto(texto: string): boolean {
  return /^&?\s*(SIG_IGN|SIG_DFL)$/.test(texto.replace(/\s+/g, ""));
}

/** ¿Instala el fichero alguna manejadora de señal? */
function instalaManejadora(root: Parser.SyntaxNode): boolean {
  let conSignal = false;
  let usaSigaction = false;
  let sigactionConManejadora = false;
  recorrer(root, (n) => {
    if (n.type === "call_expression") {
      const nombre = nombreLlamado(n);
      if (nombre === "signal") {
        const manejadora = n.childForFieldName("arguments")?.namedChildren[1];
        if (manejadora && !esDisposicionPorDefecto(manejadora.text)) conSignal = true;
      } else if (nombre === "sigaction") {
        usaSigaction = true;
      }
    }
    if (n.type === "field_expression" || n.type === "field_designator") {
      const campo = n.type === "field_expression" ? n.childForFieldName("field")?.text : n.namedChildren[0]?.text;
      if (campo === "sa_sigaction") sigactionConManejadora = true;
      if (campo === "sa_handler") {
        const asignacion = n.parent;
        const valor =
          asignacion?.type === "assignment_expression"
            ? asignacion.childForFieldName("right")
            : asignacion?.type === "initializer_pair"
              ? asignacion.childForFieldName("value")
              : null;
        if (!valor || !esDisposicionPorDefecto(valor.text)) sigactionConManejadora = true;
      }
    }
  });
  return conSignal || (usaSigaction && sigactionConManejadora);
}

const BUCLES = ["do_statement", "while_statement", "for_statement"];

function sinParentesis(n: Parser.SyntaxNode | null | undefined): Parser.SyntaxNode | null {
  let x = n ?? null;
  while (x && (x.type === "parenthesized_expression" || x.type === "condition_clause") && x.namedChildren[0]) {
    x = x.namedChildren[0];
  }
  return x;
}

function mismoNodo(a: Parser.SyntaxNode, b: Parser.SyntaxNode): boolean {
  return a.startIndex === b.startIndex && a.endIndex === b.endIndex;
}

function esMenosUno(n: Parser.SyntaxNode | null): boolean {
  return !!n && n.text.replace(/\s+/g, "") === "-1";
}

function esCero(n: Parser.SyntaxNode | null): boolean {
  return !!n && n.type === "number_literal" && n.text === "0";
}

/** Nombre de la variable que recibe el resultado de la llamada, si lo hay. */
function variableDelResultado(llamada: Parser.SyntaxNode): string | null {
  let p = llamada.parent;
  while (p && p.type === "parenthesized_expression") p = p.parent;
  if (p?.type === "assignment_expression" && p.childForFieldName("operator")?.text === "=") {
    const izq = p.childForFieldName("left");
    return izq?.type === "identifier" ? izq.text : null;
  }
  if (p?.type === "init_declarator") {
    const decl = p.childForFieldName("declarator");
    return decl?.type === "identifier" ? decl.text : null;
  }
  return null;
}

/** ¿Es `n` el resultado de la llamada: la variable que lo recibe, la propia
 * llamada o la asignación que la contiene? */
function esElResultado(n: Parser.SyntaxNode | null, llamada: Parser.SyntaxNode, variable: string | null): boolean {
  const x = sinParentesis(n);
  if (!x) return false;
  if (mismoNodo(x, llamada)) return true;
  if (x.type === "identifier" && variable !== null && x.text === variable) return true;
  if (x.type === "assignment_expression") {
    const der = sinParentesis(x.childForFieldName("right"));
    return !!der && mismoNodo(der, llamada);
  }
  return false;
}

/** ¿Es `n` una comprobación de que el resultado es -1 (`== -1` o `< 0`)? */
function compruebaError(n: Parser.SyntaxNode | null, llamada: Parser.SyntaxNode, variable: string | null): boolean {
  const x = sinParentesis(n);
  if (x?.type !== "binary_expression") return false;
  const op = x.childForFieldName("operator")?.text;
  const izq = x.childForFieldName("left");
  const der = x.childForFieldName("right");
  if (op === "==") {
    return (esElResultado(izq, llamada, variable) && esMenosUno(sinParentesis(der))) ||
      (esElResultado(der, llamada, variable) && esMenosUno(sinParentesis(izq)));
  }
  if (op === "<") return esElResultado(izq, llamada, variable) && esCero(sinParentesis(der));
  if (op === ">") return esElResultado(der, llamada, variable) && esCero(sinParentesis(izq));
  return false;
}

/** ¿Es `n` la negación de «el resultado es -1» (`!= -1` o `>= 0`)? */
function niegaError(n: Parser.SyntaxNode | null, llamada: Parser.SyntaxNode, variable: string | null): boolean {
  const x = sinParentesis(n);
  if (x?.type !== "binary_expression") return false;
  const op = x.childForFieldName("operator")?.text;
  const izq = x.childForFieldName("left");
  const der = x.childForFieldName("right");
  if (op === "!=") {
    return (esElResultado(izq, llamada, variable) && esMenosUno(sinParentesis(der))) ||
      (esElResultado(der, llamada, variable) && esMenosUno(sinParentesis(izq)));
  }
  if (op === ">=") return esElResultado(izq, llamada, variable) && esCero(sinParentesis(der));
  if (op === "<=") return esElResultado(der, llamada, variable) && esCero(sinParentesis(izq));
  return false;
}

/** ¿Es `n` la comprobación `errno != EINTR` (en cualquier orden)? */
function niegaEintr(n: Parser.SyntaxNode | null): boolean {
  const x = sinParentesis(n);
  if (x?.type !== "binary_expression" || x.childForFieldName("operator")?.text !== "!=") return false;
  const a = sinParentesis(x.childForFieldName("left"))?.text;
  const b = sinParentesis(x.childForFieldName("right"))?.text;
  return (a === "errno" && b === "EINTR") || (a === "EINTR" && b === "errno");
}

/** Términos de una cadena de || (sin paréntesis). */
function terminosO(n: Parser.SyntaxNode | null): Parser.SyntaxNode[] {
  const x = sinParentesis(n);
  if (x?.type === "binary_expression" && x.childForFieldName("operator")?.text === "||") {
    return [...terminosO(x.childForFieldName("left")), ...terminosO(x.childForFieldName("right"))];
  }
  return x ? [x] : [];
}

/** ¿Es la condición la negación de las dos comprobaciones? */
function esNegacionDeLasDos(cond: Parser.SyntaxNode | null, llamada: Parser.SyntaxNode, variable: string | null): boolean {
  const x = sinParentesis(cond);
  if (!x) return false;
  if (x.type === "unary_expression" && x.childForFieldName("operator")?.text === "!") {
    const t = terminosY(x.childForFieldName("argument"));
    return t.some((y) => compruebaError(y, llamada, variable)) && t.some((y) => compruebaEintr(y));
  }
  const t = terminosO(x);
  return t.length === 2 && t.some((y) => niegaError(y, llamada, variable)) && t.some((y) => niegaEintr(y));
}

/** ¿Es `n` la comprobación `errno == EINTR` (en cualquier orden)? */
function compruebaEintr(n: Parser.SyntaxNode | null): boolean {
  const x = sinParentesis(n);
  if (x?.type !== "binary_expression" || x.childForFieldName("operator")?.text !== "==") return false;
  const a = sinParentesis(x.childForFieldName("left"))?.text;
  const b = sinParentesis(x.childForFieldName("right"))?.text;
  return (a === "errno" && b === "EINTR") || (a === "EINTR" && b === "errno");
}

/** Términos de una cadena de && (sin paréntesis). */
function terminosY(n: Parser.SyntaxNode | null): Parser.SyntaxNode[] {
  const x = sinParentesis(n);
  if (x?.type === "binary_expression" && x.childForFieldName("operator")?.text === "&&") {
    return [...terminosY(x.childForFieldName("left")), ...terminosY(x.childForFieldName("right"))];
  }
  return x ? [x] : [];
}

/** ¿Se cumple la condición siempre que el resultado sea -1 y errno valga
 * EINTR? Un || vale si alguna alternativa lo garantiza; un && tiene que
 * contener las dos comprobaciones (otros términos se aceptan). */
function garantizaRepeticion(cond: Parser.SyntaxNode | null, llamada: Parser.SyntaxNode, variable: string | null): boolean {
  const x = sinParentesis(cond);
  if (!x) return false;
  if (x.type === "binary_expression" && x.childForFieldName("operator")?.text === "||") {
    return garantizaRepeticion(x.childForFieldName("left"), llamada, variable) ||
      garantizaRepeticion(x.childForFieldName("right"), llamada, variable);
  }
  const terminos = terminosY(x);
  return terminos.some((t) => compruebaError(t, llamada, variable)) && terminos.some((t) => compruebaEintr(t));
}

function contiene(padre: Parser.SyntaxNode, hijo: Parser.SyntaxNode): boolean {
  return hijo.startIndex >= padre.startIndex && hijo.endIndex <= padre.endIndex;
}

/** Condiciones que se cumplen al llegar a `nodo` dentro de `fn`: las de los
 * `if` en cuya rama «entonces» está, y las de los `while`/`for` en cuyo cuerpo
 * está. (Las del `do-while` no: se comprueban después del cuerpo.) */
function guardasDe(nodo: Parser.SyntaxNode, fn: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const guardas: Parser.SyntaxNode[] = [];
  let hijo: Parser.SyntaxNode = nodo;
  let p: Parser.SyntaxNode | null = nodo.parent;
  while (p && !mismoNodo(p, fn)) {
    if (p.type === "if_statement") {
      const entonces = p.childForFieldName("consequence");
      const c = p.childForFieldName("condition");
      if (entonces && c && contiene(entonces, hijo)) guardas.push(c);
    } else if (p.type === "while_statement" || p.type === "for_statement") {
      const cuerpo = p.childForFieldName("body");
      const c = p.childForFieldName("condition");
      if (cuerpo && c && contiene(cuerpo, hijo)) guardas.push(c);
    }
    hijo = p;
    p = p.parent;
  }
  return guardas;
}

function nombreDeFuncion(fn: Parser.SyntaxNode): string | null {
  let d: Parser.SyntaxNode | null = fn.childForFieldName("declarator");
  while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator");
  return d?.childForFieldName("declarator")?.text ?? null;
}

/** ¿Se trata la interrupción de la llamada? (Ver TRATAMIENTO CORRECTO en la
 * cabecera.) */
function seTrata(llamada: Parser.SyntaxNode, fn: Parser.SyntaxNode): boolean {
  const variable = variableDelResultado(llamada);
  const esMain = nombreDeFuncion(fn) === "main";
  const cumpleLasDos = (guardas: Parser.SyntaxNode[]) => {
    const terminos = guardas.flatMap((c) => terminosY(c));
    return terminos.some((t) => compruebaError(t, llamada, variable)) && terminos.some((t) => compruebaEintr(t));
  };
  let tratada = false;
  recorrer(fn, (n) => {
    if (tratada) return;
    // Forma 1: bucle que contiene la llamada con la condición adecuada.
    if (BUCLES.includes(n.type) && contiene(n, llamada) &&
        garantizaRepeticion(n.childForFieldName("condition"), llamada, variable)) {
      tratada = true;
      return;
    }
    // Forma 3: la forma negada, dentro de un bucle que contiene la llamada.
    if (n.type === "if_statement" && !n.childForFieldName("alternative") &&
        esNegacionDeLasDos(n.childForFieldName("condition"), llamada, variable)) {
      let bucle: Parser.SyntaxNode | null = n.parent;
      while (bucle && !BUCLES.includes(bucle.type)) bucle = bucle.parent;
      if (bucle && contiene(bucle, llamada)) {
        tratada = true;
        return;
      }
    }
    // Forma 2: acción a la que solo se llega con las dos comprobaciones.
    let accion = false;
    if (n.type === "continue_statement") {
      let bucle: Parser.SyntaxNode | null = n.parent;
      while (bucle && !BUCLES.includes(bucle.type)) bucle = bucle.parent;
      accion = !!bucle && contiene(bucle, llamada);
    } else if (n.type === "return_statement") {
      accion = !esMain;
    } else if (n.type === "call_expression") {
      const nombre = nombreLlamado(n);
      accion = !!nombre && LLAMADAS.includes(nombre);
    }
    if (accion && cumpleLasDos(guardasDe(n, fn))) tratada = true;
  });
  return tratada;
}

export function findPollSinTratarEintrIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  if (!instalaManejadora(tree.rootNode)) return findings;

  recorrer(tree.rootNode, (n) => {
    if (n.type !== "call_expression") return;
    const nombre = nombreLlamado(n);
    if (!nombre || !LLAMADAS.includes(nombre)) return;
    const fn = enclosingFunction(n);
    if (!fn || seTrata(n, fn)) return;
    findings.push({
      startIndex: n.startIndex,
      endIndex: n.endIndex,
      message: `${nombre}() devuelve -1 con EINTR cuando se maneja una señal, y hay que tenerlo en cuenta.`,
    });
  });

  return findings;
}
