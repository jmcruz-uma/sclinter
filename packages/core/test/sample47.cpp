#include <cstring>
#include <cstdint>
#include <string>
#include <vector>
#include <array>

// sample47 — memcpy-direccion-contenedor con resolución de ÁMBITO.
// Segunda regla de la familia que adopta checkers/scopeResolution.ts
// (la primera fue io-array-direccion-estilo, sample46).
//
// NOTA: los casos con bug producen a propósito el aviso -Wclass-memaccess
// del compilador ("writing to an object of type std::string with no trivial
// copy-assignment"), que es exactamente lo que la regla detecta. El fichero
// compila. Los casos que deben callar no producen ninguno, lo que confirma
// que el destino ahí no es un contenedor.

// ============================================================
// Deben CALLAR
// ============================================================

// Un array de C declarado dentro de un bloque sombrea al std::string de la
// función. `&buffer` sobre el array es correcto; el aviso de la regla sería
// falso. Y el uso de fuera del bloque sí es el string, y sigue avisando.
void sombreado_en_bloque_interno(const uint8_t *origen, int cond) {
    std::string buffer;
    if (cond) {
        char buffer[10];                    // variable DISTINTA, mismo nombre
        std::memcpy(&buffer, origen, 10);   // silencio: es un array de C
        (void)buffer;
    }
    std::memcpy(&buffer, origen, 4);        // AVISA: aquí buffer es el string
}

// Nombre que en otra función es un contenedor, pero aquí no.
void escalar_con_nombre_de_contenedor(const uint8_t *origen) {
    uint32_t buffer;
    std::memcpy(&buffer, origen, 4);        // silencio: es un uint32_t
    (void)buffer;
}

// std::array queda fuera de esta regla a conciencia: &arr y arr.data() son
// la misma dirección.
void array_no_cuenta(const uint8_t *origen) {
    uint8_t destino[6];
    std::memcpy(&destino, origen, 6);
}

// ============================================================
// Deben AVISAR
// ============================================================

void string_de_la_funcion(const uint8_t *origen) {
    std::string texto;
    std::memcpy(&texto, origen, 4);
}

void vector_de_la_funcion(const uint8_t *origen) {
    std::vector<uint8_t> datos(16);
    std::memcpy(&datos, origen, 4);
}

// Contenedor recibido como parámetro por referencia: los parámetros son el
// ámbito más exterior de la función.
void vector_como_parametro(const uint8_t *origen, std::vector<uint8_t> &datos) {
    std::memcpy(&datos, origen, 4);
}

// Dos contenedores declarados en la misma sentencia.
void dos_strings_en_una_declaracion(const uint8_t *origen) {
    std::string uno, dos;
    std::memcpy(&uno, origen, 4);
    std::memcpy(&dos, origen, 4);
}

// Contenedor declarado dentro de un bloque y usado ahí mismo.
void contenedor_declarado_en_bloque(const uint8_t *origen, int cond) {
    if (cond) {
        std::vector<char> datos(8);
        std::memcpy(&datos, origen, 4);
    }
}

// ============================================================
// El contenedor como ORIGEN
// ============================================================

// AVISA: se copia la representación interna del string, no sus caracteres.
void origen_string(uint8_t *destino, const std::string &texto) {
    std::memcpy(destino, &texto, texto.size());
}

// AVISA: lo mismo con un vector.
void origen_vector(uint8_t *destino, const std::vector<uint8_t> &datos) {
    std::memcpy(destino, &datos, datos.size());
}

// Silencio: en un std::array, &datos y datos.data() son la misma dirección.
void origen_array(uint8_t *destino, const std::array<uint8_t, 4> &datos) {
    std::memcpy(destino, &datos, datos.size());
}

// Silencio: el uint32_t del bloque sombrea al string de la función.
void origen_sombreado(uint8_t *destino, int cond) {
    std::string valor = "abcd";
    if (cond) {
        uint32_t valor = 7;
        std::memcpy(destino, &valor, 4);
    }
}

// Silencio: copiar desde .data() es lo correcto.
void origen_bien(uint8_t *destino, const std::string &texto) {
    std::memcpy(destino, texto.data(), texto.size());
}

// ============================================================
// &contenedor + desplazamiento: la dirección queda detrás del objeto, fuera
// incluso de su representación interna. Mensaje propio.
// ============================================================

// AVISA: std::string como destino y std::vector como origen.
void desplazado_contenedor(uint8_t *destino, const uint8_t *origen) {
    std::string texto(8, ' ');
    std::vector<uint16_t> datos(8);
    std::memcpy(&texto + 1, origen, 1);
    std::memcpy(destino, &datos + 1, 1);
}

int main() {
    return 0;
}
