import Parser from "web-tree-sitter";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  VERSION,
  ReportFinding,
  buildReport,
  catalogoPublico,
  codigosValidos,
  formatInformeIlegible,
  formatReport,
} from "@sclinter/core";

const USO = [
  "Uso: sclinter [--desactivar <códigos>] <fichero>...",
  "     sclinter --help",
  "     sclinter --version",
].join("\n");

/** Las reglas agrupadas por familia, para el final de la ayuda. */
function listadoDeReglas(): string[] {
  const lineas = ["Reglas, por familias:"];
  let familiaActual = "";
  for (const { codigo, familia, resumen } of catalogoPublico()) {
    if (familia !== familiaActual) {
      lineas.push("", `  ${familia}`);
      familiaActual = familia;
    }
    lineas.push(`    ${codigo}  ${resumen}`);
  }
  return lineas;
}

const AYUDA = [
  USO,
  "",
  "Analiza uno o varios ficheros de código fuente y muestra los avisos de las reglas",
  "de sclinter, con un informe por fichero. Los ficheros .c se analizan como C, y",
  "cualquier otra extensión, como C++.",
  "",
  "Con --desactivar no se analizan las reglas indicadas, por su código y separadas",
  "por comas (por ejemplo, --desactivar SC41,SC20). Esta opción se puede repetir",
  "(--desactivar SC41 --desactivar SC20).",
  "",
  ...listadoDeReglas(),
].join("\n");

/** Termina con un mensaje de error seguido del uso (código de salida 1). */
function fallo(mensaje: string): never {
  console.error(`${mensaje}\n${USO}`);
  process.exit(1);
}

/** Añade a `destino` los códigos de una lista separada por comas, validados. */
function anadirCodigos(lista: string, destino: string[]): void {
  const validos = new Set(codigosValidos());
  for (const trozo of lista.split(",")) {
    const codigo = trozo.trim().toUpperCase();
    if (codigo === "") continue;
    if (!validos.has(codigo)) fallo(`El código «${trozo.trim()}» no corresponde a ninguna regla.`);
    destino.push(codigo);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(AYUDA);
    return;
  }
  if (args.includes("--version")) {
    console.log(VERSION);
    return;
  }

  const ficheros: string[] = [];
  const desactivadas: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--desactivar") {
      const lista = args[++i];
      if (lista === undefined) fallo("Falta la lista de códigos después de --desactivar.");
      anadirCodigos(lista, desactivadas);
    } else if (a.startsWith("--desactivar=")) {
      anadirCodigos(a.slice("--desactivar=".length), desactivadas);
    } else if (a.startsWith("-")) {
      fallo(`La opción «${a}» no existe.`);
    } else {
      ficheros.push(a);
    }
  }
  if (ficheros.length === 0) {
    console.error(USO);
    process.exit(1);
  }

  await Parser.init();
  // El .wasm vive en el paquete core (única fuente de verdad), se
  // localiza a través de require.resolve en vez de una ruta relativa
  // fija — así funciona igual sea cual sea la profundidad de node_modules
  // que use el gestor de paquetes.
  const corePkgPath = require.resolve("@sclinter/core/package.json");
  const wasmPath = path.join(path.dirname(corePkgPath), "assets", "tree-sitter-cpp.wasm");
  const Cpp = await Parser.Language.load(wasmPath);
  const parser = new Parser();
  parser.setLanguage(Cpp);

  // La gramática se carga una sola vez para todos los ficheros. Cada fichero
  // pedido tiene su informe, también el que no se puede leer, que se marca
  // como sin analizar; en ese caso el código de salida será 1. También lo será
  // si alguna regla falla por un error interno, aunque el informe salga con los
  // avisos de las demás. Los avisos nunca cambian el código de salida: no
  // bloquean nada.
  let ilegibles = 0;
  let conFallos = 0;
  ficheros.forEach((fichero, i) => {
    if (i > 0) console.log("");
    let code: string;
    try {
      code = fs.readFileSync(fichero, "utf8");
    } catch {
      console.log(formatInformeIlegible(fichero, fichero));
      ilegibles++;
      return;
    }
    const tree = parser.parse(code);
    const isC = path.extname(fichero).toLowerCase() === ".c";
    // El árbol ocupa memoria de WebAssembly, que no se libera sola: sin esto se
    // acumularían los de todos los ficheros de la orden.
    const fallidas: string[] = [];
    const alFallar = (codigo: string, error: unknown) => {
      fallidas.push(codigo);
      console.error(`Error interno de sclinter en la regla ${codigo}, con ${fichero}: ${error}`);
    };
    let findings: ReportFinding[];
    try {
      findings = buildReport(code, tree, Cpp, { isC, desactivadas, alFallar });
    } finally {
      tree.delete();
    }
    if (fallidas.length > 0) conFallos++;
    // La cabecera nombra el fichero tal como se escribió en la orden, para
    // que con varios ficheros cada informe se pueda atribuir sin ambigüedad.
    console.log(formatReport(fichero, findings, desactivadas, fallidas));
  });
  if (ilegibles > 0 || conFallos > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
