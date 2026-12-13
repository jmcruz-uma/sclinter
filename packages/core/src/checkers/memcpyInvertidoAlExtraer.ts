import Parser from "web-tree-sitter";
import { identificadorBase } from "./memcpyRepeatedDestination";
import { papelesDeLlamada } from "./funcionesDeES";
import { hasSizingBefore } from "./ioVectorData";
import { asignacionesQueLlegan, BUCLES, desenvuelveConversion, rutaDe } from "./punterosAlBufer";

// Regla: `memcpy` con los argumentos INVERTIDOS al extraer un campo de un
// buffer recibido de la red — `memcpy(almacen.data(), &tam, 2)` en vez de
// `memcpy(&tam, almacen.data(), 2)`. El efecto es doble y silencioso: la
// variable nunca recibe el campo, y los datos que llegaron del otro extremo se
// machacan con lo que hubiera en la variable.
//
// El informe de corrección manual de las pruebas lo marca [crítico] en SIETE
// alumnos (007, 016, 031, 043, 046, 070, 071), once ficheros. Hasta ahora solo
// se cazaba de refilón: `byteswap-uso-local-incorrecto` avisaba en algunas de
// esas líneas hablando del orden de bytes, que no es la causa.
//
// ---------------------------------------------------------------------------
// LAS TRES CONDICIONES, Y POR QUÉ NINGUNA JUZGA INTENCIONES
// ---------------------------------------------------------------------------
//
// El peligro de esta regla es evidente: `memcpy(buffer, &x, n)` es TAMBIÉN la
// forma correcta de construir un mensaje para enviarlo. Lo que distingue al bug
// no es la forma de la llamada, sino el papel del buffer y el de la variable.
//
//  (1) El DESTINO es un buffer que se recibió o se leyó ANTES de este punto
//      (read/read_n/recv/recvfrom, o el read/readsome de un flujo de C++; ver
//      papelesDeLlamada() en funcionesDeES.ts). Sin esto quedan 351 sitios en
//      el conjunto de pruebas: todos los memcpy de construcción de mensajes,
//      que son correctos.
//
//  (2) El DESTINO no se envía ni se escribe DESPUÉS (write/write_n/send/sendto,
//      o el write de un flujo de C++). Reutilizar
//      el buffer recibido para montar la respuesta encima es legítimo y
//      frecuente; si se envía luego, la escritura tenía sentido y se calla.
//      Caso real que lo exige: un caso que lee la
//      suscripción en `buffer` y reutiliza `buffer` para el NOTIFY que envía.
//      OJO: "algún envío posterior", no "el primer envío" — un buffer puede
//      enviarse antes y después (un caso en el que se manda una PDU de
//      SUBSCRIBE y luego otra de UNSUBSCRIBE en el mismo buffer).
//
//  (3) Y hay evidencia mecánica de que la variable no está haciendo de origen
//      de datos. TRES formas, y basta una:
//
//      (3a) Es un PARÁMETRO POR REFERENCIA no-const de la función y no se le
//           ha escrito nada antes. Un `espera_evento(int fd, uint16_t &seq)`
//           que copia `seq` HACIA el buffer termina sin cumplir su contrato:
//           el llamante se queda sin el campo. No hay nada que interpretar —
//           un parámetro no tiene inicializador que valorar.
//
//      (3b) La variable se LEE después de este memcpy sin ninguna escritura en
//           medio. Es una disyunción cerrada: o el memcpy iba al revés, o esa
//           lectura está leyendo un valor que el memcpy no ha tocado. Las dos
//           ramas son bug, así que no hace falta saber cuál pensaba el alumno.
//           Un `sizeof(x)` no es lectura (solo mira el tipo), y el lado
//           izquierdo de `x = ...` tampoco (escribe, no lee). Tampoco lo es
//           ser el destino de una llamada que escribe en él (`read_n(fd, &x,
//           n)`, `f.read(...)`, `fread`, `memcpy(&x, ...)`, `scanf`) ni de una
//           extracción `cin >> x`: todas escriben x.
//           Si no hay ninguna lectura más abajo y el memcpy está dentro de un
//           bucle, cuenta la lectura que hay en el bucle antes del memcpy,
//           porque se ejecuta en la vuelta siguiente. Solo si el bucle no le
//           escribe nada a la variable en ningún punto: así ninguna escritura
//           puede quedar entre el memcpy y esa lectura.
//
//      (3c) La variable se declara sin inicializador, no es `static`, y su
//           nombre no vuelve a aparecer entre la declaración y el memcpy (ni
//           en el bucle que lo contiene). También es disyunción cerrada: o el
//           memcpy iba al revés, o copia una variable que nunca tuvo valor.
//
//      En las tres, la variable se sigue también con sus otros nombres: las
//      referencias declaradas sobre ella (`T &r = x;`, encadenadas o no) y lo
//      apuntado por los punteros que solo reciben su dirección (`*p` tras
//      `T *p = &x;` o `p = &x;`). Leer `r` o `*p` es leer x, y escribir en
//      ellos es escribir en x. Un puntero que recibe cualquier otra cosa en
//      algún punto de la función no se sigue, porque ya no se sabe a qué
//      apunta.
//
// La condición (3) se planteó primero como "la variable no se ha escrito
// antes, y un inicializador trivial (`= 0`) no cuenta como escritura". Se
// DESCARTÓ (decisión del profesor, 2026-07-28): un `= 0` puede ser
// perfectamente el valor que se quiere escribir en el buffer, así que esa
// versión acusaba leyendo la intención del alumno. Y resultó innecesaria: los
// seis sitios del conjunto de pruebas que dependían de aquella excepción —los `= 0`
// y el `tipo` de casos observados— entran solos por (3b), porque el
// código los vuelve a leer justo después. La prueba no es de dónde vino el
// valor, sino que el programa se comporta como si el memcpy lo hubiera traído.
//
// MEDIDO sobre el conjunto de pruebas: 25 sitios en 11 ficheros, que
// son EXACTAMENTE los once que el informe manual marca como memcpy invertido.
// Cero avisos fuera de esa lista, cero en las soluciones del profesor, cero en
// las pruebas y las pruebas (ahí el patrón no aparece).
//
// LÍMITES ACEPTADOS:
//  - Solo `&identificador` como origen para la forma del escalar; `&pdu.campo`
//    queda fuera (el conjunto de pruebas no tiene ningún caso).
//
// SEGUNDA FORMA DE ORIGEN — CONTENEDOR SIN DIMENSIONAR (2026-07-29). El mismo
// despiste escrito con un contenedor: `memcpy(almacen.data(), texto.data(), n)`
// con `texto` un `std::string` que nunca se dimensionó. Aquí no hay
// "escritura previa" que mirar —un contenedor vacío no tiene ninguna—, así que
// la evidencia es la de `io-vector-data`: copiar DESDE el `.data()` de un
// contenedor sin dimensionar es copiar de la nada, y a la vez se machaca el
// buffer recibido. Las condiciones (1) y (2) siguen siendo las mismas, que son
// las que sostienen la acusación de "argumentos invertidos": el destino se
// leyó de la red y no se envía después, así que lo que se quería era extraer.
// MEDIDO: 2 sitios (dos casos observados, este
// último marcado como invertido en el informe manual). `std::vector` entra
// junto a `std::string` de forma preventiva, igual que `io-vector-data` entró
// en su día con 0 casos: el patrón recomendado en la asignatura es el vector,
// así que es donde aparecerá el mismo error en el futuro.
//  - Se pierde alguna línea suelta dentro de un fichero que sí se detecta:
//    un caso observado copia `tipo_PDU`, que ni es parámetro ni se lee
//    después. Sus dos hermanas (150 y 152) sí avisan, en el mismo bloque.
//  - La variable se sigue solo dentro de la función. El búfer de destino sí
//    se sigue a través de punteros, de campos puntero y de los parámetros
//    puntero de las funciones propias, y su envío también cuenta si se hace
//    dentro de otra función (ver `busca`).
//  - La inversión del lado del ENVÍO (`memcpy(&TIPO, mensaje.data(), 1)` sobre
//    un buffer que aún no se ha rellenado) NO entra
//    aquí: la caza `envio-de-buffer-sin-rellenar` por la consecuencia.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const COPY_FUNCS = ["memcpy", "mempcpy"];

/** Nombre de función sin `std::` ni espacios. */
function pelado(node: Parser.SyntaxNode | null): string {
  return node ? node.text.replace(/\s+/g, "").replace(/^.*::/, "") : "";
}

function anota<T>(m: Map<string, T[]>, k: string, v: T) {
  const lista = m.get(k);
  if (lista) lista.push(v);
  else m.set(k, [v]);
}

/** Parámetros por referencia NO const de una función definida.
 * (Comprobado sobre el árbol real: `reference_declarator` no tiene campo
 * `declarator`; su identificador es `namedChildren[0]`.) */
function parametrosPorReferencia(fnDef: Parser.SyntaxNode): Set<string> {
  const nombres = new Set<string>();
  const declarator = fnDef.childForFieldName("declarator");
  const lista =
    declarator?.childForFieldName("parameters") ??
    declarator?.namedChildren.find((c) => c.type === "parameter_list");
  for (const pd of lista?.namedChildren ?? []) {
    if (pd.type !== "parameter_declaration") continue;
    if (/\bconst\b/.test(pd.text)) continue;
    const dec = pd.childForFieldName("declarator");
    if (dec?.type !== "reference_declarator") continue;
    const id = dec.namedChildren[0];
    if (id?.type === "identifier") nombres.add(id.text);
  }
  return nombres;
}

/** Contenedores declarados en la función por defecto —`std::string texto;`,
 * `std::vector<char> v;`— y que por tanto arrancan VACÍOS. Un declarador que
 * no sea un identificador pelado (`v(n)`, `v = ...`, o el most vexing parse
 * `std::string d(argv[3]);`, que la gramática da como `function_declarator`)
 * significa que hay inicializador, así que no entra. */
function contenedoresVacios(fn: Parser.SyntaxNode): Set<string> {
  const nombres = new Set<string>();
  (function recoge(n: Parser.SyntaxNode) {
    if (n.type === "declaration") {
      const tipo = n.childForFieldName("type")?.text.replace(/\s+/g, "") ?? "";
      const decl = n.childForFieldName("declarator");
      const esContenedor = /^(std::)?(string|vector<.+>)$/.test(tipo);
      if (esContenedor && decl?.type === "identifier") nombres.add(decl.text);
    }
    for (const c of n.namedChildren) recoge(c);
  })(fn);
  return nombres;
}

interface Escritura {
  pos: number;
  nodo: Parser.SyntaxNode;
}

interface DatosDeFuncion {
  refParams: Set<string>;
  vacios: Set<string>;
  lecturasDeRed: Map<string, number[]>;
  envios: Map<string, number[]>;
  escrituras: Map<string, Escritura[]>;
  apariciones: Map<string, number[]>;
  /** Llamadas a otras funciones que reciben el nombre como argumento: la
   * función, la posición del argumento y dónde está la llamada. */
  pasos: Map<string, { pos: number; funcion: string; k: number }[]>;
  /** Referencias que se declaran sobre otro nombre (`T &r = x;`): r → x. */
  referencias: Map<string, string>;
  /** Todo lo que recibe cada puntero: el nombre al que apunta tras `&x`, o
   * null si recibe cualquier otra cosa. */
  destinosDePuntero: Map<string, (string | null)[]>;
  /** Posiciones de los nombres que solo se ligan a un alias (la r y la x de
   * `T &r = x;`, la x de `p = &x`): ahí no se lee ningún valor. */
  ligadas: Set<number>;
}

/** Nombre con el que se anota un acceso: `x` para x y `*p` para lo que
 * apunta p. */
function claveDeAcceso(n: Parser.SyntaxNode | null): string | null {
  while (n?.type === "parenthesized_expression") n = n.namedChildren[0] ?? null;
  if (n?.type === "identifier") return n.text;
  if (n?.type === "pointer_expression" && n.child(0)?.text === "*") {
    const arg = n.childForFieldName("argument");
    if (arg?.type === "identifier") return "*" + arg.text;
  }
  return null;
}

/** Los argumentos en los que una llamada ESCRIBE: el búfer de una lectura
 * (read/read_n/recv/recvfrom, o los métodos `.read()` y `.readsome()` de un
 * flujo), el de fread, el destino de memcpy/mempcpy/memmove, y las variables de
 * scanf, fscanf y sscanf. */
function destinosQueEscribe(llamada: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const papeles = papelesDeLlamada(llamada);
  if (papeles?.sentido === "lee") return papeles.destino ? [papeles.destino] : [];
  const func = llamada.childForFieldName("function");
  const args = llamada.childForFieldName("arguments")?.namedChildren ?? [];
  if (func?.type === "field_expression") return [];
  const nombre = pelado(func);
  if (nombre === "fread" || [...COPY_FUNCS, "memmove"].includes(nombre)) return args.slice(0, 1);
  if (nombre === "scanf") return args.slice(1);
  if (nombre === "fscanf" || nombre === "sscanf") return args.slice(2);
  return [];
}

/** Las variables en las que escribe una extracción de un flujo puesta como
 * sentencia (`cin >> a >> b;`): los operandos derechos de la cadena de `>>`.
 * Un desplazamiento suelto como sentencia no tendría efecto, así que ahí `>>`
 * solo puede ser una extracción. */
function destinosDeExtraccion(sentencia: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const r: Parser.SyntaxNode[] = [];
  let e: Parser.SyntaxNode | null = sentencia.namedChildren[0] ?? null;
  while (e?.type === "binary_expression" && e.childForFieldName("operator")?.text === ">>") {
    const der = e.childForFieldName("right");
    if (der) r.push(der);
    e = e.childForFieldName("left");
  }
  return r;
}

/** La x de `&x`, si la expresión es eso. */
function direccionDe(n: Parser.SyntaxNode | null): Parser.SyntaxNode | null {
  if (n?.type !== "pointer_expression" || n.child(0)?.text !== "&") return null;
  const arg = n.childForFieldName("argument");
  return arg?.type === "identifier" ? arg : null;
}

/** Los otros nombres con los que la función lee o escribe la variable
 * `nombre`: las referencias declaradas sobre ella (`T &r = x;`, también
 * encadenadas) y lo apuntado por los punteros que solo reciben su dirección
 * (`*p` tras `T *p = &x;` o `p = &x;`). Un puntero que en algún momento
 * recibe otra cosa no cuenta, porque ya no se sabe a qué apunta. */
function otrosNombres(nombre: string, d: DatosDeFuncion): Map<string, string> {
  const mismos = new Set([nombre]);
  let crece = true;
  while (crece) {
    crece = false;
    for (const [r, x] of d.referencias) {
      if (mismos.has(x) && !mismos.has(r)) {
        mismos.add(r);
        crece = true;
      }
    }
  }
  const r = new Map<string, string>();
  for (const m of mismos) if (m !== nombre) r.set(m, `${m}, que es otro nombre de ${nombre},`);
  for (const [p, destinos] of d.destinosDePuntero) {
    if (destinos.length > 0 && destinos.every((x) => x !== null && mismos.has(x))) {
      r.set("*" + p, `*${p}, ya que ${p} apunta a ${nombre},`);
    }
  }
  return r;
}

/** Lecturas de red, envíos, escrituras y apariciones de cada nombre en `fn`. */
function recogeDatos(fn: Parser.SyntaxNode): DatosDeFuncion {
  const d: DatosDeFuncion = {
    refParams: parametrosPorReferencia(fn),
    vacios: contenedoresVacios(fn),
    lecturasDeRed: new Map(),
    envios: new Map(),
    escrituras: new Map(),
    apariciones: new Map(),
    pasos: new Map(),
    referencias: new Map(),
    destinosDePuntero: new Map(),
    ligadas: new Set(),
  };
  const { lecturasDeRed, envios, escrituras, apariciones, pasos, destinosDePuntero, ligadas } = d;
  // El lado izquierdo de `x = ...` o de `*p = ...` escribe, no lee.
  const soloEscritas = new Set<number>();
  (function recoge(n: Parser.SyntaxNode, enSizeof: boolean) {
    if (n.type === "assignment_expression" && n.childForFieldName("operator")?.text === "=") {
      let izq = n.childForFieldName("left");
      while (izq?.type === "parenthesized_expression") izq = izq.namedChildren[0] ?? null;
      if (izq && claveDeAcceso(izq)) soloEscritas.add(izq.id);
    }
    // Donde una llamada o una extracción escribe, el nombre no se lee. Pasar
    // `&x` escribe x; pasar el puntero p escribe lo que apunta, `*p`.
    const destinos =
      n.type === "call_expression" ? destinosQueEscribe(n)
        : n.type === "expression_statement" ? destinosDeExtraccion(n)
          : [];
    for (const a of destinos) {
      let e = desenvuelveConversion(a);
      const conDireccion = e.type === "pointer_expression" && e.child(0)?.text === "&";
      if (conDireccion) e = desenvuelveConversion(e.childForFieldName("argument")!);
      if (e.type !== "identifier") continue;
      soloEscritas.add(e.id);
      const escritura = { pos: n.startIndex, nodo: n };
      anota(escrituras, e.text, escritura);
      if (!conDireccion) anota(escrituras, "*" + e.text, escritura);
    }
    // Referencias y punteros que pueden ser otro nombre de una variable.
    if (n.type === "init_declarator") {
      const decl = n.childForFieldName("declarator");
      const valor = n.childForFieldName("value");
      const nombre = decl?.namedChildren[0];
      if (decl?.type === "reference_declarator" && nombre?.type === "identifier" && valor?.type === "identifier") {
        d.referencias.set(nombre.text, valor.text);
        ligadas.add(valor.startIndex);
        ligadas.add(nombre.startIndex);
      }
      if (decl?.type === "pointer_declarator" && nombre?.type === "identifier") {
        const x = direccionDe(valor);
        anota(destinosDePuntero, nombre.text, x?.text ?? null);
        if (x) ligadas.add(x.startIndex);
      }
    }
    if (n.type === "assignment_expression" || n.type === "update_expression") {
      const izq = n.childForFieldName(n.type === "update_expression" ? "argument" : "left") ?? n.namedChildren[0];
      const clave = claveDeAcceso(izq ?? null);
      if (clave && !clave.startsWith("*")) {
        const x = n.type === "assignment_expression" && n.childForFieldName("operator")?.text === "="
          ? direccionDe(n.childForFieldName("right"))
          : null;
        anota(destinosDePuntero, clave, x?.text ?? null);
        if (x) ligadas.add(x.startIndex);
      }
      if (clave?.startsWith("*")) anota(escrituras, clave, { pos: n.startIndex, nodo: n });
    }
    if (n.type === "pointer_expression" && !enSizeof && !soloEscritas.has(n.id)) {
      const clave = claveDeAcceso(n);
      if (clave) anota(apariciones, clave, n.startIndex);
    }
    if (n.type === "call_expression") {
      const nombre = pelado(n.childForFieldName("function"));
      const args = n.childForFieldName("arguments")?.namedChildren ?? [];
      const papeles = papelesDeLlamada(n);
      if (papeles?.sentido === "lee" && papeles.destino) {
        const b = identificadorBase(papeles.destino);
        if (b) {
          anota(lecturasDeRed, b, n.startIndex);
          anota(escrituras, b, { pos: n.startIndex, nodo: n });
        }
      }
      if (papeles?.sentido === "escribe" && papeles.origen) {
        const b = identificadorBase(papeles.origen);
        if (b) anota(envios, b, n.startIndex);
      }
      if (COPY_FUNCS.includes(nombre) && args[0]) {
        const b = identificadorBase(args[0]);
        if (b) anota(escrituras, b, { pos: n.startIndex, nodo: n });
      }
      if (!papeles && !COPY_FUNCS.includes(nombre)) {
        args.forEach((a, k) => {
          const b = identificadorBase(a);
          if (b) anota(pasos, b, { pos: n.startIndex, funcion: nombre, k });
        });
      }
    }
    if (n.type === "assignment_expression") {
      const b = identificadorBase(n.childForFieldName("left"));
      if (b) anota(escrituras, b, { pos: n.startIndex, nodo: n });
    }
    if (n.type === "init_declarator") {
      const b = identificadorBase(n.childForFieldName("declarator"));
      if (b) anota(escrituras, b, { pos: n.startIndex, nodo: n });
    }
    if (n.type === "update_expression") {
      const arg = n.childForFieldName("argument") ?? n.namedChildren[0];
      const b = arg ? identificadorBase(arg) : null;
      if (b) anota(escrituras, b, { pos: n.startIndex, nodo: n });
    }
    // Dentro de un sizeof el nombre no se lee.
    if (n.type === "identifier" && !enSizeof && !soloEscritas.has(n.id)) anota(apariciones, n.text, n.startIndex);
    for (const c of n.namedChildren) recoge(c, enSizeof || n.type === "sizeof_expression");
  })(fn, false);
  return d;
}

/** Nombres de las funciones que el fichero declara con un prototipo. */
function prototipos(root: Parser.SyntaxNode): Set<string> {
  const r = new Set<string>();
  (function recorre(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") return;
    if (n.type === "declaration") {
      for (const d of n.childrenForFieldName("declarator")) {
        let x: Parser.SyntaxNode | null = d;
        while (x && x.type !== "function_declarator") x = x.childForFieldName("declarator") ?? null;
        const id = x?.childForFieldName("declarator");
        if (id?.type === "identifier") r.add(id.text);
      }
    }
    for (const c of n.namedChildren) recorre(c);
  })(root);
  return r;
}

const TIPO_ESCALAR = /^(unsigned|signed|short|long|int|char|bool|float|double|u?int(8|16|32|64)_t|size_t|ssize_t)$/;

/** La declaración local de `nombre` vigente en `pos`, si es un escalar sin
 * inicializador y sin `static` (una variable static arranca a 0). */
function declaradoSinValor(fn: Parser.SyntaxNode, nombre: string, pos: number): Parser.SyntaxNode | null {
  let hallada: Parser.SyntaxNode | null = null;
  (function recorre(n: Parser.SyntaxNode) {
    if (n.startIndex >= pos) return;
    if (n.type === "declaration") {
      for (const d of n.childrenForFieldName("declarator")) {
        if (d.type === "identifier" && d.text === nombre) hallada = n;
        else if (nombreDeclaradoEn(d) === nombre) hallada = null;
      }
    }
    for (const c of n.namedChildren) recorre(c);
  })(fn);
  const decl = hallada as Parser.SyntaxNode | null;
  if (!decl) return null;
  if (decl.namedChildren.some((c) => c.type === "storage_class_specifier")) return null;
  const tipo = decl.childForFieldName("type")?.text.replace(/\s+/g, " ").replace(/^std::/, "") ?? "";
  return tipo.split(" ").every((t) => TIPO_ESCALAR.test(t)) ? decl : null;
}

/** Identificador que declara un declarador, con inicializador o sin él. */
function nombreDeclaradoEn(d: Parser.SyntaxNode): string | null {
  let x: Parser.SyntaxNode | null = d;
  while (x && x.type !== "identifier") x = x.childForFieldName("declarator") ?? x.namedChildren[0] ?? null;
  return x?.text ?? null;
}

/** Nombre de la función definida por `fn`. */
function nombreDeFuncion(fn: Parser.SyntaxNode): string | null {
  let d = fn.childForFieldName("declarator");
  while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator") ?? d.namedChildren[0] ?? null;
  const n = d?.childForFieldName("declarator");
  return n?.type === "identifier" ? n.text : null;
}

/** Posición de cada parámetro puntero (`char *p`) de la función `fn`. */
function parametrosPuntero(fn: Parser.SyntaxNode): Map<string, number> {
  const r = new Map<string, number>();
  let d = fn.childForFieldName("declarator");
  while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator") ?? d.namedChildren[0] ?? null;
  const ps = (d?.childForFieldName("parameters")?.namedChildren ?? []).filter((p) => p.type === "parameter_declaration");
  ps.forEach((p, i) => {
    const dec = p.childForFieldName("declarator");
    const id = dec?.type === "pointer_declarator" ? dec.childForFieldName("declarator") : null;
    if (id?.type === "identifier") r.set(id.text, i);
  });
  return r;
}

/** La variable o el campo puntero que hay en la base de `expr`: `p` en
 * `p + 2` o en `(char *)p`, `s.p` en `s.p + k`. */
function rutaDelPuntero(expr: Parser.SyntaxNode): string | null {
  let e = desenvuelveConversion(expr);
  while (e.type === "binary_expression" && ["+", "-"].includes(e.childForFieldName("operator")?.text ?? "")) {
    const l = e.childForFieldName("left");
    if (!l) return null;
    e = desenvuelveConversion(l);
  }
  return e.type === "identifier" || e.type === "field_expression" ? rutaDe(e) : null;
}

export function findMemcpyInvertidoAlExtraerIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  const funciones: Parser.SyntaxNode[] = [];
  (function recoge(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") funciones.push(n);
    for (const c of n.namedChildren) recoge(c);
  })(tree.rootNode);

  const definiciones = new Map<string, Parser.SyntaxNode[]>();
  for (const fn of funciones) {
    const nombre = nombreDeFuncion(fn);
    if (nombre) anota(definiciones, nombre, fn);
  }
  const declaradas = prototipos(tree.rootNode);
  const cache = new Map<number, DatosDeFuncion>();
  const datosDe = (fn: Parser.SyntaxNode): DatosDeFuncion => {
    let d = cache.get(fn.id);
    if (!d) {
      d = recogeDatos(fn);
      cache.set(fn.id, d);
    }
    return d;
  };

  /** El búfer al que apunta el destino `nodo` de un memcpy en `uso`, si es un
   * puntero (variable o campo) cuyas asignaciones que llegan a ese punto
   * apuntan todas a un mismo búfer leído de la red. */
  function buferDelPuntero(fn: Parser.SyntaxNode, ruta: string, uso: Parser.SyntaxNode, enCurso: Set<string>): string | null {
    if (enCurso.has(ruta)) return null;
    const { asignaciones, sinCorte } = asignacionesQueLlegan(ruta, uso);
    if (sinCorte || asignaciones.length === 0) return null;
    const bufs = new Set<string>();
    for (const a of asignaciones) {
      if (!a.valor) return null;
      const base = identificadorBase(desenvuelveConversion(a.valor));
      if (!base) return null;
      if (datosDe(fn).lecturasDeRed.has(base)) {
        bufs.add(base);
        continue;
      }
      // Otro puntero: se mira a qué apunta en el punto de la asignación.
      const r = rutaDelPuntero(a.valor);
      const b = r ? buferDelPuntero(fn, r, a.nodo, new Set([...enCurso, ruta])) : null;
      if (!b) return null;
      bufs.add(b);
    }
    return bufs.size === 1 ? [...bufs][0] : null;
  }

  /** El búfer leído al que apunta `expr` en `uso`: el propio búfer o un
   * puntero a él. */
  function buferApuntado(fn: Parser.SyntaxNode, expr: Parser.SyntaxNode, uso: Parser.SyntaxNode): { bufer: string; via: string | null } | null {
    const base = identificadorBase(expr);
    if (base && datosDe(fn).lecturasDeRed.has(base)) return { bufer: base, via: null };
    const ruta = rutaDelPuntero(expr);
    const b = ruta ? buferDelPuntero(fn, ruta, uso, new Set()) : null;
    return b && ruta ? { bufer: b, via: ruta } : null;
  }

  /** ¿Envía la función `nombre` lo que recibe en el argumento `k`? Una
   * función propia lo envía si lo pasa a write/send/... o a otra función
   * que lo envía. Una función que el fichero solo declara, sin definirla,
   * puede enviarlo: no se ve qué hace. */
  const enviosDeParametro = new Map<string, boolean>();
  function enviaParametro(nombre: string, k: number): boolean {
    const defs = definiciones.get(nombre) ?? [];
    if (defs.length === 0) return declaradas.has(nombre);
    if (defs.length !== 1) return true;
    const clave = `${nombre}#${k}`;
    const c = enviosDeParametro.get(clave);
    if (c !== undefined) return c;
    enviosDeParametro.set(clave, false);
    const def = defs[0];
    let d = def.childForFieldName("declarator");
    while (d && d.type !== "function_declarator") d = d.childForFieldName("declarator") ?? d.namedChildren[0] ?? null;
    const p = (d?.childForFieldName("parameters")?.namedChildren ?? []).filter((x) => x.type === "parameter_declaration")[k];
    const decl = p?.childForFieldName("declarator");
    const param = decl ? nombreDeclaradoEn(decl) : null;
    let r = false;
    if (param) {
      const datos = datosDe(def);
      r =
        (datos.envios.get(param) ?? []).length > 0 ||
        (datos.pasos.get(param) ?? []).some((q) => enviaParametro(q.funcion, q.k));
    }
    enviosDeParametro.set(clave, r);
    return r;
  }

  /** ¿Se envía `b` después de `fin` en la función `fn`, directamente o
   * pasándolo a una función que puede enviarlo? */
  function seEnviaDespues(fn: Parser.SyntaxNode, b: string | null, fin: number): boolean {
    if (b === null) return false;
    const d = datosDe(fn);
    if ((d.envios.get(b) ?? []).some((p) => p > fin)) return true;
    return (d.pasos.get(b) ?? []).some((q) => q.pos > fin && enviaParametro(q.funcion, q.k));
  }

  /** Una llamada a la función `fn` cuyo argumento número `k` apunta a un
   * búfer leído de la red antes de la llamada y que no se envía después. Solo
   * si la función está definida una vez. */
  function llamadaConBuferLeido(fn: Parser.SyntaxNode, k: number): { bufer: string; linea: number } | null {
    const nombre = nombreDeFuncion(fn);
    if (!nombre || (definiciones.get(nombre) ?? []).length !== 1) return null;
    for (const llamante of funciones) {
      const d = datosDe(llamante);
      let hallada: { bufer: string; linea: number } | null = null;
      (function recorre(n: Parser.SyntaxNode) {
        if (hallada) return;
        if (n.type === "call_expression" && pelado(n.childForFieldName("function")) === nombre) {
          const arg = n.childForFieldName("arguments")?.namedChildren[k];
          const r = arg ? buferApuntado(llamante, arg, n) : null;
          const base = arg ? identificadorBase(arg) : null;
          if (
            r &&
            (d.lecturasDeRed.get(r.bufer) ?? []).some((p) => p < n.startIndex) &&
            ![r.bufer, base].some((b) => seEnviaDespues(llamante, b, n.endIndex))
          ) {
            hallada = { bufer: r.bufer, linea: n.startPosition.row + 1 };
            return;
          }
        }
        for (const c of n.namedChildren) recorre(c);
      })(llamante);
      if (hallada) return hallada;
    }
    return null;
  }

  for (const fn of funciones) {
    const datos = datosDe(fn);
    const { refParams, vacios, lecturasDeRed, envios, escrituras, apariciones } = datos;
    const punteros = parametrosPuntero(fn);

    (function busca(n: Parser.SyntaxNode) {
      if (n.type === "call_expression") {
        const nombre = pelado(n.childForFieldName("function"));
        const args = n.childForFieldName("arguments")?.namedChildren ?? [];
        if (COPY_FUNCS.includes(nombre) && args.length >= 2) {
          const origen = args[1];
          const inicio = n.startIndex;
          const fin = n.endIndex;

          // El destino puede ser el propio búfer leído o un puntero que en este
          // punto apunta a él (ver punterosAlBufer.ts). `nombre` es como se
          // escribe en el memcpy y `comoSeNombra`, cómo lo presenta el mensaje.
          const apuntado = buferApuntado(fn, args[0], n);
          let destino = apuntado?.bufer ?? identificadorBase(args[0]);
          let nombreDestino = apuntado?.via ?? destino;
          let comoSeNombra = apuntado?.via ? `${apuntado.via}, que apunta a ${apuntado.bufer},` : `${destino},`;

          // (1) el destino se leyó de la red antes de este punto, y
          // (2) no se envía después. Las dos son las que sostienen la
          // acusación de "invertidos", y valen para las dos formas de origen.
          // El envío puede hacerse con el búfer o con el puntero.
          let leidoAntes = destino
            ? (lecturasDeRed.get(destino) ?? []).some((p) => p < inicio)
            : false;
          const enviadoDespues = [destino, identificadorBase(args[0])].some((b) => seEnviaDespues(fn, b, fin));

          // Un parámetro puntero al que la función no da otro valor: el búfer
          // es el que le pasa quien la llama. Basta una llamada en la que el
          // argumento sea un búfer recién leído que no se envía después.
          if (!leidoAntes) {
            const ruta = rutaDelPuntero(args[0]);
            const k = ruta !== null ? punteros.get(ruta) : undefined;
            if (ruta !== null && k !== undefined && asignacionesQueLlegan(ruta, n).asignaciones.length === 0) {
              const llamada = llamadaConBuferLeido(fn, k);
              if (llamada) {
                destino = llamada.bufer;
                nombreDestino = ruta;
                comoSeNombra = `${ruta}, que en la llamada de la línea ${llamada.linea} apunta a ${llamada.bufer},`;
                leidoAntes = true;
              }
            }
          }

          if (destino && leidoAntes && !enviadoDespues) {
            // --- Origen `&identificador`: un escalar -------------------------
            const idOrigen =
              origen.type === "pointer_expression" ? origen.childForFieldName("argument") : null;
            if (idOrigen?.type === "identifier") {
              const escalar = idOrigen.text;
              // La variable se lee y se escribe también a través de sus
              // referencias y de los punteros que solo apuntan a ella.
              const alias = otrosNombres(escalar, datos);
              const claves = [escalar, ...alias.keys()];
              const susEscrituras = claves.flatMap((c) => escrituras.get(c) ?? []);
              const susApariciones = claves.flatMap((c) =>
                (apariciones.get(c) ?? []).map((pos) => ({ pos, clave: c }))
              );

              // (3a) parámetro por referencia todavía sin escribir
              const escritoAntes = susEscrituras.some((e) => e.pos < inicio);
              const esSalidaSinRellenar = refParams.has(escalar) && !escritoAntes;

              // (3b) se lee después sin escritura en medio. Una escritura que
              // CONTIENE esa lectura (`x = byteswap(x)`) no cuenta: lee antes
              // de escribir.
              const posteriores = susApariciones
                .filter((a) => a.pos > fin && !datos.ligadas.has(a.pos))
                .sort((a, b) => a.pos - b.pos);
              let seLeeDespues = false;
              let atravesDe = "";
              let enLaVueltaSiguiente: number | null = null;
              if (posteriores.length > 0) {
                const primera = posteriores[0].pos;
                atravesDe = alias.get(posteriores[0].clave) ?? "";
                seLeeDespues = !susEscrituras.some(
                  (e) =>
                    e.pos > fin &&
                    e.pos < primera &&
                    !(primera >= e.nodo.startIndex && primera <= e.nodo.endIndex)
                );
              } else {
                // Sin lectura más abajo, dentro de un bucle cuenta la de la
                // vuelta siguiente: lo que está antes del memcpy en el bucle
                // se vuelve a ejecutar después de él. Solo si el bucle no le
                // escribe nada a la variable en ningún punto, porque entonces
                // ninguna escritura puede quedar entre el memcpy y esa lectura.
                let bucle: Parser.SyntaxNode | null = null;
                for (let p = n.parent; p && p.id !== fn.id && !bucle; p = p.parent) {
                  if (BUCLES.includes(p.type)) bucle = p;
                }
                if (bucle) {
                  const enBucle = (q: number) => q >= bucle!.startIndex && q < bucle!.endIndex;
                  const previas = susApariciones
                    .filter((a) => enBucle(a.pos) && a.pos < inicio && !datos.ligadas.has(a.pos))
                    .sort((a, b) => a.pos - b.pos);
                  if (previas.length > 0 && !susEscrituras.some((e) => enBucle(e.pos))) {
                    seLeeDespues = true;
                    atravesDe = alias.get(previas[0].clave) ?? "";
                    enLaVueltaSiguiente =
                      fn.tree.rootNode.descendantForIndex(previas[0].pos).startPosition.row + 1;
                  }
                }
              }

              // (3c) la variable no tiene ningún valor: se declara sin
              // inicializador y su nombre no vuelve a aparecer antes del
              // memcpy, ni en el bucle que lo contiene. O el memcpy va al
              // revés, o copia una variable sin valor: las dos son error.
              let sinValor = false;
              const decl = declaradoSinValor(fn, escalar, inicio);
              if (decl) {
                let desde = decl.endIndex;
                let hasta = inicio;
                for (let p = n.parent; p && p.id !== fn.id; p = p.parent) {
                  if (BUCLES.includes(p.type)) {
                    desde = Math.min(desde, Math.max(decl.endIndex, p.startIndex));
                    hasta = Math.max(hasta, p.endIndex);
                  }
                }
                const fuera = (q: number) => q >= desde && q < hasta && !(q >= inicio && q <= fin);
                sinValor =
                  !susApariciones.some((a) => fuera(a.pos)) &&
                  !susEscrituras.some((e) => fuera(e.pos));
              }

              if (esSalidaSinRellenar || seLeeDespues || sinValor) {
                const porQue = esSalidaSinRellenar
                  ? `${escalar} es un parámetro por referencia que esta función tenía que ` +
                  `rellenar, así que quien la llamó se quedará sin ese valor`
                  : seLeeDespues
                    ? (enLaVueltaSiguiente !== null
                      ? `${escalar} se vuelve a usar en la siguiente vuelta del bucle, en la línea ` +
                        `${enLaVueltaSiguiente}` + (atravesDe ? ` a través de ${atravesDe}` : "") + `,`
                      : `${escalar} se usa justo después` + (atravesDe ? ` a través de ${atravesDe}` : ",")) +
                    ` como si este memcpy() la hubiera rellenado`
                    : `${escalar} se declara pero nunca se le ha asignado ningún valor, por ` +
                    `lo tanto lo que se copia no tiene sentido`;
                findings.push({
                  startIndex: inicio,
                  endIndex: fin,
                  message:
                    `Los argumentos de este memcpy() parecen invertidos: el destino es ` +
                    `${comoSeNombra} el búfer donde se acaban de recibir o leer los datos, y el origen es ` +
                    `${escalar}. Así se escribe ${escalar} ENCIMA de los datos recibidos o leídos, ` +
                    `que se pierden; además, ${porQue}. Para extraer el campo hay que ` +
                    `copiar en el otro sentido: ${escalar} de destino y ${nombreDestino} de ` +
                    `origen.`,
                });
              }
            }

            // --- Origen `contenedor.data()` sin dimensionar ------------------
            // (3c) Copiar desde el .data() de un contenedor vacío es copiar de
            // la nada, y además machaca lo recibido. No hay "escritura previa"
            // que mirar: la evidencia es que nunca se dimensionó.
            const func = origen.type === "call_expression" ? origen.childForFieldName("function") : null;
            const objeto =
              func?.type === "field_expression" && func.childForFieldName("field")?.text === "data"
                ? func.childForFieldName("argument")
                : null;
            if (objeto?.type === "identifier" && vacios.has(objeto.text)) {
              if (!hasSizingBefore(fn, objeto.text, inicio)) {
                findings.push({
                  startIndex: inicio,
                  endIndex: fin,
                  message:
                    `Los argumentos de este memcpy() parecen invertidos: el destino es ` +
                    `${comoSeNombra} el búfer donde se acaban de recibir o leer los datos, y el origen es ` +
                    `${objeto.text}, que no se ha dimensionado en ningún momento, así que ` +
                    `no hay nada que copiar de él. Se machacan los datos recibidos o leídos con ` +
                    `memoria vacía. Para extraer el contenido hay que copiar en el otro ` +
                    `sentido, y dimensionar ${objeto.text} antes ` +
                    `(${objeto.text}.resize(n)).`,
                });
              }
            }
          }
        }
      }
      for (const c of n.namedChildren) busca(c);
    })(fn);
  }

  return findings;
}
