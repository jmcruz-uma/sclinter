// sample72 — SC46: se guarda el resultado de comparar en vez del descriptor o
// del pid, porque faltan los paréntesis de la asignación (o están mal puestos).
#include <cstdio>
#include <cstdlib>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

// (a) Sin paréntesis -> SÍ avisa: sd vale 0
int mal_sin_parentesis() {
    int sd;
    if (sd = socket(AF_INET, SOCK_STREAM, 0) < 0) exit(1);
    return sd;
}

// (b) Paréntesis en el sitio equivocado, que además callan a -Wall -> SÍ avisa
int mal_parentesis_en_otro_sitio(int sd) {
    int csd;
    if ((csd = accept(sd, nullptr, nullptr) == -1)) exit(1);
    return csd;
}

// (c) En la declaración -> SÍ avisa, y aconseja comparar en otra instrucción
int mal_en_la_declaracion() {
    int fd = open("datos.txt", O_RDONLY) < 0;
    if (fd) exit(1);
    return fd;
}

// (d) En una instrucción suelta -> SÍ avisa
int mal_en_una_instruccion(int fd) {
    int copia;
    copia = dup(fd) < 0;
    if (copia) exit(1);
    return copia;
}

// (e) Comparación al revés, que deja un 1 -> SÍ avisa: es la salida estándar
int mal_deja_un_uno() {
    int sd;
    if ((sd = socket(AF_INET, SOCK_STREAM, 0) >= 0)) return sd;
    exit(1);
}

// (f) El literal a la izquierda -> SÍ avisa
int mal_literal_a_la_izquierda() {
    int sd;
    if ((sd = 0 > socket(AF_INET, SOCK_STREAM, 0))) exit(1);
    return sd;
}

// (g) El destino es un campo -> SÍ avisa
struct Conexion { int sd; };
void mal_en_un_campo(Conexion &c) {
    if ((c.sd = socket(AF_INET, SOCK_STREAM, 0) < 0)) exit(1);
}

// (h) fork() -> SÍ avisa SC46, y no SC56: pid vale 0 en los dos procesos
void mal_fork() {
    pid_t pid;
    if ((pid = fork() < 0)) exit(1);
    if (pid == 0) exit(0);
    wait(nullptr);
}

// (i) fork() comparado con 0 -> SÍ avisa: el padre se queda sin el pid del hijo
void mal_fork_igual_a_cero() {
    pid_t pid;
    if ((pid = fork() == 0)) exit(0);
    wait(nullptr);
}

// (j) Guardado en un bool -> SÍ avisa: el descriptor se pierde
void mal_en_un_bool() {
    bool error = socket(AF_INET, SOCK_STREAM, 0) < 0;
    if (error) exit(1);
}

// (k) fork() y un bool -> avisa SC56, no SC46
void mal_fork_en_un_bool() {
    bool soy_hijo = fork() == 0;
    if (soy_hijo) exit(0);
    wait(nullptr);
}

// (l) CONTROL: paréntesis bien puestos -> no avisa
int ok_parentesis() {
    int sd;
    if ((sd = socket(AF_INET, SOCK_STREAM, 0)) < 0) exit(1);
    return sd;
}

// (m) CONTROL: guardar y comparar por separado -> no avisa
int ok_por_separado() {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    if (sd < 0) exit(1);
    return sd;
}

// (n) CONTROL: connect() solo dice si ha fallado, y guardar 0 o 1 funciona
// -> no avisa
void ok_connect(int sd, const sockaddr *dir, socklen_t tam) {
    int mal = connect(sd, dir, tam) < 0;
    if (mal) exit(1);
}

// (o) CONTROL: read() queda fuera de la regla -> no avisa
void ok_read(int sd) {
    int dato;
    int completo = read(sd, &dato, sizeof(dato)) == sizeof(dato);
    if (!completo) exit(1);
}

int main() { return 0; }
