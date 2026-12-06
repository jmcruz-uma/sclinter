#include <array>
#include <cstdint>
#include <cstring>
#include <bit>
#include <unistd.h>

uint16_t htons(uint16_t x);
uint16_t ntohs(uint16_t x);
ssize_t read_n(int fd, void* data, size_t n);
ssize_t write_n(int fd, const void* data, size_t n);

// sample34 — rediseño de byteswap-uso-local-incorrecto por ORDEN DE BYTES
// (origen red/host + paridad de conversiones), no por "fue destino directo
// de read". El aviso salta solo si en el punto de uso el valor está en
// orden de RED y llegó ahí por al menos una conversión.

// CALLA: recepción vía variable intermedia. El valor viene de la red y se
// convierte a host antes de usarlo (idioma de la solución de referencia).
void bien_recepcion_variable_intermedia(int fd, char* buffer) {
    uint16_t num_be;
    (void)read_n(fd, &num_be, 2);
    uint16_t num = std::byteswap(num_be);   // red -> host
    for (uint16_t i = 0; i < num; i++) buffer[i] = 0;
}

// CALLA: recepción vía extracción con memcpy desde un buffer leído de red.
void bien_recepcion_memcpy(int fd, char* buffer) {
    uint8_t almacen[64];
    (void)read_n(fd, almacen, sizeof(almacen));
    uint16_t longitud;
    memcpy(&longitud, almacen, 2);
    longitud = std::byteswap(longitud);      // red -> host
    memcpy(buffer, almacen + 2, longitud);
}

// CALLA: la misma extracción, pero escrita con `mempcpy` (extensión GNU de
// `memcpy`: misma firma, solo cambia el valor de retorno). Caso real del
// conjunto de pruebas — antes se avisaba aquí porque el nombre no se reconocía como
// extracción y `longitud` parecía de origen local.
void bien_recepcion_mempcpy(int fd, char* buffer) {
    uint8_t almacen[64];
    (void)read_n(fd, almacen, sizeof(almacen));
    uint16_t longitud;
    mempcpy(&longitud, almacen, 2);
    longitud = std::byteswap(longitud);      // red -> host
    memcpy(buffer, almacen + 2, longitud);
}

// AVISA: control hermano del anterior — `mempcpy` con los argumentos al revés
// (destino el buffer, origen la variable). Así `longitud` NO se rellena de la
// red: sigue siendo de origen local y el byteswap la deja en orden de red.
// Confirma que reconocer `mempcpy` no ha vuelto la regla más permisiva.
void bug_mempcpy_argumentos_invertidos(int fd, char* buffer) {
    uint8_t almacen[64];
    (void)read_n(fd, almacen, sizeof(almacen));
    uint16_t longitud = 0;
    mempcpy(almacen, &longitud, 2);
    longitud = std::byteswap(longitud);      // host -> red
    memcpy(buffer, almacen + 2, longitud);
}

// AVISA: `mempcpy` también se vigila como tamaño, igual que `memcpy` — si no,
// el mismo bug pasaría desapercibido solo por haber escrito el otro nombre.
void bug_mempcpy_como_tamano(const char* texto, char* buffer) {
    uint16_t longitud = strlen(texto);
    longitud = std::byteswap(longitud);      // host -> red
    mempcpy(buffer, texto, longitud);
}

// CALLA: campo de struct leído de red y convertido (misma función).
struct Mensaje { uint16_t num; uint16_t lon; };
void bien_recepcion_campo_struct(int fd, char* buffer) {
    Mensaje m;
    (void)read_n(fd, &m.num, 2);
    uint16_t n = ntohs(m.num);               // campo de red -> host
    for (uint16_t i = 0; i < n; i++) buffer[i] = 0;
}

// CALLA: valor de red usado SIN convertir (0 conversiones) — no es asunto
// de esta regla (p. ej. un campo de 1 byte donde el orden es irrelevante).
void bien_red_sin_convertir(int fd, char* buffer) {
    uint16_t longitud;
    (void)read_n(fd, &longitud, 2);
    memcpy(buffer, buffer + 2, longitud);
}

// AVISA: origen local, convertido a orden de red, usado como tamaño (envío).
void bug_envio_local(const char* texto, char* buffer) {
    uint16_t longitud = strlen(texto);
    longitud = std::byteswap(longitud);      // host -> red
    memcpy(buffer, texto, longitud);
}

// AVISA: valor recibido de red, reconvertido a orden de red para reenviarlo
// y luego usado en un bucle local (estilo un caso observado): dos conversiones,
// queda en orden de red en el uso.
void bug_reenvio_usado_en_bucle(int fd, char* buffer) {
    uint16_t num_be;
    (void)read_n(fd, &num_be, 2);
    uint16_t num = std::byteswap(num_be);    // red -> host
    uint16_t num_envio = num;
    num_envio = std::byteswap(num_envio);    // host -> red (para enviar)
    (void)write_n(fd, &num_envio, 2);
    for (uint16_t i = 0; i < num_envio; i++) buffer[i] = 0;  // bug: usa el de red
}

// ---------------------------------------------------------------------------
// Extracción a través de un puntero que recorre el búfer leído, y extracción a
// un campo de estructura. La regla tiene que saber a qué apunta el puntero EN
// EL PUNTO del memcpy, porque el mismo puntero puede reutilizarse después.
// ---------------------------------------------------------------------------

// CALLA: el puntero apunta al búfer leído; la conversión es la correcta.
void bien_extraccion_por_puntero(int fd, char* destino) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data();
    uint16_t longitud;
    memcpy(&longitud, p, sizeof(longitud));
    p += sizeof(longitud);
    longitud = std::byteswap(longitud);      // red -> host
    memcpy(destino, p, longitud);
}

// CALLA: el puntero se reutiliza sobre un segundo búfer, también leído.
void bien_puntero_reutilizado_entre_dos_lecturas(int fd, char* destino) {
    std::array<char, 64> buffer;
    std::array<char, 64> buffer2;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data();
    uint16_t longitud;
    memcpy(&longitud, p, sizeof(longitud));
    longitud = std::byteswap(longitud);
    memcpy(destino, buffer.data() + 2, longitud);
    (void)read_n(fd, buffer2.data(), buffer2.size());
    p = buffer2.data();
    uint16_t longitud2;
    memcpy(&longitud2, p, sizeof(longitud2));
    longitud2 = std::byteswap(longitud2);
    memcpy(destino + 100, buffer2.data() + 2, longitud2);
}

// AVISA: el puntero apuntaba al búfer leído, pero en el memcpy ya apunta al
// búfer de envío, que el programa rellena con un valor local. `m` es de origen
// local y la conversión la deja en orden de red. Si la regla recordara que el
// puntero apuntó alguna vez a un búfer leído, este error se perdería.
void bug_puntero_reutilizado_hacia_el_envio(int fd, const char* texto, char* destino) {
    std::array<char, 64> buffer;
    std::array<char, 64> envio;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data();
    uint16_t longitud;
    memcpy(&longitud, p, sizeof(longitud));
    longitud = std::byteswap(longitud);
    memcpy(destino, buffer.data() + 2, longitud);
    uint16_t n = strlen(texto);
    memcpy(envio.data(), &n, sizeof(n));
    p = envio.data();
    uint16_t m;
    memcpy(&m, p, sizeof(m));
    m = std::byteswap(m);                    // host -> red
    memcpy(destino + 100, texto, m);
}

// AVISA: extraído a través del puntero y convertido dos veces: queda en orden
// de red. Antes de seguir el puntero, el doble byteswap pasaba desapercibido.
void bug_doble_conversion_por_puntero(int fd, char* destino) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data();
    uint16_t longitud;
    memcpy(&longitud, p, sizeof(longitud));
    longitud = std::byteswap(longitud);      // red -> host
    longitud = std::byteswap(longitud);      // host -> red
    memcpy(destino, buffer.data() + 2, longitud);
}

// CALLA: dos punteros con el mismo nombre en bloques distintos. El de recepción
// apunta al búfer leído; el de envío, declarado después, es otra variable.
void bien_mismo_nombre_en_dos_bloques(int fd, char* destino) {
    std::array<char, 64> rx;
    (void)read_n(fd, rx.data(), rx.size());
    {
        char* b = rx.data();
        uint16_t longitud;
        memcpy(&longitud, b, sizeof(longitud));
        longitud = std::byteswap(longitud);
        memcpy(destino, rx.data() + 2, longitud);
    }
    {
        std::array<char, 64> tx;
        char* b = tx.data();
        uint16_t total = 4;
        memcpy(b, &total, sizeof(total));
        (void)write_n(fd, tx.data(), 2);
    }
}

// CALLA: copia a un campo de estructura desde el búfer leído.
struct Cabecera { uint8_t tipo; uint16_t num; };
void bien_extraccion_a_campo(int fd, char* destino) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    Cabecera c;
    memcpy(&c.num, buffer.data() + 1, sizeof(c.num));
    uint16_t num = ntohs(c.num);             // red -> host
    for (uint16_t i = 0; i < num; i++) destino[i] = 0;
}

// CALLA: copia a un campo de estructura a través del puntero.
void bien_extraccion_a_campo_por_puntero(int fd, char* destino) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data() + 1;
    Cabecera c;
    memcpy(&c.num, p, sizeof(c.num));
    uint16_t num = ntohs(c.num);
    for (uint16_t i = 0; i < num; i++) destino[i] = 0;
}

// AVISA: control del anterior. El campo se rellena con un valor local, así que
// la conversión lo deja en orden de red.
void bug_campo_rellenado_en_local(const char* texto, char* destino) {
    Cabecera c;
    uint16_t n = strlen(texto);
    memcpy(&c.num, &n, sizeof(c.num));
    uint16_t num = ntohs(c.num);             // host -> red
    memcpy(destino, texto, num);
}

// CALLA: el puntero se declara fuera del bucle apuntando a un búfer local y se
// reasigna al final del cuerpo al búfer leído. En la primera vuelta el dato es
// local y en las siguientes es de red: el origen se mezcla y la regla calla.
void bien_reasignado_al_final_del_bucle(int fd, char* destino, const char* texto) {
    std::array<char, 64> cabecera;
    std::array<char, 64> buffer;
    uint16_t n = strlen(texto);
    memcpy(cabecera.data(), &n, sizeof(n));
    char* p = cabecera.data();
    for (int vuelta = 0; vuelta < 3; vuelta++) {
        uint16_t x;
        memcpy(&x, p, sizeof(x));
        x = std::byteswap(x);
        memcpy(destino, texto, x);
        (void)read_n(fd, buffer.data(), buffer.size());
        p = buffer.data();
    }
}

// AVISA: el puntero se declara DENTRO del bucle, sobre un búfer local. Cada
// vuelta es una variable nueva, así que la reasignación del final no llega al
// memcpy de la vuelta siguiente: el dato es local y la conversión lo deja en
// orden de red.
void bug_puntero_declarado_dentro_del_bucle(int fd, char* destino, const char* texto) {
    std::array<char, 64> envio;
    std::array<char, 64> buffer;
    for (int vuelta = 0; vuelta < 3; vuelta++) {
        uint16_t n = strlen(texto);
        memcpy(envio.data(), &n, sizeof(n));
        char* p = envio.data();
        uint16_t m;
        memcpy(&m, p, sizeof(m));
        m = std::byteswap(m);                // host -> red
        memcpy(destino, texto, m);
        (void)read_n(fd, buffer.data(), buffer.size());
        p = buffer.data();
    }
}

// AVISA: el puntero se declara fuera del bucle, pero dentro del cuerpo se le
// asigna siempre el búfer local ANTES del memcpy. Esa asignación pisa la del
// final de la vuelta anterior, así que el dato es local.
void bug_reasignacion_incondicional_antes_del_memcpy(int fd, char* destino, const char* texto) {
    std::array<char, 64> envio;
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    char* p = buffer.data();
    for (int vuelta = 0; vuelta < 3; vuelta++) {
        uint16_t n = strlen(texto);
        memcpy(envio.data(), &n, sizeof(n));
        p = envio.data();
        uint16_t m;
        memcpy(&m, p, sizeof(m));
        m = std::byteswap(m);                // host -> red
        memcpy(destino, texto, m);
        p = buffer.data();
    }
}
