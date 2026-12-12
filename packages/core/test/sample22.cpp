#include <string>
#include <array>
#include <vector>
#include <cstdint>
#include <cstring>
#include <unistd.h>
#include <sys/types.h>
#include <fstream>

ssize_t write_n(int fd, const void* data, size_t n);
ssize_t read_n(int fd, void* data, size_t n);

// --- ALFA: sizeof(&expr) fuera de cualquier llamada de E/S ---
void bug_alfa_direccion(uint16_t valor) {
    size_t n = sizeof(&valor);
    (void)n;
}

// --- ALFA: sizeof(puntero-variable) fuera de cualquier llamada de E/S ---
void bug_alfa_variable_puntero(char* texto) {
    size_t n = sizeof(texto);
    (void)n;
}

// --- ALFA: el ejemplo real que dio Jesús ---
void bug_alfa_argv2(int argc, char** argv) {
    size_t longitud = sizeof(argv[2]);
    (void)longitud;
}

// --- ALFA: array de punteros LOCAL. sizeof da N*8, no 8, y lo que está mal
// es la declaración. Mensaje propio. ---
void bug_alfa_array_de_punteros(int fd) {
    char *cadena[10];
    size_t n = sizeof(cadena);
    (void)read_n(fd, cadena, n);
}

// --- CONTROL DELICADO: `char *argv[]` tiene la MISMA forma, pero como
// PARÁMETRO decae a char** y ahí sizeof sí vale 8. Debe seguir dando el
// mensaje de puntero, no el de array de punteros. En el conjunto de pruebas esta forma
// aparece 314 veces, así que equivocarse aquí sería caro. ---
void bug_alfa_argv_es_parametro(int argc, char *argv[]) {
    size_t n = sizeof(argv);
    (void)argc;
    (void)n;
}

// --- CORRECTO: sizeof(*p) mide el objeto apuntado, no el puntero. En el
// árbol, `*p` es el mismo tipo de nodo que `&x`. ---
struct Cabecera { uint8_t tipo; uint32_t valor; };
void bien_sizeof_desreferencia(Cabecera *p, const uint8_t *origen) {
    std::memcpy(p, origen, sizeof(*p));
    std::memcpy(p, origen, sizeof *p);
}

// --- CORRECTO: sizeof sobre un valor no-puntero ---
void bien_alfa_no_puntero(uint16_t valor) {
    size_t n = sizeof(valor);
    (void)n;
}

// --- BETA: .size() a pelo, elementos de 2 bytes, como tamaño de write_n ---
void bug_beta_vector_uint16(int sd) {
    std::vector<uint16_t> datos(10);
    (void)write_n(sd, datos.data(), datos.size());
}

// --- BETA: mismo caso con std::array y memcpy ---
void bug_beta_array_uint32(char* destino) {
    std::array<uint32_t, 5> datos{};
    memcpy(destino, datos.data(), datos.size());
}

// --- CORRECTO: elementos de 1 byte, .size() a pelo está bien ---
void bien_beta_elementos_byte(int sd) {
    std::array<uint8_t, 10> datos{};
    (void)write_n(sd, datos.data(), datos.size());
}

// --- CORRECTO: u_int8_t (spelling BSD/GNU) también es de 1 byte ---
void bien_beta_u_int8_t(int sd) {
    std::array<u_int8_t, 10> datos{};
    (void)read_n(sd, datos.data(), datos.size());
}

// --- CORRECTO: hay aritmética de por medio, no se avisa a propósito ---
void bien_beta_con_aritmetica(int sd) {
    std::vector<uint16_t> datos(10);
    (void)write_n(sd, datos.data(), datos.size() * sizeof(uint16_t));
}

// --- BETA: el TAMAÑO del contenedor no es un literal ---
// El tipo de elemento se resuelve sobre el árbol, así que da igual la forma
// que tenga el tamaño. Antes se sacaba con una regex que solo contemplaba un
// literal decimal y estos contenedores de 1 byte se leían como si no lo
// fueran, avisando sobre código correcto.

#define TAM_BUFFER 64

// CORRECTO: elementos de 1 byte, tamaño con sizeof. No debe avisar.
void bien_beta_tamano_sizeof(int sd, char** argv) {
    std::array<char, sizeof(uint32_t) * 2> datos{};
    (void)write_n(sd, datos.data(), datos.size());
    (void)argv;
}

// CORRECTO: elementos de 1 byte, tamaño con una constante con nombre.
// No debe avisar.
void bien_beta_tamano_constante(int sd) {
    std::array<uint8_t, TAM_BUFFER> datos{};
    (void)read_n(sd, datos.data(), datos.size());
}

// CORRECTO: elementos de 1 byte, tamaño con aritmética. No debe avisar.
void bien_beta_tamano_aritmetico(int sd) {
    const int n = 10;
    std::array<char, n + 1> datos{};
    (void)write_n(sd, datos.data(), datos.size());
}

// Control: mismo tamaño no literal, pero elementos de 4 bytes. DEBE avisar —
// si el arreglo se hubiera pasado de permisivo callando ante cualquier tamaño
// que no sepa leer, este caso se perdería.
void bug_beta_tamano_sizeof_no_byte(int sd) {
    std::array<uint32_t, sizeof(uint32_t)> datos{};
    (void)write_n(sd, datos.data(), datos.size());
}

// Control: tamaño con constante con nombre y elementos de 2 bytes. DEBE avisar.
void bug_beta_tamano_constante_no_byte(int sd) {
    std::array<uint16_t, TAM_BUFFER> datos{};
    (void)read_n(sd, datos.data(), datos.size());
}

// --- BETA: el contenedor es una variable global, como el array de estructuras
// de un examen real. DEBE avisar. ---
struct Registro { uint16_t id; uint32_t valor; };
static_assert(sizeof(Registro) == 8);
std::array<Registro, 4> registros_globales{};

void bug_beta_global(int sd) {
    (void)write_n(sd, registros_globales.data(), registros_globales.size());
}

// --- CORRECTO: global de 1 byte. No debe avisar. ---
std::array<char, 16> texto_global{};

void bien_beta_global_de_bytes(int sd) {
    (void)read_n(sd, texto_global.data(), texto_global.size());
}

// --- Control de ámbito: una variable local de 1 byte con el mismo nombre que
// la global de estructuras la tapa, así que aquí no se avisa. ---
void bien_beta_local_tapa_global(int sd) {
    std::array<uint8_t, 8> registros_globales{};
    (void)write_n(sd, registros_globales.data(), registros_globales.size());
}

// --- BETA: el contenedor es un campo de una estructura, con `.` y con `->`,
// o un elemento de un array de contenedores. DEBEN avisar. ---
struct Mensaje {
    uint16_t tipo;
    std::array<uint16_t, 8> valores;
    std::array<char, 8> nombre;
};
static_assert(sizeof(Mensaje) == 26);

void bug_beta_campo(int sd, Mensaje &m, Mensaje *p) {
    (void)write_n(sd, m.valores.data(), m.valores.size());
    (void)read_n(sd, p->valores.data(), p->valores.size());
}

void bug_beta_elemento(int sd) {
    std::array<std::vector<uint32_t>, 2> listas{};
    (void)write_n(sd, listas[0].data(), listas[0].size());
}

// --- CORRECTO: campo de 1 byte. No debe avisar. ---
void bien_beta_campo_de_bytes(int sd, Mensaje &m) {
    (void)write_n(sd, m.nombre.data(), m.nombre.size());
}

// --- size() de un contenedor de std::string: si el búfer de la misma llamada
// es ese contenedor, el error es otro (lo avisa struct-con-contenedor-direccion)
// y contar bytes no lo arregla, así que aquí se calla. Si el búfer es otro, sí
// avisa. ---
void sin_aviso_si_el_bufer_es_el_contenedor(int fd) {
    std::array<std::string, 16> almacen;
    (void)read(fd, almacen.data(), almacen.size());       // CALLA (avisa SC24)
}

void bug_size_de_strings_con_otro_bufer(int fd) {
    std::array<std::string, 16> almacen;
    char buffer[64];
    (void)read(fd, buffer, almacen.size());               // AVISA
}

// --- Los métodos binarios de los flujos de C++ (read, readsome, write) llevan
// el búfer en la posición 0 y el tamaño en la 1. Con .size() a pelo de
// elementos de más de 1 byte, DEBEN avisar. ---
void bug_metodos_de_flujo(std::ofstream &salida, std::ifstream &entrada) {
    std::vector<uint32_t> valores(8);
    std::array<uint16_t, 4> cabecera{};
    salida.write(reinterpret_cast<const char*>(valores.data()), valores.size());     // AVISA
    entrada.read(reinterpret_cast<char*>(cabecera.data()), cabecera.size());         // AVISA
    entrada.readsome(reinterpret_cast<char*>(cabecera.data()), cabecera.size());     // AVISA
}

// --- CORRECTO: elementos de 1 byte, o la cuenta de bytes hecha. No deben
// avisar. ---
void bien_metodos_de_flujo(std::ofstream &salida) {
    std::vector<char> texto(8);
    std::vector<uint32_t> valores(8);
    salida.write(texto.data(), texto.size());
    salida.write(reinterpret_cast<const char*>(valores.data()), valores.size() * sizeof(uint32_t));
}

// --- Contenedor de std::string escrito con un método: como con write(), el
// error es otro (struct-con-contenedor-direccion) y aquí se calla. ---
void sin_aviso_metodo_si_el_bufer_es_el_contenedor(std::ofstream &salida) {
    std::array<std::string, 4> nombres;
    salida.write(reinterpret_cast<const char*>(nombres.data()), nombres.size());   // CALLA
}

// --- CORRECTO: un método que se llama write pero recibe tres argumentos no es
// el de un flujo; no se mira. ---
struct Conexion {
    void write(int fd, const void *datos, size_t n) { (void)fd; (void)datos; (void)n; }
};
void bien_write_de_otra_clase(Conexion &c, int fd) {
    std::vector<uint32_t> valores(8);
    c.write(fd, valores.data(), valores.size());
}
