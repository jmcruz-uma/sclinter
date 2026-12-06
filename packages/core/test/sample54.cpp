#include <bit>
#include <cstdint>
#include <netinet/in.h>

// sample54 — conversion-de-anchura-equivocada.
//
// La conversión de orden de bytes tiene que tener la anchura del dato. Tres
// formas destruyen el valor y tres son fallos de concepto que hoy funcionan.
//
// El caso más traicionero es `std::byteswap` sobre un `int`: la plantilla
// deduce el tipo del argumento, intercambia los CUATRO bytes del entero y al
// guardarlo en un campo de dos queda 0. Comprobado compilando: `-Wall -Wextra`
// no dice una palabra. Con `htons` el mismo código funciona, porque el
// prototipo `uint16_t htons(uint16_t)` estrecha el argumento antes.

// ---------------------------------------------------------------------------
// AVISA: pérdida real de datos
// ---------------------------------------------------------------------------

// (A) El argumento no cabe en la conversión: htons solo mira 2 de los 4 bytes.
void bug_argumento_mas_ancho(sockaddr_in &dir) {
    uint32_t red = 0xC0A80001;
    red = htons(red);
    dir.sin_addr.s_addr = red;
}

// (B) El resultado no cabe en el destino: se trunca al guardarlo.
uint8_t bug_destino_mas_estrecho(uint8_t cabecera) {
    cabecera = htons(cabecera);
    return cabecera;
}

// (D1) std::byteswap deduce `int` e intercambia 4 bytes: el puerto queda a 0.
void bug_byteswap_sobre_int(sockaddr_in &dir, int puerto) {
    dir.sin_port = std::byteswap(puerto);
}

// ---------------------------------------------------------------------------
// AVISA: no rompe nada, pero delata que no se sabe qué anchura tiene el campo
// ---------------------------------------------------------------------------

// (C) Un byte no tiene orden de bytes: la conversión no hace nada.
uint8_t bug_byteswap_de_un_byte(uint8_t tipo) {
    tipo = std::byteswap(tipo);
    return tipo;
}

// (D2) Funciona por el prototipo de htons, no por diseño: con `int` no se ve
// si lo que hacía falta era htons o htonl.
void bug_htons_sobre_int(sockaddr_in &dir, int puerto) {
    dir.sin_port = htons(puerto);
}

// (D3) El valor convertido acaba en un entero sin anchura declarada.
int bug_resultado_en_int(uint16_t numero) {
    int convertido = htons(numero);
    return convertido;
}

// ---------------------------------------------------------------------------
// CALLA: la anchura de la conversión es la del dato
// ---------------------------------------------------------------------------

// El idioma de las soluciones del profesor: la anchura va declarada.
void bien_puerto_con_anchura(sockaddr_in &dir, uint16_t puerto) {
    dir.sin_port = std::byteswap(puerto);
}

void bien_campo_de_cuatro_bytes(uint32_t &info) {
    info = std::byteswap(info);
}

uint16_t bien_htons_sobre_uint16(uint16_t numero) {
    numero = htons(numero);
    return numero;
}

// Tras ntohs ensanchar es correcto: el valor ya está en el orden de la máquina
// y cabe de sobra en el destino. No hay nada que avisar aquí.
uint32_t bien_destino_mas_ancho(uint16_t numero) {
    uint32_t convertido = ntohs(numero);
    return convertido;
}

// ---------------------------------------------------------------------------
// El destino también puede ser a lo que apunta un puntero, el valor que
// devuelve la función o el parámetro de una función propia, y el resultado
// también se guarda con un operador compuesto como `|=`.
// ---------------------------------------------------------------------------

// AVISA (B): lo que hay en *p es de un byte.
void bug_destino_desreferenciado(uint8_t *p, uint16_t numero) {
    *p = htons(numero);
}

// AVISA (A): el argumento es lo que hay en *p, de cuatro bytes.
uint16_t bug_argumento_desreferenciado(const uint32_t *p) {
    uint16_t convertido = htons(*p);
    return convertido;
}

// AVISA (B): la función devuelve un byte.
uint8_t bug_devuelve_un_byte(uint16_t numero) {
    return htons(numero);
}

// CALLA: ntohs deja el valor en el orden de la máquina, así que devolverlo
// como int es correcto.
int bien_devuelve_int_tras_ntohs(uint16_t numero) {
    return ntohs(numero);
}

// AVISA (D3): la función devuelve como int un valor en orden de red.
int bug_devuelve_int(uint16_t numero) {
    return htons(numero);
}

// CALLA: lo recibido pasa al orden de la máquina y se guarda en un size_t.
size_t bien_ntohs_a_size_t(uint16_t longitud_recibida) {
    size_t longitud = ntohs(longitud_recibida);
    return longitud;
}

void guarda_byte(uint8_t &destino, uint8_t valor) {
    destino = valor;
}

void guarda_entero(int &destino, int valor) {
    destino = valor;
}

// AVISA (B) y (D3): el parámetro de la función propia es de un byte y de tipo int.
void bug_parametros(uint8_t &b, int &e, uint16_t numero) {
    guarda_byte(b, htons(numero));
    guarda_entero(e, htons(numero));
}

// AVISA (B): `|=` guarda el resultado en un campo de un byte.
uint8_t bug_operador_compuesto(uint8_t marca, uint16_t numero) {
    marca |= htons(numero);
    return marca;
}

// CALLA: la función devuelve dos bytes.
uint16_t bien_devuelve_dos_bytes(uint16_t numero) {
    return htons(numero);
}

void guarda_dos_bytes(uint16_t &destino, uint16_t valor) {
    destino = valor;
}

// CALLA: el parámetro es de dos bytes, y lo que hay en *p también.
void bien_parametro_y_puntero(uint16_t &d, uint16_t *p, uint16_t numero) {
    guarda_dos_bytes(d, htons(numero));
    *p = htons(numero);
}

// CALLA: con dos funciones del mismo nombre no se sabe cuál se llama. Aquí se
// llama a la de un parámetro, que es de dos bytes; tomar la otra sería un falso
// positivo.
void sobrecargada(uint16_t valor) { (void)valor; }
void sobrecargada(uint8_t valor, int extra) { (void)valor; (void)extra; }

void bien_sobrecarga(uint16_t numero) {
    sobrecargada(htons(numero));
}

// CALLA: el return es de la lambda, no de la función que la contiene.
uint8_t bien_return_de_lambda(uint16_t numero) {
    auto convierte = [](uint16_t n) { return htons(n); };
    return static_cast<uint8_t>(convierte(numero) & 0xFF);
}

// ---------------------------------------------------------------------------
// std::byteswap devuelve tantos bytes como tiene su argumento.
// ---------------------------------------------------------------------------

// AVISA (B'): byteswap devuelve los 4 bytes de v32 y c solo tiene 2. Con
// v32 = 80, c se queda a 0.
uint16_t bug_byteswap_destino_mas_estrecho(uint32_t v32) {
    uint16_t c = std::byteswap(v32);
    return c;
}

// AVISA (B'): lo mismo, con el destino como valor devuelto.
uint8_t bug_byteswap_devuelve_un_byte(uint16_t numero) {
    return std::byteswap(numero);
}

// CALLA: el destino es más ancho. De la red a la máquina es correcto, y
// byteswap no dice en qué sentido va la conversión.
uint32_t bien_byteswap_destino_mas_ancho(uint16_t longitud_recibida) {
    uint32_t total = std::byteswap(longitud_recibida);
    return total;
}

// CALLA: el resultado se suma a un desplazamiento en un int. Es un campo
// recibido que pasa al orden de la máquina, y eso es correcto.
int bien_byteswap_a_int(int desfase, uint16_t longitud_recibida) {
    desfase += std::byteswap(longitud_recibida);
    return desfase;
}

// ---------------------------------------------------------------------------
// (E) El resultado de htons o htonl va a un destino de anchura fija más ancho
// que la conversión.
// ---------------------------------------------------------------------------

// AVISA (E): htons devuelve 2 bytes en el orden de la red y convertido tiene
// 4. Con numero = 80, si se envían los 4 bytes el otro extremo lee 5242880.
uint32_t bug_htons_a_destino_mas_ancho(uint16_t numero) {
    uint32_t convertido = htons(numero);
    return convertido;
}

// AVISA (E): htonl devuelve 4 bytes y la función devuelve 8.
uint64_t bug_htonl_devuelve_ocho_bytes(uint32_t numero) {
    return htonl(numero);
}

void guarda_cuatro_bytes(uint32_t &destino, uint32_t valor) {
    destino = valor;
}

// AVISA (E): el parámetro de la función propia es de 4 bytes.
void bug_parametro_mas_ancho(uint32_t &d, uint16_t numero) {
    guarda_cuatro_bytes(d, htons(numero));
}

// AVISA (E), y no (D2): el argumento es int, pero lo que rompe el dato es el
// destino.
void bug_htons_sobre_int_a_destino_mas_ancho(uint32_t &d, int puerto) {
    d = htons(puerto);
}

// CALLA: ntohl deja el valor en el orden de la máquina, y ensancharlo a 8
// bytes es correcto.
uint64_t bien_ntohl_a_ocho_bytes(uint32_t numero) {
    uint64_t valor = ntohl(numero);
    return valor;
}
