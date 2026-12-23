# sclinter en Visual Studio Code

La extensión revisa tus ficheros `.c` y `.cpp` dentro del editor. Es autocontenida, así que no necesitas instalar Node.js ni ninguna otra cosa.

## Requisitos

Visual Studio Code 1.121 o posterior. Puedes ver tu versión en `Ayuda` → `Acerca de`.

## Instalación

1. Descarga el fichero `sclinter-X.Y.Z.vsix` de la [última versión publicada](https://github.com/jmcruz-uma/sclinter/releases/latest). Está en el apartado *Assets*, y `X.Y.Z` es el número de versión.
2. En Visual Studio Code, abre el panel **Extensiones** (`Ctrl+Shift+X`).
3. Pulsa el menú `...` de ese panel, elige **Instalar desde VSIX...** y selecciona el fichero descargado.

También puedes instalarla desde la terminal, en la carpeta donde esté el fichero:

```bash
code --install-extension sclinter-X.Y.Z.vsix
```

## Actualización

Las versiones nuevas no se instalan solas, porque la extensión no está en la tienda de Visual Studio Code. Para actualizarla, descarga el `.vsix` de la última versión y repite los mismos pasos. La versión nueva sustituye a la anterior y se conservan tus ajustes.

## Uso

sclinter revisa cada fichero cuando lo abres y cada vez que lo guardas. Los avisos aparecen subrayados en amarillo. Si pasas el ratón por encima verás el mensaje, y en el panel **Problemas** (`Ctrl+Shift+M`) está la lista completa.

Para revisar el fichero en cualquier otro momento, abre la paleta de comandos (`Ctrl+Shift+P`) y elige **sclinter: revisar este fichero ahora**.

Cada aviso lleva un código, como `SC33`. Con él puedes buscar la explicación en el [cuadernillo](https://jmcruz-uma.github.io/sclinter/cuadernillo/cuadernillo.html) o en el [catálogo de reglas](catalogo-reglas.md).

## Desactivar reglas

Si no quieres que se aplique alguna regla:

1. Abre `Archivo` → `Preferencias` → `Configuración` y busca «sclinter».
2. En **Reglas desactivadas**, pulsa `Añadir elemento`.
3. Elige el código de la regla en la lista. Junto a cada código verás qué vigila.

Los ficheros abiertos se revisan de nuevo en cuanto cambias el ajuste. Si la lista está vacía, se aplican todas las reglas.
