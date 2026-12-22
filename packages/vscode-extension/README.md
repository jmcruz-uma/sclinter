# sclinter

Extensión de VS Code que integra un catálogo de reglas sobre errores típicos de la asignatura Software de Comunicaciones (ETSI Telecomunicación, UMA) directamente en el editor.

## Qué hace

Al **guardar** o **abrir** un fichero `.c`/`.cpp`, subraya en amarillo
(como aviso) los incumplimientos que detecta de las reglas del catálogo, como el `sizeof(puntero)`, el uso incorrecto de los extremos de una tubería o el manejo incorrecto de `byteswap`/`htons`/`ntohs`, entre otros muchos.

También se puede forzar una revisión manual con la paleta de comandos
(`Ctrl+Shift+P` → "sclinter: revisar este fichero ahora").

## Aviso

Un linter no es un compilador ni ejecuta el código. Solo busca patrones
conocidos, así que puede dar algún falso positivo (marcar algo correcto) o
pasar por alto un fallo. Tómalo como una ayuda, no como una garantía.

## Instalación

Desde VS Code, selecciona:

- `Extensiones` → menú `...` → `Instalar desde VSIX...`

Desde la Terminal, ejecuta:

```
code --install-extension sclinter-X.Y.Z.vsix
```

(`X.Y.Z` es la versión del fichero que hayas descargado.)

## Desactivar reglas

Si no quieres que se aplique alguna regla, añade su código en los ajustes de
VS Code: `Archivo` → `Preferencias` → `Configuración`, busca «sclinter» y, en
**Reglas desactivadas**, pulsa `Añadir elemento` y elige el código de la lista
(por ejemplo, `SC41`); junto a cada código verás qué vigila esa regla. Si la lista está vacía, se aplican todas las reglas. Los
ficheros abiertos se revisan de nuevo en cuanto cambias el ajuste.
