// sample68 — valor-devuelto-sin-comprobar (SC45 descriptores, SC56 fork,
// SC62 tuberías): el valor que devuelve una llamada al sistema no llega a
// ningún sitio. Las funciones mal_* SÍ deben avisar; las ok_* NO.

#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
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

// --- SC45 y SC56: la variable se había leído antes, pero no después ---

// (w) El resultado de bind() se comprueba, pero el de listen() va a la misma
// variable y ya no se vuelve a leer -> SÍ avisa en listen
void mal_no_leido_despues(int sd, sockaddr_in &dir) {
    int resultado = bind(sd, (sockaddr *)&dir, sizeof(dir));
    if (resultado < 0) exit(1);
    resultado = listen(sd, 5);
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        if (c < 0) exit(1);
        close(c);
    }
}

// (x) Lo mismo, comparando la función en vez del resultado (`listen < 0` no
// compila en C++, por eso aquí va con ==) -> SÍ avisa en listen
void mal_no_leido_despues_compara_la_funcion(int sd, sockaddr_in &dir) {
    int resultado = bind(sd, (sockaddr *)&dir, sizeof(dir));
    if (resultado < 0) exit(1);
    resultado = listen(sd, 5);
    if (listen == 0) exit(1);
}

// (y) El segundo fork() va a la misma variable y no se vuelve a leer
// -> SÍ avisa en el segundo fork
void mal_fork_no_leido_despues() {
    pid_t pid = fork();
    if (pid < 0) exit(1);
    if (pid == 0) exit(0);
    waitpid(pid, nullptr, 0);
    pid = fork();
    sleep(1);
}

// (z) CONTROL: en un bucle, la condición lee el valor en la vuelta siguiente
// -> no avisa
void ok_leido_en_la_condicion_del_bucle(int fd) {
    char buf[16];
    ssize_t n = 1;
    while (n > 0) {
        n = read(fd, buf, sizeof(buf));
    }
}

// (aa) CONTROL: el principio del cuerpo del bucle lo lee en la vuelta
// siguiente -> no avisa
void ok_leido_al_principio_del_cuerpo(int sd) {
    char buf[4] = {0};
    ssize_t r = 0;
    for (int i = 0; i < 3; i++) {
        if (r < 0) break;
        r = write(sd, buf, sizeof(buf));
    }
}

// (ab) CONTROL: la misma declaración lo lee -> no avisa
void ok_leido_en_la_misma_declaracion(int sd) {
    int r = listen(sd, 5), copia = r;
    if (copia < 0) exit(1);
}

// (ac) CONTROL: se lee a través de un puntero -> no avisa
void ok_leido_por_un_puntero(int sd, sockaddr_in &dir) {
    int r = bind(sd, (sockaddr *)&dir, sizeof(dir));
    if (r < 0) exit(1);
    int *p = &r;
    r = listen(sd, 5);
    if (*p < 0) exit(1);
}

// (ad) CONTROL: una lambda la lee -> no avisa
void ok_leido_por_una_lambda(int sd, sockaddr_in &dir) {
    int r = bind(sd, (sockaddr *)&dir, sizeof(dir));
    auto comprueba = [&r]() { if (r < 0) exit(1); };
    comprueba();
    r = listen(sd, 5);
    comprueba();
}

// (ae) CONTROL: una referencia escribe en otra variable, que lee quien llama
// -> no avisa
void ok_referencia(int sd, sockaddr_in &dir, int &resultado) {
    int &r = resultado;
    r = bind(sd, (sockaddr *)&dir, sizeof(dir));
    if (r < 0) exit(1);
    r = listen(sd, 5);
}

// (af) CONTROL: una variable static conserva el valor para la llamada
// siguiente, que la lee al principio -> no avisa
void ok_static(int sd) {
    static int r = 0;
    if (r < 0) exit(1);
    r = listen(sd, 5);
}

// (ag) Sobrescrito antes de leerse y, el segundo, sin leerse después: bind
// avisa de la sustitución y listen de que ya no se consulta -> SÍ avisan los dos
void mal_sobrescrito_y_no_leido_despues(int sd, sockaddr_in &dir) {
    int r = 0;
    if (r < 0) exit(1);
    r = bind(sd, (sockaddr *)&dir, sizeof(dir));
    r = listen(sd, 5);
}

// --- SC45 y SC56: el valor se usa, pero no se compara nunca con -1 ---

// (ah) El descriptor de socket() se usa sin comprobarlo -> SÍ avisa
void mal_socket_sin_comparar(sockaddr_in &dir) {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    if (connect(sd, (sockaddr *)&dir, sizeof(dir)) < 0) exit(1);
    close(sd);
}

// (ai) Solo se distingue al hijo con pid == 0: si fork() falla, el padre
// sigue con pid -1 -> SÍ avisa
void mal_fork_solo_hijo() {
    pid_t pid = fork();
    if (pid == 0) {
        exit(0);
    }
    wait(nullptr);
}

// (aj) pid > 0 solo distingue al padre: si fork() falla, el -1 cae en la
// rama del hijo -> SÍ avisa
void mal_fork_con_kill() {
    pid_t pid = fork();
    if (pid > 0) {
        kill(pid, SIGTERM);
        wait(nullptr);
    } else {
        exit(0);
    }
}

// (ak) El pid se pasa a waitpid() sin haberlo comparado con -1 -> SÍ avisa
void mal_fork_con_waitpid() {
    pid_t pid = fork();
    if (pid == 0) exit(0);
    waitpid(pid, nullptr, 0);
}

// (al) El socket de datos va a read_n y write_n, que no lo comprueban
// -> SÍ avisa
void mal_accept_sin_comparar(int sd) {
    char buf[4];
    int c = accept(sd, nullptr, nullptr);
    if (read_n(c, buf, sizeof(buf)) < 0) exit(1);
    if (write_n(c, buf, sizeof(buf)) < 0) exit(1);
    close(c);
}

// (am) CONTROL: una comprobación rara, pero que atrapa el -1 -> no avisa
void ok_socket_menor_que_uno(sockaddr_in &dir) {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    if (sd < 1) exit(1);
    if (connect(sd, (sockaddr *)&dir, sizeof(dir)) < 0) exit(1);
    close(sd);
}

// (an) CONTROL: switch con case -1 -> no avisa
void ok_fork_switch() {
    pid_t pid = fork();
    switch (pid) {
    case -1:
        exit(1);
    case 0:
        exit(0);
    default:
        waitpid(pid, nullptr, 0);
    }
}

// (ao) CONTROL: se compara la asignación misma -> no avisa
void ok_accept_comparado_al_asignar(int sd) {
    int c;
    if ((c = accept(sd, nullptr, nullptr)) == -1) exit(1);
    close(c);
}

// (ap) CONTROL: se devuelve, y lo comprueba quien llama -> no avisa
int ok_socket_devuelto() {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    return sd;
}

// (aq) CONTROL: se copia a otra variable -> no avisa
void ok_open_copiado() {
    int fd = open("datos.txt", O_RDONLY);
    int copia = fd;
    if (copia < 0) exit(1);
    close(copia);
}

// (ar) CONTROL: se pasa a una función propia, que puede comprobarlo
// -> no avisa
void comprueba_descriptor(int fd) {
    if (fd < 0) exit(1);
}
void ok_open_a_funcion_propia() {
    int fd = open("datos.txt", O_RDONLY);
    comprueba_descriptor(fd);
    close(fd);
}

// --- SC56: setitimer() ---

// (as) setitimer() descartado -> SÍ avisa, con el mensaje general
void mal_setitimer_descartado() {
    itimerval t{};
    t.it_value.tv_sec = 5;
    setitimer(ITIMER_REAL, &t, nullptr);
}

// (at) CONTROL: setitimer() comprobado -> no avisa
void ok_setitimer_comprobado() {
    itimerval t{};
    t.it_value.tv_sec = 5;
    if (setitimer(ITIMER_REAL, &t, nullptr) < 0) exit(1);
}

// --- SC56: system() ---

// (au) system() descartado -> SÍ avisa, con el mensaje general
void mal_system_descartado() {
    system("ls");
}

// (av) CONTROL: system() comprobado -> no avisa
void ok_system_comprobado() {
    if (system("ls") == -1) exit(1);
}

// --- El valor de la propia asignación ---

// (aw) CONTROL: se guarda y se compara en la misma expresión, y la variable no
// aparece en ningún otro sitio -> no avisa
void ok_asignacion_comparada(int sd) {
    char buf[10];
    ssize_t n;
    if ((n = read(sd, buf, sizeof(buf))) < 0) exit(1);
}

// (ax) CONTROL: lo mismo con la negación -> no avisa
void ok_asignacion_negada(int sd) {
    char buf[10];
    ssize_t n;
    if (!(n = read(sd, buf, sizeof(buf)))) exit(1);
}

// (ay) CONTROL: un descriptor comparado en la misma expresión -> no avisa
void ok_socket_asignado_y_comparado() {
    int sd;
    if ((sd = socket(AF_INET, SOCK_STREAM, 0)) < 0) exit(1);
}

// (az) Asignación entre paréntesis cuyo valor no se usa -> SÍ avisa
void mal_asignacion_entre_parentesis(int sd) {
    char buf[10];
    ssize_t n;
    (n = read(sd, buf, sizeof(buf)));
}

int main() {
    signal(SIGUSR1, manejadora);
    return 0;
}
