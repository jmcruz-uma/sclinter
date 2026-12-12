#include <string>
#include <vector>
#include <cstring>
#include <cstdint>

void bug_operando_invertido(uint8_t dato, size_t offset) {
    std::string almacen;
    std::memcpy(2 + almacen.data(), &dato, sizeof(dato));
}

void bug_offset_variable(uint8_t dato, size_t offset) {
    std::string almacen;
    std::memcpy(almacen.data() + offset, &dato, sizeof(dato));
}

void bien_vector_offset_variable(uint8_t dato, size_t offset) {
    // Control: con std::vector (permitido con .data()), la aritmética
    // de punteros tampoco debe disparar ninguna regla de string.
    std::vector<uint8_t> buffer(16);
    std::memcpy(buffer.data() + offset, &dato, sizeof(dato));
}

// ---------------------------------------------------------------------------
// El destino puede ser también un campo, un elemento de un contenedor de
// strings o `&s[i]`.
// ---------------------------------------------------------------------------

struct Texto { std::string contenido; };

void bug_destino_campo(Texto &t) {
    std::memcpy(t.contenido.data(), "hola", 4);           // AVISA
}

void bug_destino_elemento(std::vector<std::string> &v) {
    std::memcpy(v[1].data(), "hola", 4);                  // AVISA
}

void bug_destino_direccion_de_caracter(std::string &s) {
    std::memcpy(&s[2], "hola", 4);                        // AVISA
}

// CALLA: el elemento es el origen, no el destino.
void bien_elemento_como_origen(std::vector<std::string> &v) {
    char destino[4];
    std::memcpy(destino, v[1].data(), sizeof(destino));
    (void)destino;
}
