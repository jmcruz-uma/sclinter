import Parser from "web-tree-sitter";
import { ES_COMPLETA, LECTURAS } from "./funcionesDeES";

// Regla: memcpy/read/write/... con una estructura entera de un tipo
// definido en el fichero, sin campos std::string ni std::vector (esos ya
// están prohibidos del todo por struct-con-contenedor-direccion), SIN que
// exista en el fichero un static_assert(sizeof(Tipo) == N) que verifique su
// tamaño. La estructura llega a la llamada como &variable (también dentro
// de un cast), como un puntero a ella, o como un array de C, un std::array o
// un std::vector de estructuras (el propio array, su .data() o &v[i]). La
// variable puede ser local, un parámetro o una variable global.
//
// Motivo: aunque la estructura no tenga memoria dinámica por dentro, el
// compilador puede insertar bytes de relleno entre campos por alineación —
// sizeof(estructura) puede no coincidir con la suma de sus campos, y ese
// relleno es basura no inicializada que viajaría por la red. Un static_assert no arregla el
// problema solo, pero OBLIGA a que el estudiante se enfrente a él en
// tiempo de compilación (si hay relleno inesperado, el assert falla) en
// vez de que se cuele en silencio. No hace falta que el checker sepa
// cuál es el tamaño "correcto" del protocolo — solo que exista la
// verificación.
//
// No exige que el static_assert aparezca ANTES de la llamada en el
// fichero — basta con que exista en algún punto, porque su efecto
// (fallar la compilación si el tamaño no cuadra) no depende del orden.
//
// Un mismo tipo puede tener varios nombres: el de la estructura y los de
// sus typedef (`typedef struct pdu {…} PDU;`, `typedef struct pdu PDU;`),
// o solo el del typedef si la estructura es anónima (`typedef struct {…}
// PDU;`). Todos ellos forman un único tipo, y un static_assert sobre
// cualquiera de esos nombres lo verifica.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const FUNCS = ["memcpy", ...ES_COMPLETA];

function enclosingFunction(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

/** Un tipo de estructura con todos sus nombres. */
interface StructInfo {
  names: Set<string>;
  hasContainerField: boolean;
}

function tieneCampoContenedor(body: Parser.SyntaxNode): boolean {
  for (const field of body.namedChildren) {
    if (field.type !== "field_declaration") continue;
    const typeText = field.childForFieldName("type")?.text.replace(/\s+/g, "") ?? "";
    if (typeText === "std::string" || typeText === "string" || /^(std::)?vector<.+>$/.test(typeText)) {
      return true;
    }
  }
  return false;
}

/** Nombres que introduce un typedef (`typedef … PDU, *PPDU;` → solo PDU). */
function nombresDeTypedef(def: Parser.SyntaxNode): string[] {
  const out: string[] = [];
  for (let i = 0; i < def.childCount; i++) {
    const c = def.child(i)!;
    if (def.fieldNameForChild(i) === "declarator" && c.type === "type_identifier") out.push(c.text);
  }
  return out;
}

/** Tipos de estructura del fichero, indexados por cada uno de sus nombres. */
function structsInFile(root: Parser.SyntaxNode): Map<string, StructInfo> {
  const porNombre = new Map<string, StructInfo>();
  const esEstructura = (n: Parser.SyntaxNode | null) =>
    n?.type === "struct_specifier" || n?.type === "class_specifier";

  // Primero las definiciones con cuerpo, con nombre propio o dentro de un typedef.
  function walk(n: Parser.SyntaxNode) {
    if (esEstructura(n)) {
      const body = n.childForFieldName("body");
      if (body) {
        const info: StructInfo = { names: new Set(), hasContainerField: tieneCampoContenedor(body) };
        const name = n.childForFieldName("name")?.text;
        if (name) info.names.add(name);
        if (n.parent?.type === "type_definition" && n.parent.childForFieldName("type")?.id === n.id) {
          for (const alias of nombresDeTypedef(n.parent)) info.names.add(alias);
        }
        for (const nombre of info.names) porNombre.set(nombre, info);
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);

  // Después los typedef sin cuerpo de una estructura ya conocida.
  for (const def of root.descendantsOfType("type_definition")) {
    const t = def.childForFieldName("type");
    if (!esEstructura(t) || t!.childForFieldName("body")) continue;
    const info = porNombre.get(t!.childForFieldName("name")?.text ?? "");
    if (!info) continue;
    for (const alias of nombresDeTypedef(def)) {
      info.names.add(alias);
      porNombre.set(alias, info);
    }
  }
  return porNombre;
}

/** Nombres de struct/class con un static_assert(sizeof(Nombre) == N) en cualquier punto del fichero. */
function structsWithSizeAssert(root: Parser.SyntaxNode): Set<string> {
  const names = new Set<string>();
  function sizeofTarget(node: Parser.SyntaxNode): string | null {
    if (node.type !== "sizeof_expression") return null;
    // sizeof(struct pdu) o sizeof(unsigned …): el argumento es un tipo.
    const tipo = node.childForFieldName("type")?.childForFieldName("type");
    if (tipo) {
      if (tipo.type === "struct_specifier" || tipo.type === "class_specifier") {
        return tipo.childForFieldName("name")?.text ?? null;
      }
      return tipo.type === "type_identifier" ? tipo.text : null;
    }
    let value = node.childForFieldName("value");
    if (value?.type === "parenthesized_expression") value = value.namedChildren[0] ?? value;
    return value?.type === "identifier" ? value.text : null;
  }
  function walk(n: Parser.SyntaxNode) {
    // En C11 la palabra clave es _Static_assert, que el analizador lee como
    // una llamada a función.
    const esStaticAssertDeC =
      n.type === "call_expression" && n.childForFieldName("function")?.text === "_Static_assert";
    if (n.type === "static_assert_declaration" || esStaticAssertDeC) {
      const expr = esStaticAssertDeC
        ? n.childForFieldName("arguments")?.namedChildren[0]
        : n.namedChildren[0];
      if (expr?.type === "binary_expression" && expr.childForFieldName("operator")?.text === "==") {
        const left = expr.childForFieldName("left");
        const right = expr.childForFieldName("right");
        const target = sizeofTarget(left!) ?? sizeofTarget(right!);
        if (target) names.add(target);
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return names;
}

/** Cómo se declara un nombre: su tipo (texto normalizado) y si es un
 * valor de ese tipo, un array de C de elementos de ese tipo o un puntero
 * a ese tipo. */
interface Declaracion {
  tipo: string;
  forma: "valor" | "array" | "puntero";
}

/** Declaración de `name` dentro de `scope` (una función, o una declaración
 * de nivel de fichero). "otra" si se declara de una forma que no interesa
 * (puntero a puntero, array de punteros, varias dimensiones); null si
 * `scope` no la declara. */
function declaracionDe(scope: Parser.SyntaxNode, name: string): Declaracion | "otra" | null {
  let result: Declaracion | "otra" | null = null;
  function walk(n: Parser.SyntaxNode) {
    if (result) return;
    if (n.type === "declaration" || n.type === "parameter_declaration") {
      const typeNode = n.childForFieldName("type");
      // Una declaración puede tener varios declaradores: `PDU a, b;`.
      const declNodes: Parser.SyntaxNode[] = [];
      for (let i = 0; i < n.childCount; i++) {
        if (n.fieldNameForChild(i) === "declarator") declNodes.push(n.child(i)!);
      }
      for (const declNode of typeNode ? declNodes : []) {
        if (result) break;
        let cur: Parser.SyntaxNode | null = declNode;
        // `PDU *p` declara un puntero, que se pasa tal cual (`write(sd, p, …)`).
        // `PDU v[4]` declara un array de C, que se pasa sin & (`write(sd, v,
        // …)`). Las combinaciones de las dos cosas, o más de un nivel, ya no
        // interesan.
        let punteros = 0;
        let dimensiones = 0;
        while (cur && cur.type !== "identifier") {
          if (cur.type === "pointer_declarator") punteros++;
          if (cur.type === "array_declarator") dimensiones++;
          cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
        }
        if (cur?.text !== name) continue;
        if (punteros + dimensiones > 1) {
          result = "otra";
          break;
        }
        // Declaración combinada `struct T {...} var;`: el nodo `type` es
        // el struct_specifier ENTERO, cuyo .text sería toda la definición
        // (cuerpo incluido), no el nombre del tipo. El nombre está en su
        // hijo `name`. En la forma separada (`T var;`) el `type` ya es un
        // type_identifier y su .text es directamente el nombre.
        const tipo =
          typeNode!.type === "struct_specifier" || typeNode!.type === "class_specifier"
            ? typeNode!.childForFieldName("name")?.text.replace(/\s+/g, "") ?? null
            : typeNode!.text.replace(/\s+/g, "");
        result = tipo ? { tipo, forma: dimensiones === 1 ? "array" : punteros === 1 ? "puntero" : "valor" } : "otra";
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(scope);
  return result;
}

/** Tipo de los elementos de un `std::array<T, N>` o de un `std::vector<T>`. */
function elementoDeContenedor(tipo: string): string | null {
  const m = /^(?:std::)?(?:array<(?:struct|class)?(\w+),.+|vector<(?:struct|class)?(\w+)>)$/.exec(tipo);
  return m ? m[1] ?? m[2] : null;
}

const CASTS_DE_CXX = ["reinterpret_cast", "static_cast", "const_cast"];

/** Lo que queda dentro de un cast: `(char *)&pdu`, `reinterpret_cast<char*>(&pdu)`. */
function quitarCasts(n: Parser.SyntaxNode): Parser.SyntaxNode {
  let cur = n;
  for (;;) {
    if (cur.type === "cast_expression") {
      const v = cur.childForFieldName("value");
      if (!v) return cur;
      cur = v;
    } else if (cur.type === "parenthesized_expression" && cur.namedChildCount === 1) {
      cur = cur.namedChildren[0];
    } else if (cur.type === "call_expression") {
      const f = cur.childForFieldName("function");
      const nombre = f?.type === "template_function" ? f.childForFieldName("name")?.text : undefined;
      const dentro = cur.childForFieldName("arguments")?.namedChildren[0];
      if (!nombre || !CASTS_DE_CXX.includes(nombre) || !dentro) return cur;
      cur = dentro;
    } else {
      return cur;
    }
  }
}

export function findStructSinStaticAssertIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  const structs = structsInFile(tree.rootNode);
  if (structs.size === 0) return findings;

  const asserted = structsWithSizeAssert(tree.rootNode);
  const esPlanaSinVerificar = (type: string) => {
    const info = structs.get(type);
    return !!info && !info.hasContainerField && ![...info.names].some((n) => asserted.has(n));
  };

  // Primero se busca el nombre en la función; si no lo declara, entre las
  // declaraciones de nivel de fichero (variables globales).
  const declaracion = (fn: Parser.SyntaxNode, name: string): Declaracion | null => {
    const local = declaracionDe(fn, name);
    if (local) return local === "otra" ? null : local;
    for (const d of tree.rootNode.namedChildren) {
      if (d.type !== "declaration") continue;
      const global = declaracionDe(d, name);
      if (global) return global === "otra" ? null : global;
    }
    return null;
  };

  // El verbo depende de la función: memcpy copia, las lecturas reciben y
  // las escrituras envían.
  const verbo = (bare: string, plural: boolean) => {
    const raiz = bare === "memcpy" ? "copia" : LECTURAS.includes(bare) ? "recibe" : "envía";
    return `se ${raiz}${plural ? "n" : ""}`;
  };
  const finDeMensaje = (type: string) =>
    `pero no hay ningún static_assert(sizeof(${type}) == N) en el fichero. El ` +
    `compilador puede meter relleno entre campos y, sin el static_assert, no ` +
    `hay garantía de que sizeof(${type}) sea el tamaño N correcto del mensaje.`;

  const mensajeValor = (variable: string, type: string, bare: string) =>
    `&${variable} es un ${type} y ${verbo(bare, false)} entero con ${bare}(), ` + finDeMensaje(type);

  const mensajeArray = (expresion: string, type: string, bare: string) =>
    `${expresion} apunta a estructuras ${type} que ${verbo(bare, true)} enteras con ${bare}(), ` +
    finDeMensaje(type);

  // Un puntero puede apuntar a una sola estructura o al principio de varias.
  const mensajePuntero = (puntero: string, type: string, bare: string) =>
    `${puntero} apunta a una o varias estructuras ${type} que ${verbo(bare, true)} enteras con ` +
    `${bare}(), ` + finDeMensaje(type);

  /** Tipo de los elementos de `nombre` si es un array de C, un std::array o
   * un std::vector de estructuras planas sin verificar; si no, null. */
  const elementoSinVerificar = (fn: Parser.SyntaxNode, nombre: string): string | null => {
    const d = declaracion(fn, nombre);
    const elemento = d?.forma === "array" ? d.tipo : d?.forma === "valor" ? elementoDeContenedor(d.tipo) : null;
    return elemento && esPlanaSinVerificar(elemento) ? elemento : null;
  };

  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      const fn = enclosingFunction(n);
      if (func && bare && fn && FUNCS.includes(bare)) {
        const args = n.childForFieldName("arguments");
        for (const arg of args?.namedChildren ?? []) {
          let message: string | null = null;
          const e = quitarCasts(arg);

          if (e.type === "pointer_expression" && e.child(0)?.text === "&") {
            const target = e.childForFieldName("argument");
            if (target?.type === "identifier") {
              // &variable, con variable de un tipo de estructura.
              const d = declaracion(fn, target.text);
              if (d?.forma === "valor" && esPlanaSinVerificar(d.tipo)) {
                message = mensajeValor(target.text, d.tipo, bare);
              }
            } else if (target?.type === "subscript_expression") {
              // &v[i], con v un array o un contenedor de estructuras.
              const v = target.childForFieldName("argument");
              const elemento = v?.type === "identifier" ? elementoSinVerificar(fn, v.text) : null;
              if (elemento) message = mensajeValor(target.text, elemento, bare);
            }
          } else if (e.type === "call_expression") {
            // X.data(), con X un std::array o un std::vector de estructuras.
            const f = e.childForFieldName("function");
            const obj = f?.type === "field_expression" ? f.childForFieldName("argument") : null;
            if (f?.childForFieldName("field")?.text === "data" && obj?.type === "identifier") {
              const elemento = elementoSinVerificar(fn, obj.text);
              if (elemento) message = mensajeArray(e.text, elemento, bare);
            }
          } else if (e.type === "identifier") {
            // v, con v un array de C de estructuras, o p, con p un puntero a
            // una estructura.
            const d = declaracion(fn, e.text);
            if (d?.forma === "array" && esPlanaSinVerificar(d.tipo)) {
              message = mensajeArray(e.text, d.tipo, bare);
            } else if (d?.forma === "puntero" && esPlanaSinVerificar(d.tipo)) {
              message = mensajePuntero(e.text, d.tipo, bare);
            }
          }

          if (message) findings.push({ startIndex: arg.startIndex, endIndex: arg.endIndex, message });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
