#!/usr/bin/env node
// Empaqueta la extensión en un directorio TEMPORAL, fuera del monorepo
// por completo (ni siquiera es un subdirectorio de packages/) y sin
// ninguna configuración de npm workspaces de por medio.
//
// POR QUÉ ESTE RODEO: se comprobó en la práctica que `vsce package`
// ejecutado directamente dentro de packages/vscode-extension (aunque esa
// carpeta tuviera su propio node_modules aislado, sin workspaces) sigue
// listando ficheros duplicados y se cuela fuera de la carpeta de la
// extensión (hacia ../core) — vsce internamente no maneja bien estar
// anidado dentro de la carpeta de un monorepo con workspaces, aunque el
// paquete en sí no dependa de ningún otro paquete del repo. La solución
// robusta no es intentar adivinar qué confunde a vsce, sino no darle la
// oportunidad: se copia todo lo necesario a un directorio nuevo, fuera
// del monorepo, se compila y se empaqueta ahí, y se trae el .vsix de vuelta.
//
// En ese directorio NO se instala nada con npm. El compilador y vsce son los
// que ya están instalados en el monorepo, con las versiones exactas del
// package-lock.json, y web-tree-sitter se copia de ahí. Un `npm install` en el
// directorio temporal, donde no hay package-lock.json, elegiría las versiones
// más recientes que admite package.json, y el .vsix podría cambiar o dejar de
// generarse sin que nadie hubiera tocado el código.

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const EXT_DIR = path.join(__dirname, "..");
const CORE_DIR = path.join(__dirname, "..", "..", "core");
const ROOT_DIR = path.join(__dirname, "..", "..", "..");
const STAGING = fs.mkdtempSync(path.join(os.tmpdir(), "sclinter-vsix-"));

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

console.log("Directorio de empaquetado aislado:", STAGING);

// 1) Ficheros propios de la extensión (código fuente y manifiesto, NO el
//    "out/" ni "node_modules" ni checkers/rules sincronizados antes).
for (const f of ["package.json", "tsconfig.json", ".vscodeignore", "icon.png", "README.md"]) {
  const srcPath = path.join(EXT_DIR, f);
  if (fs.existsSync(srcPath)) fs.copyFileSync(srcPath, path.join(STAGING, f));
}
// La licencia vive en la raíz del monorepo (única copia, sin duplicar), pero
// tiene que viajar DENTRO del .vsix: MIT exige conservar el aviso de copyright
// en las distribuciones, y vsce además avisa si no encuentra un LICENSE. Se
// copia aquí desde la raíz al staging para que quede empaquetada en la extensión.
const licenseSrc = path.join(ROOT_DIR, "LICENSE");
if (fs.existsSync(licenseSrc)) fs.copyFileSync(licenseSrc, path.join(STAGING, "LICENSE"));
copyDir(path.join(EXT_DIR, "src"), path.join(STAGING, "src"));
// El sync-core ya habrá dejado src/checkers y src/rules copiados desde
// core — pero por si acaso se empaqueta sin haber sincronizado antes,
// se sincroniza aquí también directamente desde core, para que este
// script sea seguro de ejecutar de forma aislada.
copyDir(path.join(CORE_DIR, "src", "checkers"), path.join(STAGING, "src", "checkers"));
copyDir(path.join(CORE_DIR, "src", "rules"), path.join(STAGING, "src", "rules"));
fs.copyFileSync(path.join(CORE_DIR, "src", "version.ts"), path.join(STAGING, "src", "version.ts"));

// La versión se escribe en un único sitio (core/src/version.ts). En el
// repositorio el package.json de la extensión lleva "0.0.0"; aquí, en la copia
// que se va a empaquetar, se estampa la versión real y se borra la nota
// "//version", que solo tiene sentido dentro del repositorio.
const fuenteVersion = fs.readFileSync(path.join(CORE_DIR, "src", "version.ts"), "utf8");
const coincidencia = fuenteVersion.match(/export const VERSION = "(\d+\.\d+\.\d+)";/);
if (!coincidencia) {
  console.error("No se encuentra `export const VERSION = \"X.Y.Z\";` en core/src/version.ts.");
  process.exit(1);
}
const manifiestoPath = path.join(STAGING, "package.json");
const manifiesto = JSON.parse(fs.readFileSync(manifiestoPath, "utf8"));
manifiesto.version = coincidencia[1];
delete manifiesto["//version"];

// La lista de reglas del ajuste de reglas desactivadas también sale de core,
// igual que la versión: se toma del catálogo público ya compilado
// (package:extension compila core antes de llegar aquí). Junto a cada código
// se muestra su resumen, el mismo que lista el --help del CLI.
const catalogoCompilado = path.join(CORE_DIR, "out", "rules", "catalogo.js");
if (!fs.existsSync(catalogoCompilado)) {
  console.error(`No existe ${catalogoCompilado}: ejecuta antes \`npm run build:core\`.`);
  process.exit(1);
}
const catalogo = require(catalogoCompilado).catalogoPublico();
const codigos = catalogo.map((r) => r.codigo);
const ajuste = manifiesto.contributes.configuration.properties["sclinter.reglasDesactivadas"];
ajuste.items.enum = codigos;
ajuste.items.enumDescriptions = catalogo.map((r) => r.resumen);
delete manifiesto["//reglasDesactivadas"];
fs.writeFileSync(manifiestoPath, JSON.stringify(manifiesto, null, 2) + "\n");
console.log("Versión estampada en el manifiesto:", coincidencia[1]);
console.log("Códigos estampados en el ajuste de reglas desactivadas:", codigos.length);
fs.mkdirSync(path.join(STAGING, "assets"), { recursive: true });
fs.copyFileSync(
  path.join(CORE_DIR, "assets", "tree-sitter-cpp.wasm"),
  path.join(STAGING, "assets", "tree-sitter-cpp.wasm")
);

// 2) Las dependencias que viajan dentro del .vsix (hoy, solo web-tree-sitter),
//    copiadas de las que hay instaladas en el monorepo. Si la versión instalada
//    no es la que pide el package.json, falta un `npm ci`: se para aquí, para
//    no empaquetar una versión antigua sin que se note.
const carpetaDe = (paquete) =>
  path.dirname(require.resolve(`${paquete}/package.json`, { paths: [EXT_DIR] }));
for (const [paquete, pedida] of Object.entries(manifiesto.dependencies)) {
  const origen = carpetaDe(paquete);
  const instalada = JSON.parse(fs.readFileSync(path.join(origen, "package.json"), "utf8")).version;
  if (instalada !== pedida) {
    console.error(`${paquete}: package.json pide la ${pedida} y está instalada la ${instalada}. Ejecuta \`npm ci\`.`);
    process.exit(1);
  }
  copyDir(origen, path.join(STAGING, "node_modules", paquete));
}

// 3) Compilar y empaquetar con las herramientas del monorepo. Los tipos
//    (@types) también se leen de ahí, porque solo hacen falta al compilar.
const ejecutar = (paquete, orden, args) => {
  const { bin } = JSON.parse(fs.readFileSync(path.join(carpetaDe(paquete), "package.json"), "utf8"));
  execFileSync(process.execPath, [path.join(carpetaDe(paquete), bin[orden]), ...args], {
    cwd: STAGING,
    stdio: "inherit",
  });
};
ejecutar("typescript", "tsc", ["-p", "./", "--typeRoots", path.join(ROOT_DIR, "node_modules", "@types")]);
ejecutar("@vscode/vsce", "vsce", ["package"]);

// 4) Traer el .vsix generado de vuelta a packages/vscode-extension/.
const vsixFile = fs.readdirSync(STAGING).find((f) => f.endsWith(".vsix"));
if (!vsixFile) {
  console.error("No se generó ningún .vsix en el directorio aislado.");
  process.exit(1);
}
fs.copyFileSync(path.join(STAGING, vsixFile), path.join(EXT_DIR, vsixFile));
console.log(`\n.vsix copiado de vuelta a packages/vscode-extension/${vsixFile}`);

// 5) Limpieza del directorio temporal.
fs.rmSync(STAGING, { recursive: true, force: true });
