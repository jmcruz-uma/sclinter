#include <unistd.h>
#include <cstdlib>
#include <csignal>
#include <sys/wait.h>

// --- zombis ---

void bug_sin_reap() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
}

void bien_con_waitpid() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    } else {
        waitpid(pid, nullptr, 0);
    }
}

void bien_con_sigchld_ignore() {
    signal(SIGCHLD, SIG_IGN);
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
}

// --- hijo que no termina ---

void bien_hijo_termina_con_exit() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
    waitpid(pid, nullptr, 0);
}

void bien_hijo_termina_con_return() {
    pid_t pid = fork();
    if (pid == 0) {
        return;
    }
    waitpid(pid, nullptr, 0);
}

void aviso_suave_sin_bucle() {
    // No termina explícitamente y no hay bucle con fork() alrededor. Detrás
    // del if hay código (waitpid) que el hijo ejecutaría también: el aviso
    // dice desde qué línea.
    pid_t pid = fork();
    if (pid == 0) {
        int x = 1;
        (void)x;
    }
    waitpid(pid, nullptr, 0);
}

void gravisimo_hijo_puede_volver_a_forkar() {
    while (true) {
        pid_t pid = fork();
        if (pid == 0) {
            int x = 1;
            (void)x;
            // Sin exit()/return: el hijo vuelve a la cabecera del while
            // y puede volver a hacer fork().
        }
        waitpid(pid, nullptr, 0);
    }
}

// --- el hijo no puede volver a la cabecera del bucle que hace fork() ---

void hijo_sale_del_bucle_con_break() {
    // La rama del hijo acaba en un break del propio bucle: el hijo no vuelve
    // a hacer fork(), pero sí ejecuta lo que viene detrás del bucle. El aviso
    // es el normal y dice desde qué línea.
    while (true) {
        pid_t pid = fork();
        if (pid == 0) {
            int x = 1;
            (void)x;
            break;
        }
        waitpid(pid, nullptr, 0);
    }
    int fin = 0;
    (void)fin;
}

void cuerpo_del_bucle_acaba_en_return() {
    // Detrás del if, el cuerpo del bucle acaba en return: nadie vuelve a la
    // cabecera. El hijo ejecuta el waitpid antes del return, y el aviso es
    // el normal.
    while (true) {
        pid_t pid = fork();
        if (pid == 0) {
            int x = 1;
            (void)x;
        }
        waitpid(pid, nullptr, 0);
        return;
    }
}

void grave_break_de_un_bucle_interior(bool seguir) {
    // El break sale del for interior, no del while que hace fork(): el hijo
    // sigue pudiendo volver a hacer fork(). Mensaje grave.
    while (true) {
        pid_t pid = fork();
        if (pid == 0) {
            for (;;) {
                if (!seguir) break;
            }
        }
        waitpid(pid, nullptr, 0);
    }
}

void grave_break_solo_si_hay_error(int r) {
    // El break solo se ejecuta si hay un error; por el camino normal el hijo
    // vuelve a la cabecera del while. Mensaje grave.
    while (true) {
        pid_t pid = fork();
        if (pid == 0) {
            if (r < 0) {
                break;
            }
            int x = 1;
            (void)x;
        }
        waitpid(pid, nullptr, 0);
    }
}
