import Parser from "web-tree-sitter";
import { consulta } from "./consultas";
import { declaracionVigente, textoDelTipo } from "./scopeResolution";
import { direccionConDesplazamiento, elementoDelTipo, esTipoDeUnByte, mensajeContenedor } from "./direccionConDesplazamiento";

// Regla: memcpy(&variable, ..., n) donde `variable` es un std::string o
// un std::vector. Esto NO escribe en el contenido — sobreescribe la
// representación interna del objeto (punteros a heap, tamaño, capacidad),
// lo cual es comportamiento indefinido casi con toda seguridad.
//
// Comprobado empíricamente (no es una suposición): &variable y
// variable.data() son direcciones DISTINTAS tanto para std::string como
// para std::vector (el contenido vive en heap, el objeto en la pila).
//
// También como ORIGEN, `memcpy(destino, &texto, n)`: la dirección del
// objeto tampoco es la de su contenido, y lo que se copia al destino es la
// representación interna (el puntero a los datos, el tamaño y la capacidad),
// no los caracteres ni los elementos. El objeto no se estropea, pero lo que
// llega al mensaje es basura. El mensaje es distinto en cada caso.
//
// std::array queda deliberadamente FUERA de esta regla: para std::array,
// &variable y variable.data() son la MISMA dirección (no tiene punteros
// ni estado oculto, es literalmente un array de C envuelto), así que
// memcpy(&arr, ...) es el patrón correcto para volcar bytes de tamaño
// fijo, no un bug. Incluirlo aquí generaría falsos positivos sobre
// código válido.
//
// También `&texto + k`, como destino o como origen. El & se aplica antes que
// la suma, así que la dirección queda detrás del objeto, fuera incluso de su
// representación interna (ver direccionConDesplazamiento.ts). Tiene su propio
// mensaje.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const MEMCPY_QUERY = `
(call_expression
  function: (_) @func
  arguments: (argument_list
    . (_) @arg0
    . (_) @arg1
    . (_) @arg2
    .)
) @call
`;

/** Si el nombre corresponde, EN ESE PUNTO, a un std::string o a un
 * std::vector, devuelve cuál de los dos; si no, null. Se resuelve la
 * declaración vigente (ver checkers/scopeResolution.ts) en vez de recoger
 * nombres de la función entera: dos variables distintas pueden compartir
 * nombre si una sombrea a la otra dentro de un bloque. */
function contenedorEnEsePunto(
  useNode: Parser.SyntaxNode,
  name: string
): "std::string" | "std::vector" | null {
  const decl = declaracionVigente(useNode, name);
  if (!decl) return null;
  const tipo = textoDelTipo(decl);
  if (tipo === "std::string" || tipo === "string") return "std::string";
  if (/^(std::)?vector<.+>$/.test(tipo)) return "std::vector";
  return null;
}

/** Última frase del aviso de `&c + k`: cómo llegar al contenido. Escribir en
 * un std::string con memcpy() no se recomienda nunca, así que ahí el consejo
 * es el mismo que sin desplazamiento. */
export function consejoConDesplazamiento(
  useNode: Parser.SyntaxNode,
  nombre: string,
  tipo: "std::string" | "std::vector",
  acceso: "escribe" | "lee"
): string {
  if (tipo === "std::string" && acceso === "escribe") {
    return "Escribir a bajo nivel en un std::string es muy delicado y propenso a errores. Utiliza los métodos propios de std::string para rellenarlo.";
  }
  const decl = declaracionVigente(useNode, nombre);
  const elemento = tipo === "std::string" ? "char" : decl ? elementoDelTipo(textoDelTipo(decl)) : null;
  const contenido = tipo === "std::string" ? "sus caracteres" : "sus elementos";
  const reservado = tipo === "std::vector" && acceso === "escribe" ? ", sobre contenido ya reservado con resize()," : "";
  const nota =
    elemento && esTipoDeUnByte(elemento)
      ? "."
      : `, pero ten en cuenta que entonces cada unidad del desplazamiento avanza un elemento${elemento ? ` de tipo ${elemento}` : ""}, no un byte.`;
  return `Para llegar a ${contenido}, utiliza ${nombre}.data()${reservado} y súmale ahí el desplazamiento${nota}`;
}

export function findMemcpyContainerAddressDestinationIssues(
  tree: Parser.Tree,
  language: Parser.Language
): Finding[] {
  const query = consulta(language, MEMCPY_QUERY);
  const findings: Finding[] = [];

  for (const match of query.matches(tree.rootNode)) {
    const funcNode = match.captures.find((c) => c.name === "func")?.node;
    const arg0 = match.captures.find((c) => c.name === "arg0")?.node;
    const arg1 = match.captures.find((c) => c.name === "arg1")?.node;
    const callNode = match.captures.find((c) => c.name === "call")?.node;
    if (!funcNode || !arg0 || !callNode) continue;
    if (!/(^|::)memcpy$/.test(funcNode.text)) continue;

    // &identificador + desplazamiento, como origen o como destino.
    let desplazadaEnAlguno = false;
    for (const [arg, acceso] of [
      [arg0, "escribe"],
      [arg1, "lee"],
    ] as const) {
      const d = arg ? direccionConDesplazamiento(arg) : null;
      const tipo = d ? contenedorEnEsePunto(d.direccion, d.nombre.text) : null;
      if (!d || !tipo) continue;
      desplazadaEnAlguno = true;
      findings.push({
        startIndex: d.direccion.startIndex,
        endIndex: d.direccion.endIndex,
        message: mensajeContenedor(d, "memcpy()", acceso, tipo, consejoConDesplazamiento(d.direccion, d.nombre.text, tipo, acceso)),
      });
    }
    if (desplazadaEnAlguno) continue;

    // &identificador como origen.
    if (arg1?.type === "pointer_expression" && arg1.childForFieldName("operator")?.type === "&") {
      const origen = arg1.childForFieldName("argument");
      const tipoOrigen = origen?.type === "identifier" ? contenedorEnEsePunto(arg1, origen.text) : null;
      if (origen && tipoOrigen) {
        const contenido = tipoOrigen === "std::string" ? "sus caracteres" : "sus elementos";
        findings.push({
          startIndex: arg1.startIndex,
          endIndex: arg1.endIndex,
          message:
            `memcpy() copia desde &${origen.text}, que es la dirección del objeto ${tipoOrigen}, ` +
            `no la de ${contenido}. Lo que se copia es su representación interna (el puntero a ` +
            `los datos, el tamaño y la capacidad). Para copiar ${contenido}, usa ${origen.text}.data().`,
        });
      }
    }

    // Buscamos el patrón &identificador como destino.
    if (arg0.type !== "pointer_expression") continue;
    const target = arg0.childForFieldName("argument");
    if (!target || target.type !== "identifier") continue;

    const type = contenedorEnEsePunto(arg0, target.text);
    if (type) {
      const consejo =
        type === "std::vector"
          ? `Usa ${target.text}.data() sobre contenido ya reservado (tras resize()), no la dirección del objeto en sí.`
          : "Escribir con memcpy() en un std::string es muy delicado y propenso a errores. " +
          "Utiliza los métodos propios de std::string para rellenarlo.";
      findings.push({
        startIndex: arg0.startIndex,
        endIndex: arg0.endIndex,
        message:
          `memcpy() sobre &${target.text} sobreescribe la representación interna del ` +
          `${type}, pero no su búfer de datos (que está en una dirección de memoria ` +
          `diferente). ${consejo}`,
      });
    }
  }

  return findings;
}
