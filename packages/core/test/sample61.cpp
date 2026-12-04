#include <csignal>
#include <poll.h>

// sample61 — poll-sin-tratar-eintr (SC55): la manejadora se instala solo con
// sigaction(). Debe avisar.
//
// Va en un fichero propio porque la regla mira el fichero entero: en sample59
// ya hay una manejadora instalada con signal().

void manejadora(int) {}

void configurar() {
    struct sigaction sa {};
    sa.sa_handler = manejadora;
    sigaction(SIGALRM, &sa, nullptr);
}

int esperar(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (r < 0) return -1;
    return r;
}
