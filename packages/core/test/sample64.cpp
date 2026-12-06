#include <unistd.h>
#include <cstdio>
#include <cstdlib>
#include <sys/wait.h>

// sample64 — SC50 (hijo-sin-terminar): controles de sample62 y sample63. Al
// salir de su rama, el hijo ejecuta código antes de terminar, y el aviso dice
// desde qué línea.
//
// Va en un fichero aparte porque el caso de main depende de lo que viene
// detrás del if hasta el final de main, y un fichero solo puede tener un main.

int limpiar() {
    return 0;
}

// AVISA: detrás del if hay un `return` que llama a una función; esa llamada
// la hace también el hijo. El aviso señala la línea del return.
int servir() {
    pid_t pid = fork();
    if (pid == 0) {
        printf("hijo\n");
    }
    return limpiar();
}

// AVISA: detrás del if hay un exit() cuyo argumento llama a una función; esa
// llamada la hace también el hijo antes de terminar.
void servir_y_salir() {
    pid_t pid = fork();
    if (pid == 0) {
        printf("hijo\n");
    } else {
        waitpid(pid, nullptr, 0);
    }
    exit(limpiar());
}

// Función propia que no vuelve nunca, pero que antes de terminar ejecuta
// otro código.
void terminar(int fd) {
    close(fd);
    exit(0);
}

// AVISA: detrás del if hay una llamada a una función propia que no vuelve.
// Termina el proceso, pero antes ejecuta su close() también en el hijo, así
// que no cuenta como si fuera un exit().
void servir_y_terminar(int fd) {
    pid_t pid = fork();
    if (pid == 0) {
        printf("hijo\n");
    } else {
        waitpid(pid, nullptr, 0);
    }
    terminar(fd);
}

// AVISA: detrás del if, antes del return, hay un close(). También lo ejecuta
// el hijo, así que ya no cae directamente al return de main. El aviso señala
// la línea del close().
int main() {
    int fd[2];
    if (pipe(fd) < 0) return 1;
    pid_t pid = fork();
    if (pid == 0) {
        (void)write(fd[1], "x", 1);
    } else {
        waitpid(pid, nullptr, 0);
    }
    close(fd[0]);
    close(fd[1]);
    return servir();
}
