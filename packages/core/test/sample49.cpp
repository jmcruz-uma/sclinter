#include <cstring>
#include <cstdint>
#include <string>
#include <vector>
#include <sys/types.h>
#include <unistd.h>
#include <array>
#include <fstream>

// sample49 — struct-con-contenedor-direccion con resolución de ÁMBITO.
// Cuarta regla de la familia que adopta checkers/scopeResolution.ts
// (sample46, sample47 y sample48 son las anteriores).

ssize_t read_n(int fd, void *data, size_t n);

struct Pdu {
    uint8_t tipo;
    std::string texto;          // campo con memoria en el heap
};

struct Lista {
    uint16_t cuantos;
    std::vector<uint16_t> valores;
};

// ============================================================
// Deben CALLAR
// ============================================================

// Un escalar declarado dentro de un bloque sombrea al struct de la función.
// El uso de fuera del bloque sí es el struct y sigue avisando.
void sombreado_en_bloque_interno(int fd, int cond) {
    Pdu pdu;
    if (cond) {
        uint32_t pdu;                 // variable DISTINTA, mismo nombre
        (void)read_n(fd, &pdu, 4);          // silencio: es un uint32_t
        (void)pdu;
    }
    (void)read_n(fd, &pdu, 8);              // AVISA: aquí pdu es el struct
}

// Struct SIN campos de contenedor: volcarlo entero es correcto y esta regla
// no es la que se ocupa de él.
struct PduPlana {
    uint8_t tipo;
    uint16_t secuencia;
};
// El static_assert lo exige struct-sin-static-assert; se pone para que este
// fichero no arrastre avisos de otras reglas. El tamaño lo confirma el
// compilador, no se calcula de memoria (hay padding entre los dos campos).
static_assert(sizeof(PduPlana) == 4);

void struct_plana(int fd) {
    PduPlana pdu;
    (void)read_n(fd, &pdu, sizeof(pdu));
}

// Un campo ARRAY sí se puede enviar entero: los bytes están dentro del struct,
// no detrás de un puntero. No debe avisar (se distingue por el declarador:
// array_declarator, no pointer_declarator).
struct PduConArray {
    uint16_t tam;
    char nombre[16];
};
static_assert(sizeof(PduConArray) == 18);

void struct_con_array(int fd) {
    PduConArray pdu;
    (void)read_n(fd, &pdu, sizeof(pdu));
}

// ============================================================
// Deben AVISAR
// ============================================================

void struct_con_string(int fd) {
    Pdu pdu;
    (void)read_n(fd, &pdu, 8);
}

// Campo PUNTERO CRUDO: enviar el struct manda la dirección, que al otro lado
// no significa nada. Es el mismo error que con std::string, escrito de otra
// forma, y así se vio en una entrega real. El mensaje debe hablar de punteros,
// no de contenedores.
struct PduConPuntero {
    uint16_t tam;
    char *nombre;
};
static_assert(sizeof(PduConPuntero) == 16);

void struct_con_puntero(int fd) {
    PduConPuntero pdu;
    (void)read_n(fd, &pdu, sizeof(pdu));
}

void struct_con_vector(int fd) {
    Lista lista;
    (void)read_n(fd, &lista, 8);
}

// Struct recibido como parámetro por referencia (ámbito exterior).
void struct_como_parametro(int fd, Pdu &pdu) {
    (void)read_n(fd, &pdu, 8);
}

// Dos structs declarados en la misma sentencia.
void dos_structs_en_una_declaracion(int fd) {
    Pdu uno, dos;
    (void)read_n(fd, &uno, 8);
    (void)read_n(fd, &dos, 8);
}

// ============================================================
// Formas de pasar la estructura (compartidas con struct-sin-static-assert)
// ============================================================

// AVISA: estructura anónima con typedef.
typedef struct {
    uint16_t longitud;
    std::string texto;
} PduTypedef;

void typedef_anonimo(int fd) {
    PduTypedef pdu;
    (void)read_n(fd, &pdu, 8);
}

// AVISA: declarada con `struct` delante, como en C.
void declarada_con_struct(int fd) {
    struct Pdu pdu;
    (void)read_n(fd, &pdu, 8);
}

// AVISA: .data() de un std::vector y de un std::array de estas estructuras.
void contenedores_de_estructuras(int fd) {
    std::vector<PduTypedef> lista(4);
    (void)read_n(fd, lista.data(), 4 * sizeof(PduTypedef));
    std::array<Pdu, 4> otra{};
    (void)write(fd, otra.data(), sizeof(otra));
}

// AVISA: array de C pasado sin & y dirección de un elemento.
void array_de_c(int fd, int i) {
    Pdu lista[4]{};
    (void)write(fd, lista, sizeof(lista));
    (void)write(fd, &lista[i], sizeof(Pdu));
}

// AVISA: dentro de un cast.
void dentro_de_un_cast(int fd) {
    Pdu pdu{};
    (void)write(fd, (char*)&pdu, sizeof(pdu));
}

// AVISA: puntero a la estructura pasado tal cual.
void puntero_tal_cual(int fd, const PduConPuntero* p) {
    (void)write(fd, p, sizeof(*p));
}

// CALLA: &p es la dirección del puntero, no la de una estructura.
void direccion_del_puntero(int fd, Pdu* p) {
    (void)write(fd, &p, sizeof(Pdu*));
}

// AVISA: variable global.
Pdu pdu_global;

void variable_global(int fd) {
    memcpy(&pdu_global, "abc", 3);
    (void)fd;
}

// ---------------------------------------------------------------------------
// El mismo error sin estructura de por medio: el búfer apunta a varios
// std::string, std::vector o punteros, que guardan direcciones.
// ---------------------------------------------------------------------------

struct Agenda { std::array<std::string, 4> nombres; };
std::vector<std::string> lista_global(3);

void bug_recibe_en_array_de_strings(int fd) {
    std::array<std::string, 1024> almacen;
    (void)read(fd, almacen.data(), almacen.size());       // AVISA (y SC12 calla)
    (void)read_n(fd, &almacen[3], 10);                    // AVISA
}

void bug_envia_vector_de_vectores(int fd) {
    std::vector<std::vector<char>> bloques(2);
    (void)write(fd, bloques.data(), 2);                   // AVISA
}

void bug_envia_array_de_punteros(int fd) {
    std::array<char *, 4> punteros{};
    (void)write(fd, punteros.data(), sizeof(punteros));   // AVISA
}

void bug_array_c_de_strings(int fd) {
    std::string nombres[4];
    (void)read_n(fd, nombres, sizeof(nombres));           // AVISA
}

void bug_campo_y_global(int fd, Agenda &ag) {
    (void)read_n(fd, ag.nombres.data(), 4);               // AVISA
    (void)write(fd, lista_global.data(), 3);              // AVISA
}

void bug_punteros(int fd, std::string *ps, char **pp) {
    (void)read_n(fd, ps, 10);                             // AVISA
    (void)write(fd, pp, 8);                               // AVISA
}

void bug_copia_desde_array_de_strings(char *destino) {
    std::array<std::string, 4> almacen;
    memcpy(destino, almacen.data(), 16);                  // AVISA
}

// Un array de C de punteros puede ser un búfer de caracteres mal declarado:
// lleva un mensaje propio. Si el tamaño de la misma llamada es su sizeof,
// calla, porque ya lo avisa sizeof-puntero.
void bug_array_c_de_punteros(int fd) {
    char *cadena[10];
    (void)read_n(fd, cadena, 10);                         // AVISA
    (void)read_n(fd, cadena, sizeof(cadena));             // CALLA (avisa SC33)
}

// AVISA con el mensaje general de punteros: un array como parámetro es un
// puntero, así que no puede ser un búfer mal declarado.
void bug_parametro_array_de_punteros(int fd, char *textos[]) {
    (void)write(fd, textos, 8);                           // AVISA
}

// CALLA: enteros y los caracteres de un solo string (eso es SC20).
void bien_elementos_sin_direcciones(int fd) {
    std::array<uint32_t, 8> enteros{};
    std::array<std::string, 4> almacen;
    (void)read_n(fd, enteros.data(), sizeof(enteros));
    (void)write(fd, almacen[0].data(), almacen[0].size());
}

int main() {
    return 0;
}

// ============================================================
// Flujos de C++: el read(), el readsome() y el write() de un flujo con la
// estructura entera o con varios std::string.
// ============================================================

void bug_flujos(std::ifstream &entrada, std::ofstream &salida) {
    Pdu pdu{};
    PduConPuntero con_puntero{};
    std::vector<std::string> textos(3);
    salida.write(reinterpret_cast<const char *>(&pdu), sizeof(pdu));                  // AVISA
    entrada.read(reinterpret_cast<char *>(&con_puntero), sizeof(con_puntero));        // AVISA
    entrada.readsome(reinterpret_cast<char *>(textos.data()), 3 * sizeof(std::string)); // AVISA
}

// CALLA: los caracteres de un solo string, y una estructura sin direcciones.
void bien_flujos(std::ofstream &salida) {
    std::string texto = "hola";
    PduPlana plana{};
    salida.write(texto.data(), texto.size());
    salida.write(reinterpret_cast<const char *>(&plana), sizeof(plana));
}
