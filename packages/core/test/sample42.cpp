#include <unistd.h>
#include <sys/wait.h>
#include <cstdlib>
#include <cstdio>

// Controles de hijo-sin-terminar tras el análisis de terminación alwaysExits.
// Las funciones ok_* NO deben avisar (el hijo termina por todos los caminos);
// las mal_* SÍ deben seguir avisando (el hijo puede caer por el final).

// (a) if/else con exit en TODAS las ramas -> no avisa
void ok_if_else_todas_terminan() {
    pid_t pid = fork();
    if (pid == 0) {
        if (getpid() % 2 == 0) {
            exit(0);
        } else {
            exit(1);
        }
    }
    wait(nullptr);
}

// (b) bucle infinito sin break, con exit dentro -> no avisa.
// Las cinco formas equivalentes deben reconocerse igual: while(1),
// while(true), for(;;), do{}while(1), do{}while(true).
void ok_while_1() {
    pid_t pid = fork();
    if (pid == 0) {
        while (1) { if (getpid() > 0) exit(0); }
    }
    wait(nullptr);
}
void ok_while_true() {
    pid_t pid = fork();
    if (pid == 0) {
        while (true) { if (getpid() > 0) exit(0); }
    }
    wait(nullptr);
}
void ok_for_infinito() {
    pid_t pid = fork();
    if (pid == 0) {
        for (;;) { if (getpid() > 0) exit(0); }
    }
    wait(nullptr);
}
void ok_do_while_1() {
    pid_t pid = fork();
    if (pid == 0) {
        do { if (getpid() > 0) exit(0); } while (1);
    }
    wait(nullptr);
}
void ok_do_while_true() {
    pid_t pid = fork();
    if (pid == 0) {
        do { if (getpid() > 0) exit(0); } while (true);
    }
    wait(nullptr);
}

// (c) exit seguido de un comentario (el bug del comentario) -> no avisa
void ok_exit_con_comentario() {
    pid_t pid = fork();
    if (pid == 0) {
        printf("hijo\n");
        exit(0); // cumplir contrato
    }
    wait(nullptr);
}

// (d) CONTROL: if/else con una rama que NO termina -> SÍ avisa
void mal_if_else_una_rama_cae() {
    pid_t pid = fork();
    if (pid == 0) {
        if (getpid() % 2 == 0) {
            exit(0);
        } else {
            printf("me caigo\n");
        }
    }
    wait(nullptr);
}

// (e) CONTROL: bucle finito que cae por el final -> SÍ avisa
void mal_bucle_finito_cae() {
    pid_t pid = fork();
    if (pid == 0) {
        int n = 3;
        while (n-- > 0) {
            printf("iter\n");
        }
    }
    wait(nullptr);
}

// --- La rama del hijo llama a una función propia ---

// Bucle infinito sin break ni return: no vuelve nunca.
void servir_para_siempre() {
    while (1) {
        printf("sirviendo\n");
    }
}

// Termina con exit() por todos los caminos.
void servir_y_salir(int n) {
    if (n < 0) {
        exit(1);
    }
    printf("servido\n");
    exit(0);
}

// No vuelve porque llama a otra función propia que no vuelve.
void servir_a_traves_de_otra() {
    printf("preparando\n");
    servir_y_salir(1);
}

// Vuelve con return: dentro de una función auxiliar, return vuelve a quien llama.
void servir_y_volver() {
    printf("servido\n");
    return;
}

// Bucle infinito con un return dentro: la función puede volver.
void servir_hasta_error() {
    while (1) {
        if (getchar() == EOF) return;
    }
}

// Acaba sin exit(): vuelve a quien la llama.
void servir_sin_salir() {
    printf("servido\n");
}

// (f) La función llamada no vuelve nunca (bucle infinito) -> no avisa
void ok_funcion_bucle_infinito() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_para_siempre();
    }
    wait(nullptr);
}

// (g) La función llamada termina con exit() -> no avisa
void ok_funcion_con_exit() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_y_salir(0);
    }
    wait(nullptr);
}

// (h) La función llamada no vuelve a través de otra función propia -> no avisa
void ok_funcion_transitiva() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_a_traves_de_otra();
    }
    wait(nullptr);
}

// (i) CONTROL: la función llamada vuelve con return -> SÍ avisa
void mal_funcion_con_return() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_y_volver();
    }
    wait(nullptr);
}

// (j) CONTROL: la función llamada tiene un return dentro de su bucle infinito -> SÍ avisa
void mal_funcion_bucle_con_return() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_hasta_error();
    }
    wait(nullptr);
}

// (k) CONTROL: la función llamada acaba sin exit() -> SÍ avisa
void mal_funcion_sin_exit() {
    pid_t pid = fork();
    if (pid == 0) {
        servir_sin_salir();
    }
    wait(nullptr);
}
