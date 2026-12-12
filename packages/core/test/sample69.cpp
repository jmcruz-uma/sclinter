#include <array>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

// sample69 — sizeof-contenedor con resolución de ÁMBITO.
//
// El tipo del nombre que va dentro de sizeof() se busca en la declaración
// vigente en ese punto (checkers/scopeResolution.ts), no en la primera
// declaración de la función con ese nombre.

// ============================================================
// Deben CALLAR
// ============================================================

// Un uint32_t declarado dentro de un bloque sombrea al std::string de la
// función. Dentro del bloque, sizeof(valor) es el tamaño del entero, que es
// justo lo que se copia. Fuera del bloque, valor vuelve a ser el string.
std::size_t sombreado_en_bloque_interno(uint8_t *destino, int cond) {
    std::string valor = "abcd";
    if (cond) {
        uint32_t valor = 7;
        std::memcpy(destino, &valor, sizeof(valor));
    }
    return valor.size();
}

// Dos bloques hermanos con variables del mismo nombre y tipos distintos:
// el string del primero no está en ámbito en el segundo.
std::size_t bloques_hermanos(uint8_t *destino, int cond) {
    std::size_t n = 0;
    if (cond) {
        std::string dato = "abcd";
        n = dato.size();
    } else {
        uint16_t dato = 7;
        std::memcpy(destino, &dato, sizeof(dato));
    }
    return n;
}

// Un std::array: sizeof sí da el tamaño de su contenido.
std::size_t con_std_array() {
    std::array<uint8_t, 8> datos{};
    return sizeof(datos);
}

// ============================================================
// Deben AVISAR
// ============================================================

// El caso de siempre: un parámetro std::string.
std::size_t parametro_string(const std::string &texto) {
    return sizeof(texto);
}

// El contenedor está declarado en la función y se usa dentro de un bloque.
std::size_t usado_dentro_de_un_bloque(const std::vector<uint8_t> &origen, int cond) {
    std::vector<uint8_t> copia = origen;
    if (cond) {
        return sizeof(copia);
    }
    return copia.size();
}

// Dos nombres en la misma declaración: el segundo también es un string.
std::size_t segundo_nombre_de_la_declaracion() {
    std::string uno = "a", dos = "bc";
    return uno.size() + sizeof(dos);
}

int main() {
    return 0;
}

// ============================================================
// La variable de un for de rango
// ============================================================

// La variable del for es un std::string que sombrea a un int. AVISA.
void sizeof_variable_de_for_de_rango(std::vector<std::string> &v, std::size_t *t) {
    int s = 0;
    for (const std::string &s : v) { *t += sizeof(s); }
    (void)s;
}

// En la expresión que se recorre, la variable del for aún no existe: el
// sizeof es del std::string de fuera. AVISA.
void sizeof_en_la_expresion_recorrida(std::size_t *t) {
    std::string r = "hola";
    for (char r : std::to_string(sizeof(r))) { *t += static_cast<unsigned char>(r); }
}
