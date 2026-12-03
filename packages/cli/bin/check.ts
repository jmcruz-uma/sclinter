import Parser from "web-tree-sitter";
import * as fs from "node:fs";
import * as path from "node:path";
import { VERSION, buildReport, formatReport } from "@sclinter/core";

const USO = [
  "Uso: sclinter <fichero>",
  "     sclinter --help",
  "     sclinter --version",
].join("\n");

const AYUDA = [
  USO,
  "",
  "Analiza un fichero de código fuente y muestra los avisos de las reglas de sclinter.",
  "Los ficheros .c se analizan como C, y cualquier otra extensión, como C++.",
].join("\n");

/** Termina con un mensaje de error seguido del uso (código de salida 1). */
function fallo(mensaje: string): never {
  console.error(`${mensaje}\n${USO}`);
  process.exit(1);
}

async function main() {
  const arg = process.argv[2];
  if (arg === undefined) {
    console.error(USO);
    process.exit(1);
  }
  if (arg === "--help") {
    console.log(AYUDA);
    return;
  }
  if (arg === "--version") {
    console.log(VERSION);
    return;
  }
  if (arg.startsWith("-")) fallo(`La opción «${arg}» no existe.`);

  let code: string;
  try {
    code = fs.readFileSync(arg, "utf8");
  } catch {
    fallo(`No se puede leer el fichero «${arg}».`);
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

  const tree = parser.parse(code);

  const isC = path.extname(arg).toLowerCase() === ".c";
  const findings = buildReport(code, tree, Cpp, { isC });
  console.log(formatReport(path.basename(arg), findings));

  // Código de salida 0 siempre: esto es un aviso, no un bloqueo de entrega.
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
