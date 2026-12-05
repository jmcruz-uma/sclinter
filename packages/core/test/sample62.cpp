#include <unistd.h>
#include <cstdio>
#include <cstdlib>
#include <sys/wait.h>

// sample62 — SC50 (hijo-sin-terminar): la rama del hijo no termina, pero al
// salir de ella el hijo solo encuentra el `return 0` de main o un exit(), así
// que el proceso termina sin ejecutar nada más. NO avisa.
//
// Va en un fichero aparte porque el caso depende de lo que viene detrás del
// if hasta el final de main, y un fichero solo puede tener un main. Además
// recorre la subida por una cadena else-if anidada dentro de otro if.

// NO AVISA: detrás del if solo queda exit(), con el argumento que sea. El
// hijo termina ahí, esté o no en main.
void trabajar_y_salir(int codigo) {
    pid_t pid = fork();
    if (pid == 0) {
        printf("hijo\n");
    } else {
        waitpid(pid, nullptr, 0);
    }
    exit(codigo);
}

int main(int argc, char *argv[]) {
    if (argc > 1) {
        pid_t pid = fork();
        if (pid < 0) {
            perror("fork");
        } else if (pid == 0) {
            printf("hijo: %s\n", argv[1]);
        } else {
            waitpid(pid, nullptr, 0);
        }
        // al salir de la cadena if/else no queda nada más en este bloque
    }
    return 0;
}
