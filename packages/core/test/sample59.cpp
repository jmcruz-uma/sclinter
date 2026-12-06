#include <cerrno>
#include <csignal>
#include <cstdio>
#include <poll.h>
#include <sys/select.h>

// sample59 — poll-sin-tratar-eintr (SC55), en un fichero que instala una
// manejadora de señal con signal(): poll() y select() pueden volver con -1 y
// errno == EINTR cada vez que se ejecuta. Es correcto comprobar las dos cosas
// (resultado -1 y errno == EINTR) y entonces volver a llamar, o retornar de una
// función propia que no sea main.

volatile std::sig_atomic_t fin = 0;

void manejadora(int) {
    fin = 1;
}

void instalar() {
    signal(SIGALRM, manejadora);
}

// ---------------------------------------------------------------------------
// DEBEN AVISAR
// ---------------------------------------------------------------------------

// El -1 de una interrupción se trata como un error.
int bug_error_sin_eintr(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (r < 0) {
        perror("poll");
        return -1;
    }
    return r;
}

// El resultado de select() ni se mira.
void bug_select_sin_mirar_resultado(int maxfd, fd_set* conjunto) {
    (void)select(maxfd + 1, conjunto, nullptr, nullptr, nullptr);
}

// Se resuelve con una bandera que pone la manejadora, sin tratar EINTR.
int bug_bandera(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (fin) return 0;
    return r;
}

// Se distingue la interrupción de un error, pero no se vuelve a llamar: se
// sigue adelante con un -1.
int bug_distingue_pero_no_repite(int maxfd, fd_set* conjunto) {
    int r = select(maxfd + 1, conjunto, nullptr, nullptr, nullptr);
    if (r < 0 && errno != EINTR) {
        perror("select");
        return -1;
    }
    return r;
}

// Repite HASTA que llega una interrupción: justo al revés.
int bug_bucle_al_reves(pollfd* fds, int n) {
    int r;
    do {
        r = poll(fds, n, -1);
    } while (errno != EINTR);
    return r;
}

// Solo mira errno, sin el resultado: errno conserva su valor aunque poll()
// termine bien.
int bug_solo_errno(pollfd* fds, int n) {
    int r;
    do {
        r = poll(fds, n, -1);
    } while (errno == EINTR);
    return r;
}

// continue con errno == EINTR, pero sin comprobar el resultado.
void bug_continue_solo_errno(pollfd* fds, int n) {
    for (;;) {
        int r = poll(fds, n, -1);
        if (errno == EINTR) continue;
        if (r > 0) return;
    }
}


// Forma negada, pero fuera de un bucle: si hay interrupción, la función sigue
// adelante sin volver a llamar.
void bug_negada_sin_bucle(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (r != -1 || errno != EINTR) {
        (void)r;
    }
    perror("sigue adelante");
}

// Forma negada con un else que aborta: el else se ejecuta justo cuando hay
// interrupción.
void bug_negada_con_else(pollfd* fds, int n) {
    while (!fin) {
        int r = poll(fds, n, -1);
        if (r != -1 || errno != EINTR) {
            (void)r;
        } else {
            perror("poll");
            return;
        }
    }
}

// ---------------------------------------------------------------------------
// NO DEBEN AVISAR
// ---------------------------------------------------------------------------

// do-while con las dos comprobaciones.
int bien_do_while(pollfd* fds, int n) {
    int r;
    do {
        r = poll(fds, n, -1);
    } while (r < 0 && errno == EINTR);
    return r;
}

// Las dos comprobaciones en el otro orden, y cada una con los operandos al revés.
int bien_orden_invertido(pollfd* fds, int n) {
    int r;
    do {
        r = poll(fds, n, -1);
    } while (EINTR == errno && -1 == r);
    return r;
}

// La asignación dentro de la condición de un while.
int bien_asignacion_en_condicion(pollfd* fds, int n) {
    int r;
    while ((r = poll(fds, n, -1)) == -1 && errno == EINTR) {
    }
    return r;
}

// La propia llamada en la condición, con 0 > en vez de < 0.
void bien_llamada_en_condicion(pollfd* fds, int n) {
    while (0 > poll(fds, n, -1) && errno == EINTR) {
    }
}

// Una alternativa con || que garantiza la repetición.
int bien_con_o(pollfd* fds, int n, int intentos) {
    int r;
    do {
        r = poll(fds, n, 1000);
    } while ((r < 0 && errno == EINTR) || (r == 0 && --intentos > 0));
    return r;
}

// Una condición más con && (beneficio de la duda).
int bien_condicion_extra(pollfd* fds, int n) {
    int r;
    do {
        r = poll(fds, n, -1);
    } while (r < 0 && errno == EINTR && !fin);
    return r;
}

// continue con las dos comprobaciones en el mismo if.
void bien_continue_mismo_if(pollfd* fds, int n) {
    for (;;) {
        int r = poll(fds, n, -1);
        if (r == -1 && errno == EINTR) continue;
        if (r < 0) return;
    }
}

// continue con las dos comprobaciones en if anidados.
void bien_continue_anidado(int maxfd, fd_set* conjunto) {
    while (true) {
        int r = select(maxfd + 1, conjunto, nullptr, nullptr, nullptr);
        if (r < 0) {
            if (errno == EINTR) continue;
            perror("select");
            return;
        }
    }
}

// Tras las dos comprobaciones se retorna de una función propia: la
// interrupción se comunica a quien llama.
int bien_retorno_en_funcion(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (r < 0 && errno == EINTR) return -1;
    return r;
}

// Se vuelve a llamar dentro del bucle de error.
int bien_vuelve_a_llamar_en_bucle_de_error(int maxfd, fd_set* conjunto) {
    int r = select(maxfd + 1, conjunto, nullptr, nullptr, nullptr);
    while (r < 0) {
        if (errno == EINTR) {
            r = select(maxfd + 1, conjunto, nullptr, nullptr, nullptr);
        } else {
            perror("select");
            return -1;
        }
    }
    return r;
}

// La señal se convierte en el evento que se devuelve, con las dos
// comprobaciones en if anidados.
int bien_evento_en_if_anidado(pollfd* fds, int n) {
    int r = poll(fds, n, 4000);
    if (r < 0) {
        if (errno == EINTR) {
            return 1;
        }
        perror("poll");
        return -1;
    }
    return r == 0 ? 2 : 3;
}

// Forma negada con ||: si hay interrupción no se procesa y el bucle repite.
void bien_negada_con_o(pollfd* fds, int n) {
    while (!fin) {
        int r = poll(fds, n, -1);
        if (r != -1 || errno != EINTR) {
            (void)r;
        }
    }
}

// Forma negada con ! delante de las dos comprobaciones, en otro orden.
void bien_negada_con_no(pollfd* fds, int n) {
    for (;;) {
        int r = poll(fds, n, -1);
        if (!(errno == EINTR && r < 0)) {
            if (r > 0) return;
        }
    }
}

// La llamada está dentro de un comentario.
void bien_llamada_comentada(pollfd* fds, int n) {
    /* int r = poll(fds, n, -1); */
    (void)fds;
    (void)n;
}

// ---------------------------------------------------------------------------
// DEBE AVISAR: retornar de main es terminar el programa.
// ---------------------------------------------------------------------------

int main() {
    instalar();
    pollfd fds[1] = {};
    int r = poll(fds, 1, -1);
    if (r < 0 && errno == EINTR) return 1;
    return 0;
}
