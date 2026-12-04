// Versión de sclinter: ÚNICO sitio del repositorio donde se escribe.
//
// El CLI la importa desde aquí, y la extensión de VS Code recibe una copia de
// este fichero al sincronizarse con core (scripts/sync-core.js). Al generar el
// .vsix, scripts/package-isolated.js la estampa en el package.json de la
// extensión; en el repositorio ese campo vale "0.0.0" a propósito. Los
// package.json de la raíz, de core y del CLI no llevan versión. La regresión
// comprueba que todo esto se cumple.
//
// Para publicar una versión nueva se cambia esta línea y nada más.
export const VERSION = "1.0.14";
