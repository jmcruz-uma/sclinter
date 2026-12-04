# sclinter — modo consola

Si usas VS Code, instala mejor la extensión (avisa solo al guardar, sin
tocar la terminal). Esto es para quien prefiera un terminal, o un editor
distinto de VS Code.

## Requisitos

Solo `node` (cualquier versión reciente). Nada más — el analizador es
autocontenido.

## Instalación

Necesitas el paquete `core` compilado y el `cli` compilado. Si te han
pasado el monorepo entero:

```
npm install
npm run build:core
npm run build:cli
```

Si en el futuro se publica un paquete ya compilado y listo (sin código
fuente ni necesidad de compilar nada), esta sección se actualizará con
esas instrucciones más simples — por ahora, compilar es el único camino.

## Uso

```
node packages/cli/out/bin/check.js mi_ejercicio.cpp
```

Un atajo cómodo, si no quieres escribir la ruta completa cada vez:

```
alias sclinter='node /ruta/al/repo/packages/cli/out/bin/check.js'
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

  [línea 40] (SC31) Se compara argc contra 3 en esta...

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
