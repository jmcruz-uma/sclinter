// sample67 — accept-sin-close (SC44) cuando el descriptor se guarda en un
// array, en una estructura o en un conjunto de select(). Ahí no se sigue el
// descriptor, y solo se avisa si ningún close() del fichero puede ser el
// suyo. No cabe en sample66 porque allí hay close() de parámetros, que
// podrían cerrarlo y callarían estos avisos.
//
// En este fichero, el close() de sd solo recibe el valor de socket(), así que
// no puede cerrar ningún descriptor de un cliente, y el otro close() no se
// ejecuta nunca.

#include <sys/socket.h>
#include <sys/select.h>
#include <netinet/in.h>
#include <poll.h>
#include <unistd.h>

// (a) Servidor con poll(): el descriptor se guarda en el array de pollfd y
// nunca se cierra -> SÍ avisa
void mal_poll_sin_cerrar(int sd) {
    pollfd fds[10];
    int n = 1;
    fds[0].fd = sd;
    fds[0].events = POLLIN;
    while (true) {
        (void)poll(fds, n, -1);
        if ((fds[0].revents & POLLIN) && n < 10) {
            fds[n].fd = accept(sd, nullptr, nullptr);
            fds[n].events = POLLIN;
            n++;
        }
    }
}

// (b) Servidor con select(): el descriptor entra en el conjunto y nunca se
// cierra -> SÍ avisa
void mal_select_sin_cerrar(int sd) {
    fd_set todos;
    FD_ZERO(&todos);
    FD_SET(sd, &todos);
    int maximo = sd;
    while (true) {
        fd_set listos = todos;
        (void)select(maximo + 1, &listos, nullptr, nullptr, nullptr);
        if (FD_ISSET(sd, &listos)) {
            int c = accept(sd, nullptr, nullptr);
            FD_SET(c, &todos);
            if (c > maximo) maximo = c;
        }
    }
}

// (c) Un solo cliente, copiado en el array de pollfd, y su único close() está
// detrás de un bucle infinito del que solo se sale con return -> SÍ avisa
int mal_poll_con_cierre_que_no_se_ejecuta(int sd) {
    int c = accept(sd, nullptr, nullptr);
    pollfd fds[2];
    fds[0].fd = 0;
    fds[0].events = POLLIN;
    fds[1].fd = c;
    fds[1].events = POLLIN;
    while (1) {
        if (poll(fds, 2, -1) < 0) return 1;
    }
    close(c);
    return 0;
}

int main() {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    (void)listen(sd, 5);
    mal_poll_sin_cerrar(sd);
    mal_select_sin_cerrar(sd);
    close(sd);
    return 0;
}
