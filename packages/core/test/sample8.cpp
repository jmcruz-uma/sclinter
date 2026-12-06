#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <netinet/in.h>

// --- accept() sin listen() ---

// El socket se crea aquí y nunca pasa por listen(). Debe avisar.
void bug_accept_sin_listen(struct sockaddr* addr, socklen_t* len) {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    int csd = accept(sd, addr, len);
    close(csd);
}

void bien_accept_con_listen(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    close(csd);
}

// El listen() está dentro de una función propia llamada antes del accept(),
// directamente o a través de otra función propia. No debe avisar.
int preparar_escucha(int sd) {
    (void)listen(sd, 5);
    return sd;
}

int crear_servidor() {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    return preparar_escucha(sd);
}

void bien_listen_en_funcion_propia(struct sockaddr* addr, socklen_t* len) {
    int sd = crear_servidor();
    int csd = accept(sd, addr, len);
    close(csd);
}

// El socket llega como parámetro: lo preparó quien llama (el fichero tiene
// listen()). No debe avisar.
void bien_socket_parametro(int lfd, struct sockaddr* addr, socklen_t* len) {
    int csd = accept(lfd, addr, len);
    close(csd);
}

// Control: la función propia llamada antes no hace listen(). Debe avisar.
int solo_socket() {
    return socket(AF_INET, SOCK_STREAM, 0);
}

void bug_funcion_propia_sin_listen(struct sockaddr* addr, socklen_t* len) {
    int sd = solo_socket();
    int csd = accept(sd, addr, len);
    close(csd);
}

// Control: la función que hace listen() se llama DESPUÉS del accept().
// Debe avisar.
void bug_listen_despues_de_accept(struct sockaddr* addr, socklen_t* len) {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    int csd = accept(sd, addr, len);
    preparar_escucha(sd);
    close(csd);
}

// --- leer/escribir con el socket de escucha en vez del aceptado ---

void bug_lectura_socket_escucha(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    char buf[64];
    // Bug: debería ser csd, no sd.
    (void)read(sd, buf, sizeof(buf));
    close(csd);
}

void bien_lectura_socket_aceptado(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    char buf[64];
    (void)read(csd, buf, sizeof(buf));
    close(csd);
}

// --- fork() antes de accept() ---

void bug_fork_antes_de_accept(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    pid_t pid = fork();
    if (pid == 0) {
        int csd = accept(sd, addr, len);
        close(csd);
    }
}

void bien_fork_despues_de_accept(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    pid_t pid = fork();
    if (pid == 0) {
        close(csd);
    }
}
