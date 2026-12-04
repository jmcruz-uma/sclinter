#include <csignal>
#include <poll.h>

// sample60 — poll-sin-tratar-eintr (SC55): el fichero no instala ninguna
// manejadora. Las señales se ignoran (SIG_IGN), así que no interrumpen poll()
// y no hay EINTR que tratar. No debe avisar.
//
// Va en un fichero propio porque la regla mira el fichero entero: la
// manejadora de sample59 la haría avisar.

void configurar() {
    signal(SIGPIPE, SIG_IGN);
    struct sigaction sa {};
    sa.sa_handler = SIG_IGN;
    sigaction(SIGCHLD, &sa, nullptr);
}

int esperar(pollfd* fds, int n) {
    int r = poll(fds, n, -1);
    if (r < 0) return -1;
    return r;
}
