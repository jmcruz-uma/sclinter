#include <sys/wait.h>
#include <unistd.h>
#include <cstdlib>

// sample58 — zombies-sin-reap (SC51): la función que hace el fork() vuelve a
// quien la llamó, y es esa función la que recoge a los hijos. No debe avisar.
//
// Va en un fichero propio porque la regla mira el fichero entero: padre()
// callaría también a los controles que deben avisar (ver sample56).

pid_t crear_hijo() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
    return pid;
}

void padre(int n) {
    for (int i = 0; i < n; i++) crear_hijo();
    for (int i = 0; i < n; i++) wait(nullptr);
}

int main() {
    padre(3);
    return 0;
}
