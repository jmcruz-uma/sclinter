import Parser from "web-tree-sitter";
import { findSizeofPunteroIssues } from "../checkers/sizeofPuntero";
import { findRepeatedDestinationIssues } from "../checkers/memcpyRepeatedDestination";
import { findArgcArgvMismatchIssues } from "../checkers/argcArgvMismatch";
import { findPollSizeofArgIssues } from "../checkers/pollSizeofArg";
import { findMemcpyContainerAddressDestinationIssues } from "../checkers/memcpyContainerAddressDestination";
import { findMemcpyArrayOverflowIssues } from "../checkers/memcpyArrayOverflow";
import { findMemcpyStringDataProhibitedIssues } from "../checkers/memcpyStringDataProhibited";
import { findMempcpyExtensionGnuIssues } from "../checkers/mempcpyExtensionGnu";
import { findMemcpyArrayAddressStyleIssues } from "../checkers/memcpyArrayAddressStyle";
import { findSignalKillArgsSwappedIssues } from "../checkers/signalKillArgsSwapped";
import { findSinPortNoHtonsIssues, findConversionEscondidaEnMacroIssues } from "../checkers/sinPortNoHtons";
import { findByteswapSobreValorSinTipoIssues } from "../checkers/byteswapSobreValorSinTipo";
import { findEnvioDeBufferSinRellenarIssues } from "../checkers/envioDeBufferSinRellenar";
import { findAcceptSinListenIssues } from "../checkers/acceptSinListen";
import { findAcceptSinCloseIssues } from "../checkers/acceptSinClose";
import {
  findValorDevueltoSinComprobarDescriptoresIssues,
  findValorDevueltoSinComprobarForkIssues,
  findValorDevueltoSinComprobarTuberiasIssues,
} from "../checkers/valorDevueltoSinComprobar";
import { findComparacionGuardadaComoDescriptorIssues } from "../checkers/comparacionGuardadaComoDescriptor";
import { findEntradaSalidaConSocketEscuchaIssues } from "../checkers/entradaSalidaConSocketEscucha";
import { findForkAntesDeAcceptIssues } from "../checkers/forkAntesDeAccept";
import { findZombiesSinReapIssues } from "../checkers/zombiesSinReap";
import { findHijoSinTerminarIssues } from "../checkers/hijoSinTerminar";
import { findPipeUsoAntesDeCrearIssues } from "../checkers/pipeUsoAntesDeCrear";
import { findPipeExtremosInvertidosIssues } from "../checkers/pipeExtremosInvertidos";
import { findIoContainerAddressIssues } from "../checkers/ioContainerAddress";
import { findIoArrayAddressStyleIssues } from "../checkers/ioArrayAddressStyle";
import { findReadDesdeTecladoIssues } from "../checkers/readDesdeTeclado";
import { findPollSinTratarEintrIssues } from "../checkers/pollSinTratarEintr";
import { findReadNEnTecladoIssues } from "../checkers/readNEnTeclado";
import { findIoStringDataProhibitedIssues } from "../checkers/ioStringDataProhibited";
import { findByteswapUsoLocalIncorrectoIssues } from "../checkers/byteswapUsoLocalIncorrecto";
import { findByteswapComparacionEnVezDeAsignacionIssues } from "../checkers/byteswapComparacionEnVezDeAsignacion";
import { findStructConContenedorDireccionIssues } from "../checkers/structConContenedorDireccion";
import { findSizeofArgvElementoIssues } from "../checkers/sizeofArgvElemento";
import { findSizeofContenedorIssues } from "../checkers/sizeofContenedor";
import { findStructSinStaticAssertIssues } from "../checkers/structSinStaticAssert";
import { findSizeEnVezDeOffsetIssues } from "../checkers/sizeEnVezDeOffset";
import { findSizeContenedorNoByteSinAritmeticaIssues } from "../checkers/sizeContenedorNoByteSinAritmetica";
import { findIoVectorDataIssues } from "../checkers/ioVectorData";
import { findErrnoAsignacionEnVezDeComparacionIssues } from "../checkers/errnoAsignacionEnVezDeComparacion";
import { findMemcpyInvertidoAlExtraerIssues } from "../checkers/memcpyInvertidoAlExtraer";
import { findAnchuraDeConversionIssues } from "../checkers/anchuraDeConversion";

export interface Rule {
  id: string;
  /** Descripción interna, para quien mantiene la herramienta. No se muestra. */
  titulo: string;
  /** Lo que vigila la regla, en una línea para el estudiante: se muestra en el
   * --help del CLI y en la lista de reglas desactivables de la extensión. En
   * las reglas de nivel 2 no debe revelar lo que el mensaje calla. */
  resumen: string;
  run: (tree: Parser.Tree, language: Parser.Language) => { startIndex: number; endIndex: number; message: string }[];
  /** true si la justificación de la regla depende de construcciones de C++
   * (p.ej. "usa std::cin en vez de read()") aunque el PATRÓN que detecta
   * (read(0, ...)) sea sintaxis C válida y correcta. Sin este campo, la
   * regla se aplicaría igual a ficheros .c puro, donde std::cin ni existe
   * — falso positivo real, no solo ruido. La mayoría de las reglas del
   * catálogo NO necesitan este campo: si el patrón que buscan ya requiere
   * sintaxis de C++ (std::string, std::array...), simplemente no aparece
   * nunca en un fichero .c, así que ya quedan a salvo sin marcarlas. */
  cppOnly?: boolean;
}

// Para añadir una regla nueva a partir de un examen futuro:
//   1. Copia un fichero de src/checkers/ como plantilla.
//   2. Escribe la query de tree-sitter para el patrón concreto.
//   3. Regístrala aquí con un id y un título breve.
// No hace falta tocar nada más: el informe y el CLI la recogen solas.
export const RULES: Rule[] = [
  {
    id: "sizeof-puntero",
    titulo: "sizeof(puntero) en cualquier parte del código — sustituye a memcpy-sizeof-puntero, más general",
    resumen: "sizeof aplicado a un puntero",
    run: findSizeofPunteroIssues,
  },
  {
    id: "memcpy-destino-repetido",
    titulo: "memcpy escribe dos veces en el mismo destino sin desplazar",
    resumen: "memcpy que escribe dos veces en el mismo destino sin desplazarse",
    run: findRepeatedDestinationIssues,
  },
  {
    id: "argc-argv-desajuste",
    titulo: "argv[N] accedido más allá de lo que garantiza la comprobación de argc",
    resumen: "Acceso a argv sin comprobar antes argc",
    run: findArgcArgvMismatchIssues,
  },
  {
    id: "poll-sizeof",
    titulo: "poll() con sizeof(...) o una marca de eventos como número de descriptores",
    resumen: "sizeof o marca de eventos como número de descriptores en poll()",
    run: findPollSizeofArgIssues,
  },
  {
    id: "memcpy-direccion-contenedor",
    titulo: "memcpy con &variable de std::string o std::vector como destino o como origen (std::array queda excluido a propósito, ver checker)",
    resumen: "memcpy con la dirección de un std::string o std::vector",
    run: findMemcpyContainerAddressDestinationIssues,
  },
  {
    id: "memcpy-array-overflow",
    titulo: "memcpy, lectura o escritura con más bytes de los que caben en el objeto (anchura fija, array de C, std::array, campo de estructura)",
    resumen: "memcpy, lectura o escritura con más bytes de los que caben en el objeto",
    run: findMemcpyArrayOverflowIssues,
  },
  {
    id: "memcpy-string-data-prohibido",
    titulo: "memcpy en std::string.data() — prohibido siempre por normativa de la asignatura, no solo cuando hay riesgo",
    resumen: "Copia con memcpy sobre el búfer interno de un std::string",
    run: findMemcpyStringDataProhibitedIssues,
  },
  {
    id: "memcpy-array-direccion-estilo",
    titulo: "&std::array en memcpy — correcto, pero se pide .data() por consistencia de estilo",
    resumen: "Dirección de un std::array usada en memcpy en vez de .data()",
    run: findMemcpyArrayAddressStyleIssues,
  },
  {
    id: "mempcpy-extension-gnu",
    titulo: "mempcpy — extensión de GNU fuera del estándar (no existe std::mempcpy); además se escapa de las reglas que reconocen memcpy por su nombre",
    resumen: "Uso de mempcpy, una extensión de GNU que no es estándar",
    run: findMempcpyExtensionGnuIssues,
  },
  {
    id: "signal-kill-args-invertidos",
    titulo: "argumentos de kill()/signal() en el orden equivocado (posición de SIGxxx)",
    resumen: "Argumentos de kill() o signal() en el orden equivocado",
    run: findSignalKillArgsSwappedIssues,
  },
  {
    id: "sin-port-no-htons",
    titulo: "asignación a sin_port sin pasar por htons() — mensaje deliberadamente sin pista conceptual",
    resumen: "Posible valor erróneo asignado al puerto de la dirección de socket",
    run: findSinPortNoHtonsIssues,
  },
  {
    id: "conversion-escondida-en-macro",
    titulo: "el valor de sin_port viene de una macro que esconde la conversión de orden de bytes (nivel 4, normativa)",
    resumen: "Conversión de orden de bytes escondida dentro de una macro",
    run: findConversionEscondidaEnMacroIssues,
  },
  {
    id: "envio-de-buffer-sin-rellenar",
    titulo: "se envía con write/write_n/send/sendto un búfer local en el que no se ha escrito nada en toda la función",
    resumen: "Envío de un búfer en el que no se ha escrito nada",
    run: findEnvioDeBufferSinRellenarIssues,
  },
  {
    id: "byteswap-sobre-valor-sin-tipo",
    titulo: "std::byteswap() sobre un literal desnudo o una macro sin tipo — deduce int e intercambia 4 bytes en vez de 2",
    resumen: "Conversión con std::byteswap sobre un literal o una macro sin tipo",
    run: findByteswapSobreValorSinTipoIssues,
  },
  {
    id: "accept-sin-listen",
    titulo: "accept() sin listen() previo, ni en la función ni en una función propia llamada antes — mensaje sutil",
    resumen: "Posible socket de conexión mal preparado para aceptar clientes",
    run: findAcceptSinListenIssues,
  },
  {
    id: "accept-sin-close",
    titulo: "el descriptor que devuelve accept() no lo cierra ningún close(), solo lo cierra el hijo en un servidor con fork(), o solo se cierra después del bucle que acepta",
    resumen: "Socket de datos sin cerrar, o cerrado solo por el hijo o después del bucle",
    run: findAcceptSinCloseIssues,
  },
  {
    id: "valor-devuelto-sin-comprobar-descriptores",
    titulo: "el valor que devuelve una llamada de sockets, de E/S o de descriptores se ignora o no se comprueba",
    resumen: "Valor devuelto por una llamada de sockets o de E/S que no se comprueba",
    run: findValorDevueltoSinComprobarDescriptoresIssues,
  },
  {
    id: "valor-devuelto-sin-comprobar-fork",
    titulo: "el valor que devuelven fork(), system() o setitimer() se ignora o no se comprueba",
    resumen: "Valor devuelto por fork(), system() o setitimer() sin comprobar",
    run: findValorDevueltoSinComprobarForkIssues,
  },
  {
    id: "valor-devuelto-sin-comprobar-tuberias",
    titulo: "el valor que devuelve pipe() o mkfifo() se ignora o no se comprueba",
    resumen: "Valor devuelto por pipe() o mkfifo() que no se comprueba",
    run: findValorDevueltoSinComprobarTuberiasIssues,
  },
  {
    id: "comparacion-guardada-como-descriptor",
    titulo: "sd = socket(...) < 0 sin paréntesis: se guarda el resultado de comparar y no el descriptor (o el pid de fork())",
    resumen: "Resultado de una comparación guardado en vez del descriptor o del pid",
    run: findComparacionGuardadaComoDescriptorIssues,
  },
  {
    id: "entrada-salida-con-socket-escucha",
    titulo: "read/read_n/write/write_n/send/recv sobre el socket de escucha en vez del devuelto por accept()",
    resumen: "Uso del socket de conexión en vez del socket de datos",
    run: findEntradaSalidaConSocketEscuchaIssues,
  },
  {
    id: "fork-antes-de-accept",
    titulo: "fork() antes de la primera accept() en la misma función",
    resumen: "Proceso hijo creado antes de aceptar ninguna conexión",
    run: findForkAntesDeAcceptIssues,
  },
  {
    id: "zombies-sin-reap",
    titulo: "fork() sin wait()/waitpid() ni signal(SIGCHLD, SIG_IGN) que ejecute el padre, en la función o en otra función propia",
    resumen: "Procesos hijos que el padre no llega a esperar",
    run: findZombiesSinReapIssues,
  },
  {
    id: "hijo-sin-terminar",
    titulo: "la rama del hijo no termina explícitamente (exit/return); grave si está en un bucle con fork()",
    resumen: "Rama del hijo que puede seguir ejecutando el código del padre",
    run: findHijoSinTerminarIssues,
  },
  {
    id: "pipe-uso-antes-de-crear",
    titulo: "se usa fd[0]/fd[1] antes de llamar a pipe(fd) en la misma función, o sin que fd reciba valor en ningún sitio",
    resumen: "Uso de los extremos de una tubería que aún no existe o que nunca se crea",
    run: findPipeUsoAntesDeCrearIssues,
  },
  {
    id: "pipe-extremos-invertidos",
    titulo: "escribir en fd[0] (lectura) o leer de fd[1] (escritura) de una tubería",
    resumen: "Extremos de una tubería usados al revés",
    run: findPipeExtremosInvertidosIssues,
  },
  {
    id: "io-container-direccion",
    titulo: "&contenedor (std::string/std::vector) como búfer en read/read_n/recv/recvfrom/write/write_n/send/sendto",
    resumen: "Dirección de un std::string o std::vector usada como búfer de E/S",
    run: findIoContainerAddressIssues,
  },
  {
    id: "io-array-direccion-estilo",
    titulo: "&std::array como búfer en esas mismas funciones — correcto, pero se pide .data() por estilo",
    resumen: "Dirección de un std::array usada como búfer de E/S en vez de .data()",
    run: findIoArrayAddressStyleIssues,
  },
  {
    id: "read-desde-teclado",
    titulo: "read(0/STDIN_FILENO, ...) — desaconsejado en C++ por normativa de la asignatura, cualquiera que sea el tipo del destino",
    resumen: "Lectura del teclado con read()",
    run: findReadDesdeTecladoIssues,
    // cppOnly de verdad, no por el mensaje: en C leer del teclado con
    // read(0,...) NO está prohibido — en cursos donde no se da scanf puede ser
    // la única forma que conocen. La prohibición es de C++, donde sí hay
    // std::cin/std::getline. OJO: esto NO es el mismo caso que
    // `read-n-en-teclado`, que se marcó cppOnly por error y hubo que revertir
    // (allí read_n() sobre el teclado es un bug igual de real en C, y lo que
    // había que arreglar era el mensaje). Aquí la diferencia es normativa, no
    // de redacción, así que el cppOnly se queda.
    cppOnly: true,
  },
  {
    id: "read-n-en-teclado",
    titulo: "read_n(0/STDIN_FILENO, ...) — exige bytes exactos, no tiene sentido para entrada interactiva (válido en C y en C++)",
    resumen: "Lectura del teclado con read_n()",
    run: findReadNEnTecladoIssues,
  },
  {
    id: "io-string-data-prohibido",
    titulo: "std::string.data() como búfer en read/read_n/recv/recvfrom/write/write_n/send/sendto — prohibido siempre",
    resumen: "Lectura directa sobre el búfer interno de un std::string",
    run: findIoStringDataProhibitedIssues,
  },
  {
    id: "byteswap-uso-local-incorrecto",
    titulo: "variable no recibida de red, usada localmente tras un número impar de htons/ntohs/byteswap",
    resumen: "Valor en orden de red usado como si estuviera en orden de host",
    run: findByteswapUsoLocalIncorrectoIssues,
  },
  {
    id: "byteswap-comparacion-en-vez-de-asignacion",
    titulo: "== en vez de = tras htons/ntohs/std::byteswap — el resultado se descarta",
    resumen: "Comparación en lugar de asignación con una conversión de orden de bytes",
    run: findByteswapComparacionEnVezDeAsignacionIssues,
  },
  {
    id: "struct-con-contenedor-direccion",
    titulo: "&struct propio (con campo std::string/std::vector) en memcpy/read/write y afines",
    resumen: "Estructura con campos string, vector o puntero copiada o enviada entera",
    run: findStructConContenedorDireccionIssues,
  },
  {
    id: "sizeof-argv-elemento",
    titulo: "sizeof(argv[i]) da el tamaño de un puntero, no la longitud de la cadena",
    resumen: "sizeof aplicado a un elemento de argv",
    run: findSizeofArgvElementoIssues,
  },
  {
    id: "sizeof-contenedor",
    titulo: "sizeof(std::string/vector/string_view) en vez de .size()",
    resumen: "sizeof aplicado a un std::string o std::vector",
    run: findSizeofContenedorIssues,
  },
  {
    id: "struct-sin-static-assert",
    titulo: "struct plano (sin contenedores) enviado/recibido entero sin static_assert(sizeof(...)==N) que verifique el padding",
    resumen: "Estructura enviada o recibida sin validar su tamaño con static_assert",
    run: findStructSinStaticAssertIssues,
  },
  {
    id: "size-en-vez-de-offset",
    titulo: "array.size() enviado cuando hay un offset no constante asociado sin usar",
    resumen: "Envío del búfer completo en vez de la parte con datos útiles",
    run: findSizeEnVezDeOffsetIssues,
  },
  {
    id: "size-contenedor-no-byte-sin-aritmetica",
    titulo: "contenedor.size() a pelo (sin aritmética) con elementos no-byte, como tamaño de memcpy o E/S",
    resumen: "Número de elementos usado como número de bytes en una copia o E/S",
    run: findSizeContenedorNoByteSinAritmeticaIssues,
  },
  {
    id: "io-vector-data",
    titulo: "read/recv/memcpy sobre vector<char|uint8_t|byte>.data() estando el vector vacío (sin resize/tamaño) — UB",
    resumen: "Escritura sobre el búfer de un std::vector vacío, sin dimensionar",
    run: findIoVectorDataIssues,
  },
  {
    id: "errno-asignacion-en-vez-de-comparacion",
    titulo: "errno = X dentro de una condición o booleana (se quería errno == X); asignar a errno fuera de una guarda sí es legítimo",
    resumen: "errno se asigna en vez de compararlo",
    run: findErrnoAsignacionEnVezDeComparacionIssues,
  },
  {
    id: "conversion-de-anchura-equivocada",
    titulo: "htons/ntohs/htonl/ntohl cuya anchura no es la del dato (se pierden o se truncan bytes), y std::byteswap sobre un valor de 1 byte, que no hace nada",
    resumen: "Conversión de orden de bytes con una anchura distinta de la del dato",
    run: findAnchuraDeConversionIssues,
  },
  {
    id: "memcpy-invertido-al-extraer",
    titulo: "memcpy(buffer_recibido, &campo, n) — argumentos invertidos al extraer: machaca los datos recibidos y el campo se queda sin valor",
    resumen: "Argumentos de memcpy invertidos al extraer un campo de un mensaje",
    run: findMemcpyInvertidoAlExtraerIssues,
  },
  {
    id: "poll-sin-tratar-eintr",
    titulo: "poll()/select() en una función que no trata EINTR, en un fichero que instala manejadoras de señal (concepto, el mensaje nombra EINTR sin dar la solución)",
    resumen: "poll() o select() no tratan su interrupción por señales",
    run: findPollSinTratarEintrIssues,
  },
];
