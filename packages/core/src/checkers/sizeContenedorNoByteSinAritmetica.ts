import Parser from "web-tree-sitter";
import { papelesDeLlamada, PapelesDeLlamada } from "./funcionesDeES";
import { declaracionVigente } from "./scopeResolution";
import { tiposDeEstructura, TipoDeEstructura } from "./estructurasEnLlamadas";
import { elementoDeContenedor, tipoDeExpresion } from "./tipoDeExpresion";
import { elementosConDirecciones, guardaDirecciones } from "./elementosConDirecciones";

// Regla: contenedor.size() a pelo (sin ninguna aritmética alrededor)
// como tamaño de memcpy, de las funciones de E/S de C o de los métodos
// binarios de los flujos de C++ (read, readsome, write; reconocidos con
// papelesDeLlamada() de checkers/funcionesDeES.ts), donde
// `contenedor` es std::array<T,N>/std::vector<T> y T NO es un tipo de
// 1 byte (std::byte, char, unsigned char, signed char, uint8_t, int8_t,
// char8_t, y los spellings BSD/GNU u_int8_t y u_char). .size() da el
// número de ELEMENTOS, no de bytes — si cada elemento ocupa más de 1
// byte, se envían/leen menos bytes de los necesarios.
//
// "A pelo" es literal: si el argumento es contenedor.size() envuelto en
// cualquier operación (contenedor.size() * sizeof(T), + 1, lo que sea),
// NO se avisa — a propósito. En cuanto hay aritmética de por medio, ya
// no se puede asumir que el estudiante confundió elementos con bytes;
// podría estar corrigiendo el propio problema que esta regla busca.
//
// El contenedor se resuelve con la declaración visible en el punto de la
// llamada (checkers/scopeResolution.ts), así que puede ser una variable local,
// un parámetro o una variable global. También puede ser un campo de una
// estructura definida en el fichero (`s.datos`, `p->datos`) o un elemento
// (`v[i]`), resueltos con checkers/tipoDeExpresion.ts.
//
// No avisa si los elementos son std::string, std::vector o punteros y el
// búfer de la misma llamada apunta a ellos: ese error lo avisa
// struct-con-contenedor-direccion, y su arreglo no es contar bytes.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const ONE_BYTE_TYPES = new Set([
  "std::byte", "byte",
  "char", "unsignedchar", "signedchar",
  "uint8_t", "int8_t", "char8_t",
  // spellings BSD/GNU, también de 1 byte (sys/types.h)
  "u_int8_t", "u_char",
]);

/** Tipo de elemento de un `std::array<T,N>` / `std::vector<T>`, resuelto
 * SOBRE EL ÁRBOL: el tipo es un `template_type` cuyo `arguments` es un
 * `template_argument_list` cuyo PRIMER hijo con nombre es el `type_descriptor`
 * del elemento; lo que venga detrás (el tamaño) da igual y no se mira.
 *
 * Antes esto se sacaba con una expresión regular sobre el texto del tipo, con
 * el tamaño escrito como `,\s*\d+` — es decir, SOLO un literal decimal. Con
 * cualquier otra forma de tamaño (`sizeof(...)`, una constante con nombre,
 * aritmética) el grupo opcional no casaba, el `.+?` perezoso se tragaba la
 * coma y el "tipo de elemento" salía como `char,sizeof(argv[3])` — que no
 * está en ONE_BYTE_TYPES, así que la regla avisaba sobre contenedores de
 * `char`, justo los que nunca debe marcar. Falso positivo real del conjunto de pruebas.
 * Es la misma lección que en `memcpy-destino-repetido`: para leer la
 * estructura del código, el árbol; la regex es para texto. */
function tipoDeElemento(typeNode: Parser.SyntaxNode): string | null {
  // `std::array<...>` llega como qualified_identifier que envuelve al
  // template_type; `array<...>` a secas (tras `using namespace std`) llega
  // como template_type directamente.
  let plantilla: Parser.SyntaxNode | null = typeNode;
  if (plantilla.type === "qualified_identifier") {
    plantilla = plantilla.childForFieldName("name");
  }
  if (plantilla?.type !== "template_type") return null;

  const nombre = plantilla.childForFieldName("name")?.text;
  if (nombre !== "array" && nombre !== "vector") return null;

  const args = plantilla.childForFieldName("arguments");
  const primero = args?.namedChildren[0];
  if (primero?.type !== "type_descriptor") return null;
  return primero.text.replace(/\s+/g, "");
}

export function findSizeContenedorNoByteSinAritmeticaIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  let tipos: Map<string, TipoDeEstructura> | null = null;

  /** Tipo de los elementos del contenedor `obj`. Un nombre se resuelve con la
   * declaración visible en este punto (local, parámetro o global); un campo
   * (`s.datos`, `p->datos`) o un elemento (`v[i]`), contra las estructuras
   * definidas en el fichero. */
  function tipoDeElementoDe(obj: Parser.SyntaxNode): string | null {
    if (obj.type === "identifier") {
      const typeNode = declaracionVigente(obj, obj.text)?.childForFieldName("type");
      return typeNode ? tipoDeElemento(typeNode) : null;
    }
    tipos ??= tiposDeEstructura(tree.rootNode);
    const t = tipoDeExpresion(obj, tipos);
    return t && t.dimensiones === 0 && t.punteros === 0 ? elementoDeContenedor(t.base) : null;
  }

  /** Si los elementos guardan direcciones y el búfer de la misma llamada
   * apunta a ellos, el problema es otro y lo avisa
   * struct-con-contenedor-direccion: contar bytes aquí (`.size() *
   * sizeof(std::string)`) no lo arregla, lo empeora. */
  function avisaSC24(papeles: PapelesDeLlamada, elemType: string): boolean {
    if (!guardaDirecciones(elemType)) return false;
    tipos ??= tiposDeEstructura(tree.rootNode);
    const buferes = [papeles.destino, papeles.origen];
    return buferes.some((b) => b !== null && elementosConDirecciones(b, tipos!) !== null);
  }

  function walk(n: Parser.SyntaxNode) {
    const papeles = papelesDeLlamada(n);
    if (papeles) {
      const sizeArg = papeles.tamano;
      const sizeFunc = sizeArg?.type === "call_expression" ? sizeArg.childForFieldName("function") : null;
      const obj = sizeFunc?.type === "field_expression" ? sizeFunc.childForFieldName("argument") : null;
      if (sizeArg && obj && sizeFunc?.childForFieldName("field")?.text === "size") {
        const elemType = tipoDeElementoDe(obj);
        if (elemType && !ONE_BYTE_TYPES.has(elemType) && !avisaSC24(papeles, elemType)) {
          findings.push({
            startIndex: sizeArg.startIndex,
            endIndex: sizeArg.endIndex,
            message:
              `${obj.text}.size() da el número de ELEMENTOS (tipo ${elemType}, no de 1 byte), ` +
              `no el número de bytes. En ${papeles.nombre} aquí hace falta la cuenta de bytes.`,
          });
        }
      }
    }
    for (const child of n.namedChildren) walk(child);
  }
  walk(tree.rootNode);

  return findings;
}
