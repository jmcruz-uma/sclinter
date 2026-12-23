import Parser from "web-tree-sitter";
import { declaracionVigente, textoDelTipo } from "./scopeResolution";
import { papelesDeLlamada } from "./funcionesDeES";
import { quitarCasts } from "./estructurasEnLlamadas";
import { direccionConDesplazamiento, mensajeContenedor } from "./direccionConDesplazamiento";
import { consejoConDesplazamiento } from "./memcpyContainerAddressDestination";

// Regla: en read/read_n/recv/recvfrom/write/write_n/send/sendto, y en los
// métodos read, readsome y write de un flujo de C++ (el papel de cada
// argumento lo da papelesDeLlamada() de funcionesDeES.ts), pasar &variable
// de un std::string o std::vector ahí sobreescribe la representación
// interna del objeto, no su contenido — mismo problema que ya cubre
// memcpy-direccion-contenedor, aplicado ahora a la E/S. La dirección se
// reconoce también dentro de un cast de C o de C++, que con los flujos es
// obligatorio (`reinterpret_cast<char *>(&texto)`).
//
// read_n/write_n son funciones propias del curso (envuelven read/write
// para garantizar N bytes exactos) — no se detectan "gratis" por llamar
// internamente a read/write: hay que reconocerlas explícitamente aquí,
// porque el checker solo mira el código del estudiante, no sigue la
// implementación de las funciones que llama.
//
// std::array queda fuera de esta regla a propósito (mismo motivo que en
// memcpy-direccion-contenedor: &arr == arr.data(), no es un bug) — ver
// ioArrayAddressStyle.ts para la versión de estilo.
//
// También `&texto + k` como búfer, con su propio mensaje (ver la misma parte
// en memcpyContainerAddressDestination.ts).

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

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

/** El consejo depende del sentido. Al enviar o escribir, lo correcto es usar
 * .data(), también con un std::string, porque su contenido solo se lee. Al
 * recibir o leer, .data() sirve con un std::vector que ya tenga espacio, pero
 * no con un std::string, donde escribir por debajo lo prohíbe la norma de
 * io-string-data-prohibido. */
function mensajeDireccion(
  nombre: string,
  tipo: "std::string" | "std::vector",
  llamada: string,
  recibe: boolean
): string {
  const contenido = tipo === "std::string" ? "sus caracteres" : "sus elementos";
  const interna = "su representación interna (el puntero a los datos, el tamaño y la capacidad)";
  const inicio = `&${nombre} es la dirección del objeto ${tipo}, no la de ${contenido}. `;
  if (!recibe) {
    return (
      inicio +
      `Lo que envía o escribe ${llamada} es ${interna}. ` +
      `Para enviar o escribir ${contenido}, usa ${nombre}.data().`
    );
  }
  const consejo =
    tipo === "std::string"
      ? "Para recibir o leer bytes usa un std::vector<char> (con espacio suficiente) o un " +
        "std::array<char, N>."
      : `Para recibir o leer ${contenido}, usa ${nombre}.data(), siempre que el vector tenga ` +
        "espacio (se lo das en el constructor o con resize()).";
  return inicio + `${llamada} escribe encima de ${interna}, y el objeto queda estropeado. ${consejo}`;
}

export function findIoContainerAddressIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  function walk(n: Parser.SyntaxNode) {
    const papeles = papelesDeLlamada(n);
    if (papeles && papeles.sentido !== "copia") {
      const arg = papeles.sentido === "lee" ? papeles.destino : papeles.origen;
      const d = arg ? direccionConDesplazamiento(arg) : null;
      const tipoDesplazado = d ? contenedorEnEsePunto(d.direccion, d.nombre.text) : null;
      if (d && tipoDesplazado) {
        const acceso = papeles.sentido === "lee" ? "escribe" : "lee";
        findings.push({
          startIndex: d.direccion.startIndex,
          endIndex: d.direccion.endIndex,
          message: mensajeContenedor(
            d,
            papeles.nombre,
            acceso,
            tipoDesplazado,
            consejoConDesplazamiento(d.direccion, d.nombre.text, tipoDesplazado, acceso)
          ),
        });
      }
      const buf = arg ? quitarCasts(arg) : null;
      if (arg && buf?.type === "pointer_expression" && buf.child(0)?.text === "&") {
        const target = buf.childForFieldName("argument");
        if (target?.type === "identifier") {
          const type = contenedorEnEsePunto(buf, target.text);
          if (type) {
            findings.push({
              startIndex: arg.startIndex,
              endIndex: arg.endIndex,
              message: mensajeDireccion(target.text, type, papeles.nombre, papeles.sentido === "lee"),
            });
          }
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
