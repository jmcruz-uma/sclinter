import Parser from "web-tree-sitter";
import { VARIANTES_READ_N, VARIANTES_WRITE_N } from "./funcionesDeES";
import { pipeArrayNameFromArg } from "./pipeExtremosInvertidos";
import { definicionesDeFuncionesPropias } from "./aliasTracking";

// Regla: se usa fd[0] o fd[1] en read()/write()/read_n()/write_n() ANTES
// de que, en la misma función, se haya llamado a pipe(fd). Mismo patrón
// que accept-sin-listen: el nombre del array de descriptores se lee
// directamente del argumento de pipe(...), sin necesitar saber cómo
// se declaró esa variable.
//
// Si no hay ninguna llamada a pipe(...) en la función, no se avisa
// (no hay base para establecer el orden) — mismo criterio aplicado tras
// el fallo real que se corrigió en fork-antes-de-accept.
//
// TUBERÍA QUE NO SE CREA NUNCA. Segundo caso, independiente del orden: un
// array de dos elementos cuyos elementos se usan como descriptor en E/S,
// pero que en todo el fichero no recibe valor de ninguna forma. La evidencia
// es una disyunción cerrada sobre el propio código: cada aparición de su
// nombre (resuelta contra la declaración visible, para no confundirlo con
// una variable local homónima) tiene que ser una lectura de X[k]. Cualquier
// otra aparición lo descarta, porque podría darle valor: pipe(X),
// X.data(), X pasado entero a una función, X[k] = …, ++X[k], &X[k],
// std::cin >> X[k], o X[k] pasado a una función propia que lo recibe por
// referencia. También se descarta si una aparición no se puede
// resolver (por ejemplo, un miembro de una clase con el mismo nombre), si
// el fichero incluye cabeceras propias (otro fichero podría darle valor) o
// si el nombre aparece en el cuerpo de una macro, que el analizador no
// desglosa. Un array global o static vale 0 en sus dos elementos, es decir,
// la entrada estándar; uno local sin inicializar no tiene un valor válido.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

function enclosingFunction(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let n: Parser.SyntaxNode | null = node;
  while (n) {
    if (n.type === "function_definition") return n;
    n = n.parent;
  }
  return null;
}

interface PipeCall {
  arrayName: string;
  /** El argumento tal como está escrito: `fd` o `fd.data()`. */
  argText: string;
  startIndex: number;
}

function findPipeCalls(root: Parser.SyntaxNode): PipeCall[] {
  const results: PipeCall[] = [];
  function walk(n: Parser.SyntaxNode) {
    if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      if (func && /(^|::)pipe$/.test(func.text)) {
        const args = n.childForFieldName("arguments");
        const arg = args?.namedChildren[0];
        const arrayName = pipeArrayNameFromArg(arg);
        if (arg && arrayName) {
          results.push({ arrayName, argText: arg.text, startIndex: n.startIndex });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(root);
  return results;
}

/** Si `node` es ARRAY[algo], devuelve el nombre de ARRAY; si no, null. */
function subscriptArrayName(node: Parser.SyntaxNode): string | null {
  if (node.type !== "subscript_expression") return null;
  const arg = node.childForFieldName("argument");
  return arg?.type === "identifier" ? arg.text : null;
}

// Familia B: una tubería no se lee con recv ni se escribe con sendto.
const IO_FUNCS = ["read", ...VARIANTES_READ_N, "write", ...VARIANTES_WRITE_N];

// ---------------------------------------------------------------------------
// Tubería que no se crea nunca
// ---------------------------------------------------------------------------

/** Nombre que introduce un declarador (`x`, `x[2]`, `*x`, `&x`, `x = …`). */
function nombreDeclarado(d: Parser.SyntaxNode | null): Parser.SyntaxNode | null {
  let n = d;
  while (n && n.type !== "identifier") {
    if (n.type === "init_declarator" || n.type === "array_declarator" || n.type === "pointer_declarator") {
      n = n.childForFieldName("declarator");
    } else if (n.type === "reference_declarator") {
      n = n.namedChildren[0] ?? null;
    } else {
      return null;
    }
  }
  return n;
}

/** Identificadores que declara una declaración o un parámetro. */
function nombresDeclarados(decl: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const out: Parser.SyntaxNode[] = [];
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) !== "declarator") continue;
    const id = nombreDeclarado(decl.child(i));
    if (id) out.push(id);
  }
  return out;
}

const DESCONOCIDA = "desconocida" as const;

/** Declaración que liga la aparición `id` de un nombre: la más cercana
 * hacia fuera que lo declara antes de ese punto. DESCONOCIDA si el camino
 * pasa por un ámbito que no se modela (clases, plantillas, catch…). */
function declaracionDe(id: Parser.SyntaxNode): Parser.SyntaxNode | null | typeof DESCONOCIDA {
  const nombre = id.text;
  const declaraAqui = (d: Parser.SyntaxNode | null | undefined) =>
    !!d && (d.type === "declaration" || d.type === "parameter_declaration") &&
    nombresDeclarados(d).some((n) => n.text === nombre);
  let n: Parser.SyntaxNode | null = id.parent;
  while (n) {
    switch (n.type) {
      case "compound_statement":
      case "translation_unit":
      case "declaration_list":
        for (const c of n.namedChildren) {
          if (c.startIndex >= id.startIndex) break;
          if (declaraAqui(c)) return c;
        }
        break;
      case "function_definition":
      case "lambda_expression": {
        const params = n.childForFieldName("declarator")?.descendantsOfType("parameter_declaration") ?? [];
        const p = params.find((d) => declaraAqui(d));
        if (p) return p;
        break;
      }
      case "for_statement":
      case "for_range_loop": {
        for (const c of n.namedChildren) if (declaraAqui(c)) return c;
        break;
      }
      case "field_declaration_list":
      case "template_declaration":
      case "catch_clause":
      case "if_statement":
      case "switch_statement":
      case "while_statement":
        // Pueden declarar nombres que aquí no se buscan; solo son inocuos si
        // la aparición no está en esa parte de la cabecera.
        if (n.type === "field_declaration_list" || n.type === "template_declaration" || n.type === "catch_clause") {
          return DESCONOCIDA;
        }
        if (n.childForFieldName("condition")?.descendantsOfType("declaration").some((d) => declaraAqui(d))) {
          return DESCONOCIDA;
        }
        break;
    }
    n = n.parent;
  }
  return null;
}

/** ¿`decl` declara un array de exactamente dos elementos, sin valores
 * distintos de cero? Devuelve el identificador o null. */
function arrayDeDos(decl: Parser.SyntaxNode): Parser.SyntaxNode | null {
  if (decl.type !== "declaration") return null;
  if (decl.namedChildren.some((c) => c.type === "storage_class_specifier" && c.text === "extern")) return null;
  const declaradores: Parser.SyntaxNode[] = [];
  for (let i = 0; i < decl.childCount; i++) {
    if (decl.fieldNameForChild(i) === "declarator") declaradores.push(decl.child(i)!);
  }
  if (declaradores.length !== 1) return null;
  let d = declaradores[0];
  if (d.type === "init_declarator") {
    const v = d.childForFieldName("value");
    if (v?.type !== "initializer_list" || !v.namedChildren.every((c) => c.text === "0")) return null;
    d = d.childForFieldName("declarator")!;
  }
  if (d.type === "array_declarator") {
    if (d.childForFieldName("size")?.text !== "2") return null;
    const id = d.childForFieldName("declarator");
    return id?.type === "identifier" ? id : null;
  }
  if (d.type === "identifier") {
    const t = decl.childForFieldName("type");
    const plantilla = t?.type === "qualified_identifier" ? t.childForFieldName("name") : t;
    if (plantilla?.type !== "template_type" || plantilla.childForFieldName("name")?.text !== "array") return null;
    const args = plantilla.childForFieldName("arguments")?.namedChildren ?? [];
    return args.length === 2 && args[1].text === "2" ? d : null;
  }
  return null;
}

/** ¿Es la aparición `id` (argumento de X[k]) una lectura que no puede dar
 * valor al array? */
function esLecturaDeElemento(id: Parser.SyntaxNode, propias: Map<string, Parser.SyntaxNode>): boolean {
  const sub = id.parent;
  if (sub?.type !== "subscript_expression" || sub.childForFieldName("argument")?.id !== id.id) return false;
  const p = sub.parent;
  if (!p) return true;
  if (p.type === "assignment_expression" && p.childForFieldName("left")?.id === sub.id) return false;
  if (p.type === "update_expression") return false;
  if (p.type === "pointer_expression" && p.child(0)?.text === "&") return false;
  if (p.type === "binary_expression" && p.child(1)?.text === ">>" && p.childForFieldName("right")?.id === sub.id) {
    return false;
  }
  if (p.type === "init_declarator" && p.childForFieldName("declarator")?.type === "reference_declarator") return false;
  if (p.type === "argument_list") {
    const f = p.parent?.childForFieldName("function");
    const def = f ? propias.get(f.text) : undefined;
    if (def) {
      // Una función propia solo puede darle valor si recibe el elemento por
      // referencia.
      const params = def.childForFieldName("declarator")?.childForFieldName("parameters")?.namedChildren ?? [];
      const posicion = p.namedChildren.findIndex((c) => c.id === sub.id);
      const param = params[posicion];
      if (!param || param.type !== "parameter_declaration") return false;
      if (param.childForFieldName("declarator")?.type === "reference_declarator") return false;
    }
  }
  return true;
}

function tuberiasQueNoSeCreanNunca(root: Parser.SyntaxNode): Finding[] {
  const findings: Finding[] = [];
  if (root.descendantsOfType("preproc_include").some((i) => i.childForFieldName("path")?.type === "string_literal")) {
    return findings;
  }
  const textoDeMacros = root
    .descendantsOfType(["preproc_def", "preproc_function_def"])
    .map((m) => m.text)
    .join("\n");
  const propias = definicionesDeFuncionesPropias(root);

  for (const decl of root.descendantsOfType("declaration")) {
    const nombre = arrayDeDos(decl);
    if (!nombre) continue;
    if (new RegExp(`\\b${nombre.text}\\b`).test(textoDeMacros)) continue;

    const usos: Parser.SyntaxNode[] = [];
    let descartado = false;
    for (const id of root.descendantsOfType("identifier")) {
      if (id.text !== nombre.text || id.id === nombre.id) continue;
      const liga = declaracionDe(id);
      if (liga === DESCONOCIDA) { descartado = true; break; }
      if (liga?.id !== decl.id) continue;
      if (!esLecturaDeElemento(id, propias)) { descartado = true; break; }
      const sub = id.parent!;
      const args = sub.parent;
      const llamada = args?.type === "argument_list" ? args.parent : null;
      const bare = llamada?.childForFieldName("function")?.text.replace(/^.*::/, "");
      if (llamada && bare && IO_FUNCS.includes(bare) && args!.namedChildren[0]?.id === sub.id) {
        usos.push(llamada);
      }
    }
    if (descartado || usos.length === 0) continue;

    const ambito = decl.parent;
    const global = ambito?.type === "translation_unit" || ambito?.type === "declaration_list";
    const estatica = decl.namedChildren.some((c) => c.type === "storage_class_specifier" && c.text === "static");
    for (const llamada of usos) {
      const elemento = llamada.childForFieldName("arguments")!.namedChildren[0].text;
      const message = global || estatica
        ? `Se usa ${elemento} aquí, pero en todo el programa no se llama a pipe() con ${nombre.text} ` +
          `ni se le da valor de ninguna otra forma. Como es una variable ${global ? "global" : "static"}, ` +
          `sus dos elementos valen 0, que es el descriptor de la entrada estándar, no el de ninguna tubería.`
        : `Se usa ${elemento} aquí, pero en toda la función no se llama a pipe() con ${nombre.text} ` +
          `ni se le da valor de ninguna otra forma, así que no tiene ningún valor válido ` +
          `y no corresponde a ninguna tubería.`;
      findings.push({ startIndex: llamada.startIndex, endIndex: llamada.endIndex, message });
    }
  }
  return findings;
}

export function findPipeUsoAntesDeCrearIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  function walkFunctions(n: Parser.SyntaxNode) {
    if (n.type === "function_definition") {
      const pipeCalls = findPipeCalls(n);
      if (pipeCalls.length > 0) {
        const earliestByName = new Map<string, PipeCall>();
        for (const p of pipeCalls) {
          const prev = earliestByName.get(p.arrayName);
          if (prev === undefined || p.startIndex < prev.startIndex) earliestByName.set(p.arrayName, p);
        }

        function walkForIo(m: Parser.SyntaxNode) {
          if (m.type === "call_expression") {
            const func = m.childForFieldName("function");
            const bare = func?.text.replace(/^.*::/, "");
            if (func && bare && IO_FUNCS.includes(bare)) {
              const args = m.childForFieldName("arguments");
              const first = args?.namedChildren[0];
              const arrayName = first ? subscriptArrayName(first) : null;
              if (arrayName) {
                const pipeCall = earliestByName.get(arrayName);
                if (pipeCall !== undefined && m.startIndex < pipeCall.startIndex) {
                  findings.push({
                    startIndex: m.startIndex,
                    endIndex: m.endIndex,
                    message:
                      `Se usa ${first!.text} aquí, pero pipe(${pipeCall.argText}) todavía no se ha llamado en ` +
                      `este punto de la función. El descriptor no existe todavía.`,
                  });
                }
              }
            }
          }
          for (const child of m.namedChildren) walkForIo(child);
        }
        walkForIo(n);
      }
    }
    for (const child of n.namedChildren) walkFunctions(child);
  }
  walkFunctions(tree.rootNode);
  findings.push(...tuberiasQueNoSeCreanNunca(tree.rootNode));

  return findings;
}
