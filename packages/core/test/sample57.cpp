#include <sys/wait.h>
#include <unistd.h>
#include <cstdlib>

// sample57 — zombies-sin-reap (SC51): la función del fork() llama después a
// otra función propia que recoge al hijo. No debe avisar.
//
// Va en un fichero propio porque la regla mira el fichero entero: padre()
// callaría también a los controles que deben avisar (ver sample56).

void padre() {
    if (wait(nullptr) < 0) exit(1);
}

int main() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
    padre();
    return 0;
}
