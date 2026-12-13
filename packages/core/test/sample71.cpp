// sample71 — numeración de líneas con finales de línea mezclados.
//
// Este fichero mezcla a propósito los tres finales de línea: \n (Linux),
// \r\n (Windows) y \r suelto (Mac antiguo), y también \r\r\n. Los editores
// cuentan cada uno como un salto de línea, así que el informe debe hacer lo
// mismo para que el número del aviso coincida con el que ve el estudiante.
// Va en un sample propio porque un \r suelto desplaza todas las líneas que
// vienen detrás, y está marcado como -text en .gitattributes para que git no
// normalice sus finales de línea. No lo guardes desde un editor.
//
// Esperado: un aviso de SC31 en la línea 22 (la del argv[2]), contando como
// lo hacen VS Code y Notepad++.
#include <cstdio>

// final de Windows
// final de Mac antiguo// \r\r\n: dos saltos en el editor
int main(int argc, char **argv) {
    std::puts("hola");    // final de Linux
    std::puts(argv[2]);
    return 0;
}
