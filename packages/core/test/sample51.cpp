#include <cstring>
#include <cstdint>
#include <array>
#include <string>
#include <fstream>
#include <sys/types.h>

// sample51 — envio-de-buffer-sin-rellenar.
//
// La regla persigue la CONSECUENCIA (se manda memoria sin escribir), no la
// intención, que es inadivinable: los dos casos reales del conjunto de pruebas llegan al
// mismo sitio por caminos distintos — uno no rellena nada y el otro rellena
// el buffer equivocado.
//
// NOTA sobre el compilador: de los tres casos con bug de este fichero, g++
// -Wall solo caza el primero (-Wmaybe-uninitialized sobre `suscripcion`).
// No dice nada del que rellena el buffer equivocado ni del struct con solo
// algunos campos inicializados, que es donde esta regla aporta.

ssize_t write_n(int fd, const void *buf, size_t n);
ssize_t read_n(int fd, void *buf, size_t n);
void rellena_pdu(void *destino);

struct Pdu {
    uint8_t tipo;
    uint8_t slot;
    uint32_t info;
};

struct PduConValores {          // TODOS los campos con inicializador
    uint8_t tipo = 0;
    uint8_t slot = 0;
    uint32_t info = 0;
};

struct PduAMedias {             // solo ALGUNOS: sigue siendo un error
    uint8_t tipo = 1;
    uint8_t slot;
    uint32_t info;
};

// Los exige struct-sin-static-assert; se ponen para que este fichero no
// arrastre avisos de otras reglas. Los tamaños los confirma el compilador,
// no se calculan de memoria (hay padding entre slot e info).
static_assert(sizeof(Pdu) == 8);
static_assert(sizeof(PduConValores) == 8);
static_assert(sizeof(PduAMedias) == 8);

// ============================================================
// Deben AVISAR
// ============================================================

// Caso de un caso observado: se declara la PDU y se envía sin tocarla.
void struct_sin_rellenar(int sd) {
    Pdu suscripcion;
    (void)write_n(sd, &suscripcion, sizeof(suscripcion));
}

// Caso de un caso observado: rellena un buffer y envía OTRO. El despiste es de
// nombres, pero la consecuencia es comprobable.
void rellena_uno_y_envia_otro(int sd, uint16_t valor) {
    std::array<char, 10> almacen;
    std::array<char, 10> envio;
    std::memcpy(almacen.data(), &valor, 2);
    std::memcpy(almacen.data() + 2, &valor, 2);
    (void)write_n(sd, envio.data(), 6);
}

// Struct con inicializador en SOLO algunos campos: los otros dos siguen
// llevando basura, así que se avisa igual.
void struct_a_medias(int sd) {
    PduAMedias pdu;
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// ============================================================
// Deben CALLAR
// ============================================================

// Lo normal: rellenar y enviar.
void rellenado_con_memcpy(int sd, uint16_t valor) {
    std::array<char, 6> mensaje;
    std::memcpy(mensaje.data(), &valor, 2);
    (void)write_n(sd, mensaje.data(), 6);
}

// Reenvío de lo recibido.
void rellenado_con_read(int sd, int otro_fd) {
    std::array<char, 6> mensaje;
    (void)read_n(otro_fd, mensaje.data(), 6);
    (void)write_n(sd, mensaje.data(), 6);
}

// Declaración con inicializador: el buffer queda en un estado conocido.
void declarado_con_inicializador(int sd) {
    Pdu pdu{};
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// Construido con paréntesis. OJO, esto no es una sutileza de estilo: con un
// solo argumento (o con argumentos que podrían leerse como declaraciones de
// parámetros) tree-sitter parsea la declaración como `function_declarator` y
// no como `init_declarator`, porque sin tabla de símbolos `T(x);` es ambiguo
// en C++. Estos tres casos daban falso positivo sobre casos reales.
void construido_con_parentesis(int sd, char **argv) {
    std::string dominio(argv[3]);
    (void)write_n(sd, dominio.data(), dominio.size());
}

void construido_con_parentesis_dos_args(int sd, char **argv, int longitud) {
    std::string dominio(argv[3], longitud);
    (void)write_n(sd, dominio.data(), dominio.size());
}

void construido_con_parentesis_y_literal(int sd, char **argv) {
    std::string dominio(argv[3], 3);
    (void)write_n(sd, dominio.data(), dominio.size());
}

// Struct con TODOS los campos inicializados por defecto.
void struct_con_todos_los_valores(int sd) {
    PduConValores pdu;
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// Se pasa a otra función que puede rellenarlo. No hace falta ninguna
// excepción para esto: el identificador aparece y el caso se descarta solo.
void rellenado_por_otra_funcion(int sd) {
    Pdu pdu;
    rellena_pdu(&pdu);
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// Parámetro: lo rellena quien llama, no se mira.
void buffer_recibido_como_parametro(int sd, std::array<char, 6> &mensaje) {
    (void)write_n(sd, mensaje.data(), 6);
}

// AVISA, con otro mensaje: un búfer static no tiene basura, empieza con todos
// sus bytes a 0. Enviarlo sin rellenar sigue siendo el mismo olvido, pero el
// mensaje no puede decir que no tiene ningún valor válido.
void static_sin_rellenar(int sd) {
    static std::array<char, 6> mensaje;
    (void)write_n(sd, mensaje.data(), 6);
}

// AVISA, con el mensaje de static para un struct con solo algunos valores
// por defecto: los campos que no lo tienen valen 0.
void static_a_medias(int sd) {
    static PduAMedias pdu;
    (void)write_n(sd, &pdu, sizeof(pdu));
}

// ============================================================
// Apariciones que solo leen el búfer: no cuentan como relleno
// ============================================================

// AVISA: memcpy con los argumentos al revés al montar la PDU. El búfer solo
// aparece como origen de memcpy, así que nunca recibe valor, y el mensaje
// cita la línea del memcpy.
void memcpy_al_reves(int sd, uint8_t tipo, uint8_t slot) {
    std::array<uint8_t, 6> pdu;
    size_t desplazamiento = 0;
    std::memcpy(&tipo, pdu.data() + desplazamiento, sizeof(tipo));
    desplazamiento += sizeof(tipo);
    std::memcpy(&slot, &pdu[1], sizeof(slot));
    (void)write_n(sd, pdu.data(), pdu.size());
}

// AVISA: pedirle el tamaño tampoco le da valor.
void solo_se_mira_su_tamano(int sd) {
    uint8_t slot;
    size_t n = sizeof(slot);
    (void)write_n(sd, &slot, n);
}

// AVISA solo en la rama else: dos búferes con el mismo nombre, uno en cada
// rama. El de la rama if se rellena; el de la rama else, no.
void mismo_nombre_en_dos_ramas(int sd, bool suscribir, uint8_t tipo) {
    if (suscribir) {
        std::array<uint8_t, 6> mensaje;
        std::memcpy(mensaje.data(), &tipo, 1);
        (void)write_n(sd, mensaje.data(), mensaje.size());
    } else {
        std::array<uint8_t, 6> mensaje;
        (void)write_n(sd, mensaje.data(), mensaje.size());
    }
}

// CONTROL: se lee con memcpy, pero antes se ha rellenado con read_n.
void leido_y_despues_copiado_desde(int sd, int otro_fd) {
    std::array<uint8_t, 6> mensaje;
    uint8_t tipo;
    (void)read_n(otro_fd, mensaje.data(), mensaje.size());
    std::memcpy(&tipo, mensaje.data(), 1);
    (void)write_n(sd, mensaje.data(), mensaje.size());
}

// CONTROL: el .data() va a un puntero que escribe en el búfer.
void rellenado_por_un_puntero(int sd) {
    std::array<uint8_t, 6> mensaje;
    uint8_t *p = mensaje.data();
    for (int i = 0; i < 6; i++) p[i] = 0;
    (void)write_n(sd, mensaje.data(), mensaje.size());
}

int main() {
    return 0;
}

// --- Flujos de C++: el write() de un flujo también escribe el búfer. ---

struct Registro {
    uint16_t id;
    uint16_t valor;
};

// AVISA: se escribe en el fichero un registro que nunca se ha rellenado.
void bug_escribe_registro_sin_rellenar(std::ofstream &salida) {
    Registro r;
    salida.write(reinterpret_cast<const char *>(&r), sizeof(r));
}

// CALLA: el registro se rellena antes con el read() de otro flujo.
void bien_copia_registro(std::ifstream &entrada, std::ofstream &salida) {
    Registro r;
    entrada.read(reinterpret_cast<char *>(&r), sizeof(r));
    salida.write(reinterpret_cast<const char *>(&r), sizeof(r));
}
