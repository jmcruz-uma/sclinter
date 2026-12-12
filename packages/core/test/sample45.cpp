#include <cstring>
#include <cstdint>
#include <array>
#include <memory>
#include <fstream>
#include <unistd.h>

// sample45 — memcpy-destino-repetido, tanda de correcciones 4 a 8
// (sondeo de falsos positivos de 2026-07-26: 11 de los 16 avisos del conjunto de pruebas
// eran falsos positivos).
//
// Causa raíz: el nombre base del destino se sacaba con una regex anclada al
// principio del texto, y devolvía null para cualquier destino que no
// empezara por el identificador (`&sec`, `*ptr`, `(uint8_t*)&pdu`) o basura
// para `std::addressof(sec)`. Sin nombre base, las TRES excepciones de la
// regla quedaban muertas. Ahora se resuelve sobre el árbol.

ssize_t write_n(int fd, const void *buf, size_t n);

// ============================================================
// Deben CALLAR
// ============================================================

// La misma extracción repetida en dos ramas mutuamente excluyentes. Mismo
// destino y mismo origen: la segunda copia deja la variable igual que la
// primera, no pisa nada. (Patrón de un caso observado; 2 de los 11 FP.)
void ramas_excluyentes_misma_extraccion(std::array<uint8_t, 5> mensaje, int *evento) {
    uint16_t seq;
    if (mensaje[0] == 1) {
        std::memcpy(&seq, mensaje.data() + 1, 2);
        *evento = 1;
    } else if (mensaje[0] == 2) {
        std::memcpy(&seq, mensaje.data() + 1, 2);
        *evento = 2;
    }
}

// Redeclaración con DOS declaradores en la misma sentencia: `uint8_t TIPO,
// id_SLOT;` produce dos campos `declarator` hermanos y antes solo se miraba
// el primero, así que `id_SLOT` era invisible como redeclaración.
// (Patrón de un caso observado.)
void redeclaracion_de_dos_en_una_linea(const uint8_t *almacen, std::array<uint8_t, 6> mensaje) {
    uint8_t TIPO, id_SLOT;
    std::memcpy(&TIPO, almacen, 1);
    std::memcpy(&id_SLOT, almacen + 1, 1);
    {
        uint8_t TIPO, id_SLOT;   // variables DISTINTAS, mismo nombre
        std::memcpy(&TIPO, mensaje.data(), 1);
        std::memcpy(&id_SLOT, mensaje.data() + 1, 1);
        (void)TIPO;
        (void)id_SLOT;
    }
}

// Sombreado con la declaración ANTES de la primera llamada: las dos
// escrituras son a objetos distintos (el array interno y el de fuera del
// bloque), aunque entre ellas no haya ninguna declaración nueva. Lo decide
// la declaración VIGENTE en cada punto, no si hubo una declaración entre
// medias. Ojo: los dos orígenes salen del mismo buffer base, si no la
// excepción de "orígenes de buffers distintos" taparía el caso y esto no
// probaría nada.
void sombreado_declarado_antes_de_la_primera_llamada(const uint8_t *src, int cond) {
    uint8_t pdu[8];                            // array de C: así este fichero
                                               // no arrastra el aviso de
                                               // estilo de &std::array
    if (cond) {
        uint32_t pdu;                          // objeto DISTINTO
        std::memcpy(&pdu, src + 0, 4);
        (void)pdu;
    }
    std::memcpy(&pdu, src + 4, 4);
}

// Variable de paso reutilizada para extraer de DOS buffers distintos: son
// extracciones sin relación, no un olvido de desplazamiento.
// (Patrón de un caso observado L145.)
void misma_variable_dos_buffers(std::array<uint8_t, 6> mensaje, const char *almacen) {
    uint32_t INFO;
    std::memcpy(&INFO, mensaje.data() + 2, 4);
    std::memcpy(&INFO, almacen + 2, 4);
    (void)INFO;
}

// El buffer se envía entre las dos escrituras: rellenar de nuevo es
// legítimo. Con destino `&pdu` esta excepción estaba muerta.
void enviado_entre_medias(int sd, const uint8_t *origen) {
    struct { uint8_t a; uint8_t b; } pdu;
    std::memcpy(&pdu, origen, 2);
    (void)write_n(sd, &pdu, 2);
    std::memcpy(&pdu, origen + 2, 2);
    (void)write_n(sd, &pdu, 2);
}

// Puntero que avanza con `+=` en sentencias propias: el destino es
// literalmente `*ptr`, que antes daba nombre base null.
void puntero_que_avanza(std::array<uint8_t, 8> buffer, uint16_t a, uint16_t b) {
    uint16_t *ptr = reinterpret_cast<uint16_t *>(buffer.data());
    std::memcpy(ptr, &a, 2);
    ptr += 1;
    std::memcpy(ptr, &b, 2);
}

// Ramas excluyentes del mismo if/else (else if, o un if anidado dentro del
// else): los dos memcpy nunca se ejecutan en la misma pasada. Cada rama
// declara su propio offset y lo avanza; antes, ese avance se veía entre las
// dos llamadas y la regla daba por hecho que eran dos campos distintos.
// (Patrón de un caso observado.)
void ramas_excluyentes_offset_propio(const std::array<uint8_t, 6> &mensaje, uint8_t tipo) {
    uint8_t id_slot;
    if (tipo == 1) {
        size_t off = 1;
        std::memcpy(&id_slot, mensaje.data() + off, 1);
        off += 1;
    } else {
        if (tipo == 2) {
            size_t off = 1;
            std::memcpy(&id_slot, mensaje.data() + off, 1);
            off += 1;
        }
    }
    (void)id_slot;
}

// Lo mismo con un offset compartido que la primera rama avanza, en una
// cadena de tres ramas; la tercera extrae además desde otra posición.
// (Patrón de un caso observado.)
void ramas_excluyentes_offset_compartido(const std::array<uint8_t, 6> &mensaje) {
    size_t desplazo = 0;
    uint8_t tipo, id_slot;
    uint32_t info;
    std::memcpy(&tipo, mensaje.data() + desplazo, 1);
    desplazo += 1;
    if (tipo == 1) {
        std::memcpy(&id_slot, mensaje.data() + desplazo, 1);
        desplazo += 1;
    } else if (tipo == 2) {
        std::memcpy(&id_slot, mensaje.data() + desplazo, 1);
        desplazo += 1;
        std::memcpy(&info, mensaje.data() + desplazo, 4);
    } else {
        std::memcpy(&id_slot, mensaje.data() + 5, 1);
    }
    (void)id_slot;
    (void)info;
}

// Variante buffer: cada rama escribe un tipo distinto en la misma posición
// de la PDU, y el siguiente campo va después del if, ya desplazado.
void ramas_excluyentes_construccion(int sd, bool suscribir, uint8_t id) {
    const uint8_t SUB = 1, UNSUB = 2;
    std::array<uint8_t, 2> pdu;
    if (suscribir) {
        std::memcpy(pdu.data(), &SUB, 1);
    } else {
        std::memcpy(pdu.data(), &UNSUB, 1);
    }
    std::memcpy(pdu.data() + 1, &id, 1);
    (void)write_n(sd, pdu.data(), pdu.size());
}

// ============================================================
// Deben AVISAR — controles de que el bug real sigue cazándose
// ============================================================

// Dos campos DISTINTOS del mismo buffer sobre la misma variable: el segundo
// pisa al primero. El alumno quería `&seq` en la primera línea.
// (Bug real de un caso observado; mensaje de la variante escalar.)
void dos_campos_a_la_misma_variable(const uint8_t *almacen) {
    uint16_t ack;
    std::memcpy(&ack, almacen + 1, 2);
    std::memcpy(&ack, almacen + 3, 2);
    (void)ack;
}

// Construcción de PDU sin avanzar el puntero: mismo destino, orígenes
// distintos. (Bug real de un caso observado; mensaje de la variante buffer.)
void pdu_sin_avanzar(std::array<uint8_t, 6> buffer, uint8_t id, uint32_t info) {
    std::memcpy(buffer.data() + 1, &id, 1);
    std::memcpy(buffer.data() + 1, &info, 4);
}

// COLETILLA DEL DISCRIMINADOR: el texto del origen es idéntico en las dos
// líneas, pero el offset del origen AVANZA entre medias, así que son dos
// campos distintos cayendo en la misma variable. Sin esta comprobación, el
// discriminador de "mismo origen" callaría un bug real.
void mismo_texto_de_origen_pero_offset_movido(const uint8_t *buf) {
    uint16_t x;
    int off = 1;
    std::memcpy(&x, buf + off, 2);
    off += 2;
    std::memcpy(&x, buf + off, 2);
    (void)x;
}

// NORMALIZACIÓN: los cuatro destinos son la MISMA dirección escrita de
// cuatro formas. Antes se comparaban como textos distintos y no se avisaba
// nunca — falso negativo. Ahora las tres repeticiones se marcan.
void mismo_destino_escrito_de_cuatro_formas(const uint8_t *origen) {
    uint32_t pdu;
    std::memcpy(&pdu, origen, 4);
    std::memcpy((uint8_t *)&pdu, origen + 4, 4);
    std::memcpy(static_cast<void *>(&pdu), origen + 8, 4);
    std::memcpy(std::addressof(pdu), origen + 12, 4);
    (void)pdu;
}

// RAMAS EXCLUYENTES, control 1: la exclusión solo vale entre ramas hermanas.
// Un memcpy antes del if y otro dentro de una de sus ramas sí se ejecutan
// los dos, y el segundo pisa al primero.
void antes_del_if_y_dentro_de_una_rama(const uint8_t *almacen, bool c) {
    uint16_t ack;
    std::memcpy(&ack, almacen + 1, 2);
    if (c) {
        std::memcpy(&ack, almacen + 3, 2);
    } else {
        ack = 0;
    }
    (void)ack;
}

// RAMAS EXCLUYENTES, control 2: los dos memcpy de dentro del if/else no se
// comparan entre sí, pero el que viene después del if completo se compara
// con el último de dentro y lo pisa. Un solo aviso, en el de después.
void dentro_de_una_rama_y_despues_del_if(std::array<uint8_t, 6> buffer, uint8_t id, uint32_t info, bool c) {
    if (c) {
        std::memcpy(buffer.data() + 1, &id, 1);
    } else {
        std::memcpy(buffer.data() + 1, &info, 4);
    }
    std::memcpy(buffer.data() + 1, &id, 1);
}

int main() {
    return 0;
}

// ============================================================
// Flujos de C++: escribir el búfer con el write() de un flujo entre las dos
// copias también permite volver a rellenarlo.
// ============================================================

// CALLA: el búfer se escribe en el fichero entre las dos copias.
void escrito_con_flujo_entre_medias(std::ofstream &salida, const uint8_t *origen) {
    std::array<char, 2> registro;
    std::memcpy(registro.data(), origen, 2);
    salida.write(registro.data(), registro.size());
    std::memcpy(registro.data(), origen + 2, 2);
    salida.write(registro.data(), registro.size());
}

// AVISA: lo que se escribe entre las dos copias es otro búfer.
void escrito_con_flujo_otro_bufer(std::ofstream &salida, const uint8_t *origen) {
    std::array<char, 2> registro;
    std::array<char, 2> cabecera{};
    std::memcpy(registro.data(), origen, 2);
    salida.write(cabecera.data(), cabecera.size());
    std::memcpy(registro.data(), origen + 2, 2);
    salida.write(registro.data(), registro.size());
}
