import Parser from "web-tree-sitter";
import { declaracionVigente, textoDelTipo } from "./scopeResolution";
import { ES_COMPLETA, papelesDeLlamada } from "./funcionesDeES";
import {
  arrayDeCEnEsePunto,
  direccionConDesplazamiento,
  elementoDelTipo,
  mensajeArrayDeC,
  mensajeStdArray,
} from "./direccionConDesplazamiento";

// Regla de ESTILO (no de bug), hermana de memcpy-array-direccion-estilo
// pero para read/read_n/recv/recvfrom/write/write_n/send/sendto: pasar
// &arr como buffer con un std::array es correcto (&arr == arr.data()),
// pero se marca igual por consistencia de hábito con std::string/vector.
//
// CORRECCIÓN (falso positivo real observado): antes se
// recogían los nombres declarados como std::array en la FUNCIÓN ENTERA y se
// preguntaba solo "¿este nombre está en el conjunto?", sin noción de
// ámbito. Con dos variables distintas del mismo nombre —un
// `std::array<char,10> buffer` de la función y un `char buffer` declarado
// dentro de un if que lo sombrea— se avisaba sobre el `char`, recomendando
// `buffer.data()` sobre algo que no tiene .data(): un consejo que ni
// siquiera compila. Ahora se resuelve la declaración VIGENTE en el punto de
// uso (ver checkers/scopeResolution.ts) y se mira su tipo.
//
// SEGUNDA PARTE, que sí es un error: `&arr + k` como búfer, con un std::array
// o con un array de C (ver la misma parte en memcpyArrayAddressStyle.ts). El
// búfer y si la llamada lee o escribe en él los da papelesDeLlamada(), que
// también reconoce los métodos read, readsome y write de los flujos.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const IO_FUNCS = ES_COMPLETA;

/** ¿El nombre usado en `useNode` corresponde, EN ESE PUNTO, a un std::array? */
function esArrayEnEsePunto(useNode: Parser.SyntaxNode, name: string): boolean {
  const decl = declaracionVigente(useNode, name);
  if (!decl) return false;
  return /^(std::)?array<.+>$/.test(textoDelTipo(decl));
}

export function findIoArrayAddressStyleIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];

  function walk(n: Parser.SyntaxNode) {
    const papeles = papelesDeLlamada(n);
    const buferES =
      papeles && papeles.sentido !== "copia" ? (papeles.sentido === "lee" ? papeles.destino : papeles.origen) : null;
    const desplazada = buferES ? direccionConDesplazamiento(buferES) : null;
    if (papeles && desplazada) {
      const { direccion, nombre } = desplazada;
      const acceso = papeles.sentido === "lee" ? "escribe" : "lee";
      const decl = declaracionVigente(direccion, nombre.text);
      const tipo = decl ? textoDelTipo(decl) : "";
      let message: string | null = null;
      if (/^(std::)?array<.+>$/.test(tipo)) {
        message = mensajeStdArray(desplazada, papeles.nombre, acceso, elementoDelTipo(tipo));
      } else {
        const enC = arrayDeCEnEsePunto(nombre);
        if (enC) message = mensajeArrayDeC(desplazada, papeles.nombre, acceso, enC.forma, enC.elemento);
      }
      if (message) findings.push({ startIndex: direccion.startIndex, endIndex: direccion.endIndex, message });
    } else if (n.type === "call_expression") {
      const func = n.childForFieldName("function");
      const bare = func?.text.replace(/^.*::/, "");
      if (func && bare && IO_FUNCS.includes(bare)) {
        const args = n.childForFieldName("arguments");
        const buf = args?.namedChildren[1];
        if (buf?.type === "pointer_expression") {
          const target = buf.childForFieldName("argument");
          if (target?.type === "identifier") {
            if (esArrayEnEsePunto(buf, target.text)) {
              findings.push({
                startIndex: buf.startIndex,
                endIndex: buf.endIndex,
                message:
                  `Aunque &${target.text} da la dirección correcta aquí (ya que para ` +
                  `std::array, &variable y variable.data() representan la misma dirección ` +
                  `de memoria), deberías utilizar siempre ${target.text}.data(), por ` +
                  `consistencia con otros contenedores donde eso no sucede.`,
              });
            }
          }
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
