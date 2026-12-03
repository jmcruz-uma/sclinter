#!/usr/bin/env node
// Ejecuta el CLI contra TODOS los ficheros de packages/core/test/*.cpp
// y *.c, y falla si alguno hace que el propio programa reviente
// (excepción no controlada). NO comprueba que el número de avisos sea
// el "correcto" — eso se ha ido verificando a mano, caso a caso, con
// `node packages/cli/out/bin/check.js <fichero>` durante el desarrollo
// de cada regla. Este script es la red de seguridad mínima: "¿sigue
// funcionando sin explotar en ningún caso conocido?", no una suite de
// aserciones completa.
//
// Antes de cada corrección de una regla, merece la pena volver a mirar
// a mano el fichero de test relacionado con esa regla (el nombre del
// checker suele estar en el propio fichero, como comentario) para
// confirmar que el número de avisos sigue siendo el esperado.

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const TEST_DIR = path.join(__dirname, "..", "packages", "core", "test");
const CLI_BIN = path.join(__dirname, "..", "packages", "cli", "out", "bin", "check.js");

const archivos = fs
  .readdirSync(TEST_DIR)
  .filter((f) => f.endsWith(".cpp") || f.endsWith(".c"))
  .sort();

// La versión se escribe en un único sitio, packages/core/src/version.ts. Se
// comprueba que ningún otro fichero declara una versión propia y que el CLI
// compilado responde con esa misma versión.
function erroresDeVersion() {
  const raiz = path.join(__dirname, "..");
  const leerJson = (p) => JSON.parse(fs.readFileSync(path.join(raiz, p), "utf8"));
  const errores = [];

  const fuente = fs.readFileSync(path.join(raiz, "packages", "core", "src", "version.ts"), "utf8");
  const m = fuente.match(/export const VERSION = "(\d+\.\d+\.\d+)";/);
  if (!m) errores.push('packages/core/src/version.ts no contiene `export const VERSION = "X.Y.Z";`.');

  for (const p of ["package.json", "packages/core/package.json", "packages/cli/package.json"]) {
    if ("version" in leerJson(p)) {
      errores.push(`${p} declara "version"; la versión solo se escribe en packages/core/src/version.ts.`);
    }
  }
  const versionExtension = leerJson("packages/vscode-extension/package.json").version;
  if (versionExtension !== "0.0.0") {
    errores.push(
      `packages/vscode-extension/package.json lleva "version": "${versionExtension}"; debe llevar ` +
        `"0.0.0", porque la versión real se estampa al empaquetar.`
    );
  }

  if (m) {
    const delCli = execFileSync("node", [CLI_BIN, "--version"]).toString().trim();
    if (delCli !== m[1]) errores.push(`El CLI responde --version con "${delCli}" en vez de "${m[1]}".`);
  }
  return errores;
}

const errores = erroresDeVersion();
for (const e of errores) console.log(`FALLO versión: ${e}`);

let fallos = 0;
for (const f of archivos) {
  try {
    execFileSync("node", [CLI_BIN, path.join(TEST_DIR, f)], { stdio: "pipe" });
    console.log(`OK   ${f}`);
  } catch (err) {
    fallos++;
    console.log(`FALLO ${f}`);
    console.log(err.stderr?.toString() ?? err.message);
  }
}

console.log(`\n${archivos.length - fallos}/${archivos.length} ficheros ejecutados sin errores.`);
if (errores.length > 0) console.log(`${errores.length} fallo(s) de coherencia de la versión.`);
if (fallos > 0 || errores.length > 0) process.exit(1);
