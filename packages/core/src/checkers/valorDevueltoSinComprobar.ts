import Parser from "web-tree-sitter";
import { comparacionGuardada } from "./comparacionGuardadaComoDescriptor";
import { ESCRITURAS, LECTURAS } from "./funcionesDeES";
import { declaracionVigente, esArgumentoLeidoComoTipo, funcionContenedora } from "./scopeResolution";

// Reglas: el valor que devuelve una llamada al sistema no se comprueba. Son
// tres reglas con la misma lógica, una por familia, para que cada aviso salga
// junto a lo que se está programando:
//   - valor-devuelto-sin-comprobar-descriptores: sockets, E/S y descriptores
//     (socket, bind, listen, accept, connect, setsockopt, read, write, send,
//     recv, sendto, recvfrom, las variantes de read_n y write_n, poll, select,
//     dup, dup2 y open);
//   - valor-devuelto-sin-comprobar-fork: fork(), system() y setitimer(), las
//     llamadas de procesos y señales (el nombre de la regla se quedó en fork).
//     De system() solo se mira el -1, que indica que no se pudo crear el
//     proceso que ejecuta la orden; si la orden falla, devuelve su estado;
//   - valor-devuelto-sin-comprobar-tuberias: pipe() y mkfifo().
//
// Nivel 1, bug mecánico: el mensaje explica el problema entero. Si una de
// estas llamadas falla, devuelve -1, y el programa que no lo mira sigue como
// si hubiera ido bien.
//
// SOLO CON EVIDENCIA DEL PROPIO CÓDIGO. Se avisa cuando el valor no llega a
// ningún sitio:
//   - se descarta, porque la llamada es una sentencia suelta
//     (`write_n(sd, buf, n);`);
//   - se guarda en una variable local que no se vuelve a leer nunca
//     (`int r = bind(...);` y nada más con r);
//   - se guarda en una variable local y la sentencia siguiente del mismo
//     bloque que la nombra le asigna otro valor sin leerla
//     (`r = bind(...); r = listen(...);`);
//   - se guarda en una variable local que ya se había leído antes, pero que
//     después de esa línea no se vuelve a leer, ni más adelante en la función
//     ni en un bucle que contenga la asignación, donde la vuelta siguiente sí
//     podría leerla (`r = bind(...); if (r < 0) ...; r = listen(...);` y nada
//     más con r). Si se toma su dirección, la nombra una lambda, la función
//     tiene un goto, o la variable es static o una referencia, no se avisa.
// No se avisa si el valor se usa de cualquier forma, aunque no se compare con
// -1 (`buf[n] = 0`), porque entonces habría que adivinar qué se quería
// comprobar; pasarlo al construir un objeto con paréntesis
// (`std::thread t(atender, c);`) también es usarlo, y también usar el valor de
// la propia asignación (`if ((n = read(...)) < 0)`), aunque la variable no
// aparezca en ningún otro sitio. Tampoco si se guarda en
// una variable global, en un parámetro (puede ser una referencia que lee
// quien llama), en un campo o en un elemento, ni si se descarta de forma
// explícita con `(void)`.
//
// QUINTO CASO, solo para las llamadas que devuelven un descriptor (socket,
// accept, open, dup) y para fork(): el valor se guarda en una variable local y
// se usa, pero no se compara nunca con -1. Si la llamada falla, el -1 llega a
// las llamadas que usan el descriptor, o a la rama de fork() pensada para un
// pid válido. Cuenta como comprobación una comparación con un literal que deje
// el -1 a un lado y los valores válidos al otro: `< K` con K >= 0 (también
// comprobaciones raras como `sd < 1`), `<= K` con K >= -1, `>= 0`, `> -1`,
// `== -1`, `!= -1`, y `> 0` salvo en fork(), donde solo distingue al padre;
// y un switch con un `case` negativo. No avisa si el valor se devuelve con
// return, se copia a otra variable, a un campo o a un elemento (un pollfd, por
// ejemplo), se pasa a una función propia que no sea read_n ni write_n, se toma
// su dirección, lo nombra una lambda, la función tiene un goto o la variable
// es static o una referencia: en todos esos casos la comprobación puede estar
// en otro sitio. dup2() queda fuera: su
// resultado casi nunca se guarda, y descartarlo ya lo avisa el primer caso.
//
// FORK(). Además de los tres casos anteriores, se avisa si el resultado se
// compara sin guardarlo (`if (fork() == 0)`, `switch (fork())`): el padre se
// queda sin el identificador del hijo. Si el resultado de comparar se guarda
// en una variable que no es bool (`pid = fork() < 0`), lo que faltan son unos
// paréntesis, y avisa SC46 en vez de esta regla.
//
// EXCEPCIÓN. Las escrituras (write, write_n y sus variantes, send, sendto)
// dentro de una manejadora de señal, registrada con signal() o en
// sa_handler/sa_sigaction. Es la técnica de mandar el número de la señal por
// una tubería: dentro de una manejadora solo se pueden usar unas pocas
// funciones seguras, y si la escritura falla no hay nada razonable que hacer.
//
// Fuera de las listas se quedan close(), las funciones exec (solo vuelven si
// fallan, y lo correcto es poner detrás perror() y exit() sin mirar el
// valor), wait() y waitpid() (descartar el valor al recoger un zombi es
// legítimo), y signal(), sigaction(), alarm() y kill(), que con argumentos
// correctos casi no fallan.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

type Familia = "descriptores" | "fork" | "tuberias";

const FAMILIA = new Map<string, Familia>();
for (const f of [
  "socket", "bind", "listen", "accept", "accept4", "connect", "setsockopt",
  ...LECTURAS, ...ESCRITURAS, "poll", "select", "dup", "dup2", "open",
]) {
  FAMILIA.set(f, "descriptores");
}
FAMILIA.set("fork", "fork");
FAMILIA.set("setitimer", "fork");
FAMILIA.set("system", "fork");
FAMILIA.set("pipe", "tuberias");
FAMILIA.set("mkfifo", "tuberias");

/** Llamadas que devuelven un descriptor nuevo: si el resultado se descarta,
 * además de no comprobarse, el descriptor no se puede usar. */
const DEVUELVEN_DESCRIPTOR = new Set(["socket", "accept", "accept4", "open", "dup"]);

const LECTURA = new Set(LECTURAS);
const ESCRITURA = new Set(ESCRITURAS);

/** Nombre de la función llamada, sin espacios, sin `::` inicial ni `std::`. */
function nombreLlamado(call: Parser.SyntaxNode): string {
  return (call.childForFieldName("function")?.text ?? "").replace(/\s+/g, "").replace(/^(::|std::)/, "");
}

/** ¿Aparece el identificador `nombre` dentro de `n`? */
function nombra(n: Parser.SyntaxNode, nombre: string): boolean {
  if (n.type === "identifier" && n.text === nombre) return true;
  return n.namedChildren.some((h) => nombra(h, nombre));
}

/** ¿Es `id` un sitio donde se escribe la variable y no se lee: el nombre que
 * declara una declaración o la parte izquierda de una asignación simple? */
function soloSeEscribe(id: Parser.SyntaxNode): boolean {
  const p = id.parent;
  if (!p) return false;
  if (p.type === "init_declarator" && p.childForFieldName("declarator")?.id === id.id) return true;
  if (p.type === "declaration") return true;
  return (
    p.type === "assignment_expression" &&
    p.childForFieldName("left")?.id === id.id &&
    p.childForFieldName("operator")?.text === "="
  );
}

/** ¿Se usa el valor de la propia asignación, como en
 * `if ((n = read(...)) < 0)`? Es una lectura de la variable, aunque su nombre
 * no aparezca en ningún otro sitio. */
function seUsaElValor(asignacion: Parser.SyntaxNode): boolean {
  if (asignacion.type !== "assignment_expression") return false;
  let n = asignacion;
  while (n.parent?.type === "parenthesized_expression") n = n.parent;
  return !!n.parent && ["binary_expression", "unary_expression", "condition_clause"].includes(n.parent.type);
}

/** Funciones registradas como manejadoras de señal en el fichero. */
function manejadorasDeSenal(root: Parser.SyntaxNode): Set<string> {
  const nombres = new Set<string>();
  (function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression" && nombreLlamado(n) === "signal") {
      const h = n.childForFieldName("arguments")?.namedChildren[1];
      if (h?.type === "identifier") nombres.add(h.text);
    }
    if (n.type === "assignment_expression" && /(^|\.|->)(sa_handler|sa_sigaction)$/.test(n.childForFieldName("left")?.text ?? "")) {
      const h = n.childForFieldName("right");
      if (h?.type === "identifier") nombres.add(h.text);
    }
    for (const h of n.namedChildren) walk(h);
  })(root);
  return nombres;
}

/** Nombre de la función definida por `fn`. */
function nombreDeLaFuncion(fn: Parser.SyntaxNode): string | null {
  let d = fn.childForFieldName("declarator");
  while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator");
  const n = d?.childForFieldName("declarator");
  return n?.type === "identifier" ? n.text : null;
}

const BUCLES = new Set(["for_statement", "for_range_loop", "while_statement", "do_statement"]);

/** El identificador que declara un declarador, quitando punteros, referencias
 * y corchetes. */
function nombreDelDeclarador(d: Parser.SyntaxNode): string | null {
  let cur: Parser.SyntaxNode | null = d;
  while (cur && cur.type !== "identifier") cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
  return cur?.text ?? null;
}

/** ¿Puede leerse `v` (la variable que declara `decl`) después de que
 * `asignacion` (una asignación o un declarador con valor inicial) le dé
 * valor? Puede si hay una lectura más adelante en la función, o en cualquier
 * punto de un bucle que contenga la asignación, porque en la vuelta siguiente
 * esa lectura va detrás. Ante una forma de leerla que no se sigue (su
 * dirección, una lambda que la nombra, un goto, una variable static o una
 * referencia) responde que sí, y la regla calla. */
function seConsultaDespues(
  fn: Parser.SyntaxNode,
  asignacion: Parser.SyntaxNode,
  v: string,
  decl: Parser.SyntaxNode
): boolean {
  if (decl.namedChildren.some((h) => h.type === "storage_class_specifier" && h.text === "static")) return true;
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) !== "declarator") continue;
    const d = decl.child(i)!;
    const directo = d.type === "init_declarator" ? d.childForFieldName("declarator") : d;
    if (directo?.type !== "identifier" && nombreDelDeclarador(d) === v) return true;
  }
  const bucles: Parser.SyntaxNode[] = [];
  for (let p = asignacion.parent; p && p.id !== fn.id; p = p.parent) {
    if (BUCLES.has(p.type)) bucles.push(p);
  }
  const dentro = (n: Parser.SyntaxNode, c: Parser.SyntaxNode) => n.startIndex >= c.startIndex && n.endIndex <= c.endIndex;

  let puede = false;
  (function walk(n: Parser.SyntaxNode) {
    if (puede) return;
    if (n.type === "goto_statement") puede = true;
    if (n.type === "lambda_expression" && nombra(n, v)) puede = true;
    if (
      n.type === "pointer_expression" &&
      n.childForFieldName("operator")?.type === "&" &&
      n.childForFieldName("argument")?.text === v
    ) {
      puede = true;
    }
    if ((n.type === "identifier" || esArgumentoLeidoComoTipo(n)) && n.text === v && !soloSeEscribe(n)) {
      const vigente = declaracionVigente(n, v);
      if (
        (!vigente || vigente.startIndex === decl.startIndex) &&
        (n.startIndex >= asignacion.endIndex || bucles.some((b) => dentro(n, b)))
      ) {
        puede = true;
      }
    }
    for (const h of n.namedChildren) walk(h);
  })(fn);
  return puede;
}

/** Llamadas en las que, aunque el valor se use, se avisa si no se compara
 * nunca con -1: devuelven un descriptor o un pid, y un -1 sin comprobar acaba
 * en las llamadas que lo usan o en la rama de un valor válido. */
const SE_COMPARA_CON_MENOS_UNO = new Set([...DEVUELVEN_DESCRIPTOR, "fork"]);

/** ¿Hay en `fn` una comparación de `v` (la variable que declara `decl`) que
 * separe el -1 de los valores válidos, o un sitio desde el que la comprobación
 * podría hacerse en otra parte? `padre` es la asignación o el declarador que
 * recibe el resultado, que también puede compararse directamente
 * (`(sd = socket(...)) < 0`). Ver el QUINTO CASO en la cabecera. */
function seComparaConMenosUno(
  fn: Parser.SyntaxNode,
  v: string,
  decl: Parser.SyntaxNode,
  padre: Parser.SyntaxNode,
  f: string,
  propias: Set<string>
): boolean {
  if (decl.namedChildren.some((h) => h.type === "storage_class_specifier" && h.text === "static")) return true;
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) !== "declarator") continue;
    const d = decl.child(i)!;
    const directo = d.type === "init_declarator" ? d.childForFieldName("declarator") : d;
    if (directo?.type !== "identifier" && nombreDelDeclarador(d) === v) return true;
  }
  const esV = (n: Parser.SyntaxNode | null): boolean => {
    let x = n;
    while (x?.type === "parenthesized_expression") x = x.namedChildren[0] ?? null;
    if (!x) return false;
    if (x.id === padre.id) return true;
    if (x.type !== "identifier" || x.text !== v) return false;
    const vigente = declaracionVigente(x, v);
    return !vigente || vigente.startIndex === decl.startIndex;
  };
  const literal = (n: Parser.SyntaxNode | null): number => {
    const t = (n?.text ?? "").replace(/[\s()]/g, "");
    return /^-?\d+$/.test(t) ? Number(t) : NaN;
  };
  const invertido: Record<string, string> = { "<": ">", ">": "<", "<=": ">=", ">=": "<=" };

  let si = false;
  (function walk(n: Parser.SyntaxNode) {
    if (si) return;
    if (n.type === "goto_statement") si = true;
    if (n.type === "lambda_expression" && nombra(n, v)) si = true;
    if (n.type === "binary_expression") {
      const op = n.childForFieldName("operator")?.text ?? "";
      const izq = n.childForFieldName("left");
      const der = n.childForFieldName("right");
      const otro = esV(izq) ? der : esV(der) ? izq : null;
      if (otro) {
        const o = otro === der ? op : invertido[op] ?? op;
        const k = literal(otro);
        if (
          (o === "<" && k >= 0) ||
          (o === "<=" && k >= -1) ||
          (o === ">=" && k === 0) ||
          (o === ">" && (k === -1 || (k === 0 && f !== "fork"))) ||
          ((o === "==" || o === "!=") && k === -1)
        ) {
          si = true;
        }
      }
    }
    if (
      n.type === "switch_statement" &&
      esV(n.childForFieldName("condition")?.namedChildren[0] ?? null) &&
      n.descendantsOfType("case_statement").some((c) => literal(c.childForFieldName("value")) < 0)
    ) {
      si = true;
    }
    if (esArgumentoLeidoComoTipo(n) && n.text === v) si = true;
    if (n.type === "identifier" && n.text === v && esV(n)) {
      const p = n.parent;
      if (p?.type === "return_statement") si = true;
      if (p?.type === "pointer_expression" && p.childForFieldName("operator")?.type === "&") si = true;
      if (p?.type === "init_declarator" && p.childForFieldName("value")?.id === n.id) si = true;
      if (p?.type === "assignment_expression" && p.childForFieldName("right")?.id === n.id) si = true;
      if (p?.type === "argument_list") {
        const g = p.parent ? nombreLlamado(p.parent) : "";
        if (propias.has(g) && !LECTURA.has(g) && !ESCRITURA.has(g)) si = true;
      }
    }
    for (const h of n.namedChildren) walk(h);
  })(fn);
  return si;
}

const SI_FALLA = (f: string) => `Si ${f}() falla, devuelve -1, y el programa sigue como si hubiera ido bien.`;
const BYTES_LEIDOS = ` Además, ese valor dice cuántos bytes se han leído, y 0 significa que el otro extremo ha cerrado.`;

interface Aviso extends Finding {
  familia: Familia;
}

const cache = new WeakMap<Parser.Tree, Aviso[]>();

function analiza(tree: Parser.Tree): Aviso[] {
  const enCache = cache.get(tree);
  if (enCache) return enCache;
  const avisos: Aviso[] = [];
  const manejadoras = manejadorasDeSenal(tree.rootNode);
  const propias = new Set<string>();
  (function walk(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") {
      const nombre = nombreDeLaFuncion(n);
      if (nombre) propias.add(nombre);
    }
    for (const h of n.namedChildren) walk(h);
  })(tree.rootNode);

  (function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") revisa(n);
    for (const h of n.namedChildren) walk(h);
  })(tree.rootNode);

  function revisa(llamada: Parser.SyntaxNode) {
    const f = nombreLlamado(llamada);
    const familia = FAMILIA.get(f);
    if (!familia) return;
    const fn = funcionContenedora(llamada);
    if (!fn) return;
    if (ESCRITURA.has(f) && manejadoras.has(nombreDeLaFuncion(fn) ?? "")) return;

    let a = llamada;
    while (a.parent?.type === "parenthesized_expression") a = a.parent;
    const padre = a.parent;
    if (!padre) return;
    const lectura = LECTURA.has(f) ? BYTES_LEIDOS : "";
    const avisa = (message: string) =>
      avisos.push({ startIndex: llamada.startIndex, endIndex: llamada.endIndex, message, familia });

    // Descartado en una sentencia suelta.
    if (padre.type === "expression_statement") {
      if (f === "fork") {
        avisa(
          `El resultado de fork() no se asigna a ninguna variable, así que no se puede comprobar si ha fallado ni distinguir ` +
            `al padre del hijo, y los dos procesos ejecutan el mismo código a partir de aquí.`
        );
      } else if (f === "accept" || f === "accept4") {
        avisa(
          `El resultado de ${f}() no se asigna a ninguna variable, así que no se puede comprobar si ha fallado, ni usar ni ` +
            `cerrar el socket de datos.`
        );
      } else if (DEVUELVEN_DESCRIPTOR.has(f)) {
        avisa(
          `El resultado de ${f}() no se asigna a ninguna variable, así que no se puede comprobar si ha fallado ni usar el ` +
            `descriptor que devuelve.`
        );
      } else {
        avisa(`No se comprueba el valor que devuelve ${f}(). ${SI_FALLA(f)}${lectura}`);
      }
      return;
    }

    // fork() comparado sin guardar.
    if (f === "fork" && ["condition_clause", "binary_expression", "unary_expression"].includes(padre.type)) {
      let c = padre;
      while (c.parent?.type === "parenthesized_expression") c = c.parent;
      const guardada = padre.type === "binary_expression" && c.parent ? comparacionGuardada(c.parent) : null;
      if (guardada && !guardada.esBool) return;
      avisa(
        `El resultado de fork() se compara sin asignarlo a una variable, así que el padre se queda sin el identificador ` +
          `del hijo y no podrá esperarlo con waitpid() ni enviarle señales con kill().`
      );
      return;
    }

    // Guardado en una variable local.
    let v: string | null = null;
    let sentencia: Parser.SyntaxNode | null = null;
    if (padre.type === "init_declarator" && padre.childForFieldName("value")?.id === a.id) {
      const d = padre.childForFieldName("declarator");
      if (d?.type === "identifier") {
        v = d.text;
        sentencia = padre.parent;
      }
    } else if (
      padre.type === "assignment_expression" &&
      padre.childForFieldName("operator")?.text === "=" &&
      padre.childForFieldName("right")?.id === a.id &&
      padre.childForFieldName("left")?.type === "identifier"
    ) {
      v = padre.childForFieldName("left")!.text;
      sentencia = padre.parent?.type === "expression_statement" ? padre.parent : null;
    }
    if (!v) return;
    const decl = sentencia?.type === "declaration" ? sentencia : declaracionVigente(padre, v);
    if (!decl || decl.type !== "declaration" || funcionContenedora(decl)?.id !== fn.id) return;

    let leida = seUsaElValor(padre);
    (function walk(n: Parser.SyntaxNode) {
      if (leida) return;
      if ((n.type === "identifier" || esArgumentoLeidoComoTipo(n)) && n.text === v && !soloSeEscribe(n)) {
        const vigente = declaracionVigente(n, v);
        if (!vigente || vigente.startIndex === decl.startIndex) leida = true;
      }
      for (const h of n.namedChildren) walk(h);
    })(fn);

    if (!leida) {
      if (f === "fork") {
        avisa(
          `El valor que devuelve fork() se guarda en ${v}, pero ${v} no se consulta nunca, así que no se ` +
            `comprueba si fork() ha fallado y padre e hijo ejecutan el mismo código.`
        );
      } else {
        avisa(`El valor que devuelve ${f}() se guarda en ${v}, pero ${v} no se consulta nunca. ${SI_FALLA(f)}${lectura}`);
      }
      return;
    }

    // ¿La siguiente sentencia del bloque que nombra la variable la sobrescribe?
    if (sentencia?.parent?.type === "compound_statement") {
      const hermanas = sentencia.parent.namedChildren;
      for (let i = hermanas.findIndex((h) => h.id === sentencia!.id) + 1; i < hermanas.length; i++) {
        const h = hermanas[i];
        if (h.type === "comment" || !nombra(h, v)) continue;
        const e = h.type === "expression_statement" ? h.namedChildren[0] : null;
        const derecha = e?.childForFieldName("right");
        if (
          e?.type === "assignment_expression" &&
          e.childForFieldName("operator")?.text === "=" &&
          e.childForFieldName("left")?.text === v &&
          derecha &&
          !nombra(derecha, v)
        ) {
          avisa(
            `El valor que devuelve ${f}() se guarda en ${v}, pero en la línea ${h.startPosition.row + 1} se ` +
              `sustituye por otro sin haberlo consultado. ${SI_FALLA(f)}${lectura}`
          );
          return;
        }
        break;
      }
    }

    // ¿Se consulta después de esta sentencia?
    if (sentencia && !seConsultaDespues(fn, padre, v, decl)) {
      if (f === "fork") {
        avisa(
          `El valor que devuelve fork() se guarda en ${v}, pero ${v} ya no se vuelve a consultar después ` +
            `de esta línea, así que no se comprueba si fork() ha fallado y padre e hijo ejecutan el mismo código.`
        );
      } else {
        avisa(
          `El valor que devuelve ${f}() se guarda en ${v}, pero ${v} ya no se vuelve a consultar ` +
            `después de esta línea. ${SI_FALLA(f)}${lectura}`
        );
      }
      return;
    }

    // ¿Se usa sin compararlo nunca con -1?
    if (SE_COMPARA_CON_MENOS_UNO.has(f) && !seComparaConMenosUno(fn, v, decl, padre, f, propias)) {
      const base =
        `El valor que devuelve ${f}() se guarda en ${v}, pero ${v} no se compara nunca con -1, así que no ` +
        `se comprueba si ${f}() ha fallado. Si falla, ${v} vale -1 y `;
      if (f === "fork") {
        avisa(base + `el programa sigue como si hubiera ido bien.`);
      } else {
        avisa(base + `todas las llamadas que lo usan después fallan también.`);
      }
    }
  }

  cache.set(tree, avisos);
  return avisos;
}

const deLaFamilia = (tree: Parser.Tree, familia: Familia): Finding[] =>
  analiza(tree)
    .filter((a) => a.familia === familia)
    .map(({ startIndex, endIndex, message }) => ({ startIndex, endIndex, message }));

export function findValorDevueltoSinComprobarDescriptoresIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  return deLaFamilia(tree, "descriptores");
}

export function findValorDevueltoSinComprobarForkIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  return deLaFamilia(tree, "fork");
}

export function findValorDevueltoSinComprobarTuberiasIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  return deLaFamilia(tree, "tuberias");
}
