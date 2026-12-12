#include <array>
#include <cstring>
#include <unistd.h>
#include <cstdint>
#include <fstream>

ssize_t write_n(int fd, const void* data, size_t n);
size_t strlen(const char* s);

// --- BUG: offset con incremento no constante (strlen), .size() usado en el envío ---
void bug_offset_no_constante(int sd, const char* texto) {
    std::array<char, 2048> almacen;
    size_t pos = 0;
    memcpy(almacen.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    (void)write_n(sd, almacen.data(), almacen.size());
}

// --- BUG: mismo patrón con &array[pos] en vez de .data()+pos ---
void bug_offset_no_constante_con_corchetes(int sd, const char* texto, size_t longitud) {
    std::array<char, 2048> almacen;
    size_t pos = 0;
    memcpy(&almacen[pos], texto, longitud);
    pos += longitud;
    (void)write_n(sd, almacen.data(), almacen.size());
}

// --- CORRECTO: protocolo de tamaño fijo, offset con incrementos SOLO constantes ---
void bien_offset_constante(int sd, uint8_t tipo, uint16_t seq, uint16_t ack) {
    std::array<uint8_t, 5> pdu;
    size_t pos = 0;
    memcpy(pdu.data() + pos, &tipo, sizeof(tipo));
    pos += sizeof(tipo);
    memcpy(pdu.data() + pos, &seq, sizeof(seq));
    pos += sizeof(seq);
    memcpy(pdu.data() + pos, &ack, sizeof(ack));
    pos += sizeof(ack);
    (void)write_n(sd, pdu.data(), pdu.size());  // pos == 5 == pdu.size(), correcto a propósito
}

// --- CORRECTO: se usa el offset real en el envío, no .size() ---
void bien_usa_el_offset(int sd, const char* texto) {
    std::array<char, 2048> almacen;
    size_t pos = 0;
    memcpy(almacen.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    (void)write_n(sd, almacen.data(), pos);
}

// --- CORRECTO: sin ningún offset asociado (array de tamaño fijo, sin construir por partes) ---
void bien_sin_offset(int sd) {
    std::array<char, 8> saludo{'h', 'o', 'l', 'a', 0, 0, 0, 0};
    (void)write_n(sd, saludo.data(), saludo.size());
}

// --- Caso de dos arrays con offsets distintos (el ejemplo que discutimos) ---
void bug_dos_arrays(int sd, const char* texto) {
    std::array<char, 2048> cabecera;
    std::array<char, 2048> cuerpo;

    size_t pos_cab = 0;
    memcpy(cabecera.data() + pos_cab, texto, strlen(texto));
    pos_cab += strlen(texto);

    size_t pos_cuerpo = 0;
    memcpy(cuerpo.data() + pos_cuerpo, texto, strlen(texto));
    pos_cuerpo += strlen(texto);

    (void)write_n(sd, cabecera.data(), cabecera.size());
    (void)write_n(sd, cuerpo.data(), cuerpo.size());
}

// --- BUG: el array se indexa además con otra variable, aquí la de un for de
// rango. El offset de verdad sigue siendo pos, y antes la otra variable lo
// tapaba ---
void bug_offset_con_otro_indice_despues(int sd, const char* texto) {
    std::array<uint8_t, 2048> almacen;
    size_t pos = 0;
    memcpy(almacen.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    for (auto &m : almacen) {
        almacen[m] = 0;
    }
    (void)write_n(sd, almacen.data(), almacen.size());
}

// --- BUG (control): la otra variable aparece antes que el offset ---
void bug_offset_con_otro_indice_antes(int sd, const char* texto, size_t n) {
    std::array<char, 2048> almacen;
    for (size_t i = 0; i < n; i++) {
        almacen[i] = ' ';
    }
    size_t pos = n;
    memcpy(almacen.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    (void)write_n(sd, almacen.data(), almacen.size());
}

// --- CORRECTO: dos variables indexan el array, pero se envía el offset ---
void bien_dos_indices_envia_el_offset(int sd, const char* texto) {
    std::array<uint8_t, 2048> almacen;
    size_t pos = 0;
    memcpy(almacen.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    for (auto &m : almacen) {
        almacen[m] = 0;
    }
    (void)write_n(sd, almacen.data(), pos);
}

// --- BUG: lo mismo, pero el array se escribe con el write() de un flujo ---
void bug_offset_no_constante_con_flujo(std::ofstream &salida, const char* texto) {
    std::array<char, 2048> registro;
    size_t pos = 0;
    memcpy(registro.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    salida.write(registro.data(), registro.size());
}

// --- CORRECTO: con el flujo se escribe solo hasta el offset ---
void bien_usa_el_offset_con_flujo(std::ofstream &salida, const char* texto) {
    std::array<char, 2048> registro;
    size_t pos = 0;
    memcpy(registro.data() + pos, texto, strlen(texto));
    pos += strlen(texto);
    salida.write(registro.data(), pos);
}
