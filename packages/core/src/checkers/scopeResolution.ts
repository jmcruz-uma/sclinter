import Parser from "web-tree-sitter";

// Helper COMPARTIDO (no es una regla): resolver qué declaración de un nombre
// está vigente en un punto concreto del código.
//
// Existe por un defecto de diseño que comparte toda una familia de reglas
// (io-array-direccion-estilo, memcpy-array-direccion-estilo,
// io-container-direccion, memcpy-direccion-contenedor,
// struct-con-contenedor-direccion): todas recogían los nombres declarados
// con cierto tipo recorriendo la FUNCIÓN ENTERA, y luego preguntaban
// "¿este nombre está en el conjunto?". Sin noción de ámbito, dos variables
// distintas con el mismo nombre se confunden.
//
// Caso real que lo destapó:
//
//   int esperar_evento(...) {
//       std::array<char, 10> buffer;        // ámbito de la función
//       ...
//       if (fds[2].revents) {
//           char buffer;                    // SOMBREA al anterior
//           read_n(pipes[1], &buffer, 1);   // ← se avisaba aquí
//       }
//   }
//
// El aviso decía "usa buffer.data()" sobre un `char`, que no tiene .data():
// no era ruido inofensivo, era un consejo que no compila.
//
// La resolución que hace este helper es la de C++ simplificada: se sube
// desde el punto de uso por los bloques que lo contienen y, en cada uno, se
// buscan declaraciones de ese nombre ANTERIORES al uso; gana la más
// interna. Los parámetros de la función hacen de ámbito exterior. No se
// modela using/namespace/clases: para el código que se analiza aquí
// (funciones libres con variables locales) es suficiente, y ante la duda
// devuelve null, que las reglas interpretan como silencio.
//
// ADOPCIÓN INCREMENTAL (decisión del profesor, 2026-07-26): se aplica a una
// regla cada vez, midiendo el conjunto de pruebas entre medias. La primera es
// io-array-direccion-estilo, que es donde había un falso positivo medido;
// las otras cuatro no tienen ninguno, así que se irán pasando de una en una.

/** La definición de función que contiene a `node` (o el propio `node`, si
 * ya es una), o null si está fuera de cualquier función, como una variable
 * global. */
export function funcionContenedora(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

/** Todos los identificadores que declara una `declaration` o una
 * `parameter_declaration`. OJO: `uint8_t TIPO, id_SLOT;` produce DOS campos
 * `declarator` hermanos y `childForFieldName("declarator")` devuelve solo el
 * primero. También cubre `int a = 1, b = 2;` (hijos `init_declarator`) y los
 * declaradores compuestos (`char buf[10]`, `uint8_t *ptr`). */
export function nombresDeclarados(declaration: Parser.SyntaxNode): string[] {
  const nombres: string[] = [];
  for (let i = 0; i < declaration.childCount; i++) {
    if (declaration.fieldNameForChild(i) !== "declarator") continue;
    let cur: Parser.SyntaxNode | null = declaration.child(i);
    while (cur && cur.type !== "identifier" && cur.type !== "structured_binding_declarator") {
      cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
    }
    // `auto [k, v] = par;` o `for (auto& [k, v] : m)`: un declarador con
    // varios nombres.
    if (cur?.type === "structured_binding_declarator") {
      for (const n of cur.namedChildren) if (n.type === "identifier") nombres.push(n.text);
    } else if (cur) nombres.push(cur.text);
  }
  return nombres;
}

/** Las declaraciones que aporta al ámbito un hijo de un bloque: él mismo si
 * es una `declaration`; la del inicio de un `if` o un `switch`
 * (`if (int n = f(); n > 0)`, que tree-sitter guarda en un `init_statement`);
 * y la de la condición de un `if` o un `while` (`while (T *p = siguiente())`).
 * Las dos últimas están anidadas dentro de un `condition_clause`, así que
 * también se miran cuando el hijo es el propio `if`, `switch` o `while`. */
function declaracionesDe(hijo: Parser.SyntaxNode): Parser.SyntaxNode[] {
  if (hijo.type === "declaration") return [hijo];
  if (hijo.type === "init_statement") return hijo.namedChildren.filter((c) => c.type === "declaration");
  if (hijo.type === "condition_clause") {
    const r: Parser.SyntaxNode[] = [];
    for (const c of hijo.namedChildren) r.push(...declaracionesDe(c));
    return r;
  }
  return [];
}

/** El texto del tipo de una declaración, sin espacios (`std::array<char,10>`).
 * Devuelve "" si la declaración no tiene campo `type`. */
export function textoDelTipo(declaration: Parser.SyntaxNode): string {
  return declaration.childForFieldName("type")?.text.replace(/\s+/g, "") ?? "";
}

function parametrosDe(fnDef: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const params: Parser.SyntaxNode[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "parameter_list") {
      for (const p of n.namedChildren) {
        if (p.type === "parameter_declaration") params.push(p);
      }
      return;
    }
    for (const child of n.namedChildren) walk(child);
  }
  const declarator = fnDef.childForFieldName("declarator");
  if (declarator) walk(declarator);
  return params;
}

/** La declaración de `name` VIGENTE en el punto `useNode`, o null si no se
 * encuentra ninguna visible. Devuelve el nodo de la declaración para que
 * cada regla mire lo que le interese (normalmente el tipo): una
 * `declaration`, una `parameter_declaration` o, para la variable de un `for`
 * de rango, el `for_range_loop`. */
export function declaracionVigente(
  useNode: Parser.SyntaxNode,
  name: string
): Parser.SyntaxNode | null {
  let ambito: Parser.SyntaxNode | null = useNode.parent;

  while (ambito) {
    // Declaraciones DIRECTAS de este ámbito (no las de bloques hermanos, que
    // no están en ámbito) y anteriores al uso. En C++ un mismo nombre no
    // puede declararse dos veces en el mismo bloque, así que como mucho hay
    // una coincidencia por nivel.
    for (const hijo of ambito.namedChildren) {
      if (hijo.startIndex >= useNode.startIndex) break;
      for (const d of declaracionesDe(hijo)) {
        if (d.startIndex < useNode.startIndex && nombresDeclarados(d).includes(name)) return d;
      }
    }

    // La variable de un `for` de rango (`for (std::string &s : v)`) cuelga
    // del propio bucle, con sus campos `type` y `declarator`, y solo es
    // visible en el cuerpo: en `v`, la expresión que se recorre, todavía no
    // existe. Se devuelve el bucle, que tiene esos dos campos como una
    // `declaration`.
    if (ambito.type === "for_range_loop") {
      const cuerpo = ambito.childForFieldName("body");
      if (cuerpo && useNode.startIndex >= cuerpo.startIndex && nombresDeclarados(ambito).includes(name)) {
        return ambito;
      }
    }

    // Los parámetros son el ámbito más exterior de la función.
    if (ambito.type === "function_definition") {
      for (const p of parametrosDe(ambito)) {
        if (nombresDeclarados(p).includes(name)) return p;
      }
    }

    ambito = ambito.parent;
  }

  return null;
}

/** ¿Es `n` un argumento que tree-sitter ha tomado por un tipo? Un objeto
 * construido con paréntesis y argumentos que son solo nombres,
 * `std::thread t(atender, c);` o `std::string s(buf, n);`, se lee como la
 * declaración de una función `t` o `s` cuyos parámetros son de tipo `c`, `buf`
 * o `n`, también dentro de otra llamada (`std::ref(c)`). Esos nombres son
 * lecturas de la variable. */
export function esArgumentoLeidoComoTipo(n: Parser.SyntaxNode): boolean {
  if (n.type !== "type_identifier") return false;
  for (let h = n, p = n.parent; p; h = p, p = p.parent) {
    if (p.type === "function_declarator") {
      return p.childForFieldName("parameters")?.id === h.id && p.parent?.type === "declaration";
    }
    if (p.type === "declaration" || p.type === "compound_statement" || p.type === "function_definition") return false;
  }
  return false;
}
