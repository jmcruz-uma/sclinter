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
            const consejo =
              type === "std::vector"
                ? `Usa ${target.text}.data() sobre contenido ya reservado (tras resize()).`
                : "Utilizar memcpy() o E/S directa sobre .data() de un std::string es muy " +
                "propenso a errores. Utiliza los métodos propios de std::string para " +
                "rellenarlo de contenido.";
            // En un método el búfer es el primer argumento; en una función
            // de C va detrás del descriptor.
            const llamada = papeles.nombre.slice(0, -2);
            const forma = papeles.esMetodo
              ? `${llamada}(&${target.text}, ...)`
              : `${llamada}(..., &${target.text}, ...)`;
            findings.push({
              startIndex: arg.startIndex,
              endIndex: arg.endIndex,
              message:
                `${forma} sobreescribe/lee la representación ` +
                `interna del ${type}, no su contenido real, que está en otra dirección ` +
                `de memoria. ${consejo}`,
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
