import Parser from "web-tree-sitter";
import { ampliarConAlias, definicionesDeFuncionesPropias } from "./aliasTracking";
import { ES_COMPLETA } from "./funcionesDeES";
import { FORK_SIN_GUARDAR, clasesDeLaCondicion, contieneFork, dentroDeLaRamaDelHijo, variablesDeFork } from "./ramasDeFork";
import { declaracionVigente, funcionContenedora } from "./scopeResolution";

// Regla: el descriptor que devuelve accept() no lo cierra nadie, solo lo
// cierra el hijo en un servidor que crea un hijo por cliente, o solo se cierra
// después del bucle que acepta a los clientes.
//
// Cada conexión aceptada ocupa un descriptor hasta que se cierra. Un servidor
// que atiende clientes en un bucle y no los cierra acumula descriptores hasta
// agotarlos. En el servidor con fork(), padre e hijo tienen cada uno su copia
// del descriptor: si solo la cierra el hijo, la del padre sigue abierta, y el
// cliente no recibe el fin de la conexión hasta que el padre también la
// cierra.
//
// Nivel 1, bug mecánico: el mensaje explica el problema entero.
//
// LOS MENSAJES:
//   - ningún close() puede llegar al descriptor;
//   - servidor con fork(): accept() del padre dentro de un bucle que hace
//     fork() después, y todos los close() de ese bucle que llegan al
//     descriptor están en la rama del hijo (checkers/ramasDeFork.ts). Un
//     close() del padre después del bucle no cuenta, porque solo cerraría el
//     último cliente. Si el accept() está dentro de la rama del hijo (cada
//     hijo acepta por su cuenta), esta comprobación no se aplica. Tampoco si
//     el padre sale siempre del bucle después del fork() (`else exit(0);`),
//     porque entonces no vuelve a aceptar ni acumula descriptores;
//   - el accept() está en un bucle que vuelve a aceptar, la variable que lo
//     recibe no se guarda en ningún otro sitio y ningún close() de dentro del
//     bucle llega a ella, pero sí alguno de fuera. Cada vuelta pisa el
//     descriptor anterior, que ya no se puede cerrar. No cuenta como bucle
//     que vuelve a aceptar el que solo repite mientras accept() falla: el
//     que tiene una condición que se cumple solo con valores negativos de la
//     variable (`do { c = accept(...); } while (c < 0);`), o el que tiene un
//     break, un return o un exit() después del accept() que se ejecuta cuando
//     accept() ha ido bien, sin depender de nada más (`if (c >= 0) break;`).
//     Una condición del bucle que usa la variable de otra forma también hace
//     que no se tenga en cuenta. Si no lo es, se mira el bucle de fuera, salvo
//     que lo que sale sea un return o un exit(), que salen también de los
//     bucles de fuera. Tampoco vuelve a aceptar un bucle en el que, después
//     del accept(), la vuelta pasa siempre por un bucle infinito sin break;
//   - en ese bucle que vuelve a aceptar, todos los close() que llegan al
//     descriptor van seguidos de un return o un exit(), como en las ramas de
//     error, y en una vuelta normal no se cierra. Un close() en la rama del
//     hijo no cuenta como caso de error (cerrar y terminar es su camino
//     normal), y uno seguido de break tampoco, porque después el bucle ya no
//     vuelve a aceptar y nada pisa el descriptor;
//   - el close() del camino normal está detrás de un bucle infinito del que
//     no se sale con break, así que no se ejecuta nunca, y los demás solo se
//     hacen antes de un return o un exit(). Un close() así no cuenta en
//     ninguna de las comprobaciones anteriores.
//
// Si el resultado de accept() no se guarda en ningún sitio (`accept(sd, ...);`
// suelto), no se avisa: es un valor devuelto que se descarta, no un
// descriptor que se olvida cerrar.
//
// QUÉ CLOSE() LLEGA AL DESCRIPTOR. Dentro de la función del accept() se sigue
// la variable que lo recibe y sus copias directas (checkers/aliasTracking.ts).
// Cuenta close(variable), y también pasar la variable a una función propia
// del fichero que cierra el parámetro correspondiente, por sí misma o a
// través de otras funciones propias (resumen memorizado por función y
// posición del parámetro, con guarda de recursión). Pasarla a funciones de
// E/S o de consulta del socket (read, write, send, setsockopt, fcntl,
// FD_ISSET...) no la cierra ni la guarda en ningún sitio.
//
// CUANDO EL DESCRIPTOR SE PIERDE DE VISTA. No se sigue el descriptor si se
// guarda en un vector, un array, una estructura o un conjunto de select()
// (FD_SET), ni si se pasa a una función de biblioteca
// que no sea de las anteriores, porque en esos casos se puede cerrar en
// cualquier otro punto del programa con otro nombre. Entonces solo se avisa
// si NINGÚN close() del fichero puede ser el suyo. Puede serlo cualquier
// close() cuyo argumento no sea un nombre (`close(fds[i].fd)`), o sea un
// nombre del que no se sabe qué guarda, como un parámetro o el contador de un
// bucle (`close(i)`). No puede serlo el close() de una variable que solo
// recibe valores de socket(), open() o de otro accept().
//
// VARIABLES GLOBALES. Si el descriptor se guarda en una variable global,
// cuentan los close() de esa variable en la función del accept() y en las
// funciones propias que llama, aunque no se la pasen. Con eso se decide si
// solo cierra el hijo. Si no hay ninguno, se calla cuando algún close() del
// fichero puede ser el suyo, como el de una manejadora de señal; pero ese
// close() no cuenta para el servidor con fork(), porque no se ejecuta una
// vez por cliente.
//
// FUNCIONES QUE ENVUELVEN A ACCEPT(). Una función propia que devuelve el
// resultado de accept() (`int aceptar(int sd) { return accept(sd, 0, 0); }`)
// pasa la responsabilidad de cerrarlo a quien la llama: se comprueban sus
// llamadas como si fueran el propio accept(), y el mensaje nombra esa
// función.
//
// LÍMITES. Si el fork() está en otra función propia, el bucle no se reconoce
// como el de un servidor con fork() y cualquier close() alcanzable cuenta.
// Si el padre sale del bucle desde un switch sobre el pid, no se reconoce.
// No se mira el orden: un close() que está antes del accept() en el mismo
// bucle también cuenta.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const ACCEPTS = ["accept", "accept4"];

/** Funciones de biblioteca a las que se puede pasar el descriptor sin que lo
 * cierren ni lo guarden: E/S, consultas y ajustes del socket, y formatos. */
const NO_LO_GUARDAN = new Set([
  ...ES_COMPLETA,
  "recvmsg",
  "sendmsg",
  "setsockopt",
  "getsockopt",
  "getpeername",
  "getsockname",
  "shutdown",
  "fcntl",
  "ioctl",
  "dup",
  "dup2",
  "FD_ISSET",
  "FD_CLR",
  "printf",
  "fprintf",
  "sprintf",
  "snprintf",
  "dprintf",
  "to_string",
]);

/** Funciones que crean un descriptor nuevo. Una variable que solo recibe sus
 * resultados no guarda nunca el descriptor de otro accept(). */
const CREAN_DESCRIPTOR = new Set(["socket", "open", "creat", ...ACCEPTS]);

/** Nombre sin espacio de nombres de la función llamada. */
function nombreLlamado(call: Parser.SyntaxNode): string {
  return call.childForFieldName("function")?.text.replace(/\s+/g, "").replace(/^::/, "") ?? "";
}

/** Sube por paréntesis y casts: el nodo cuyo padre usa el valor de `n`. */
function subeEnvoltorios(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let m = n;
  while (m.parent && (m.parent.type === "parenthesized_expression" || m.parent.type === "cast_expression")) {
    m = m.parent;
  }
  return m;
}

/** Lo que una función hace con un descriptor. */
interface Destino {
  /** Llamadas de la función que lo cierran: close() directos o llamadas a
   * funciones propias que lo cierran. */
  cierres: Parser.SyntaxNode[];
  /** Se guarda o se pasa a algún sitio donde ya no se puede seguir. */
  sePierde: boolean;
  /** La función lo devuelve. */
  seDevuelve: boolean;
  /** Se guarda en una variable global. */
  global: boolean;
}

export function findAcceptSinCloseIssues(tree: Parser.Tree, _language: Parser.Language): Finding[] {
  const findings: Finding[] = [];
  const root = tree.rootNode;
  const definiciones = definicionesDeFuncionesPropias(root);

  const llamadas: Parser.SyntaxNode[] = [];
  (function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") llamadas.push(n);
    for (const h of n.namedChildren) walk(h);
  })(root);
  if (!llamadas.some((c) => ACCEPTS.includes(nombreLlamado(c)))) return findings;

  /** Qué hace `fn` con el descriptor guardado en `nombre`, declarado en
   * `decl` (null si es global o no se encuentra). */
  function destinoEn(fn: Parser.SyntaxNode, nombre: string, decl: Parser.SyntaxNode | null): Destino {
    const destino: Destino = { cierres: [], sePierde: !decl, seDevuelve: false, global: false };
    if (decl && !funcionContenedora(decl)) destino.global = true;
    const nombres = ampliarConAlias(fn, new Set([nombre]), -1);
    (function walk(n: Parser.SyntaxNode) {
      // Una variable global también la cierran las funciones propias que se
      // llaman desde aquí sin pasársela.
      if (destino.global && n.type === "call_expression") {
        const f = nombreLlamado(n);
        if (definiciones.has(f) && cierraLaGlobal(f, nombre)) destino.cierres.push(n);
      }
      if (n.type === "identifier" && nombres.has(n.text)) usoDe(n);
      // `std::thread t(atender, c);` se lee como la declaración de una
      // función cuyo segundo parámetro es del tipo `c`: el nombre aparece
      // como tipo y no se sabe qué se hace con el descriptor.
      if (n.type === "type_identifier" && nombres.has(n.text)) destino.sePierde = true;
      for (const h of n.namedChildren) walk(h);
    })(fn);
    return destino;

    function usoDe(id: Parser.SyntaxNode) {
      // Otra variable con el mismo nombre en otro bloque no es esta.
      if (id.text === nombre && decl) {
        const vigente = declaracionVigente(id, nombre);
        if (vigente && vigente.startIndex !== decl.startIndex) return;
      }
      const a = subeEnvoltorios(id);
      const padre = a.parent;
      if (!padre) return;
      switch (padre.type) {
        case "argument_list": {
          const llamada = padre.parent;
          if (llamada?.type !== "call_expression") {
            destino.sePierde = true;
            return;
          }
          const f = nombreLlamado(llamada);
          if (f === "close") destino.cierres.push(llamada);
          else if (definiciones.has(f)) {
            const i = padre.namedChildren.findIndex((x) => x.id === a.id);
            const r = destinoDelParametro(f, i);
            if (r.cierra) destino.cierres.push(llamada);
            if (r.sePierde) destino.sePierde = true;
          } else if (!NO_LO_GUARDAN.has(f.replace(/^std::/, ""))) destino.sePierde = true;
          return;
        }
        case "assignment_expression":
          // Copia a otra variable (la sigue ampliarConAlias) o a un campo,
          // un elemento o lo que apunta un puntero (se pierde de vista).
          if (padre.childForFieldName("right")?.id === a.id && padre.childForFieldName("left")?.type !== "identifier") {
            destino.sePierde = true;
          }
          return;
        case "init_declarator":
          if (padre.childForFieldName("value")?.id === a.id && padre.childForFieldName("declarator")?.type !== "identifier") {
            destino.sePierde = true;
          }
          return;
        case "initializer_list":
        case "initializer_pair":
          destino.sePierde = true;
          return;
        case "return_statement":
          destino.seDevuelve = true;
          return;
        default:
          return;
      }
    }
  }

  /** ¿Cierra la función propia `f` la variable global `nombre`, por sí misma
   * o a través de otras funciones propias que llama? Memorizado, con la
   * misma guarda de recursión que destinoDelParametro. */
  const cierresDeGlobales = new Map<string, boolean>();
  function cierraLaGlobal(f: string, nombre: string): boolean {
    const clave = `${f}#${nombre}`;
    const memo = cierresDeGlobales.get(clave);
    if (memo !== undefined) return memo;
    cierresDeGlobales.set(clave, false);
    let resultado = false;
    (function walk(n: Parser.SyntaxNode) {
      if (resultado) return;
      if (n.type === "call_expression") {
        const g = nombreLlamado(n);
        const arg = n.childForFieldName("arguments")?.namedChildren[0];
        if (g === "close" && arg?.type === "identifier" && arg.text === nombre) {
          const d = declaracionVigente(arg, nombre);
          if (!d || !funcionContenedora(d)) resultado = true;
        } else if (definiciones.has(g) && cierraLaGlobal(g, nombre)) resultado = true;
      }
      for (const h of n.namedChildren) walk(h);
    })(definiciones.get(f)!);
    cierresDeGlobales.set(clave, resultado);
    return resultado;
  }

  /** ¿Cierra la función propia `f` su parámetro número `i`, o lo pierde de
   * vista? Memorizado; marcar el resultado vacío antes de recorrer el cuerpo
   * corta la recursión. */
  const resumenes = new Map<string, { cierra: boolean; sePierde: boolean }>();
  function destinoDelParametro(f: string, i: number): { cierra: boolean; sePierde: boolean } {
    const clave = `${f}#${i}`;
    const memo = resumenes.get(clave);
    if (memo) return memo;
    resumenes.set(clave, { cierra: false, sePierde: false });
    const def = definiciones.get(f)!;
    const lista = def.childForFieldName("declarator")?.childForFieldName("parameters");
    const params = lista?.namedChildren.filter((p) => p.type !== "comment") ?? [];
    const param = params[i];
    let resultado = { cierra: false, sePierde: true };
    if (param?.type === "parameter_declaration") {
      let d = param.childForFieldName("declarator");
      while (d && d.type !== "identifier") d = d.childForFieldName("declarator") ?? d.namedChildren[0] ?? null;
      if (d && param.childForFieldName("declarator")?.type === "identifier") {
        const r = destinoEn(def, d.text, param);
        resultado = { cierra: r.cierres.length > 0, sePierde: r.sePierde || r.seDevuelve };
      }
    }
    resumenes.set(clave, resultado);
    return resultado;
  }

  /** ¿Puede `cierre`, un close() del fichero, cerrar un descriptor que se ha
   * perdido de vista y que tenía el nombre `nombre`? */
  const soloCreaDescriptores = new Map<string, boolean>();
  function puedeSerSuyo(cierre: Parser.SyntaxNode, nombre: string | null): boolean {
    const arg = cierre.childForFieldName("arguments")?.namedChildren[0];
    if (!arg) return false;
    if (arg.type !== "identifier") return true;
    if (arg.text === nombre) return true;
    const decl = declaracionVigente(arg, arg.text);
    if (!decl || decl.type === "parameter_declaration" || decl.type === "optional_parameter_declaration") return true;
    const ambito = funcionContenedora(decl) ?? root;
    const clave = `${decl.startIndex}:${arg.text}`;
    let solo = soloCreaDescriptores.get(clave);
    if (solo === undefined) {
      solo = true;
      let alguno = false;
      (function walk(n: Parser.SyntaxNode) {
        let valor: Parser.SyntaxNode | null = null;
        if (n.type === "init_declarator" && n.childForFieldName("declarator")?.text === arg.text) {
          valor = n.childForFieldName("value");
        } else if (n.type === "assignment_expression" && n.childForFieldName("left")?.text === arg.text) {
          valor = n.childForFieldName("right");
        } else if (n.type === "update_expression" && n.childForFieldName("argument")?.text === arg.text) {
          solo = false;
        }
        if (valor) {
          alguno = true;
          let v: Parser.SyntaxNode | null = valor;
          while (v?.type === "parenthesized_expression" || v?.type === "cast_expression") {
            v = v.type === "cast_expression" ? v.childForFieldName("value") : v.namedChildren[0] ?? null;
          }
          if (v?.type !== "call_expression" || !CREAN_DESCRIPTOR.has(nombreLlamado(v))) solo = false;
        }
        for (const h of n.namedChildren) walk(h);
      })(ambito);
      if (!alguno) solo = false;
      soloCreaDescriptores.set(clave, solo);
    }
    return !solo;
  }
  const cierresDelFichero = llamadas.filter((c) => nombreLlamado(c) === "close");

  // Llamadas que entregan un descriptor nuevo: accept() y, después, las
  // llamadas a funciones propias que devuelven su resultado.
  const pendientes = llamadas.filter((c) => ACCEPTS.includes(nombreLlamado(c)));
  const vistas = new Set<number>();
  const envoltorios = new Set<string>();

  while (pendientes.length > 0) {
    const llamada = pendientes.shift()!;
    if (vistas.has(llamada.id)) continue;
    vistas.add(llamada.id);
    const fn = funcionContenedora(llamada);
    if (!fn) continue;
    const quien = nombreLlamado(llamada).replace(/^.*::/, "");

    const a = subeEnvoltorios(llamada);
    const padre = a.parent;
    let nombre: string | null = null;
    let decl: Parser.SyntaxNode | null = null;
    let destino: Destino;

    if (padre?.type === "expression_statement") continue;
    if (padre?.type === "return_statement") {
      destino = { cierres: [], sePierde: false, seDevuelve: true, global: false };
    } else if (
      padre?.type === "init_declarator" &&
      padre.childForFieldName("value")?.id === a.id &&
      padre.childForFieldName("declarator")?.type === "identifier"
    ) {
      nombre = padre.childForFieldName("declarator")!.text;
      decl = padre.parent;
      destino = destinoEn(fn, nombre, decl);
    } else if (
      padre?.type === "assignment_expression" &&
      padre.childForFieldName("right")?.id === a.id &&
      padre.childForFieldName("left")?.type === "identifier"
    ) {
      nombre = padre.childForFieldName("left")!.text;
      decl = declaracionVigente(padre, nombre);
      destino = destinoEn(fn, nombre, decl);
    } else if (padre?.type === "argument_list" && padre.parent?.type === "call_expression") {
      // El resultado se pasa directamente a otra llamada.
      const otra = padre.parent;
      const f = nombreLlamado(otra);
      destino = { cierres: [], sePierde: false, seDevuelve: false, global: false };
      if (f === "close") destino.cierres.push(otra);
      else if (definiciones.has(f)) {
        const r = destinoDelParametro(f, padre.namedChildren.findIndex((x) => x.id === a.id));
        if (r.cierra) destino.cierres.push(otra);
        destino.sePierde = r.sePierde;
      } else destino.sePierde = !NO_LO_GUARDAN.has(f.replace(/^std::/, ""));
    } else {
      // Un campo, un elemento, una lista de inicialización…
      destino = { cierres: [], sePierde: true, seDevuelve: false, global: false };
    }

    // Una función propia que lo devuelve pasa la responsabilidad a quien la
    // llama.
    if (destino.seDevuelve) {
      const envoltorio = funcionContenedora(llamada)
        ?.childForFieldName("declarator")
        ?.childForFieldName("declarator");
      if (envoltorio?.type === "identifier" && !envoltorios.has(envoltorio.text)) {
        envoltorios.add(envoltorio.text);
        pendientes.push(...llamadas.filter((c) => nombreLlamado(c) === envoltorio.text));
      }
      continue;
    }

    // Un close() detrás de un bucle infinito del que no se sale con break no
    // se ejecuta nunca.
    const cierres = destino.cierres.filter((c) => !detrasDeBucleSinSalida(c));
    const noSeEjecuta = destino.cierres.find((c) => detrasDeBucleSinSalida(c));
    const puedeCerrarlo = (c: Parser.SyntaxNode) => !detrasDeBucleSinSalida(c) && puedeSerSuyo(c, nombre);
    const yElQueNoSeEjecuta = noSeEjecuta
      ? ` El close() de la línea ${noSeEjecuta.startPosition.row + 1} está detrás de un bucle infinito del que ` +
        `no se sale con break, así que no llega a ejecutarse.`
      : "";

    if (destino.sePierde) {
      if (cierres.length > 0 || cierresDelFichero.some(puedeCerrarlo)) continue;
    } else if (cierres.length > 0) {
      const dentro = (c: Parser.SyntaxNode, b: Parser.SyntaxNode) =>
        c.startIndex >= b.startIndex && c.endIndex <= b.endIndex;
      // ¿Servidor con fork() en el que solo cierra el hijo?
      const forks = variablesDeFork(fn);
      const bucle = dentroDeLaRamaDelHijo(llamada, forks) ? null : bucleDelServidor(llamada);
      if (bucle && !elPadreNoVuelveAAceptar(bucle, llamada, forks)) {
        const delHijo = cierres.filter((c) => dentroDeLaRamaDelHijo(c, forks));
        const delPadreEnElBucle = cierres.some((c) => dentro(c, bucle) && !dentroDeLaRamaDelHijo(c, forks));
        if (delHijo.length > 0 && !delPadreEnElBucle) {
          findings.push({
            startIndex: llamada.startIndex,
            endIndex: llamada.endIndex,
            message:
              `Este socket de datos solo lo cierra el proceso hijo (línea ${delHijo[0].startPosition.row + 1}), ` +
              `pero el padre también tiene una copia abierta. Como el padre vuelve a llamar a ${quien}() en el ` +
              `bucle, acumula un descriptor abierto por cada cliente, y el cliente no recibe el fin de la ` +
              `conexión mientras el padre no cierre el suyo.`,
          });
          continue;
        }
      }
      // ¿Ningún close() de dentro del bucle que vuelve a aceptar deja que la
      // vuelta continúe? En la rama del hijo, cerrar y terminar es el camino
      // normal: el proceso que tiene el descriptor lo cierra y desaparece.
      const lazo = nombre ? bucleQueVuelveAAceptar(llamada, nombre) : null;
      if (lazo) {
        const enElLazo = cierres.filter((c) => dentro(c, lazo));
        const dejaSeguir = (c: Parser.SyntaxNode) => dentroDeLaRamaDelHijo(c, forks) || !saleDelBucleTras(c, lazo);
        if (!enElLazo.some(dejaSeguir)) {
          if (enElLazo.length > 0) {
            findings.push({
              startIndex: llamada.startIndex,
              endIndex: llamada.endIndex,
              message:
                `Este socket de datos solo se cierra justo antes de salir del bucle o de la función ` +
                `(línea ${enElLazo[0].startPosition.row + 1}), como en los casos de error. En una vuelta normal, ` +
                `el bucle vuelve a llamar a ${quien}() y guarda el nuevo descriptor en la misma variable, así ` +
                `que el anterior se queda abierto sin que nadie pueda cerrarlo.${yElQueNoSeEjecuta}`,
            });
          } else {
            const fuera = cierres.find((c) => c.startIndex > lazo.endIndex) ?? cierres[0];
            findings.push({
              startIndex: llamada.startIndex,
              endIndex: llamada.endIndex,
              message:
                `Este socket de datos solo se cierra después del bucle (línea ${fuera.startPosition.row + 1}). ` +
                `Cada vuelta del bucle vuelve a llamar a ${quien}() y guarda el nuevo descriptor en la misma ` +
                `variable, así que el anterior se queda abierto sin que nadie pueda cerrarlo.${yElQueNoSeEjecuta}`,
            });
          }
        }
      }
      // Sin bucle que vuelva a aceptar: si el close() del camino normal no se
      // ejecuta nunca y los demás solo se hacen antes de salir, nadie cierra
      // el descriptor mientras el programa sigue.
      if (!lazo && noSeEjecuta && cierres.every((c) => !dentroDeLaRamaDelHijo(c, forks) && saleDelBucleTras(c, fn))) {
        findings.push({
          startIndex: llamada.startIndex,
          endIndex: llamada.endIndex,
          message:
            `El close() de este socket de datos (línea ${noSeEjecuta.startPosition.row + 1}) está detrás de un ` +
            `bucle infinito del que no se sale con break, así que no llega a ejecutarse. Los demás close() solo ` +
            `se hacen justo antes de salir de la función o del programa, como en los casos de error.`,
        });
      }
      continue;
    } else if (destino.global && cierresDelFichero.some(puedeCerrarlo)) {
      // Una global se puede cerrar en cualquier otra función, como una
      // manejadora de señal.
      continue;
    }

    findings.push({
      startIndex: llamada.startIndex,
      endIndex: llamada.endIndex,
      message: noSeEjecuta
        ? `El close() de este socket de datos (línea ${noSeEjecuta.startPosition.row + 1}) está detrás de un ` +
          `bucle infinito del que no se sale con break, así que no llega a ejecutarse. Mientras no se cierre, ` +
          `la conexión con ese cliente sigue abierta.`
        : `No se ha encontrado ningún close() que cierre el socket de datos que devuelve ${quien}(). ` +
          `Mientras no se cierre, la conexión con ese cliente sigue abierta.`,
    });
  }

  return findings;
}

const BUCLES = ["for_statement", "while_statement", "do_statement", "for_range_loop"];

/** El bucle más interno que contiene a `llamada` y hace fork() después de
 * ella, o null. */
function bucleDelServidor(llamada: Parser.SyntaxNode): Parser.SyntaxNode | null {
  for (let n = llamada.parent; n && n.type !== "function_definition"; n = n.parent) {
    if (!BUCLES.includes(n.type) || !contieneFork(n)) continue;
    let despues = false;
    (function walk(x: Parser.SyntaxNode) {
      if (despues) return;
      if (x.startIndex > llamada.endIndex && x.type === "call_expression" && /(^|::)fork$/.test(x.childForFieldName("function")?.text ?? "")) {
        despues = true;
        return;
      }
      for (const h of x.namedChildren) walk(h);
    })(n);
    if (despues) return n;
  }
  return null;
}

/** ¿Puede la variable valer lo que devuelve un accept() que ha ido bien (cero
 * o positivo) en `clases`? */
const conExito = (clases: Set<string>) => clases.has("cero") || clases.has("positivo");

/** El bucle más interno que contiene a `llamada` y que puede volver a
 * aceptar después de un accept() que ha ido bien, guardando el resultado en
 * `nombre`; o null. Ver el comentario de cabecera. */
function bucleQueVuelveAAceptar(llamada: Parser.SyntaxNode, nombre: string): Parser.SyntaxNode | null {
  // Dentro de una condición, `(c = accept(...))` vale lo mismo que `c`.
  const asignada = () => true;
  for (let lazo = llamada.parent; lazo && lazo.type !== "function_definition"; lazo = lazo.parent) {
    if (!BUCLES.includes(lazo.type)) continue;
    if (lazo.type !== "for_range_loop") {
      const condicion = lazo.childForFieldName("condition");
      if (condicion && usaLaVariable(condicion, nombre)) {
        const clases = clasesDeLaCondicion(condicion, nombre, asignada);
        if (!clases || !conExito(clases.cierta)) continue;
      }
    }
    // Un return o un exit() que se ejecuta siempre tras aceptar sale también
    // de los bucles de fuera; un break, solo de este.
    const sale = saleTrasAceptar(lazo, llamada, nombre);
    if (sale === "funcion" || noVuelveAlPrincipio(lazo, llamada)) return null;
    if (sale === "bucle") continue;
    return lazo;
  }
  return null;
}

/** ¿Aparece la variable `nombre` dentro de `n`? */
function usaLaVariable(n: Parser.SyntaxNode, nombre: string): boolean {
  if (n.type === "identifier" && n.text === nombre) return true;
  return n.namedChildren.some((h) => usaLaVariable(h, nombre));
}

/** ¿Hay en `lazo`, después de `llamada`, un break, un return o un exit() que
 * sale del bucle y se ejecuta cuando accept() ha ido bien sin depender de
 * nada más? Solo puede haber por encima ramas de un if que comparan la
 * variable y que se toman con éxito. Devuelve "funcion" si es un return o un
 * exit(), que salen de la función entera, "bucle" si es un break, y null si
 * no hay ninguno. */
function saleTrasAceptar(
  lazo: Parser.SyntaxNode,
  llamada: Parser.SyntaxNode,
  nombre: string
): "funcion" | "bucle" | null {
  const asignada = () => true;
  let sale: "funcion" | "bucle" | null = null;
  (function walk(n: Parser.SyntaxNode) {
    if (sale === "funcion") return;
    if (n.type === "function_definition" || n.type === "lambda_expression") return;
    if (n.startIndex > llamada.endIndex && esSalida(n, lazo) && soloDependeDelExito(n, lazo, nombre, asignada)) {
      sale = n.type === "break_statement" ? "bucle" : "funcion";
      if (sale === "funcion") return;
    }
    for (const h of n.namedChildren) walk(h);
  })(lazo);
  return sale;
}

/** En un servidor con fork(), ¿sale siempre el padre de `bucle` después de
 * crear al hijo, sin volver a aceptar? Es el caso de `else if (pid > 0)
 * exit(0);`. Un break solo cuenta si no hay otro bucle por fuera. */
function elPadreNoVuelveAAceptar(bucle: Parser.SyntaxNode, llamada: Parser.SyntaxNode, forks: Set<string>): boolean {
  let hayOtroFuera = false;
  for (let n = bucle.parent; n && n.type !== "function_definition"; n = n.parent) {
    if (BUCLES.includes(n.type)) hayOtroFuera = true;
  }
  let sale = false;
  (function walk(n: Parser.SyntaxNode) {
    if (sale || n.type === "function_definition" || n.type === "lambda_expression") return;
    if (n.startIndex > llamada.endIndex && esSalida(n, bucle) && !(n.type === "break_statement" && hayOtroFuera)) {
      sale = [...forks, FORK_SIN_GUARDAR].some((v) =>
        soloDependeDelExito(n, bucle, v, undefined, (clases) => clases.has("positivo"))
      );
    }
    for (const h of n.namedChildren) walk(h);
  })(bucle);
  return sale;
}

/** ¿Sale `n` del bucle `lazo`? Un return o un exit() siempre; un break, si
 * no está dentro de otro bucle o de un switch más interno. */
function esSalida(n: Parser.SyntaxNode, lazo: Parser.SyntaxNode): boolean {
  if (n.type === "return_statement") return true;
  if (n.type === "call_expression") return /(^|::)(exit|_exit|_Exit)$/.test(n.childForFieldName("function")?.text ?? "");
  if (n.type !== "break_statement") return false;
  for (let a = n.parent; a && a.id !== lazo.id; a = a.parent) {
    if (BUCLES.includes(a.type) || a.type === "switch_statement") return false;
  }
  return true;
}

/** ¿Se ejecuta `n` siempre que accept() va bien? Todas las ramas que lo
 * contienen, hasta `lazo`, son de un if que compara la variable y se toman
 * con éxito. `exito` dice qué valores de la variable son un éxito: los de un
 * descriptor válido, si no se indica otra cosa. */
function soloDependeDelExito(
  n: Parser.SyntaxNode,
  lazo: Parser.SyntaxNode,
  nombre: string,
  asignada?: (v: Parser.SyntaxNode | null) => boolean,
  exito: (clases: Set<string>) => boolean = conExito
): boolean {
  let hijo = n;
  for (let a = n.parent; a && a.id !== lazo.id; hijo = a, a = a.parent) {
    if (a.type === "if_statement") {
      // La condición misma no es una rama.
      if (a.childForFieldName("condition")?.id === hijo.id) continue;
      const clases = clasesDeLaCondicion(a.childForFieldName("condition"), nombre, asignada);
      if (!clases) return false;
      const enElThen = a.childForFieldName("consequence")?.id === hijo.id;
      if (!exito(enElThen ? clases.cierta : clases.falsa)) return false;
    } else if (
      a.type === "else_clause" ||
      a.type === "compound_statement" ||
      a.type === "expression_statement"
    ) {
      continue;
    } else if (BUCLES.includes(a.type) || a.type === "switch_statement" || a.type === "case_statement" ||
      a.type === "conditional_expression" || a.type === "binary_expression") {
      return false;
    }
  }
  return true;
}

/** ¿Es `b` un bucle infinito: `while (1)`, `while (true)`, `for (;;)` o un
 * `do-while` con esa condición? */
function esBucleInfinito(b: Parser.SyntaxNode): boolean {
  const c = b.childForFieldName("condition");
  if (b.type === "for_statement" && !c) return true;
  if (!["for_statement", "while_statement", "do_statement"].includes(b.type) || !c) return false;
  return ["1", "true"].includes(c.text.replace(/[\s()]/g, ""));
}

/** ¿Hay en el bucle `b` un break que salga de él? */
function tieneBreakQueSale(b: Parser.SyntaxNode): boolean {
  let hay = false;
  (function walk(n: Parser.SyntaxNode) {
    if (hay || n.type === "function_definition" || n.type === "lambda_expression") return;
    if (n.type === "break_statement" && esSalida(n, b)) hay = true;
    for (const h of n.namedChildren) walk(h);
  })(b);
  return hay;
}

/** ¿Está `c` detrás de un bucle infinito del que no se sale con break, en un
 * bloque que también lo contiene? Entonces no se ejecuta nunca: de ese bucle
 * solo se sale con return o exit(), que no pasan por `c`. Con un goto en la
 * función no se sabe, y se responde que no. */
function detrasDeBucleSinSalida(c: Parser.SyntaxNode): boolean {
  const fn = funcionContenedora(c);
  if (!fn || fn.descendantsOfType("goto_statement").length > 0) return false;
  for (let hijo = c, p = c.parent; p && p.id !== fn.id; hijo = p, p = p.parent) {
    if (p.type !== "compound_statement") continue;
    for (const h of p.namedChildren) {
      if (h.startIndex >= hijo.startIndex) break;
      if (esBucleInfinito(h) && !tieneBreakQueSale(h)) return true;
    }
  }
  return false;
}

/** ¿Es la sentencia `h` un return o un exit()? Un break no cuenta: después
 * de él el bucle ya no vuelve a aceptar, y nada pisa el descriptor. */
function esSentenciaDeSalida(h: Parser.SyntaxNode, lazo: Parser.SyntaxNode): boolean {
  if (h.type === "return_statement") return true;
  if (h.type !== "expression_statement") return false;
  const e = h.namedChildren[0];
  return e?.type === "call_expression" && esSalida(e, lazo);
}

/** Después de `c`, ¿sale la vuelta del bucle `lazo` de la función o del
 * programa? Se mira lo que sigue a `c` en su bloque y en los bloques que lo
 * contienen, hasta el cuerpo de `lazo`: si aparece antes un return o un
 * exit(), la vuelta no continúa. Un bucle o un switch intermedio corta la
 * búsqueda, y entonces se responde que no. */
function saleDelBucleTras(c: Parser.SyntaxNode, lazo: Parser.SyntaxNode): boolean {
  for (let hijo = c, p = c.parent; p && p.id !== lazo.id; hijo = p, p = p.parent) {
    if (BUCLES.includes(p.type) || p.type === "switch_statement") return false;
    if (p.type !== "compound_statement") continue;
    for (const h of p.namedChildren) {
      if (h.startIndex < hijo.endIndex) continue;
      if (esSentenciaDeSalida(h, lazo)) return true;
    }
  }
  return false;
}

/** ¿Hay, dentro de `lazo` y después de `llamada`, un bucle infinito sin break
 * por el que pasa siempre la vuelta? Entonces la vuelta solo termina con un
 * return o un exit(), y `lazo` no llega a volver a aceptar. Un continue de
 * `lazo` puede volver al principio sin pasar por él, y entonces se responde
 * que no. */
function noVuelveAlPrincipio(lazo: Parser.SyntaxNode, llamada: Parser.SyntaxNode): boolean {
  const continuesDelLazo = lazo.descendantsOfType("continue_statement").some((c) => {
    let b: Parser.SyntaxNode | null = c.parent;
    while (b && !BUCLES.includes(b.type)) b = b.parent;
    return b?.id === lazo.id;
  });
  if (continuesDelLazo) return false;
  for (let hijo = llamada, p = llamada.parent; p && p.id !== lazo.id; hijo = p, p = p.parent) {
    if (p.type !== "compound_statement") continue;
    for (const h of p.namedChildren) {
      if (h.startIndex < hijo.endIndex) continue;
      if (esBucleInfinito(h) && !tieneBreakQueSale(h)) return true;
    }
  }
  return false;
}
