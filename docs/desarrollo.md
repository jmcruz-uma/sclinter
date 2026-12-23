# Guía de desarrollo de sclinter

Esta guía es para quien quiera modificar una regla, añadir otra o generar la extensión. Para usar sclinter bastan la [guía de la extensión](extension-vscode.md) y la [guía de la terminal](uso-cli.md).

## Preparación

Necesitas Node.js 20 o superior (te recomiendo la versión 24). Desde la raíz del repositorio:

```bash
npm install           # una sola vez, instala los tres paquetes
npm run build:core    # compila el motor
npm run build:cli     # compila el programa de la terminal
```

## Cómo está organizado

```
packages/
├── core/              el motor, con todas las reglas y sus ficheros de prueba
├── cli/               el programa de la terminal, que depende de core
└── vscode-extension/  la extensión de Visual Studio Code
```

Las reglas se modifican solo en `packages/core/src/`. La extensión no depende de `core` en su `package.json`. Un script copia el código del motor dentro de la extensión antes de compilarla, y así el paquete queda autocontenido. Por eso no hay que editar a mano `src/checkers/` ni `src/rules/` dentro de `packages/vscode-extension/`, porque son copias que se generan de nuevo cada vez.

## Modificar una regla o añadir otra

1. Edita o crea el fichero de la regla en `packages/core/src/checkers/`.
2. Si la regla es nueva, regístrala en `packages/core/src/rules/index.ts`, con un resumen de una línea, y dale un código en `codigos.ts`, en esa misma carpeta. Un código ya asignado no se cambia ni se reutiliza.
3. Si tienes un caso de prueba nuevo, añádelo a `packages/core/test/` con el nombre `sampleN.cpp` (o `sampleN.c`, si es de C). Tiene que compilar.
4. Ejecuta `npm run test:regression` y comprueba que solo cambian los avisos que querías cambiar.
5. Revisa a mano los avisos nuevos y, si son correctos, guárdalos como referencia con `npm run test:actualizar`.
6. Actualiza el [catálogo de reglas](catalogo-reglas.md).

Con esto, el programa de la terminal ya refleja el cambio. La extensión hay que generarla de nuevo, como explico más abajo.

## Pruebas de regresión

```bash
npm run test:regression
```

Esta orden analiza los ficheros de `packages/core/test/` y compara sus avisos con los de referencia, que están en `packages/core/test/esperados/`. Falla si el programa se interrumpe o si algún aviso falta, sobra o cambia, e indica cuál.

Cuando el cambio en los avisos es el que buscabas, actualiza la referencia y revisa las diferencias con `git diff`:

```bash
npm run test:actualizar
```

La referencia recoge los avisos que da la herramienta, sean correctos o no. Por eso no sustituye a revisar a mano los de una regla nueva o modificada.

## Generar la extensión

```bash
npm run build:extension     # compila el motor, lo copia en la extensión y la compila
npm run package:extension   # hace todo lo anterior y genera el .vsix
```

El fichero aparece en `packages/vscode-extension/`, con el nombre `sclinter-X.Y.Z.vsix`.

## Cambiar el número de versión

1. Escribe el número nuevo en `packages/core/src/version.ts`, que es el único sitio donde aparece. El `package.json` de la extensión se queda en `0.0.0`, porque la versión real se escribe al generar el `.vsix`.
2. Ejecuta `npm run package:extension`.
3. Instala el `.vsix` en Visual Studio Code y comprueba que funciona.

Conviene cambiar el número en cada versión que se reparta, porque Visual Studio Code podría no reinstalar una extensión que ya tiene con el mismo número.
