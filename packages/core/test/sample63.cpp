#include <unistd.h>
#include <cstdio>
#include <sys/wait.h>

// sample63 — SC50 (hijo-sin-terminar): rama del hijo vacía (código sin
// terminar) y main acaba sin return; entre el if y el final solo hay una
// sentencia vacía y un comentario. El hijo llega al final de main y termina:
// NO avisa.
//
// Va en un fichero aparte por la misma razón que sample62: depende de lo que
// viene detrás del if hasta el final de main.

int main() {
    pid_t pid = fork();
    if (pid == 0) {
        // aquí iría el trabajo del hijo
    } else {
        waitpid(pid, nullptr, 0);
    }
    ;
    // fin
}
