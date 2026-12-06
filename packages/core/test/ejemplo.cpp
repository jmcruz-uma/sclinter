#include <cstring>
#include <cstdint>
#include <poll.h>

void validar_argumentos(int argc, char* argv[]) {
    if (argc != 3) {
        return;
    }
    // Bug real del catálogo: solo se comprobó argc!=3 (índices válidos 0..2),
    // pero aquí se accede a argv[3].
    int puerto = 0;
    puerto = argv[3][0];
    (void)puerto;
}

void esperar_eventos(struct pollfd* fds) {
    // Bug real del catálogo: sizeof como número de descriptores.
    (void)poll(fds, sizeof(fds), 1000);
}

void esperar_con_marca_de_eventos(struct pollfd* fds) {
    // Bug: una marca de eventos como número de descriptores.
    (void)poll(fds, POLLIN, -1);
}

void esperar_con_marcas_combinadas(struct pollfd* fds) {
    // Bug: la combinación de marcas tampoco es un número de descriptores.
    (void)poll(fds, (POLLIN | POLLPRI), -1);
}

void esperar_bien(struct pollfd* fds) {
    // Correcto: dos descriptores, y la marca va en el campo events.
    fds[0].events = POLLIN;
    fds[1].events = POLLIN | POLLPRI;
    (void)poll(fds, 2, -1);
}

void construir_pdu(char* buffer, const uint32_t& valor) {
    // Bug: sizeof del puntero, no del valor real.
    std::memcpy(buffer, &valor, sizeof(buffer));
}

void construir_pdu_bien(char* buffer, const uint32_t& valor) {
    // Correcto: no debería aparecer en el informe.
    std::memcpy(buffer, &valor, sizeof(valor));
}
