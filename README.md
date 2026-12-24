<p align="center">
  <img src="packages/vscode-extension/icon.png" alt="Icono de sclinter" width="160">
</p>

# sclinter

**sclinter** revisa tus programas de Software de Comunicaciones (C y C++) y te avisa de los errores que más se repiten en la asignatura. Conoce 44 reglas sobre sockets, procesos, señales, tuberías, orden de bytes, punteros y contenedores de C++.

Por ejemplo, este fragmento compila sin ningún aviso, incluso con `-Wall`:

```cpp
char *buf = new char[100];
int n = read(fd[0], buf, sizeof(buf));
```

sclinter te explica lo que pasa:

```
[línea 11] (SC33) sizeof(buf) mide el puntero (normalmente 8 bytes), no aquello a lo que apunta,
y buf está declarado como puntero. ¿Querías el tamaño de aquello a lo que apunta?
```

Puedes usarlo de dos formas, que aplican las mismas reglas:

- como **extensión de Visual Studio Code**, que subraya los avisos en el editor mientras trabajas;
- como **orden de la terminal**, si prefieres otro editor.

## Instalar la extensión de Visual Studio Code

Es la forma más cómoda, y no necesitas instalar nada más.

1. Descarga el fichero `.vsix` de la [última versión publicada](https://github.com/jmcruz-uma/sclinter/releases/latest). Lo encontrarás en el apartado *Assets*.
2. En Visual Studio Code, abre el panel **Extensiones** (`Ctrl+Shift+X`).
3. Pulsa el menú `...` de ese panel, elige **Instalar desde VSIX...** y selecciona el fichero descargado.

A partir de ese momento, sclinter revisa cada fichero `.c` o `.cpp` cuando lo abres y cada vez que lo guardas. Los avisos aparecen subrayados en amarillo.

En [la guía de la extensión](docs/extension-vscode.md) explico cómo actualizarla y cómo desactivar alguna regla.

## Usar sclinter desde la terminal

1. Instala [Node.js](https://nodejs.org/es/download) 20 o superior (te recomiendo la versión 24). Puedes comprobar cuál tienes con `node --version`.

2. Descarga sclinter y prepáralo. Solo hay que hacerlo una vez:

   ```bash
   git clone https://github.com/jmcruz-uma/sclinter.git
   cd sclinter
   npm install
   npm run build:core
   npm run build:cli
   ```

3. Revisa tu programa:

   ```bash
   node packages/cli/out/bin/check.js mi_ejercicio.cpp
   ```

En [la guía de la terminal](docs/uso-cli.md) explico cómo crear un atajo para escribir solo `sclinter mi_ejercicio.cpp` y qué opciones hay.

## Entendiendo los avisos

Cada aviso lleva un código, como `SC33`. Con él puedes buscar la explicación en dos sitios:

- El **cuadernillo de reglas** muestra, para cada aviso, un ejemplo que lo provoca, lo que ocurre y cómo se arregla. Puedes [leerlo en el navegador](https://jmcruz-uma.github.io/sclinter/cuadernillo/cuadernillo.html) o [descargar el PDF](cuadernillo/cuadernillo.pdf).
- El [**catálogo de reglas**](docs/catalogo-reglas.md) detalla qué detecta exactamente cada regla y en qué casos no avisa.

## Lo que NO hace sclinter

sclinter no compila ni ejecuta tu programa. Busca en el código patrones que suelen acabar en error, pero puede equivocarse. En alguna ocasión puede que marque algo que esté bien, y en alguna otra dejará pasar un fallo. Es decir, que sclinter no dé avisos no garantiza que tu código haga lo que debe.

Utilízalo como una ayuda, después de compilar con `-Wall`, y piensa bien lo que dice cada aviso antes de cambiar el código.

## Contenido del repositorio

| Carpeta | Contenido |
|---|---|
| [`cuadernillo/`](cuadernillo) | El cuadernillo de reglas, en HTML y en PDF |
| [`docs/`](docs) | Las guías de uso, el catálogo de reglas y la guía de desarrollo |
| [`packages/core/`](packages/core) | El motor, con todas las reglas y sus ficheros de prueba |
| [`packages/cli/`](packages/cli) | El programa para la terminal |
| [`packages/vscode-extension/`](packages/vscode-extension) | La extensión de Visual Studio Code |
| [`scripts/`](scripts) | Utilidades para probar las reglas |

Si quieres modificar una regla, añadir otra o generar tu propia extensión, empieza por [la guía de desarrollo](docs/desarrollo.md).

## Autor y licencia

Jesús Martínez, Universidad de Málaga. sclinter se distribuye con [licencia MIT](LICENSE).
