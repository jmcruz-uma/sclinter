import Parser from "web-tree-sitter";
import { identificadorBase } from "./memcpyRepeatedDestination";
import { ESCRITURAS } from "./funcionesDeES";
import { declaracionVigente } from "./scopeResolution";

// Regla: se envía (write/write_n/send/sendto) un buffer declarado en la
// función en el que no se ha escrito nada, así que lo que se envía no tiene
// ningún valor válido. Si el búfer es `static`, empieza con todos sus bytes a
// 0, y el mensaje lo dice; enviar ceros sin haberlo rellenado sigue siendo el
// mismo olvido. Si es un struct con valor por defecto en solo algunos campos,
// el mensaje habla de los campos que no lo tienen.
//
// La regla persigue la CONSECUENCIA, no la intención. Los dos casos reales
// del conjunto de pruebas llegan al mismo sitio por caminos distintos:
//
//   PDU suscripcion;                                  // nunca rellena nada
//   write_n(sd, &suscripcion, sizeof(suscripcion));
//
//   std::array<char, 10> envio;
//   memcpy(almacen.data(), &num_textos, 2);           // rellena OTRO buffer
//   ...
//   write_n(csd, envio.data(), 6);                    // y envía este
//
// Adivinar el segundo (un despiste de nombres) sería imposible; comprobar
// que el buffer enviado no se ha tocado es mecánico.
//
// CRITERIO DELIBERADAMENTE ESTRICTO: se avisa solo si el identificador del
// buffer no aparece en NINGÚN otro sitio de la función, salvo su propia
// declaración y los argumentos de las llamadas de envío. Cualquier otra
// aparición —un memcpy, un read, una asignación, un método del contenedor,
// pasarlo a otra función, hasta un cout— cuenta como "puede haberse
// rellenado" y no se avisa.
//
// Solo dos clases de aparición no cuentan, porque únicamente LEEN el búfer y
// no pueden darle valor: ser el origen (segundo argumento) de memcpy o
// memmove, y pedirle el tamaño con `.size()` o `sizeof`. Si el búfer aparece
// como origen de memcpy, el mensaje cita esa línea y pide revisar el orden de
// los argumentos: es el memcpy al revés al montar la PDU, la otra dirección
// del que vigila memcpy-invertido-al-extraer. Cualquier otra forma de usar
// `.data()` (guardarlo en un puntero, pasarlo a otra función) sigue contando
// como posible relleno.
//
// Cada aparición se resuelve contra la declaración que ve, así que dos
// búferes con el mismo nombre en ramas distintas se miran por separado.
//
// De ese criterio sale gratis lo que en otras reglas cuesta una excepción
// explícita: si el buffer se pasa a una función del propio fichero que
// pudiera rellenarlo, el identificador aparece y el caso se descarta solo.
// No hace falta análisis interprocedural ni escapatoria alguna.
//
// Tampoco se avisa si la declaración lleva inicializador (`PDU pdu{};`,
// `std::string texto = "hola"`), que es justo la forma correcta de dejar el
// buffer en un estado conocido.
//
// LÍMITE ACEPTADO: si el estudiante rellena el buffer DESPUÉS de enviarlo,
// el identificador aparece y nos callamos. Es un bug real que se deja
// pasar: distinguirlo exigiría razonar por posición, y con bucles (rellenar
// al final de una iteración, enviar al principio de la siguiente) eso da
// falsos positivos con facilidad.
//
// EXCLUSIÓN (decisión del profesor): un struct definido en el fichero cuyos
// campos tengan TODOS inicializador por defecto sí está relleno, y se calla.
// Que solo algunos lo tengan NO basta: en esta asignatura lo normal es
// rellenar los campos del PDU antes de enviarlo, así que un struct a medias
// sigue siendo un error que merece el aviso.

export interface Finding {
  startIndex: number;
  endIndex: number;
  message: string;
}

const SEND_FUNCS = ESCRITURAS;

function nombrePelado(node: Parser.SyntaxNode | null): string {
  return node ? node.text.replace(/\s+/g, "").replace(/^.*::/, "") : "";
}

function recorre(n: Parser.SyntaxNode, visita: (n: Parser.SyntaxNode) => void) {
  visita(n);
  for (const hijo of n.namedChildren) recorre(hijo, visita);
}

/** Structs/clases del fichero con inicializador por defecto en sus campos
 * (sonda del árbol: la `field_declaration` lleva entonces un campo
 * `default_value`): "todos" si lo tienen todos, "algunos" si solo parte. Un
 * struct sin campos no cuenta: no hay nada que inicializar y enviarlo sigue
 * sin tener sentido. */
function structsConValoresPorDefecto(root: Parser.SyntaxNode): Map<string, "todos" | "algunos"> {
  const nombres = new Map<string, "todos" | "algunos">();
  recorre(root, (n) => {
    if (n.type !== "struct_specifier" && n.type !== "class_specifier") return;
    const nombre = n.childForFieldName("name")?.text;
    const cuerpo = n.childForFieldName("body");
    if (!nombre || !cuerpo) return;
    const campos = cuerpo.namedChildren.filter((c) => c.type === "field_declaration");
    const conValor = campos.filter((c) => c.childForFieldName("default_value") !== null).length;
    if (conValor === 0) return;
    nombres.set(nombre, conValor === campos.length ? "todos" : "algunos");
  });
  return nombres;
}

/** Declaraciones locales SIN inicializador: nombre → nodo de la declaración.
 * Las que llevan inicializador (`init_declarator`) quedan fuera a propósito,
 * y los parámetros tampoco entran (los rellena quien llama).
 *
 * `function_declarator` TAMBIÉN queda fuera, y esto no es evidente. Un
 * constructor con paréntesis (`std::string dominio(argv[3]);`) se analiza así,
 * no como `init_declarator`: tree-sitter no tiene tabla de símbolos, y en C++
 * `T(x);` es ambiguo si no se sabe si `T` es un tipo — `argv[3]` es una
 * declaración de parámetro perfectamente válida (parámetro sin nombre, de tipo
 * `argv`, array de 3). Sin poder resolverlo, la gramática elige la rama de
 * función. Con un literal entre los argumentos (`std::string d(argv[3], 3);`)
 * sí desambigua, porque un `3` no puede ser un parámetro, y entonces vuelve a
 * salir `init_declarator`; de ahí que el fallo apareciera solo en unas
 * declaraciones y no en otras.
 *
 * Tres falsos positivos reales del conjunto de pruebas salieron de aquí. Declarar una
 * función dentro del cuerpo de otra es legal pero no se ve en un examen, así
 * que darlo por inicializado es seguro: el error posible es callar de más. */
function declaracionesSinInicializador(fnDef: Parser.SyntaxNode): Map<string, Parser.SyntaxNode> {
  const declaraciones = new Map<string, Parser.SyntaxNode>();
  recorre(fnDef, (n) => {
    if (n.type !== "declaration") return;
    for (let i = 0; i < n.childCount; i++) {
      if (n.fieldNameForChild(i) !== "declarator") continue;
      const declarador = n.child(i);
      if (!declarador) continue;
      if (declarador.type === "init_declarator" || declarador.type === "function_declarator") continue;
      let cur: Parser.SyntaxNode | null = declarador;
      while (cur && cur.type !== "identifier") {
        cur = cur.childForFieldName("declarator") ?? cur.namedChildren[0] ?? null;
      }
      if (cur) declaraciones.set(cur.text, n);
    }
  });
  return declaraciones;
}

/** Una variable local `static` no tiene basura: empieza con todos sus bytes a 0. */
function esStatic(declaracion: Parser.SyntaxNode): boolean {
  return declaracion.namedChildren.some((h) => h.type === "storage_class_specifier" && h.text === "static");
}

function tipoDeclarado(declaracion: Parser.SyntaxNode): string {
  const tipo = declaracion.childForFieldName("type");
  if (!tipo) return "";
  // `struct PDU {...} var;` — el campo `type` es el struct_specifier entero;
  // lo que interesa es su nombre.
  if (tipo.type === "struct_specifier" || tipo.type === "class_specifier") {
    return tipo.childForFieldName("name")?.text ?? "";
  }
  return tipo.text.replace(/\s+/g, "");
}

/** El primer identificador `nombre` dentro de la expresión del búfer. */
function primerIdentificador(n: Parser.SyntaxNode, nombre: string): Parser.SyntaxNode | null {
  if (n.type === "identifier" && n.text === nombre) return n;
  for (const hijo of n.namedChildren) {
    const r = primerIdentificador(hijo, nombre);
    if (r) return r;
  }
  return null;
}

/** ¿Esta aparición del búfer solo lo LEE? Dos formas, y ninguna más: el
 * búfer es el origen (segundo argumento) de memcpy o memmove, escrito como
 * `b`, `b.data()`, `b.data() + k`, `&b[k]` o con un cast delante; o se le
 * pide el tamaño con `b.size()` o `sizeof(b)`. Devuelve la llamada a memcpy
 * en el primer caso, para citarla en el mensaje. */
function soloLee(id: Parser.SyntaxNode): "tamaño" | Parser.SyntaxNode | null {
  let e: Parser.SyntaxNode = id;
  for (;;) {
    const p = e.parent;
    if (!p) return null;
    if (p.type === "sizeof_expression") return "tamaño";
    if (p.type === "field_expression" && p.childForFieldName("argument")?.id === e.id) {
      const llamada = p.parent;
      if (llamada?.type !== "call_expression" || llamada.childForFieldName("function")?.id !== p.id) return null;
      const metodo = p.childForFieldName("field")?.text;
      if (metodo === "size") return "tamaño";
      if (metodo !== "data") return null;
      e = llamada;
      continue;
    }
    if (
      (p.type === "binary_expression" && p.childForFieldName("left")?.id === e.id) ||
      (p.type === "subscript_expression" && p.childForFieldName("argument")?.id === e.id) ||
      p.type === "pointer_expression" ||
      p.type === "cast_expression" ||
      p.type === "parenthesized_expression"
    ) {
      e = p;
      continue;
    }
    if (p.type === "argument_list") {
      const llamada = p.parent;
      const f = nombrePelado(llamada?.childForFieldName("function") ?? null);
      if ((f === "memcpy" || f === "memmove") && p.namedChildren[1]?.id === e.id) return llamada!;
      return null;
    }
    return null;
  }
}

export function findEnvioDeBufferSinRellenarIssues(
  tree: Parser.Tree,
  _language: Parser.Language
): Finding[] {
  const findings: Finding[] = [];
  const valoresPorDefecto = structsConValoresPorDefecto(tree.rootNode);

  recorre(tree.rootNode, (fnDef) => {
    if (fnDef.type !== "function_definition") return;

    // Llamadas de envío de esta función, con el nombre base de su buffer
    // (siempre el segundo argumento en las cuatro funciones).
    const envios: { nombre: string; llamada: Parser.SyntaxNode; buffer: Parser.SyntaxNode; fn: string }[] = [];
    recorre(fnDef, (n) => {
      if (n.type !== "call_expression") return;
      const bare = nombrePelado(n.childForFieldName("function"));
      if (!SEND_FUNCS.includes(bare)) return;
      const buffer = n.childForFieldName("arguments")?.namedChildren[1];
      const nombre = identificadorBase(buffer ?? null);
      if (buffer && nombre) envios.push({ nombre, llamada: n, buffer, fn: bare });
    });
    if (envios.length === 0) return;

    for (const { nombre, llamada, buffer, fn } of envios) {
      const uso = primerIdentificador(buffer, nombre);
      const declaracion = uso ? declaracionVigente(uso, nombre) : null;
      if (!declaracion || declaracionesSinInicializador(declaracion).get(nombre)?.id !== declaracion.id) continue;
      const porDefecto = valoresPorDefecto.get(tipoDeclarado(declaracion));
      if (porDefecto === "todos") continue;

      let otrasApariciones = 0;
      const copiasDesde: Parser.SyntaxNode[] = [];
      recorre(fnDef, (n) => {
        if (n.type !== "identifier" || n.text !== nombre) return;
        if (n.startIndex >= declaracion.startIndex && n.endIndex <= declaracion.endIndex) return;
        if (declaracionVigente(n, nombre)?.id !== declaracion.id) return;
        for (const otro of envios) {
          if (n.startIndex >= otro.llamada.startIndex && n.endIndex <= otro.llamada.endIndex) return;
        }
        const lectura = soloLee(n);
        if (lectura === "tamaño") return;
        if (lectura) {
          copiasDesde.push(lectura);
          return;
        }
        otrasApariciones++;
      });
      // Se cita el último memcpy anterior al envío, o el primero si todos van detrás.
      const anteriores = copiasDesde.filter((c) => c.endIndex <= llamada.startIndex);
      const citada = anteriores.length ? anteriores[anteriores.length - 1] : copiasDesde[0];
      const alReves = citada
        ? ` memcpy() copia desde ${nombre} en la línea ${citada.startPosition.row + 1}, no hacia ${nombre}, así que revisa también el orden de sus argumentos.`
        : "";

      if (otrasApariciones === 0) {
        findings.push({
          startIndex: buffer.startIndex,
          endIndex: buffer.endIndex,
          message:
            `${fn}() envía ${nombre}, pero en toda la función no se escribe nada en ` +
            (esStatic(declaracion)
              ? porDefecto === "algunos"
                ? `${nombre}. Como es static, los campos sin valor por defecto valen 0. `
                : `${nombre}. Como es static, todos sus bytes valen 0. `
              : porDefecto === "algunos"
                ? `${nombre}, así que los campos sin valor por defecto no tienen ningún valor válido. `
                : `${nombre}, así que no tiene ningún valor válido. `) +
            `Revisa si te has olvidado de rellenarlo, o si rellenaste otra variable por error.` + alReves,
        });
      }
    }
  });

  return findings;
}
