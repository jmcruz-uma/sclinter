#include <array>
#include <string>
#include <unistd.h>
#include <vector>
#include <sys/socket.h>
#include <cstddef>
#include <fstream>

ssize_t read_n(int fd, void* data, size_t n);

void bug_read(int fd) {
    std::string buffer;
    buffer.resize(10);
    (void)read(fd, buffer.data(), 10);
}

void bug_recv(int sd) {
    std::string buffer;
    buffer.resize(10);
    (void)recv(sd, buffer.data(), 10, 0);
}

void bug_read_n(int fd) {
    std::string buffer;
    buffer.resize(10);
    (void)read_n(fd, buffer.data(), 10);
}

void bien_send_string_como_origen(int sd) {
    // El string es ORIGEN aquí, no destino — permitido, no requiere
    // resize() previo, solo se lee contenido que ya existe.
    std::string buffer = "hola";
    (void)send(sd, buffer.data(), 4, 0);
}

void bien_write_string_como_origen(int fd) {
    std::string buffer = "hola";
    (void)write(fd, buffer.data(), buffer.size());
}

void bien_vector(int fd) {
    std::vector<char> buffer(10);
    (void)read(fd, buffer.data(), 10);
}

void bug_read_string_data_con_offset(int fd) {
    std::string almacen;
    almacen.resize(10);
    (void)read(fd, almacen.data() + 1, 9);
}

// ---------------------------------------------------------------------------
// El string no tiene por qué ser una variable de la función: también cuenta un
// global, un campo, un elemento de un contenedor de strings o un puntero, y
// también `&s[i]`, que da la misma dirección que `.data()`.
// ---------------------------------------------------------------------------

std::string texto_global(10, ' ');
struct Mensaje { std::string texto; };

void bug_string_global(int fd) {
    (void)read_n(fd, texto_global.data(), 10);            // AVISA
}

void bug_campo_string(int fd, Mensaje &m, Mensaje *pm) {
    (void)read_n(fd, m.texto.data(), 10);                 // AVISA
    (void)read_n(fd, pm->texto.data(), 10);               // AVISA
}

void bug_elemento_de_vector_de_strings(int fd, size_t i) {
    std::vector<std::string> mensaje(4, std::string(10, ' '));
    (void)read_n(fd, mensaje[i].data(), mensaje[i].size()); // AVISA
    (void)read_n(fd, mensaje.at(i).data(), 10);           // AVISA
    (void)read_n(fd, mensaje.back().data(), 10);          // AVISA
}

void bug_elemento_de_array_de_strings(int fd) {
    std::array<std::string, 4> partes;
    (void)read_n(fd, partes[1].data(), 10);               // AVISA
}

void bug_direccion_del_primer_caracter(int fd) {
    std::string texto(10, ' ');
    (void)read_n(fd, &texto[0], 10);                      // AVISA
}

void bug_puntero_a_string(int fd, std::string *ps) {
    (void)read_n(fd, ps->data(), 10);                     // AVISA
}

// CALLA: un string como origen de un envío se puede pasar con .data().
void bien_envio_de_un_elemento(int fd) {
    std::vector<std::string> mensaje(4, std::string(10, ' '));
    (void)write(fd, mensaje[1].data(), mensaje[1].size());
}

// Flujos de C++: el read() y el readsome() de un flujo también escriben en el
// búfer que reciben.
void bug_lectura_con_flujo(std::ifstream &entrada) {
    std::string texto(10, ' ');
    entrada.read(texto.data(), texto.size());                     // AVISA
    entrada.readsome(&texto[0], 4);                               // AVISA
}

// CALLA: con el write() de un flujo el string es el origen.
void bien_escritura_con_flujo(std::ofstream &salida) {
    std::string texto = "hola";
    salida.write(texto.data(), texto.size());
}
