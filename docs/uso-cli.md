# sclinter en la terminal

Esta guía es para quien prefiera la terminal o use un editor distinto de Visual Studio Code. Si usas ese editor, te resultará más cómoda [la extensión](extension-vscode.md), que avisa sola al abrir y al guardar cada fichero.

## Requisitos

Tener instalado [Node.js](https://nodejs.org/es/download) 20 o superior. Te recomiendo la versión 24. Puedes comprobar cuál tienes con esta orden:

```bash
node --version
```

## Instalación

Descarga el repositorio y compila el motor y el programa de la terminal:

```bash
git clone https://github.com/jmcruz-uma/sclinter.git
cd sclinter
npm install
npm run build:core
npm run build:cli
```

Durante `npm install` pueden aparecer advertencias (`npm warn`) y un resumen de vulnerabilidades de los paquetes que se usan para compilar. No impiden que sclinter funcione, y no hace falta que ejecutes las órdenes que propone `npm`.

Si no tienes `git`, descarga el proyecto desde GitHub con el botón `Code` → `Download ZIP`, descomprímelo y ejecuta las tres órdenes de `npm` dentro de la carpeta.

## Actualización

Entra en la carpeta de sclinter, descarga los cambios y vuelve a compilar:

```bash
git pull
npm install
npm run build:core
npm run build:cli
```

## Uso

Desde la carpeta de sclinter:

```bash
node packages/cli/out/bin/check.js mi_ejercicio.cpp
```

Para no escribir la ruta completa cada vez, y poder usarlo desde cualquier carpeta, crea un atajo. Añade esta línea al final del fichero `~/.bashrc`, con la ruta donde hayas descargado sclinter, y abre otra terminal:

```bash
alias sclinter='node /ruta/a/sclinter/packages/cli/out/bin/check.js'
```

A partir de ahí basta con escribir:

```bash
sclinter mi_ejercicio.cpp
```

Se pueden analizar varios ficheros en la misma orden, y es más rápido que
analizarlos de uno en uno, porque el analizador se pone en marcha una sola
vez. Sale un informe por fichero, en el mismo orden:

```
sclinter ejercicio1.cpp ejercicio2.cpp ejercicio3.c
sclinter *.cpp
```

`sclinter --version` muestra la versión, y `sclinter --help`, una ayuda breve
con el listado de todas las reglas y su código.

## Desactivar reglas

Si no quieres que se aplique alguna regla, indica su código con
`--desactivar`. Se pueden poner varios separados por comas, o repetir la
opción:

```
sclinter --desactivar SC41 mi_ejercicio.cpp
sclinter --desactivar SC41,SC20 mi_ejercicio.cpp
sclinter --desactivar SC41 --desactivar SC20 mi_ejercicio.cpp
```

El informe indica al principio qué reglas no se han aplicado. Un código que
no existe da un error, para que una errata no desactive nada sin que te des
cuenta.

## Cómo leer el resultado

```
=== sclinter X.Y.Z · informe sobre mi_ejercicio.cpp ===

  [línea 40] (SC31) Se compara argc con 3 en esta...

1 aviso. Cada aviso da pistas sobre un posible error mecánico
frecuente, pero conviene revisarlo porque la herramienta no es infalible.
```

`SC31` es el **código de la regla**. Con él puedes buscar en
[`catalogo-reglas.md`](catalogo-reglas.md) qué significa el aviso y por qué
salta. Los códigos van por familias —`SC5x` son procesos, `SC6x` tuberías…— y
no cambian nunca, así que puedes anotarlos.

- **No es un compilador**: si tu código no compila, eso se arregla aparte
  (`g++ -Wall` primero, siempre).
- **No bloquea nada**: puedes entregar aunque salgan avisos — son pistas,
  no errores garantizados, pero merece la pena mirarlos dos veces.
- **"Ningún aviso" no es sinónimo de "está bien"**: el catálogo conoce un
  conjunto concreto de fallos típicos, no revisa si tu solución cumple el
  enunciado ni si el enfoque tiene sentido.

## Diferencia con `.c` y `.cpp`

Algunas reglas son exclusivas de C++ (por ejemplo, la que desaconseja `read()`
sobre el teclado recomienda `std::getline()`, que no existe en C) — el analizador
mira la extensión real del fichero para decidir si aplican o no. Un `.c`
y un `.cpp` con el mismo código pueden dar avisos distintos, a propósito.
