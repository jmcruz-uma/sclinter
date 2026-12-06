import Parser from "web-tree-sitter";

// Parte de la regla argc-argv-desajuste (SC31): un bucle `for` que recorre
// los argumentos con una variable cuyo límite es argc y que, en la última
// vuelta, lee argv más allá de argv[argc - 1].
//
//   for (int i = 1; i < argc; i++)  { ... argv[i + 1] ... }   // lee argv[argc]
//   for (int i = 1; i <= argc; i++) { ... argv[i] ... }       // lee argv[argc]
//
// argv[argc] existe, pero es el puntero nulo que cierra la lista, y lo que
// hay después ya está fuera del array.
//
// CÓMO RAZONA. De la condición del bucle sale el valor máximo de la
// variable dentro del cuerpo: con `i < argc + d` es argc + d - 1, y con
// `i <= argc + d` es argc + d (d es un literal, normalmente 0 o -1, y argc
// puede ir convertido, como en `(size_t)argc - 1`). La variable recorre
// todos los valores hasta ese máximo si el bucle la incrementa de uno en
// uno y el cuerpo no la toca, y en ese caso un acceso `argv[i + K]` llega a
// argv[argc + d - 1 + K] (o argv[argc + d + K]). Se avisa si ese índice es
// argc o mayor.
//
// No avisa:
//   - si el cuerpo modifica la variable, porque entonces no se sabe qué
//     valores toma;
//   - si la condición no es una comparación simple de la variable con argc,
//     o el incremento no es de uno en uno;
//   - si el acceso está protegido por algo que vuelve a mirar argc (un `if`,
//     un `?:`, o la parte izquierda de un `&&` o un `||`), como en
//     `if (i + 1 < argc) puerto = argv[i + 1];`;
//   - si el acceso está dentro de sizeof(), que no evalúa lo que tiene
//     dentro.
//
// Avisa una sola vez por bucle, en el primer acceso que se sale: el error es
// el límite del bucle, y repetirlo en cada acceso sería ruido.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const MAS_MENOS = new Set(["+", "-"]);

/** Si `n` es argc, quizá convertido o entre paréntesis, más o menos un
 * literal, devuelve ese literal (0 si no hay); si no, null. */
function desplazamientoSobreArgc(n: Parser.SyntaxNode | null): number | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text === "argc" ? 0 : null;
  if (n.type === "parenthesized_expression" && n.namedChildCount === 1) {
    return desplazamientoSobreArgc(n.namedChild(0));
  }
  if (n.type === "cast_expression") return desplazamientoSobreArgc(n.childForFieldName("value"));
  if (n.type === "binary_expression") {
    const op = n.childForFieldName("operator")?.type ?? "";
    if (!MAS_MENOS.has(op)) return null;
    const izq = n.childForFieldName("left");
    const der = n.childForFieldName("right");
    if (der?.type === "number_literal") {
      const d = desplazamientoSobreArgc(izq);
      const k = Number(der.text);
      if (d === null || !Number.isInteger(k)) return null;
      return op === "+" ? d + k : d - k;
    }
    if (op === "+" && izq?.type === "number_literal") {
      const d = desplazamientoSobreArgc(der);
      const k = Number(izq.text);
      if (d === null || !Number.isInteger(k)) return null;
      return d + k;
    }
  }
  return null;
}

/** Si `n` es `v`, `v + K`, `K + v` o `v - K` (quizá entre paréntesis),
 * devuelve K (con signo); si no, null. */
function desplazamientoSobreVariable(n: Parser.SyntaxNode | null, v: string): number | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text === v ? 0 : null;
  if (n.type === "parenthesized_expression" && n.namedChildCount === 1) {
    return desplazamientoSobreVariable(n.namedChild(0), v);
  }
  if (n.type === "binary_expression") {
    const op = n.childForFieldName("operator")?.type ?? "";
    const izq = n.childForFieldName("left");
    const der = n.childForFieldName("right");
    if (!MAS_MENOS.has(op)) return null;
    if (der?.type === "number_literal" && izq?.type === "identifier" && izq.text === v) {
      const k = Number(der.text);
      if (!Number.isInteger(k)) return null;
      return op === "+" ? k : -k;
    }
    if (op === "+" && izq?.type === "number_literal" && der?.type === "identifier" && der.text === v) {
      const k = Number(izq.text);
      return Number.isInteger(k) ? k : null;
    }
  }
  return null;
}

/** La variable del bucle y el valor máximo que toma dentro del cuerpo,
 * expresado como desplazamiento sobre argc; o null si la condición no es
 * una comparación simple de una variable con argc. */
function limiteDelBucle(cond: Parser.SyntaxNode | null): { v: string; max: number } | null {
  if (cond?.type !== "binary_expression") return null;
  let op = cond.childForFieldName("operator")?.type ?? "";
  let izq = cond.childForFieldName("left");
  let der = cond.childForFieldName("right");
  if (op === ">" || op === ">=") {
    [izq, der] = [der, izq];
    op = op === ">" ? "<" : "<=";
  }
  if (op !== "<" && op !== "<=") return null;
  if (izq?.type !== "identifier" || izq.text === "argc") return null;
  const d = desplazamientoSobreArgc(der);
  if (d === null) return null;
  return { v: izq.text, max: op === "<" ? d - 1 : d };
}

/** `v++`, `++v`, `v += 1` o `v = v + 1`. */
function incrementaDeUnoEnUno(upd: Parser.SyntaxNode | null, v: string): boolean {
  if (!upd) return false;
  if (upd.type === "update_expression") {
    return upd.childForFieldName("argument")?.text === v && upd.childForFieldName("operator")?.type === "++";
  }
  if (upd.type === "assignment_expression" && upd.childForFieldName("left")?.text === v) {
    const op = upd.childForFieldName("operator")?.type;
    const der = upd.childForFieldName("right");
    if (op === "+=") return der?.type === "number_literal" && Number(der.text) === 1;
    if (op === "=") return desplazamientoSobreVariable(der, v) === 1;
  }
  return false;
}

/** ¿Se asigna, incrementa o decrementa `v` en algún punto de `n`? */
function modificaVariable(n: Parser.SyntaxNode, v: string): boolean {
  for (const a of n.descendantsOfType("assignment_expression")) {
    if (a.childForFieldName("left")?.text === v) return true;
  }
  for (const u of n.descendantsOfType("update_expression")) {
    if (u.childForFieldName("argument")?.text === v) return true;
  }
  return false;
}

/** ¿El acceso, dentro del cuerpo del bucle, está dentro de sizeof() o bajo
 * algo que vuelve a comprobar argc? */
function protegidoONoEvaluado(acceso: Parser.SyntaxNode, cuerpo: Parser.SyntaxNode): boolean {
  const mencionaArgc = (n: Parser.SyntaxNode | null) => !!n && /\bargc\b/.test(n.text);
  let hijo = acceso;
  let cur = acceso.parent;
  while (cur && cur.id !== cuerpo.parent?.id) {
    if (cur.type === "sizeof_expression") return true;
    if (cur.type === "if_statement" || cur.type === "conditional_expression") {
      const cond = cur.childForFieldName("condition");
      if (cond?.id !== hijo.id && mencionaArgc(cond)) return true;
    }
    if (cur.type === "binary_expression") {
      const op = cur.childForFieldName("operator")?.type;
      if ((op === "&&" || op === "||") && cur.childForFieldName("right")?.id === hijo.id &&
          mencionaArgc(cur.childForFieldName("left"))) return true;
    }
    if (cur.id === cuerpo.id) break;
    hijo = cur;
    cur = cur.parent;
  }
  return false;
}

/** Los accesos a argv del cuerpo, con el nodo del índice: `argv[...]` y la
 * construcción entre paréntesis `std::string s(argv[i]);`, que el árbol
 * analiza como la declaración de una función con un parámetro de tipo
 * `argv` y declarador `[i]`. */
function accesosAArgv(cuerpo: Parser.SyntaxNode): { nodo: Parser.SyntaxNode; indice: Parser.SyntaxNode }[] {
  const out: { nodo: Parser.SyntaxNode; indice: Parser.SyntaxNode }[] = [];
  for (const s of cuerpo.descendantsOfType("subscript_expression")) {
    if (s.childForFieldName("argument")?.text !== "argv") continue;
    const lista = s.childForFieldName("indices");
    if (lista?.namedChildCount !== 1) continue;
    out.push({ nodo: s, indice: lista.namedChild(0)! });
  }
  for (const pd of cuerpo.descendantsOfType("parameter_declaration")) {
    const tipo = pd.childForFieldName("type");
    const decl = pd.childForFieldName("declarator");
    const size = decl?.type === "abstract_array_declarator" ? decl.childForFieldName("size") : null;
    if (tipo?.type !== "type_identifier" || tipo.text !== "argv" || !size) continue;
    const lista = pd.parent;
    const fd = lista?.parent;
    if (lista?.type !== "parameter_list" || fd?.type !== "function_declarator" ||
        fd.childForFieldName("parameters")?.id !== lista.id || fd.parent?.type !== "declaration") continue;
    out.push({ nodo: pd, indice: size });
  }
  return out.sort((a, b) => a.nodo.startIndex - b.nodo.startIndex);
}

function argcMas(k: number): string {
  if (k === 0) return "argc";
  return k > 0 ? `argc + ${k}` : `argc - ${-k}`;
}

export function hallazgosDeBuclesHastaArgc(raiz: Parser.SyntaxNode): Finding[] {
  const findings: Finding[] = [];
  for (const bucle of raiz.descendantsOfType("for_statement")) {
    const cond = bucle.childForFieldName("condition");
    const limite = limiteDelBucle(cond);
    if (!cond || !limite) continue;
    const { v, max } = limite;
    if (!incrementaDeUnoEnUno(bucle.childForFieldName("update"), v)) continue;
    const cuerpo = bucle.childForFieldName("body");
    if (!cuerpo || modificaVariable(cuerpo, v)) continue;

    for (const { nodo, indice } of accesosAArgv(cuerpo)) {
      const k = desplazamientoSobreVariable(indice, v);
      if (k === null || max + k < 0) continue;
      if (protegidoONoEvaluado(nodo, cuerpo)) continue;
      const leido = `argv[${argcMas(max + k)}]`;
      const queHay =
        max + k === 0
          ? "Esa posición no es ningún argumento, sino el puntero nulo que marca el final de la lista."
          : "Esa posición está fuera de la lista de argumentos.";
      findings.push({
        startIndex: nodo.startIndex,
        endIndex: nodo.endIndex,
        message:
          `El bucle se repite mientras se cumple ${cond.text.replace(/\s+/g, " ")}, así que en la ` +
          `última vuelta ${v} vale ${argcMas(max)} y aquí se lee ${leido}. ${queHay} ` +
          `Revisa el límite del bucle o el índice.`,
      });
      break;
    }
  }
  return findings;
}
