#include <unistd.h>
#include <cstddef>
#include <array>
#include <fcntl.h>

ssize_t read_n(int fd, void* data, size_t n);
ssize_t write_n(int fd, const void* data, size_t n);

// --- usar el descriptor antes de pipe() ---

void bug_uso_antes_de_pipe() {
    int mi_pipe[2];
    char c;
    (void)read(mi_pipe[0], &c, 1);
    (void)pipe(mi_pipe);
}

void bien_orden(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    (void)write(mi_pipe[1], &senal, sizeof(senal));
}

// --- extremos invertidos ---

void bug_escribe_en_extremo_lectura(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    (void)write(mi_pipe[0], &senal, sizeof(senal));
}

void bug_lee_de_extremo_escritura() {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    char c;
    (void)read(mi_pipe[1], &c, 1);
}

void bien_extremos_correctos(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    (void)write(mi_pipe[1], &senal, sizeof(senal));
    char c;
    (void)read(mi_pipe[0], &c, 1);
}

// --- las mismas dos reglas, pero con read_n/write_n en vez de read/write ---

void bug_uso_antes_de_pipe_con_n() {
    int mi_pipe[2];
    char c;
    (void)read_n(mi_pipe[0], &c, 1);
    (void)pipe(mi_pipe);
}

void bug_escribe_en_extremo_lectura_con_n(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    (void)write_n(mi_pipe[0], &senal, sizeof(senal));
}

void bug_lee_de_extremo_escritura_con_n() {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    char c;
    (void)read_n(mi_pipe[1], &c, 1);
}

void bien_extremos_correctos_con_n(int senal) {
    int mi_pipe[2];
    (void)pipe(mi_pipe);
    (void)write_n(mi_pipe[1], &senal, sizeof(senal));
    char c;
    (void)read_n(mi_pipe[0], &c, 1);
}

// --- pipe() con std::array: el argumento es t.data() ---

void bug_uso_antes_de_pipe_con_array() {
    std::array<int, 2> t;
    char c;
    (void)read(t[0], &c, 1);
    (void)pipe(t.data());
}

// --- tubería que no se crea nunca ---

// SÍ debe avisar en los dos usos: tuberia_global no recibe valor en todo el
// fichero, así que sus dos elementos valen 0 (la entrada estándar).
int tuberia_global[2];

void manejadora_sin_tuberia(int senal) {
    (void)write(tuberia_global[1], &senal, sizeof(senal));
}

int espera_sin_tuberia() {
    int senal = 0;
    (void)read_n(tuberia_global[0], &senal, sizeof(senal));
    return senal;
}

// SÍ debe avisar: lo mismo con std::array.
std::array<int, 2> tuberia_array;

void manejadora_sin_tuberia_array(int senal) {
    (void)write_n(tuberia_array[1], &senal, sizeof(senal));
}

// SÍ debe avisar: array local que nunca recibe valor.
void bug_local_sin_crear() {
    int sin_crear[2];
    char c;
    (void)read(sin_crear[0], &c, 1);
}

// NO debe avisar: la tubería se crea en otra función, con .data().
std::array<int, 2> creada_en_otra;

void crea_tuberia() {
    (void)pipe(creada_en_otra.data());
}

void usa_tuberia_creada(int senal) {
    (void)write(creada_en_otra[1], &senal, sizeof(senal));
}

// NO debe avisar: los elementos reciben valor con open().
int fifo_global[2];

void abre_fifo() {
    fifo_global[0] = open("/tmp/fifo", O_RDONLY);
    fifo_global[1] = open("/tmp/fifo", O_WRONLY);
}

void escribe_fifo(int senal) {
    (void)write(fifo_global[1], &senal, sizeof(senal));
}

// NO debe avisar: el array entero se pasa a una función propia, que puede
// crear la tubería.
int pasada_entera[2];

void prepara(int fd[2]) {
    (void)pipe(fd);
}

void usa_pasada_entera(int senal) {
    prepara(pasada_entera);
    (void)write(pasada_entera[1], &senal, sizeof(senal));
}

// NO debe avisar: un elemento se pasa por referencia a una función propia,
// que le da valor.
int por_referencia[2];

void abre_por_referencia(int& fd) {
    fd = open("/tmp/fifo", O_RDONLY);
}

void usa_por_referencia() {
    char c;
    abre_por_referencia(por_referencia[0]);
    (void)read(por_referencia[0], &c, 1);
}

// SÍ debe avisar en usa_homonima_global: la llamada a pipe(homonima) de
// crea_homonima_local crea la tubería de su variable local, no la global.
int homonima[2];

void crea_homonima_local(int senal) {
    int homonima[2];
    (void)pipe(homonima);
    (void)write(homonima[1], &senal, sizeof(senal));
}

void usa_homonima_global(int senal) {
    (void)write(homonima[1], &senal, sizeof(senal));
}
