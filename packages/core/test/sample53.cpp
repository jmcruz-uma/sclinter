#include <array>
#include <string>
#include <vector>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <unistd.h>

// sample53 — memcpy-invertido-al-extraer.
//
// `memcpy(almacen.data(), &tam, 2)` en vez de `memcpy(&tam, almacen.data(), 2)`
// al sacar un campo de un buffer recibido: la variable no recibe nada y encima
// se machacan los datos que llegaron del otro extremo.
//
// La forma de la llamada NO distingue el bug: construir un mensaje para
// enviarlo tiene exactamente esa forma y es correcto. Lo que lo distingue es
// el papel del buffer (lo acabamos de leer de la red y no lo vamos a enviar) y
// la evidencia de que la variable no está haciendo de origen de datos: o es un
// parámetro por referencia sin rellenar, o se lee justo después como si el
// memcpy la hubiera llenado (también con otro nombre: una referencia o un
// puntero), o nunca ha tenido ningún valor.

ssize_t read_n(int fd, void *buf, size_t n);
ssize_t write_n(int fd, const void *buf, size_t n);

// ---------------------------------------------------------------------------
// AVISA: la variable se lee justo después del memcpy
// ---------------------------------------------------------------------------

size_t bug_extraccion_invertida(int fd) {
    std::array<uint8_t, 6> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    uint16_t tam = 0;
    memcpy(almacen.data(), &tam, 2);   // invertido: tam sigue valiendo 0
    return tam;                        // ...y aquí se usa como si tuviera el campo
}

// ---------------------------------------------------------------------------
// AVISA: parámetro por referencia que la función tenía que rellenar
// ---------------------------------------------------------------------------

// El uso de seq está en el LLAMANTE, así que la evidencia no puede ser una
// lectura posterior: es que seq es un parámetro por referencia y esta función
// termina sin haberle escrito nada.
int bug_parametro_sin_rellenar(int fd, uint16_t &seq) {
    std::array<uint8_t, 5> mensaje;
    (void)read_n(fd, mensaje.data(), mensaje.size());
    memcpy(mensaje.data() + 1, &seq, 2);
    return mensaje[0];
}

// ---------------------------------------------------------------------------
// CALLA: la extracción correcta
// ---------------------------------------------------------------------------

size_t bien_extraccion_correcta(int fd) {
    std::array<uint8_t, 6> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    uint16_t tam = 0;
    memcpy(&tam, almacen.data(), 2);
    return tam;
}

// ---------------------------------------------------------------------------
// CALLA: construir un mensaje para enviarlo (mismísima forma de llamada)
// ---------------------------------------------------------------------------

// El destino nunca se leyó de la red: es un buffer de salida. Sin esta
// condición, todos los memcpy de construcción de mensajes del conjunto de pruebas (cientos)
// serían avisos.
void bien_construccion_de_mensaje(int fd, uint16_t cuantos) {
    std::array<uint8_t, 6> envio;
    memcpy(envio.data(), &cuantos, 2);
    (void)write_n(fd, envio.data(), envio.size());
}

// ---------------------------------------------------------------------------
// CALLA: se reutiliza el buffer recibido para montar la respuesta
// ---------------------------------------------------------------------------

// Aquí el destino SÍ se leyó de la red antes, pero se envía después: escribir
// encima era lo que se quería. Caso real del conjunto de pruebas (un caso observado).
void bien_respuesta_sobre_el_buffer_recibido(int fd) {
    std::array<uint8_t, 6> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    uint16_t tam = 0;
    memcpy(&tam, almacen.data(), 2);

    uint16_t respuesta = tam + 1;
    memcpy(almacen.data() + 2, &respuesta, 2);
    (void)write_n(fd, almacen.data(), almacen.size());
}

// ---------------------------------------------------------------------------
// CALLA: límite aceptado — la variable ni es parámetro ni se lee después
// ---------------------------------------------------------------------------

// El memcpy machaca los datos recibidos igual, pero sin lectura posterior de
// la variable ni contrato de parámetro que incumplir no hay evidencia
// mecánica de la inversión, y esta regla prefiere callar. Caso real:
// un caso observado, cuyas dos líneas hermanas sí avisan.
void calla_sin_evidencia(int fd) {
    std::array<uint8_t, 6> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    uint16_t tam = 0;
    memcpy(almacen.data(), &tam, 2);
}

// ---------------------------------------------------------------------------
// AVISA: el origen es un contenedor que nunca se dimensionó
// ---------------------------------------------------------------------------

// Mismo despiste, escrito con un contenedor en vez de con un escalar. Aquí no
// hay "escritura previa" que mirar —un contenedor vacío no tiene ninguna—, así
// que la evidencia es que nunca se dimensionó: copiar desde su .data() es
// copiar de la nada, y encima machaca lo recibido.
void bug_origen_string_sin_dimensionar(int fd, size_t tam) {
    std::array<uint8_t, 64> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    std::string texto;
    memcpy(almacen.data() + 2, texto.data(), tam);
}

// Preventivo: el patrón recomendado en la asignatura es el vector, así que es
// donde aparecerá este mismo error en el futuro.
void bug_origen_vector_sin_dimensionar(int fd, size_t tam) {
    std::array<uint8_t, 64> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    std::vector<char> texto;
    memcpy(almacen.data() + 2, texto.data(), tam);
}

// ---------------------------------------------------------------------------
// CALLA: el contenedor sí está dimensionado
// ---------------------------------------------------------------------------

// Con el contenedor dimensionado, copiar de él hacia el buffer es una
// construcción de mensaje perfectamente normal.
void bien_origen_dimensionado(int fd, size_t tam) {
    std::array<uint8_t, 64> almacen;
    (void)read_n(fd, almacen.data(), almacen.size());

    std::string texto;
    texto.resize(tam);
    memcpy(almacen.data() + 2, texto.data(), tam);
}

// ---------------------------------------------------------------------------
// El destino es un puntero, un campo puntero o un parámetro puntero que en ese
// punto apunta al búfer recibido.
// ---------------------------------------------------------------------------

uint16_t ntohs(uint16_t x);

void bug_puntero_local(int fd) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    uint16_t num;
    char *ptr = buffer.data();
    memcpy(ptr, &num, 2);              // AVISA: ptr apunta a buffer
    num = ntohs(num);
}

void bug_puntero_asignado_despues(int fd) {
    std::array<char, 64> buffer;
    char *ptr;
    (void)read_n(fd, buffer.data(), buffer.size());
    ptr = buffer.data() + 2;
    uint16_t num;
    memcpy(ptr, &num, 2);              // AVISA
    num = ntohs(num);
}

// CALLA: el puntero ya apunta al búfer de salida.
void bien_puntero_reutilizado(int fd) {
    std::array<char, 64> entrada, salida;
    (void)read_n(fd, entrada.data(), entrada.size());
    char *ptr = entrada.data();
    uint16_t num = 3;
    ptr = salida.data();
    memcpy(ptr, &num, 2);
    (void)write_n(fd, salida.data(), 2);
    (void)num;
}

struct Cursor {
    char *p;
};

void bug_campo_puntero(int fd) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    Cursor c;
    c.p = buffer.data();
    uint16_t num;
    memcpy(c.p, &num, 2);              // AVISA: c.p apunta a buffer
    num = ntohs(num);
}

void extrae_campo(char *p, uint16_t &num) {
    memcpy(p, &num, 2);                // AVISA: en la llamada de recibe_campo apunta a buffer
}

void recibe_campo(int fd) {
    std::array<char, 64> buffer;
    (void)read_n(fd, buffer.data(), buffer.size());
    uint16_t n;
    extrae_campo(buffer.data(), n);
    (void)n;
}

// CALLA: el búfer que se pasa no se ha leído de la red.
void rellena_campo(char *p, uint16_t &num) {
    memcpy(p, &num, 2);
}

void construye(int fd) {
    std::array<char, 64> salida;
    uint16_t n = 5;
    rellena_campo(salida.data(), n);
    (void)write_n(fd, salida.data(), 2);
}

// ---------------------------------------------------------------------------
// El búfer recibido se reutiliza para la respuesta y se envía con otra función.
// ---------------------------------------------------------------------------

void responde(int fd, char *m) {
    (void)write_n(fd, m, 4);
}

void envia_sin_definir(int fd, char *m);

// CALLA: responde() envía lo que recibe.
void bien_envio_con_funcion_propia(int fd) {
    char buffer[4];
    (void)read_n(fd, buffer, 4);
    uint8_t x = 2;
    memcpy(buffer, &x, sizeof(x));
    if (x == 2) responde(fd, buffer);
}

// CALLA: envia_sin_definir() solo se declara; puede enviarlo.
void bien_envio_con_funcion_declarada(int fd) {
    char buffer[4];
    (void)read_n(fd, buffer, 4);
    uint8_t x = 2;
    memcpy(buffer, &x, sizeof(x));
    if (x == 2) envia_sin_definir(fd, buffer);
}

// ---------------------------------------------------------------------------
// Pruebas sobre la variable: sin valor, sizeof y escritura posterior.
// ---------------------------------------------------------------------------

void bug_variable_sin_valor(int fd) {
    char buffer[4];
    uint16_t x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));     // AVISA: x no tiene ningún valor
}

// CALLA: x tiene valor (= 0 cuenta, puede ser el que se quiere copiar).
void bien_variable_con_cero(int fd) {
    char buffer[4];
    uint16_t x = 0;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
}

// CALLA: una variable static arranca a 0.
void bien_variable_static(int fd) {
    char buffer[4];
    static uint16_t x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
}

// CALLA: sizeof no lee el valor, y escribir en x tampoco es leerla.
void bien_solo_sizeof_y_escritura(int fd) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    size_t pos = sizeof(x);
    x = 3;
    (void)pos; (void)x;
}

// ---------------------------------------------------------------------------
// La variable se lee o se escribe con otro nombre: una referencia declarada
// sobre ella, o un puntero que solo recibe su dirección.
// ---------------------------------------------------------------------------

void bug_lectura_por_referencia(int fd) {
    char buffer[4];
    uint16_t x = 5;
    uint16_t &r = x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));     // AVISA: r es x, y se lee justo después
    (void)ntohs(r);
}

void bug_lectura_por_puntero(int fd) {
    char buffer[4];
    uint16_t x = 5;
    uint16_t *p = &x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));     // AVISA: *p es x, y se lee justo después
    (void)ntohs(*p);
}

// CALLA: antes de leer x se escribe en ella a través de r.
void bien_escritura_por_referencia(int fd) {
    char buffer[4];
    uint16_t x = 5;
    uint16_t &r = x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    r = 7;
    (void)ntohs(x);
}

// CALLA: antes de leer x se escribe en ella a través de *p.
void bien_escritura_por_puntero(int fd) {
    char buffer[4];
    uint16_t x = 5;
    uint16_t *p = &x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    *p = 7;
    (void)ntohs(x);
}

// CALLA: p pasa a apuntar a y, así que *p ya no se sabe si es x.
void bien_puntero_que_cambia(int fd) {
    char buffer[4];
    uint16_t x = 5, y = 6;
    uint16_t *p = &x;
    p = &y;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    (void)ntohs(*p);
}

// CALLA: declarar r sobre x no lee x, y luego se escribe en ella.
void bien_referencia_declarada_despues(int fd) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    uint16_t &r = x;
    r = 7;
    (void)ntohs(x);
}

// CALLA: x recibe su valor a través de r antes del memcpy.
void bien_valor_por_referencia(int fd) {
    char buffer[4];
    uint16_t x;
    uint16_t &r = x;
    r = 3;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
}

// ---------------------------------------------------------------------------
// Después del memcpy la variable se vuelve a rellenar: eso la escribe, no la
// lee, así que no hay evidencia.
// ---------------------------------------------------------------------------

// CALLA: read_n escribe x.
void bien_relectura_con_read_n(int fd) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    (void)read_n(fd, &x, sizeof(x));
    (void)ntohs(x);
}

// CALLA: el método read() de un flujo escribe x.
void bien_relectura_con_ifstream(int fd, std::ifstream &f) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    f.read(reinterpret_cast<char *>(&x), sizeof(x));
    (void)ntohs(x);
}

// CALLA: la extracción con >> escribe x.
void bien_relectura_con_cin(int fd) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    std::cin >> x;
    (void)ntohs(x);
}

// CALLA: read_n escribe *p, que es x.
void bien_relectura_por_puntero(int fd) {
    char buffer[4];
    uint16_t x = 5;
    uint16_t *p = &x;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    (void)read_n(fd, p, sizeof(x));
    (void)ntohs(x);
}

void bug_lectura_antes_de_releer(int fd) {
    char buffer[4];
    uint16_t x = 5;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));     // AVISA: x se lee antes de volver a leerla
    (void)ntohs(x);
    (void)read_n(fd, &x, sizeof(x));
}

// ---------------------------------------------------------------------------
// Flujos de C++: el búfer también puede leerse con el read() o el readsome()
// de un flujo, y escribirse con su write().
// ---------------------------------------------------------------------------

// AVISA: el búfer se acaba de leer de un fichero y tam se usa después.
void bug_lectura_con_ifstream(std::ifstream &entrada) {
    std::array<char, 4> almacen;
    uint16_t tam = 0;
    entrada.read(almacen.data(), almacen.size());
    memcpy(almacen.data(), &tam, sizeof(tam));
    (void)ntohs(tam);
}

// AVISA: lo mismo con readsome() y el búfer a través de un cast.
void bug_lectura_con_readsome(std::ifstream &entrada) {
    uint8_t buffer[4];
    uint32_t valor = 0;
    entrada.readsome(reinterpret_cast<char *>(buffer), sizeof(buffer));
    memcpy(buffer, &valor, sizeof(valor));
    (void)(valor * 2);
}

// CALLA: el búfer leído se reutiliza para montar lo que luego se escribe con
// el write() de un flujo.
void bien_reutiliza_para_escribir(std::ifstream &entrada, std::ofstream &salida) {
    std::array<char, 4> almacen;
    uint16_t tam = 7;
    entrada.read(almacen.data(), almacen.size());
    memcpy(almacen.data(), &tam, sizeof(tam));
    salida.write(almacen.data(), almacen.size());
    (void)ntohs(tam);
}

// CALLA: lo escribe una función propia que usa el write() de un flujo.
void guarda(std::ofstream &f, const char *datos, size_t n) {
    f.write(datos, n);
}

void bien_reutiliza_y_guarda(int fd, std::ofstream &salida) {
    char buffer[4];
    uint16_t x = 9;
    (void)read_n(fd, buffer, 4);
    memcpy(buffer, &x, sizeof(x));
    guarda(salida, buffer, sizeof(buffer));
    (void)ntohs(x);
}

// Dentro de un bucle, lo que está antes del memcpy se vuelve a ejecutar
// después de él. Aquí sd no se lee más abajo, pero sí en la vuelta siguiente
// (el read_n del principio), y el bucle no le escribe nada. AVISA en el memcpy.
void invertido_en_bucle_lectura_en_la_vuelta_siguiente(int sd) {
    std::array<uint8_t, 6> pdu;
    while (true) {
        if (read_n(sd, pdu.data(), pdu.size()) <= 0) break;
        memcpy(pdu.data(), &sd, sizeof(uint32_t));
    }
}

// Control: el bucle vuelve a escribir la variable antes de leerla en la vuelta
// siguiente, así que esa lectura no recibe el valor que el memcpy no tocó.
// CALLA.
void invertido_en_bucle_con_escritura(int fd) {
    std::array<uint8_t, 6> pdu;
    uint32_t valor = 0;
    while (true) {
        valor = 7;
        (void)write_n(fd, &valor, sizeof(valor));
        if (read_n(fd, pdu.data(), pdu.size()) <= 0) break;
        memcpy(pdu.data(), &valor, sizeof(valor));
    }
}

// Control: la variable no se lee en ningún punto del bucle. CALLA.
void invertido_en_bucle_sin_lectura(int fd, uint32_t valor) {
    std::array<uint8_t, 6> pdu;
    while (true) {
        if (read_n(fd, pdu.data(), pdu.size()) <= 0) break;
        memcpy(pdu.data(), &valor, sizeof(valor));
    }
}
