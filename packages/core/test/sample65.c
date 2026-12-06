// sample65 — struct-sin-static-assert y struct-con-contenedor-direccion en
// C. No cabe en sample20.cpp ni en sample49.cpp porque el lenguaje lo decide
// la extensión del fichero, y estas formas son las de C: la palabra clave
// _Static_assert y el nombre del tipo escrito con `struct` delante.
#include <assert.h>
#include <stdint.h>
#include <unistd.h>

ssize_t write_n(int fd, const void* data, size_t n);

// NO debe avisar: _Static_assert de C11 con sizeof(struct ...).
struct pdu_c11 {
    uint8_t tipo;
    uint8_t slot;
};
_Static_assert(sizeof(struct pdu_c11) == 2, "la PDU ocupa 2 bytes");

void bien_static_assert_c11(int sd) {
    struct pdu_c11 pdu = {1, 2};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// NO debe avisar: static_assert de <assert.h> con sizeof(struct ...).
struct pdu_assert_h {
    uint8_t tipo;
    uint8_t slot;
};
static_assert(sizeof(struct pdu_assert_h) == 2, "la PDU ocupa 2 bytes");

void bien_static_assert_assert_h(int sd) {
    struct pdu_assert_h pdu = {1, 2};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// DEBE avisar: sin ninguna comprobación del tamaño, en la segunda variable
// de la declaración.
struct pdu_sin_comprobar {
    uint8_t tipo;
    uint32_t info;
};

void bug_sin_static_assert(int sd) {
    struct pdu_sin_comprobar primera = {1, 2}, segunda = {3, 4};
    (void)primera;
    (void)write_n(sd, &segunda, sizeof(segunda));
}

// Avisa struct-con-contenedor-direccion, y no struct-sin-static-assert: la
// estructura tiene un campo puntero y no se puede enviar entera.
struct pdu_con_puntero {
    uint16_t longitud;
    char *texto;
};

void bug_estructura_con_puntero(int sd) {
    struct pdu_con_puntero pdu = {3, "abc"};
    (void)write_n(sd, &pdu, sizeof(pdu));
}
