#!/bin/bash
# Barrido de un conjunto de ficheros: ejecuta el CLI sobre todos los .c/.cpp
# de las carpetas indicadas y escribe un fichero con todos los avisos, uno por
# línea y agrupados por fichero, más una cabecera con la versión y el recuento
# por regla. Analiza todos los ficheros en una sola orden del CLI, así que el
# analizador se pone en marcha una sola vez.
#
#   ./scripts/barrido-corpus.sh <salida.txt> <nota> <carpeta>...
#
# La nota (puede ser "") queda en la cabecera del fichero de salida.
#
# Dos barridos se comparan sin la cabecera:
#   diff <(grep -v '^#' viejo.txt) <(grep -v '^#' nuevo.txt)
set -u
cd "$(dirname "$0")/.."
if [ $# -lt 3 ]; then
  echo "Uso: scripts/barrido-corpus.sh <salida.txt> <nota> <carpeta>..." >&2
  exit 1
fi
SALIDA="$1"
NOTA="$2"
shift 2
CORPUS="$*"
# Fuera de un clon de git no hay commit; la versión sale igualmente del CLI.
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "desconocido")
COMMIT_LARGO=$(git rev-parse HEAD 2>/dev/null || echo "desconocido")
VERSION_SCLINTER=$(node packages/cli/out/bin/check.js --version)
TMP=$(mktemp)
ERRORES=$(mktemp)
trap 'rm -f "$TMP" "$ERRORES"' EXIT

# Todos los ficheros en una sola orden: el analizador se pone en marcha una
# vez. La cabecera de cada informe nombra el fichero tal como se pasó, y se
# convierte en la línea "### ruta" del baseline.
mapfile -t FICHEROS < <(find "$@" \( -name '*.c' -o -name '*.cpp' \) | sort)
if [ "${#FICHEROS[@]}" -eq 0 ]; then
  echo "No hay ficheros .c/.cpp en: $CORPUS" >&2; exit 1
fi
node packages/cli/out/bin/check.js "${FICHEROS[@]}" 2>"$ERRORES" \
  | sed -n -e 's/^=== sclinter [^ ]* · informe sobre \(.*\) ===$/### \1/p' -e '/^  \[línea/p' > "$TMP"

# Si la herramienta fallara a mitad, faltarían informes y el baseline estaría
# incompleto sin que se notara: se exige un informe por fichero.
INFORMES=$(grep -c '^### ' "$TMP")
if [ "$INFORMES" -ne "${#FICHEROS[@]}" ]; then
  echo "Error: ${#FICHEROS[@]} ficheros pero $INFORMES informes; el baseline no se escribe." >&2
  exit 1
fi

# Si falla una regla, el informe sale con los avisos de las demás: el baseline
# estaría incompleto aunque no falte ningún informe.
if grep -q '^Error interno de sclinter' "$ERRORES"; then
  grep '^Error interno de sclinter' "$ERRORES" >&2
  echo "Error: hay reglas que no se han podido aplicar; el baseline no se escribe." >&2
  exit 1
fi

TOTAL=$(grep -c '^  \[línea' "$TMP")
{
  echo "# Avisos de sclinter sobre un conjunto de ficheros"
  echo "#"
  echo "# Generado: $(date +%Y-%m-%d)"
  echo "# Commit:   $COMMIT ($COMMIT_LARGO)"
  echo "# Versión:  $VERSION_SCLINTER"
  [ -n "$NOTA" ] && echo "#           $NOTA"
  echo "#"
  echo "# Corpus:   $CORPUS ($(grep -c '^### ' "$TMP") ficheros .c/.cpp)"
  echo "# Total:    $TOTAL avisos"
  echo "# Gramática: web-tree-sitter@0.24.7 + tree-sitter-cpp@0.23.4"
  echo "#"
  echo "# Desglose por regla:"
  sed -n 's/^  \[línea [0-9]*\] (\([^)]*\)).*/\1/p' "$TMP" | sort | uniq -c | sort -rn | sed 's/^/# /'
  cat "$TMP"
} > "$SALIDA"
echo "Escrito $SALIDA — $TOTAL avisos"
