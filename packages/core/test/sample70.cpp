#include <array>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <sys/socket.h>
#include <unistd.h>

// sample70 — memcpy-array-overflow con objetos de tamaño conocido, en memcpy
// y en las funciones de lectura y escritura.
//
// Los avisos con std::array y memcpy de la primera parte de la regla están
// en sample4.

ssize_t read_n(int fd, void *datos, size_t n);

struct pdu {
    uint8_t tipo;
    uint8_t id;
    uint32_t info;
};
static_assert(sizeof(pdu) == 8);

// El static_assert usa el nombre del typedef, que es el mismo tipo.
typedef struct {
    uint16_t a;
    uint16_t b;
} par_t;
static_assert(sizeof(par_t) == 4);

// Sin static_assert: su tamaño depende del relleno.
struct sin_comprobar {
    uint8_t x;
    uint32_t y;
};

// ============================================================
// Deben AVISAR
// ============================================================

// Una lectura escribe en la variable más bytes de los que ocupa.
void recibe_en_un_entero(int sd, sockaddr *dir, socklen_t *tam) {
    uint32_t ip = 0;
    (void)recvfrom(sd, &ip, 32, 0, dir, tam);
}

// Lo mismo, con la dirección dentro de una conversión.
void recibe_con_conversion(int sd) {
    uint32_t ip = 0;
    (void)read(sd, (char *)&ip, 32);
}

void lee_dos_bytes_en_uno(int sd) {
    uint8_t longitud = 0;
    (void)read_n(sd, &longitud, 2);
}

// memcpy lee de un uint8_t dos bytes.
void copia_desde_un_byte(uint8_t *destino) {
    uint8_t id = 3;
    std::memcpy(destino, &id, 2);
}

// Una escritura lee de un array más bytes de los que tiene.
void envia_mas_que_el_array(int sd) {
    char buf[10] = {};
    (void)write(sd, buf, 20);
}

// Un campo de una estructura, directamente y a través de un puntero.
void recibe_en_campos(int sd, pdu *q) {
    pdu p{};
    (void)read(sd, &p.info, 8);
    (void)read(sd, &q->tipo, 2);
}

// Lo que hay detrás de *p.
void recibe_a_traves_de_un_puntero(int sd, uint16_t *p) {
    (void)read(sd, &(*p), 4);
}

// Una casilla con índice literal: desde campos[2] solo quedan 2 casillas.
void recibe_desde_una_casilla(int sd) {
    uint16_t campos[4] = {};
    (void)read(sd, &campos[2], 6);
}

// Una fila de un array de dos dimensiones.
void recibe_en_una_fila(int sd) {
    char tabla[3][10] = {};
    (void)read(sd, tabla[1], 20);
}

// Un std::array en una función de E/S.
void recibe_en_un_std_array(int sd) {
    std::array<uint8_t, 6> datos{};
    (void)recv(sd, datos.data(), 10, 0);
}

// Una estructura con su static_assert ocupa exactamente lo que dice: 8.
void recibe_mas_que_la_estructura(int sd) {
    pdu p{};
    (void)read(sd, &p, 48);
}

// Lo mismo con el nombre del typedef y con un array de estructuras.
void envia_mas_que_las_estructuras(int sd) {
    par_t par{};
    pdu varias[2]{};
    (void)write(sd, &par, 6);
    (void)write(sd, varias, 24);
}

// ============================================================
// Deben CALLAR
// ============================================================

// El tamaño justo, escrito con número y con sizeof.
void tamano_justo(int sd) {
    uint32_t ip = 0;
    (void)read(sd, &ip, 4);
    (void)read(sd, &ip, sizeof(ip));
}

// Un parámetro declarado como array es un puntero: no se sabe cuánto mide.
void parametro_array(int sd, char buf[10]) {
    (void)read(sd, buf, 20);
}

// Un puntero pasado tal cual puede apuntar al principio de algo más grande.
void puntero_tal_cual(int sd, uint32_t *p) {
    (void)read(sd, p, 32);
}

// Con un índice que no es un literal, lo que queda depende del índice.
void casilla_con_indice_variable(int sd, int i) {
    uint16_t campos[4] = {};
    (void)read(sd, &campos[i], 6);
}

// Una estructura con su static_assert y el tamaño justo.
void estructura_con_el_tamano_justo(int sd) {
    pdu p{};
    pdu varias[2]{};
    (void)read(sd, &p, 8);
    (void)read(sd, varias, 16);
}

// Una estructura sin static_assert: no se sabe cuánto ocupa. Recibirla entera
// sin ese static_assert lo avisa struct-sin-static-assert.
void estructura_sin_static_assert(int sd) {
    sin_comprobar s{};
    (void)read(sd, &s, 48);
}

// int no tiene anchura fija.
void entero_sin_anchura_fija(int sd) {
    int n = 0;
    (void)read(sd, &n, 8);
}

// Los métodos read, readsome y write de un flujo de C++ también escriben o
// leen la memoria del objeto que reciben.
void bug_flujos(std::ifstream &entrada, std::ofstream &salida) {
    uint32_t ip = 0;
    uint16_t seq = 1;
    entrada.read(reinterpret_cast<char *>(&ip), 32);           // AVISA
    salida.write(reinterpret_cast<const char *>(&seq), 8);     // AVISA
    salida.write(reinterpret_cast<const char *>(&ip), 4);      // CALLA
}

// El reinterpret_cast se atraviesa también con las funciones de C.
void bug_read_con_reinterpret_cast(int sd) {
    uint32_t ip = 0;
    (void)read(sd, reinterpret_cast<char *>(&ip), 32);         // AVISA
}

int main() {
    return 0;
}
