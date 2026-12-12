#include <array>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <unistd.h>
#include <vector>

ssize_t write_n(int fd, const void* data, size_t n);
ssize_t read_n(int fd, void* data, size_t n);

struct PDU {
    uint8_t tipo;
    uint16_t seq;
    uint16_t ack;
};

void bug_sin_static_assert(int sd) {
    PDU pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

struct PDU_verificado {
    uint8_t tipo;
    uint16_t seq;
};
// sizeof(PDU_verificado) es 4, no 3 — 1 byte de relleno antes de seq
// para su alineación de 2 bytes. Comprobado con g++.
static_assert(sizeof(PDU_verificado) == 4);

void bien_con_static_assert(int sd) {
    PDU_verificado pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

struct PDU_verificado_orden_inverso {
    uint8_t tipo;
};
static_assert(1 == sizeof(PDU_verificado_orden_inverso));

void bien_orden_inverso(int sd) {
    PDU_verificado_orden_inverso pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// --- typedef y declaraciones con varias variables ---

// DEBE avisar: estructura anónima con typedef, sin static_assert.
typedef struct {
    uint8_t tipo;
    uint32_t info;
} PduTypedef;

void bug_typedef_anonimo(int sd) {
    PduTypedef pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// NO debe avisar: estructura anónima con typedef y su static_assert.
typedef struct {
    uint8_t tipo;
    uint8_t slot;
} PduTypedefVerificado;
static_assert(sizeof(PduTypedefVerificado) == 2);

void bien_typedef_anonimo(int sd) {
    PduTypedefVerificado pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// NO debe avisar: el static_assert usa el nombre de la estructura y la
// variable se declara con el del typedef. Es el mismo tipo.
typedef struct pdu_c {
    uint8_t tipo;
    uint8_t slot;
} PduC;
static_assert(sizeof(struct pdu_c) == 2);

void bien_assert_con_el_otro_nombre(int sd) {
    PduC pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// NO debe avisar: typedef aparte, sin cuerpo, y static_assert sobre ese
// nombre; la variable se declara con el nombre de la estructura.
struct pdu_d {
    uint8_t tipo;
    uint8_t slot;
};
typedef struct pdu_d PduD;
static_assert(sizeof(PduD) == 2);

void bien_typedef_aparte(int sd) {
    struct pdu_d pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// DEBE avisar en la segunda variable de la declaración.
void bug_segundo_declarador(int sd) {
    PDU primera{}, segunda{};
    (void)primera;
    (void)write_n(sd, &segunda, sizeof(segunda));
}

// NO debe avisar: p es un puntero a PDU, no una estructura.
void puntero_en_la_misma_declaracion(int sd) {
    PDU dato{}, *p = &dato;
    (void)write_n(sd, &p, sizeof(p));
}

// --- arrays de estructuras y variables globales ---

// DEBE avisar: std::array de estructuras sin static_assert, con .data().
void bug_std_array_de_estructuras(int sd) {
    std::array<PDU, 16> lista{};
    (void)write_n(sd, lista.data(), sizeof(lista));
}

// DEBE avisar: array de C de estructuras, pasado sin &.
void bug_array_c_de_estructuras(int sd) {
    PDU lista[16]{};
    (void)write_n(sd, lista, sizeof(lista));
}

// NO debe avisar: std::array de estructuras con static_assert.
void bien_std_array_verificado(int sd) {
    std::array<PduTypedefVerificado, 16> lista{};
    (void)write_n(sd, lista.data(), sizeof(lista));
}

// DEBE avisar: variable global de un tipo sin static_assert.
PDU pdu_global;

void bug_variable_global(int sd) {
    (void)write_n(sd, &pdu_global, sizeof(pdu_global));
}

// NO debe avisar: la función declara un puntero con el mismo nombre que la
// variable global, y &pdu_global es entonces la dirección de ese puntero.
void puntero_local_con_el_nombre_de_la_global(int sd) {
    PDU* pdu_global = nullptr;
    (void)write_n(sd, &pdu_global, sizeof(pdu_global));
}

// --- std::vector, casts y elementos de un array ---

// DEBE avisar: std::vector de estructuras sin static_assert, con .data().
void bug_vector_de_estructuras(int sd) {
    std::vector<PDU> lista(16);
    (void)write_n(sd, lista.data(), lista.size() * sizeof(PDU));
}

// DEBE avisar en las dos llamadas: &variable dentro de un cast.
void bug_dentro_de_un_cast(int sd) {
    PDU pdu{};
    (void)write_n(sd, (char*)&pdu, sizeof(pdu));
    (void)read_n(sd, reinterpret_cast<char*>(&pdu), sizeof(pdu));
}

// DEBE avisar: dirección de un elemento de un array de estructuras.
void bug_elemento_de_array(int sd, int i) {
    PDU lista[16]{};
    (void)write_n(sd, &lista[i], sizeof(PDU));
}

// NO debe avisar: elemento de un array de estructuras verificadas.
void bien_elemento_verificado(int sd, int i) {
    PduTypedefVerificado lista[16]{};
    (void)write_n(sd, &lista[i], sizeof(PduTypedefVerificado));
}

// --- puntero a estructura pasado tal cual ---

// DEBE avisar: parámetro puntero a una estructura sin static_assert.
void bug_envia_por_puntero(int sd, const PDU* p) {
    (void)write_n(sd, p, sizeof(*p));
}

// DEBE avisar: puntero local a una estructura sin static_assert.
void bug_recibe_por_puntero(int sd) {
    PDU dato{};
    PDU* p = &dato;
    (void)read_n(sd, p, sizeof(PDU));
}

// NO debe avisar: puntero a una estructura verificada.
void bien_puntero_verificado(int sd, const PduTypedefVerificado* p) {
    (void)write_n(sd, p, sizeof(*p));
}

// --- estructura con un campo puntero ---

// NO debe avisar esta regla: la estructura tiene un campo puntero y no se
// puede enviar entera, que es lo que avisa struct-con-contenedor-direccion.
// Un static_assert no lo arreglaría.
struct PduConPuntero {
    uint16_t tam;
    char* nombre;
};

void estructura_con_puntero(int sd) {
    PduConPuntero pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// DEBE avisar: el nombre del tipo empieza por "struct". Dentro de la plantilla
// no hay que confundirlo con la palabra struct seguida del nombre "_mensaje".
struct struct_mensaje { uint8_t tipo; uint16_t longitud; };

void array_de_tipo_que_empieza_por_struct(int sd) {
    std::array<struct_mensaje, 3> mensajes{};
    (void)write_n(sd, mensajes.data(), sizeof(mensajes));
}

// --- Los métodos binarios de los flujos de C++ (read, readsome, write)
// también envían o reciben la estructura entera. DEBEN avisar. ---
void bug_estructura_con_flujos(std::ofstream &salida, std::ifstream &entrada) {
    PDU pdu{};
    std::vector<PDU> varias(4);
    salida.write(reinterpret_cast<const char *>(&pdu), sizeof(pdu));                 // AVISA
    entrada.read(reinterpret_cast<char *>(&pdu), sizeof(pdu));                       // AVISA
    salida.write(reinterpret_cast<const char *>(varias.data()), varias.size() * sizeof(PDU)); // AVISA
}

// --- NO deben avisar: estructura con su static_assert, y un método write de
// otra clase con tres argumentos. ---
struct Canal {
    void write(int fd, const void *datos, size_t n) { (void)fd; (void)datos; (void)n; }
};

void bien_estructura_con_flujos(std::ofstream &salida, Canal &c, int fd) {
    PDU_verificado v{};
    PDU pdu{};
    salida.write(reinterpret_cast<const char *>(&v), sizeof(v));
    c.write(fd, &pdu, sizeof(pdu));
}
