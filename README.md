# sclinter (una herramienta de ayuda para la asignatura Software de Comunicaciones)

Este proyecto incluye dos herramientas de tipo **linter**, que señalan errores mecánicos y de concepto en los códigos que implementamos en la asignatura Software de Comunicaciones de la ETSI Telecomunicación, en la Universidad de Málaga. Un linter no es un compilador, ni tampoco ejecuta nada. Se basa en buscar reglas preestablecidas y, en algunas ocasiones, podría dar falsos positivos (decir que algo está mal cuando está bien) o negativos (no detectar algún fallo flagrante). Tómenlo como una ayuda, ¡aunque no sea infalible!

Las herramientas que aquí se incluyen son una interfaz de línea de comandos (*cli*, basada en node.js) y una extensión para Visual Studio Code. Ambas dependen de un mismo motor de reglas.

## Cuadernillo de reglas

El cuadernillo explica cada aviso con un ejemplo que lo provoca, lo que ocurre y cómo se arregla.

- [Leer el cuadernillo en el navegador](https://jmcruz-uma.github.io/sclinter/cuadernillo/cuadernillo.html)
- [Ver o descargar el PDF](cuadernillo/cuadernillo.pdf)

## Organización del repositorio

```
packages/
├── core/              aquí está el motor de reglas; es el núcleo del proyecto
├── cli/               esta es la interfaz de línea de comandos, que depende de core
└── vscode-extension/  extensión para VS Code
```

## La herramienta en modo comando (CLI): arranque rápido

```
npm install           # una sola vez, instala los tres paquetes
npm run build:core    # compila el motor
npm run build:cli     # compila el CLI
node packages/cli/out/bin/check.js algun_fichero.cpp #para probar el linter
```

El proyecto incluye un test de regresión, muy recomendable si se van a añadir nuevas reglas:

```
npm run test:regression
```

Ese comando analiza con el CLI los ficheros de `packages/core/test/` y compara sus avisos con los de referencia, guardados en `packages/core/test/esperados/`. Falla si el programa revienta o si algún aviso falta, sobra o cambia, e indica cuál.

Cuando el cambio en los avisos es el que se buscaba, la referencia se actualiza con este otro comando, y las diferencias se revisan con `git diff`:

```
npm run test:actualizar
```

La referencia recoge los avisos que da la herramienta, así que **no sustituye a revisar a mano** que los de una regla nueva o modificada son los correctos.

## Cómo trabajar sobre una regla existente, o cómo añadir una nueva

1. Edita/crea el fichero en `packages/core/src/checkers/`.
2. Regístrala (si es nueva) en `packages/core/src/rules/index.ts`.
3. `npm run test:regression` para comprobar que no rompes nada.
4. Si tienes un caso de prueba nuevo, añádelo a `packages/core/test/` con
   el patrón `sampleN.cpp` (o `.c` si aplica).
   Después, `npm run test:actualizar` guarda sus avisos de referencia; revisa
   que son los que esperabas.

Con esto, la herramienta CLI ya reflejará el cambio. Sin embargo, la extensión de VS Code hay que recrearla de nuevo, como explica la siguiente sección:

## Cómo reflejar cambios en la extensión de VS Code

La extensión **no tiene ninguna dependencia hacia `core` en su `package.json`**. Un script copia el código fuente de `core` dentro de la propia
extensión antes de compilarla, dejando un paquete autocontenido.

```
npm run build:extension     # build:core + sincroniza + compila la extensión
npm run package:extension   # todo lo anterior + genera el .vsix
```

El fichero `.vsix` resultante aparece en `packages/vscode-extension/*.vsix`. Es el que hay que instalar en VS Code.


### Para cambiar el número de versión del `.vsix`

1. Sube el número de versión en `packages/core/src/version.ts`, el único sitio donde se escribe, porque podría pasar que VS Code no reinstale una versión con el mismo número sobre otra ya instalada.
   El `package.json` de la extensión se queda en `"0.0.0"`: la versión real se escribe en él al generar el `.vsix`.
2. Ejecuta `npm run package:extension`.
3. Prueba el `.vsix` instalándolo (`code --install-extension ...`) o desde el marketplace del entorno gráfico

## Documentación adicional

- `docs/uso-cli.md` : contiene las instrucciones para instalar y usar el linter en modo consola, el CLI

- `docs/catalogo-reglas.md` : enumera y explica cada una de las reglas que se chequean, organizadas por familias, con un código por regla
