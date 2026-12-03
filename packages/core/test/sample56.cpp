#include <sys/wait.h>
#include <unistd.h>
#include <cstdlib>
#include <csignal>

// sample56 — zombies-sin-reap (SC51): controles de la recogida en otra
// función propia. Todos los fork() de este fichero deben avisar.
//
// Va en un fichero propio porque la regla mira el fichero entero: una función
// que espera y que el padre pueda ejecutar callaría también a estos controles.

// Solo la ejecuta el hijo: todas sus llamadas están en ramas del hijo.
void cerrar_y_esperar() {
    wait(nullptr);
}

// También la ejecuta solo el hijo, y espera a través de cerrar_y_esperar().
void atender() {
    cerrar_y_esperar();
    exit(0);
}

// No se usa en ningún sitio: no se ejecuta nunca, así que no recoge a nadie.
void esperar_sin_uso() {
    wait(nullptr);
}

// El wait() solo lo hace el hijo. Debe avisar.
void bug_espera_el_hijo() {
    pid_t pid = fork();
    if (pid == 0) {
        atender();
        exit(0);
    }
}

// Lo mismo, llamando directamente a la función que espera. Debe avisar.
void bug_espera_el_hijo_directo() {
    pid_t pid = fork();
    if (pid == 0) {
        cerrar_y_esperar();
        exit(0);
    }
}

// Manejadora de una señal que no es SIGCHLD: no es un mecanismo de recogida.
// Aquí además la ejecuta el hijo, que es quien recibe SIGTERM.
void manejadora_sigterm(int) {
    wait(nullptr);
}

// El único wait() está en la manejadora de SIGTERM. Debe avisar.
void bug_espera_en_manejadora_de_otra_senal() {
    signal(SIGTERM, manejadora_sigterm);
    pid_t pid = fork();
    if (pid == 0) {
        pause();
        exit(0);
    }
    kill(pid, SIGTERM);
}

int main() {
    bug_espera_el_hijo();
    bug_espera_el_hijo_directo();
    bug_espera_en_manejadora_de_otra_senal();
    return 0;
}
