// sample68 — valor-devuelto-sin-comprobar (SC45 descriptores, SC56 fork,
// SC62 tuberías): el valor que devuelve una llamada al sistema no llega a
// ningún sitio. Las funciones mal_* SÍ deben avisar; las ok_* NO.

#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <netinet/in.h>
#include <fcntl.h>
#include <unistd.h>
#include <csignal>
#include <cstdlib>
#include <cstdio>
#include <functional>
#include <string>
#include <thread>

ssize_t read_n(int fd, void *buf, size_t n) {
    size_t hechos = 0;
    while (hechos < n) {
        ssize_t r = read(fd, static_cast<char *>(buf) + hechos, n - hechos);
        if (r <= 0) return r;
        hechos += r;
    }
    return hechos;
}

ssize_t write_n(int fd, const void *buf, size_t n) {
    size_t hechos = 0;
    while (hechos < n) {
        ssize_t r = write(fd, static_cast<const char *>(buf) + hechos, n - hechos);
        if (r < 0) return r;
        hechos += r;
    }
    return hechos;
}

// --- SC45 ---

// (a) Descartados: bind, listen, write_n y read_n (este último con la frase
// de los bytes leídos) -> SÍ avisan los cuatro
void mal_descartados(int sd, sockaddr_in &dir) {
    bind(sd, (sockaddr *)&dir, sizeof(dir));
    listen(sd, 5);
    char buf[16];
    write_n(sd, buf, sizeof(buf));
    read_n(sd, buf, sizeof(buf));
}

// (b) accept() y socket() descartados: no se puede usar el descriptor
// -> SÍ avisan los dos
void mal_descriptor_descartado(int sd) {
    socket(AF_INET, SOCK_STREAM, 0);
    accept(sd, nullptr, nullptr);
}

// (c) Guardado en una variable que no se lee nunca -> SÍ avisa
void mal_guardado_sin_leer(int sd, sockaddr_in &dir) {
    int resultado = bind(sd, (sockaddr *)&dir, sizeof(dir));
}

// (d) Comparar la función en vez del resultado: el resultado guardado no se
// lee nunca -> SÍ avisa
void mal_compara_la_funcion(int sd, sockaddr_in &dir) {
    int resultado = bind(sd, (sockaddr *)&dir, sizeof(dir));
    if (bind == 0) {
        perror("bind");
        exit(1);
    }
}

// (e) Sobrescrito antes de leerse: el de bind se pierde -> SÍ avisa en bind
void mal_sobrescrito(int sd, sockaddr_in &dir) {
    int r;
    r = bind(sd, (sockaddr *)&dir, sizeof(dir));
    r = listen(sd, 5);
    if (r < 0) exit(1);
}

// (f) Escritura a pantalla descartada: también puede fallar -> SÍ avisa
void mal_escritura_a_pantalla() {
    write(1, "hola\n", 5);
}

// (g) open() descartado -> SÍ avisa
void mal_open_descartado() {
    open("datos.txt", O_RDONLY);
}

// (h) CONTROL: valores comprobados de varias formas -> no avisa
int ok_comprobados(int sd, sockaddr_in &dir) {
    if (bind(sd, (sockaddr *)&dir, sizeof(dir)) < 0) return -1;
    int r = listen(sd, 5);
    if (r < 0) return -1;
    int c;
    if ((c = accept(sd, nullptr, nullptr)) < 0) return -1;
    char buf[16];
    ssize_t n = read_n(c, buf, sizeof(buf));
    buf[n > 0 ? n - 1 : 0] = 0;
    return c;
}

// (i) CONTROL: descarte explícito con (void) -> no avisa
void ok_descarte_explicito(int sd) {
    char buf[1] = {0};
    (void)write(sd, buf, 1);
}

// (j) CONTROL: guardado en un parámetro por referencia, que lee quien llama
// -> no avisa
void ok_guardado_en_referencia(int sd, ssize_t &escritos) {
    char buf[4] = {0};
    escritos = write_n(sd, buf, sizeof(buf));
}

// (k) CONTROL: write() dentro de una manejadora de señal -> no avisa
int tuberia_de_senales[2];
void manejadora(int s) {
    char c = s;
    write(tuberia_de_senales[1], &c, 1);
}

// --- SC56 ---

// (l) fork() descartado -> SÍ avisa
void mal_fork_descartado() {
    fork();
}

// (m) fork() comparado sin guardar -> SÍ avisa
void mal_fork_sin_guardar() {
    if (fork() == 0) {
        exit(0);
    }
    wait(nullptr);
}

// (n) fork() guardado y nunca consultado -> SÍ avisa
void mal_fork_guardado_sin_leer() {
    pid_t pid = fork();
    sleep(1);
}

// (o) CONTROL: fork() guardado y comprobado -> no avisa
void ok_fork() {
    pid_t pid = fork();
    if (pid < 0) exit(1);
    if (pid == 0) exit(0);
    waitpid(pid, nullptr, 0);
}

// --- SC62 ---

// (p) pipe() y mkfifo() descartados -> SÍ avisan los dos
void mal_tuberias_descartadas() {
    int fds[2];
    pipe(fds);
    mkfifo("/tmp/fifo", 0600);
    close(fds[0]);
    close(fds[1]);
}

// (q) CONTROL: pipe() comprobado -> no avisa
void ok_pipe() {
    int fds[2];
    if (pipe(fds) < 0) exit(1);
    close(fds[0]);
    close(fds[1]);
}

// --- SC45: el valor se pasa al construir un objeto con paréntesis ---
// tree-sitter lee `std::thread t(atender_y_cerrar, c);` como la declaración de
// una función, y los argumentos le salen como tipos.

void atender_y_cerrar(int c) {
    close(c);
}

// (r) CONTROL: el descriptor se pasa a una hebra -> no avisa
void ok_pasado_a_una_hebra(int sd) {
    int c = accept(sd, nullptr, nullptr);
    std::thread t(atender_y_cerrar, c);
    t.detach();
}

// (s) CONTROL: lo mismo con std::jthread -> no avisa
void ok_pasado_a_una_jthread(int sd) {
    int c = accept(sd, nullptr, nullptr);
    std::jthread t(atender_y_cerrar, c);
}

// (t) CONTROL: el descriptor se pasa con std::ref -> no avisa
void ok_pasado_con_ref(int sd) {
    int c = accept(sd, nullptr, nullptr);
    std::thread t(atender_y_cerrar, std::ref(c));
    t.join();
}

// (u) CONTROL: los bytes leídos se usan para construir una cadena -> no avisa
std::string ok_cadena_con_los_bytes_leidos(int fd) {
    char buf[100];
    ssize_t n = read(fd, buf, sizeof(buf));
    std::string s(buf, n);
    return s;
}

// (v) La cadena se construye sin usar el valor guardado -> SÍ avisa
std::string mal_cadena_sin_los_bytes_leidos(int fd) {
    char buf[100] = {0};
    ssize_t n = read(fd, buf, sizeof(buf));
    std::string s(buf, sizeof(buf));
    return s;
}

int main() {
    signal(SIGUSR1, manejadora);
    return 0;
}
