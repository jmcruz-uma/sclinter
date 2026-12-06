import Parser from "web-tree-sitter";
import { ESCRITURAS, LECTURAS } from "./funcionesDeES";
import { declaracionVigente, funcionContenedora } from "./scopeResolution";

// Reglas: el valor que devuelve una llamada al sistema no se comprueba. Son
// tres reglas con la misma lógica, una por familia, para que cada aviso salga
// junto a lo que se está programando:
//   - valor-devuelto-sin-comprobar-descriptores: sockets, E/S y descriptores
//     (socket, bind, listen, accept, connect, setsockopt, read, write, send,
//     recv, sendto, recvfrom, las variantes de read_n y write_n, poll, select,
//     dup, dup2 y open);
//   - valor-devuelto-sin-comprobar-fork: fork();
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
//     (`r = bind(...); r = listen(...);`).
// No se avisa si el valor se usa de cualquier forma, aunque no se compare con
// -1 (`buf[n] = 0`), porque entonces habría que adivinar qué se quería
// comprobar; pasarlo al construir un objeto con paréntesis
// (`std::thread t(atender, c);`) también es usarlo. Tampoco si se guarda en
// una variable global, en un parámetro (puede ser una referencia que lee
// quien llama), en un campo o en un elemento, ni si se descarta de forma
// explícita con `(void)`.
//
// FORK(). Además de los tres casos anteriores, se avisa si el resultado se
// compara sin guardarlo (`if (fork() == 0)`, `switch (fork())`): el padre se
// queda sin el identificador del hijo.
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

/** ¿Es `n` un argumento que tree-sitter ha tomado por un tipo? Un objeto
 * construido con paréntesis y argumentos que son solo nombres,
 * `std::thread t(atender, c);` o `std::string s(buf, n);`, se lee como la
 * declaración de una función `t` o `s` cuyos parámetros son de tipo `c`, `buf`
 * o `n`, también dentro de otra llamada (`std::ref(c)`). Esos nombres son
 * lecturas de la variable. */
function esArgumentoLeidoComoTipo(n: Parser.SyntaxNode): boolean {
  if (n.type !== "type_identifier") return false;
  for (let h = n, p = n.parent; p; h = p, p = p.parent) {
    if (p.type === "function_declarator") {
      return p.childForFieldName("parameters")?.id === h.id && p.parent?.type === "declaration";
    }
    if (p.type === "declaration" || p.type === "compound_statement" || p.type === "function_definition") return false;
  }
  return false;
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
          `El resultado de fork() no se guarda, así que no se puede comprobar si ha fallado ni distinguir ` +
            `al padre del hijo, y los dos procesos ejecutan el mismo código a partir de aquí.`
        );
      } else if (f === "accept" || f === "accept4") {
        avisa(
          `El resultado de ${f}() no se guarda, así que no se puede comprobar si ha fallado, ni usar ni ` +
            `cerrar el socket de datos.`
        );
      } else if (DEVUELVEN_DESCRIPTOR.has(f)) {
        avisa(
          `El resultado de ${f}() no se guarda, así que no se puede comprobar si ha fallado ni usar el ` +
            `descriptor que devuelve.`
        );
      } else {
        avisa(`No se comprueba el valor que devuelve ${f}(). ${SI_FALLA(f)}${lectura}`);
      }
      return;
    }

    // fork() comparado sin guardar.
    if (f === "fork" && ["condition_clause", "binary_expression", "unary_expression"].includes(padre.type)) {
      avisa(
        `El resultado de fork() se compara sin guardarlo, así que el padre se queda sin el identificador ` +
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

    let leida = false;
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
    if (!sentencia || sentencia.parent?.type !== "compound_statement") return;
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
      }
      return;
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
