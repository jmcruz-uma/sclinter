#include <sys/socket.h>
#include <unistd.h>

// sample55 — accept-sin-listen (SC43): el socket del accept() es un parámetro
// y el fichero no tiene ningún listen().
//
// Cuando el socket llega como parámetro, la regla se calla si el fichero tiene
// algún listen(): lo habrá preparado quien llama. Si no hay ninguno en todo el
// fichero, el socket no se preparó nunca y la regla debe seguir avisando.
//
// Este caso no cabe en sample8: aquel fichero tiene listen() en otras
// funciones, y eso basta para que la regla calle con cualquier parámetro.

// El socket viene de quien llama y en este fichero no hay ningún listen().
// Debe avisar.
void bug_parametro_sin_listen_en_fichero(int lfd, struct sockaddr* addr, socklen_t* len) {
    int csd = accept(lfd, addr, len);
    close(csd);
}
