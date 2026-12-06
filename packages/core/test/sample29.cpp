#include <sys/socket.h>
#include <unistd.h>
#include <cstddef>

ssize_t read_n(int fd, void* data, size_t n);
ssize_t write_n(int fd, const void* data, size_t n);

// --- Alias intra-función de lectura-con-socket-escucha ---

void bug_alias_directo(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    int aux = sd;               // alias del socket de escucha
    char buf[64];
    (void)read(aux, buf, sizeof(buf)); // bug: debería ser csd
    close(csd);
}

void bien_alias_de_csd(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    int conectado = csd;         // alias del socket CONECTADO, no del de escucha
    char buf[64];
    (void)read(conectado, buf, sizeof(buf)); // correcto
    close(csd);
}

// --- Paso a una función propia que lo usa para E/S ---

void manejar_conexion(int fd, struct sockaddr* addr, socklen_t* len) {
    char buf[64];
    (void)read(fd, buf, sizeof(buf));
}

void bug_paso_a_funcion_propia(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    manejar_conexion(sd, addr, len); // bug: se pasa el de escucha, no csd
    close(csd);
}

void bien_paso_a_funcion_propia(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    manejar_conexion(csd, addr, len); // correcto
    close(csd);
}

void bien_paso_antes_de_accept(int sd, struct sockaddr* addr, socklen_t* len) {
    // sd se pasa a close() ANTES de que exista ningún accept() en esta
    // función que lo marque como "de escucha ya consumido" — de todas
    // formas close() no está definida en el fichero, así que ni entraría
    // en el chequeo de función propia.
    close(sd);
}

// La función solo compara el descriptor, para saltárselo en un reenvío. No
// hace E/S con él. No debe avisar.
void reenviar_a_todos(const int* fds, int n, int sd_conexion, const char* msg) {
    for (int i = 0; i < n; i++) {
        if (fds[i] != sd_conexion) (void)write_n(fds[i], msg, 8);
    }
}

void bien_paso_solo_para_comparar(int sd, int* fds, int n, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    close(csd);
    reenviar_a_todos(fds, n, sd, "mensaje");
}

// La función solo lo cierra. No debe avisar.
void cerrar_servidor(int fd) {
    close(fd);
}

void bien_paso_para_cerrar(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    close(csd);
    cerrar_servidor(sd);
}

// La función copia el parámetro a otra variable y escribe con la copia.
// Debe avisar.
void responder_con_copia(int fd) {
    int destino = fd;
    (void)write_n(destino, "ok", 2);
}

void bug_paso_y_copia_en_la_funcion(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    close(csd);
    responder_con_copia(sd);
}

// La función no hace E/S, pero se lo pasa a otra que sí. Debe avisar.
void atender_cliente(int fd) {
    responder_con_copia(fd);
}

void bug_paso_en_cadena(int sd, struct sockaddr* addr, socklen_t* len) {
    (void)listen(sd, 5);
    int csd = accept(sd, addr, len);
    close(csd);
    atender_cliente(sd);
}

// --- Alias de extremos de pipe ---

void bug_alias_extremo_lectura(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    int fd_lectura = mi_pipe[0];
    (void)write_n(fd_lectura, &senal, sizeof(senal)); // bug: fd_lectura es el extremo de lectura
}

void bien_alias_extremo_correcto(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    int fd_escritura = mi_pipe[1];
    (void)write_n(fd_escritura, &senal, sizeof(senal)); // correcto
}
