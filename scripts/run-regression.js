#!/usr/bin/env node
// Analiza con el CLI todos los ficheros .cpp y .c de packages/core/test/ y
// compara los avisos de cada uno con los de referencia, guardados en
// packages/core/test/esperados/<fichero>.txt. Falla si el programa revienta o
// si algún aviso falta, sobra o cambia de línea, de código o de mensaje.
//
//   node scripts/run-regression.js                comprueba
//   node scripts/run-regression.js --actualizar   reescribe la referencia
//
// La referencia recoge los avisos que da la herramienta, no los que debería
// dar: si una regla se equivoca con una muestra, ese aviso equivocado también
// está en la referencia. Por eso solo se actualiza cuando el cambio es el que
// se buscaba, y después de revisar las diferencias con git diff.

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const TEST_DIR = path.join(__dirname, "..", "packages", "core", "test");
const ESPERADOS_DIR = path.join(TEST_DIR, "esperados");
const CLI_BIN = path.join(__dirname, "..", "packages", "cli", "out", "bin", "check.js");

const opciones = process.argv.slice(2);
const actualizar = opciones.includes("--actualizar");
const desconocida = opciones.find((o) => o !== "--actualizar");
if (desconocida) {
  console.error(`La opción «${desconocida}» no existe. Uso: run-regression.js [--actualizar]`);
  process.exit(1);
}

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

// La opción --desactivar: con SC41 desactivada, sample14 (que tiene avisos de
// SC41) no debe dar ninguno, el informe debe decirlo y el resto de avisos debe
// quedar igual; un código que no existe debe terminar con error.
function erroresDeDesactivar() {
  const errores = [];
  const muestra = path.join(TEST_DIR, "sample14.cpp");
  const avisos = (salida) => salida.split("\n").filter((l) => l.startsWith("  [línea"));
  const completo = avisos(execFileSync("node", [CLI_BIN, muestra]).toString());
  const salida = execFileSync("node", [CLI_BIN, "--desactivar", "SC41", muestra]).toString();
  const sinSC41 = avisos(salida);
  if (!completo.some((l) => l.includes("(SC41)"))) {
    errores.push("sample14.cpp ya no da avisos de SC41: la prueba de --desactivar no comprueba nada.");
  }
  if (sinSC41.some((l) => l.includes("(SC41)"))) errores.push("--desactivar SC41 no quita los avisos de SC41.");
  if (sinSC41.join("\n") !== completo.filter((l) => !l.includes("(SC41)")).join("\n")) {
    errores.push("--desactivar SC41 cambia también avisos de otras reglas.");
  }
  if (!salida.includes("Este análisis no aplica la regla SC41.")) {
    errores.push("El informe no indica que SC41 está desactivada.");
  }
  try {
    execFileSync("node", [CLI_BIN, "--desactivar", "SC99", muestra], { stdio: "pipe" });
    errores.push("--desactivar SC99 no termina con error.");
  } catch {
    // Lo esperado: el código SC99 no existe.
  }
  return errores;
}

// Cada regla tiene su resumen público (el que listan el --help y la extensión),
// y cada código de la tabla corresponde a una regla.
function erroresDeResumenes() {
  const core = require(path.join(__dirname, "..", "packages", "core", "out", "index.js"));
  const errores = [];
  const catalogo = core.catalogoPublico();
  for (const { codigo, resumen } of catalogo) {
    if (!/^SC\d{2}$/.test(codigo)) errores.push(`La regla ${codigo} no tiene código en la tabla de códigos.`);
    if (!resumen || !resumen.trim()) errores.push(`La regla ${codigo} no tiene resumen.`);
    else if (resumen.length > 75) errores.push(`El resumen de ${codigo} pasa de 75 caracteres.`);
  }
  const conRegla = new Set(catalogo.map((r) => r.codigo));
  for (const codigo of core.codigosValidos()) {
    if (!conRegla.has(codigo)) errores.push(`El código ${codigo} de la tabla no corresponde a ninguna regla.`);
  }
  return errores;
}

// Los avisos de cada fichero, ordenados por línea. El orden no depende del de
// las reglas en rules/index.ts, para que reordenarlas no altere la referencia.
function ordenados(avisos) {
  const linea = (a) => Number(a.match(/^\[línea (\d+)\]/)?.[1] ?? 0);
  return [...avisos].sort((a, b) => linea(a) - linea(b) || (a < b ? -1 : a > b ? 1 : 0));
}

// Ejecuta el CLI una sola vez con los ficheros indicados y devuelve un Map de
// fichero a lista de avisos. Lanza una excepción si el CLI termina con error.
function analizar(ficheros) {
  const salida = execFileSync("node", [CLI_BIN, ...ficheros], {
    cwd: TEST_DIR,
    stdio: "pipe",
    maxBuffer: 64 * 1024 * 1024,
  }).toString();
  const avisos = new Map();
  let actual;
  for (const l of salida.split("\n")) {
    const cabecera = l.match(/^=== sclinter \S+ · informe sobre (.*) ===$/);
    if (cabecera) avisos.set(cabecera[1], (actual = []));
    else if (l.startsWith("  [línea ")) actual.push(l.slice(2));
  }
  for (const [f, lista] of avisos) avisos.set(f, ordenados(lista));
  return avisos;
}

// Todos los ficheros en una sola ejecución, para cargar el analizador una vez.
// Si revienta, se repite fichero a fichero para saber cuáles lo provocan.
function analizarTodos() {
  const reventados = new Map();
  try {
    return { avisos: analizar(archivos), reventados };
  } catch {
    const avisos = new Map();
    for (const f of archivos) {
      try {
        avisos.set(f, analizar([f]).get(f));
      } catch (err) {
        reventados.set(f, err.stderr?.toString() || err.message);
      }
    }
    return { avisos, reventados };
  }
}

const rutaEsperados = (f) => path.join(ESPERADOS_DIR, `${f}.txt`);

function leerEsperados(f) {
  if (!fs.existsSync(rutaEsperados(f))) return null;
  return fs.readFileSync(rutaEsperados(f), "utf8").split(/\r?\n/).filter((l) => l !== "");
}

/** Los elementos de `a` que no están en `b`, contando las repeticiones. */
function diferencia(a, b) {
  const quedan = [...b];
  return a.filter((x) => {
    const i = quedan.indexOf(x);
    if (i >= 0) quedan.splice(i, 1);
    return i < 0;
  });
}

/** Referencias de ficheros de prueba que ya no existen. */
function esperadosSobrantes() {
  if (!fs.existsSync(ESPERADOS_DIR)) return [];
  const validos = new Set(archivos.map((f) => `${f}.txt`));
  return fs.readdirSync(ESPERADOS_DIR).filter((f) => f.endsWith(".txt") && !validos.has(f));
}

const errores = [...erroresDeVersion(), ...erroresDeDesactivar(), ...erroresDeResumenes()];
for (const e of errores) console.log(`FALLO: ${e}`);

const { avisos, reventados } = analizarTodos();
for (const [f, detalle] of reventados) console.log(`FALLO ${f}: el programa revienta\n${detalle}`);

if (actualizar) {
  if (reventados.size > 0) {
    console.log("\nLa referencia no se ha actualizado, porque hay ficheros que no se pueden analizar.");
    process.exit(1);
  }
  fs.mkdirSync(ESPERADOS_DIR, { recursive: true });
  let cambiados = 0;
  for (const f of archivos) {
    const nuevos = avisos.get(f);
    const previos = leerEsperados(f);
    if (previos && previos.join("\n") === nuevos.join("\n")) continue;
    fs.writeFileSync(rutaEsperados(f), nuevos.map((l) => l + "\n").join(""));
    cambiados++;
  }
  const sobrantes = esperadosSobrantes();
  for (const f of sobrantes) fs.unlinkSync(path.join(ESPERADOS_DIR, f));
  console.log(`Referencia actualizada: ${cambiados} fichero(s) escritos y ${sobrantes.length} borrados.`);
  console.log("Revisa las diferencias con git diff antes de darlas por buenas.");
  process.exit(errores.length > 0 ? 1 : 0);
}

let correctos = 0;
let total = 0;
for (const f of archivos) {
  if (reventados.has(f)) continue;
  const obtenidos = avisos.get(f);
  const esperados = leerEsperados(f);
  if (!obtenidos || !esperados) {
    console.log(`FALLO ${f}: ${obtenidos ? "no tiene avisos de referencia" : "el CLI no ha dado su informe"}`);
    continue;
  }
  const faltan = diferencia(esperados, obtenidos);
  const nuevos = diferencia(obtenidos, esperados);
  if (faltan.length === 0 && nuevos.length === 0) {
    correctos++;
    total += obtenidos.length;
    console.log(`OK   ${f} (${obtenidos.length})`);
    continue;
  }
  console.log(`FALLO ${f}: los avisos no son los de referencia`);
  for (const l of faltan) console.log(`       falta  ${l}`);
  for (const l of nuevos) console.log(`       nuevo  ${l}`);
}
const sobrantes = esperadosSobrantes();
for (const f of sobrantes) console.log(`FALLO esperados/${f}: no corresponde a ningún fichero de prueba`);

console.log(`\n${correctos}/${archivos.length} ficheros con los avisos de referencia (${total} avisos).`);
if (errores.length > 0) console.log(`${errores.length} fallo(s) en las comprobaciones de versión, --desactivar y resúmenes.`);
if (correctos + reventados.size < archivos.length || sobrantes.length > 0) {
  console.log("Si el cambio en los avisos es el que buscabas, actualiza la referencia con");
  console.log("`npm run test:actualizar` y revisa las diferencias con git diff.");
}
if (correctos < archivos.length || sobrantes.length > 0 || errores.length > 0) process.exit(1);
