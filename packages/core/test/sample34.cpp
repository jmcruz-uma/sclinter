#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <bit>
#include <iostream>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>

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

// ---------------------------------------------------------------------------
// Un valor en orden de red pasado a una función, a un método o a un
// constructor, y como operando de una operación cuyo resultado se guarda.
// ---------------------------------------------------------------------------

uint32_t htonl(uint32_t x);

struct PDU {
    uint16_t longitud;
};

// --- Funciones propias: se mira lo que hacen con el parámetro ---

void dimensiona(uint16_t n) {
    std::vector<char> v;
    v.resize(n);            // uso: el llamante recibe el aviso
}

void reenvia(uint16_t m) {
    dimensiona(m);          // a través de otra función propia
}

// La función no usa el valor sin convertirlo, así que la llamada no avisa.
// Dentro sí hay un aviso: la regla supone que un parámetro llega en orden de
// host, y tras ntohs() lo da por estar en orden de red.
void convierte_antes(uint16_t n) {
    n = ntohs(n);
    std::vector<char> v(n); // AVISA (dentro de la función)
}

struct direccion_ip {
    uint32_t s_addr;
};

void guarda_en_campo(uint32_t ip, direccion_ip &a) {
    a.s_addr = ip;          // un campo que va en orden de red: sin uso
}

void escribe_salidas(uint16_t &s) {
    s = 7;                  // solo escribe en el parámetro: sin uso
}

const char *nivel(int v) {
    v = v / 1000;           // uso (función que devuelve un puntero)
    return v > 2 ? "alto" : "bajo";
}

void funciones_propias(uint16_t valor, uint32_t direccion) {
    uint16_t x = htons(valor);
    dimensiona(x);          // AVISA: la línea del resize
    reenvia(x);             // AVISA: la línea de la llamada a dimensiona
    convierte_antes(x);     // no avisa
    uint32_t ip = htonl(direccion);
    direccion_ip dir;
    guarda_en_campo(ip, dir); // no avisa
    nivel(x);               // AVISA
    escribe_salidas(x);     // no avisa
}

// --- Funciones y métodos de la biblioteca ---

void biblioteca(uint16_t valor) {
    uint16_t n = htons(valor);
    std::vector<char> v;
    v.resize(n);                        // AVISA
    v.reserve(n);                       // AVISA
    std::string s = std::to_string(n);  // AVISA
    printf("%u\n", n);                  // no avisa: se muestra
    std::cout << n << std::endl;        // no avisa: se muestra
    std::vector<uint16_t> envio;
    envio.push_back(n);                 // no avisa: se guarda para enviarlo
    uint16_t m = ntohs(n);              // no avisa: se convierte
    v.resize(m);                        // no avisa: ya en orden de host
}

// --- Constructores ---

void atiende(uint16_t n);

void constructores(uint16_t valor) {
    uint16_t n = htons(valor);
    std::vector<char> a(n);             // AVISA (tree-sitter lo lee como declaración de función)
    std::vector<char> b(n + 2);         // AVISA
    std::string c(n, ' ');              // AVISA
    std::vector<uint16_t> d{n};         // no avisa: un elemento
    PDU p{n};                           // no avisa: rellena un campo
    uint16_t copia(n);                  // no avisa: copia de un entero
    (void)a; (void)p; (void)copia;
    std::thread t(atiende, n);          // no avisa: se pasa a otra función
    t.join();
}

// --- Operadores cuyo resultado se guarda ---

void operadores(uint16_t valor) {
    uint16_t n = htons(valor);
    uint8_t alto = n >> 8;              // AVISA
    uint8_t bajo = (n & 0xFF);          // AVISA
    uint16_t doble = 2 * (n + 1);       // AVISA
    uint16_t k = htons(valor);
    k /= 10;                            // AVISA
    std::cout << (n >> 8) << "\n";      // no avisa: no se guarda
    uint16_t h = ntohs(n);
    uint8_t alto_host = h >> 8;         // no avisa: orden de host
    (void)alto; (void)bajo; (void)doble; (void)alto_host;
}

// --- Operadores dentro de un uso, e incrementos del propio valor ---

void operadores_en_usos(uint16_t valor, char *d, const char *s) {
    uint16_t n = htons(valor);
    std::vector<char> v;
    v.resize(n / 2);                    // AVISA: argumento
    memcpy(d, s, n * 2);                // AVISA: parte del tamaño
    if (n / 2 > 3) return;              // AVISA: comparación
    d[n % 4] = 0;                       // AVISA: índice
    n++;                                // AVISA
    uint16_t m = htons(valor);
    m += 1;                             // AVISA
    for (int i = 0; i < m; i++) {}      // AVISA: comparación (el i++ no)
}

// --- &, | y ^: entre dos valores en orden de red el resultado es coherente ---

void bit_a_bit(uint16_t valor, uint16_t otro) {
    uint16_t a = htons(valor);
    uint16_t b = htons(otro);
    uint16_t control = a ^ b;           // no avisa: los dos en orden de red
    uint16_t c = htons(otro);
    c ^= a;                             // no avisa
    uint16_t bajo = a & 0xFF;           // AVISA: máscara en orden de host
    uint16_t d = htons(otro);
    d |= 0x8000;                        // AVISA
    (void)control; (void)bajo;
}

// --- switch: el valor se compara con cada case ---

void switch_sobre_valor_en_red(uint16_t valor) {
    uint16_t tipo = htons(valor);
    switch (tipo) {                     // AVISA
        case 1: break;
        default: break;
    }
    switch (ntohs(tipo)) {              // no avisa: se convierte antes
        case 1: break;
        default: break;
    }
}

// --- Flujos de C++: escribir en binario es como enviar; el tamaño, no ---

void flujos(std::ofstream &f, std::ifstream &g, uint16_t valor, char *buf) {
    uint16_t red = htons(valor);
    f.write(reinterpret_cast<const char *>(&red), sizeof(red)); // no avisa
    f.put(static_cast<char>(red));      // no avisa: escritura binaria
    f.write(buf, red);                  // AVISA: tamaño de write()
    g.read(buf, red);                   // AVISA: tamaño de read()
}

// --- Un static_cast no cambia el valor, igual que un cast de C ---

void usa_entero(int v);
void conversion_de_cxx(uint16_t valor) {
    uint16_t red = htons(valor);
    usa_entero(static_cast<int>(red));  // AVISA
    usa_entero((int)red);               // AVISA
    int copia = static_cast<int>(red);  // la copia sigue en orden de red
    usa_entero(copia);                  // AVISA
}

// Un valor leído de un flujo viene de fuera del programa, igual que uno leído
// con read() o recv(): su formato lo fija el enunciado. Convertirlo una vez es
// lo que el estudiante declara necesario, y la regla no tiene con qué
// contradecirlo. CALLA.
void bien_lectura_de_flujo(std::ifstream &g, char *buffer) {
    uint16_t num;
    g.read(reinterpret_cast<char *>(&num), sizeof num);
    num = ntohs(num);
    for (uint16_t i = 0; i < num; i++) buffer[i] = 0;
}

// Control del anterior: el mismo valor convertido dos veces, que se anulan
// entre sí. AVISA en la comparación del bucle.
void mal_lectura_de_flujo_dos_conversiones(std::ifstream &g, char *buffer) {
    uint16_t num;
    g.read(reinterpret_cast<char *>(&num), sizeof num);
    num = ntohs(num);
    num = ntohs(num);
    for (uint16_t i = 0; i < num; i++) buffer[i] = 0;
}

// Un cast alrededor del búfer de read() no cambia de dónde viene el dato.
// CALLA.
void bien_lectura_con_cast(int fd) {
    uint16_t lon;
    (void)read(fd, (char *)&lon, sizeof lon);
    lon = ntohs(lon);
    std::vector<char> almacen(lon);
}
