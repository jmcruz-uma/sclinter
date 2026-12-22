import Parser from "web-tree-sitter";

// Única fuente de verdad de los NOMBRES de las funciones de entrada/salida.
//
// POR QUÉ EXISTE (medido, no supuesto): cada checker llevaba su propia lista
// literal, y todas conocían `read_n`/`write_n` pero casi ninguna la variante
// sin guion bajo. En el uso real esa variante NO es
// una manía aislada: `readn`/`writen` aparece en 126 de los 233 ficheros de
// un conjunto de pruebas y en 54 de los 92 de otro, mientras que la referencia
// que se reparte declara `read_n`. Se midió el coste renombrando una copia del
// conjunto de pruebas y volviendo a barrer: 10 detecciones reales perdidas (lecturas sobre
// `&std::string`, `.size()` de arrays de `int`/`uint32_t` como número de
// bytes, `&array` en E/S) y 4 avisos que salían con el diagnóstico de
// normativa en vez del mecánico, que es el preciso.
//
// La decisión anterior fue no perseguir la variante "porque es problema del
// alumno por renombrar la referencia". Con los dos primeros conjuntos de
// pruebas, donde era minoritaria, era razonable; con más de la mitad
// escribiéndolo así, ya no. Es probable que en algún laboratorio se repartiera
// una referencia con esos nombres.
//
// ---------------------------------------------------------------------------
// TRES FAMILIAS, Y SOLO UNA ES "TODA LA E/S"
// ---------------------------------------------------------------------------
//
// Ojo al usar esto: NO todas las reglas hablan del mismo conjunto, y ampliar
// una de más cambia lo que la regla afirma. Hay tres familias:
//
//  A. Solo los HELPERS (`read-n-en-teclado`): la regla dice que read_n exige un
//     número exacto de bytes y el teclado no lo tiene. Con `read` a secas ese
//     argumento no vale, así que esa regla usa solo VARIANTES_READ_N.
//  B. POSIX + helpers, SIN funciones de socket (`pipe-uso-antes-de-crear`): una
//     tubería no se lee con recv.
//  B′. Como B pero con `send`/`recv` y sin `recvfrom`/`sendto`
//     (`pipe-extremos-invertidos`, `entrada-salida-con-socket-escucha`): un
//     socket de escucha es TCP y una tubería no es UDP.
//  C. E/S completa: el resto.
//
// Las familias A, B y B′ se componen a mano en su propio checker a partir de
// las variantes; NO se construyen con ES_COMPLETA. Lo único que ganaron al
// centralizar esto fueron las variantes de nombre: ninguna regla pasó a mirar
// una función distinta de las que ya miraba.

/** Cómo escriben los estudiantes el helper de lectura de la referencia.
 * `readN`/`read_N` no aparecen en el conjunto de pruebas: entran como
 * preventivas, igual que en su día `io-vector-data`. */
export const VARIANTES_READ_N = ["read_n", "readn", "readN", "read_N"];
export const VARIANTES_WRITE_N = ["write_n", "writen", "writeN", "write_N"];

/** Familia C: todas las formas de LEER de un socket o una tubería. */
export const LECTURAS = ["read", ...VARIANTES_READ_N, "recv", "recvfrom"];

/** Familia C: todas las formas de ESCRIBIR en un socket o una tubería. */
export const ESCRITURAS = ["write", ...VARIANTES_WRITE_N, "send", "sendto"];

/** Familia C: las funciones de E/S al completo (las "8 funciones" del catálogo,
 * ahora con las variantes de nombre de los helpers). */
export const ES_COMPLETA = [...LECTURAS, ...ESCRITURAS];

// ---------------------------------------------------------------------------
// PAPEL DE CADA ARGUMENTO EN UNA LLAMADA DE E/S BINARIA
// ---------------------------------------------------------------------------
//
// Las listas de arriba solo dicen el NOMBRE de la función. Las reglas que miran
// el búfer o el tamaño necesitan además saber en qué posición va cada uno, y no
// es la misma en todas las formas de leer o escribir bytes:
//
//   read(fd, bufer, n)        write_n(fd, bufer, n)      memcpy(dst, org, n)
//   f.read(bufer, n)          f.readsome(bufer, n)       f.write(bufer, n)
//
// Las funciones de C llevan el descriptor delante; los métodos de los flujos de
// C++ (std::ifstream, std::ofstream, std::fstream y en general cualquier
// std::istream u std::ostream) no lo llevan, porque el flujo es el propio
// objeto. papelesDeLlamada() reúne las dos formas y devuelve los nodos ya
// colocados en su papel.
//
// Del lado de los flujos entran SOLO los métodos binarios: read, readsome y
// write. get, getline y put quedan fuera porque trabajan con texto o con un
// único carácter, y en get y getline el número que se pasa incluye el
// terminador que se añade al final; tratarlos como lecturas de n bytes cambiaría
// lo que afirman las reglas.
//
// Del lado de C, memcpy entra como copia (dos búferes). mempcpy no entra a
// propósito: tiene su propia regla, y reconocerlo aquí lo trataría como una
// forma normal de copiar.
//
// Esta utilidad no sustituye a LECTURAS, ESCRITURAS ni ES_COMPLETA, ni sirve a
// las reglas que miran el descriptor o el valor devuelto: un flujo no tiene
// descriptor que vigilar, y sus métodos devuelven el propio flujo.

/** Métodos de los flujos de C++ que leen bytes en un búfer: `f.read(bufer, n)`. */
export const METODOS_DE_LECTURA_BINARIA = ["read", "readsome"];

/** Métodos de los flujos de C++ que escriben bytes de un búfer: `f.write(bufer, n)`. */
export const METODOS_DE_ESCRITURA_BINARIA = ["write"];

/** Qué hace la llamada con los bytes del búfer. */
export type Sentido = "lee" | "escribe" | "copia";

export interface PapelesDeLlamada {
  /** Cómo se cita la llamada en un aviso: `read_n()`, `memcpy()`, `salida.write()`. */
  nombre: string;
  /** El nombre a secas: `read_n`, `memcpy`, `write`. */
  funcion: string;
  /** Si es un método de un flujo de C++ en vez de una función de C. */
  esMetodo: boolean;
  sentido: Sentido;
  /** El búfer en el que se dejan los bytes: el de una lectura o el destino de una copia. */
  destino: Parser.SyntaxNode | null;
  /** El búfer del que salen los bytes: el de una escritura o el origen de una copia. */
  origen: Parser.SyntaxNode | null;
  /** El número de bytes. */
  tamano: Parser.SyntaxNode | null;
}

const LECTURAS_SET = new Set(LECTURAS);
const ESCRITURAS_SET = new Set(ESCRITURAS);

/** El papel de cada argumento de `llamada` si es una lectura, una escritura o
 * una copia de bytes; null si no lo es. Un argumento que falta (código a medio
 * escribir) sale como null en su papel.
 *
 * Un método solo se reconoce con exactamente dos argumentos, que es la forma
 * de read, readsome y write en los flujos. Con otro número de argumentos es un
 * método de otra clase que se llama igual, y se ignora. */
export function papelesDeLlamada(llamada: Parser.SyntaxNode): PapelesDeLlamada | null {
  if (llamada.type !== "call_expression") return null;
  const f = llamada.childForFieldName("function");
  const args = llamada.childForFieldName("arguments")?.namedChildren ?? [];
  const arg = (i: number) => args[i] ?? null;
  if (!f) return null;

  if (f.type === "field_expression") {
    const campo = f.childForFieldName("field");
    if (campo?.type !== "field_identifier" || args.length !== 2) return null;
    const metodo = campo.text;
    const lee = METODOS_DE_LECTURA_BINARIA.includes(metodo);
    if (!lee && !METODOS_DE_ESCRITURA_BINARIA.includes(metodo)) return null;
    return {
      nombre: `${f.text.replace(/\s+/g, "")}()`,
      funcion: metodo,
      esMetodo: true,
      sentido: lee ? "lee" : "escribe",
      destino: lee ? arg(0) : null,
      origen: lee ? null : arg(0),
      tamano: arg(1),
    };
  }

  if (f.type !== "identifier" && f.type !== "qualified_identifier") return null;
  const funcion = f.text.replace(/\s+/g, "").replace(/^.*::/, "");
  const comun = { nombre: `${funcion}()`, funcion, esMetodo: false, tamano: arg(2) };
  if (funcion === "memcpy") return { ...comun, sentido: "copia", destino: arg(0), origen: arg(1) };
  if (LECTURAS_SET.has(funcion)) return { ...comun, sentido: "lee", destino: arg(1), origen: null };
  if (ESCRITURAS_SET.has(funcion)) return { ...comun, sentido: "escribe", destino: null, origen: arg(1) };
  return null;
}
