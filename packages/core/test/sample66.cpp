// sample66 — accept-sin-close (SC44): el descriptor que devuelve accept() no
// lo cierra nadie, o en un servidor con fork() solo lo cierra el hijo.
// Las funciones mal_* SÍ deben avisar; las ok_* NO.
//
// Los casos en los que el descriptor se guarda en un array, en una estructura
// o en un conjunto de select() están en sample67: allí se avisa solo si
// ningún close() del fichero puede ser el suyo, y aquí hay close() de
// parámetros (cerrar_cliente) que sí podrían serlo.

#include <sys/socket.h>
#include <sys/wait.h>
#include <csignal>
#include <netinet/in.h>
#include <unistd.h>
#include <cstdlib>
#include <thread>

int crear_servidor(int puerto) {
    int sd = socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in dir{};
    dir.sin_family = AF_INET;
    dir.sin_port = htons(puerto);
    (void)bind(sd, (sockaddr *)&dir, sizeof(dir));
    (void)listen(sd, 5);
    return sd;
}

void atender(int c) {
    char buf[64];
    ssize_t n = read(c, buf, sizeof(buf));
    if (n > 0) (void)write(c, buf, n);
}

void cerrar_cliente(int fd) {
    close(fd);
}

void atender_y_cerrar(int c) {
    atender(c);
    cerrar_cliente(c);
}

// (a) Nunca se cierra -> SÍ avisa
void mal_nunca_se_cierra(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        atender(c);
    }
}

// (b) CONTROL: el resultado no se guarda -> no avisa. Es un valor devuelto
// que se descarta, no un descriptor que se olvida cerrar.
void ok_resultado_sin_guardar(int sd) {
    accept(sd, nullptr, nullptr);
}

// (c) Servidor con fork(): solo cierra el hijo -> SÍ avisa
void mal_solo_cierra_el_hijo(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        pid_t pid = fork();
        if (pid == 0) {
            close(sd);
            atender(c);
            close(c);
            exit(0);
        }
        waitpid(-1, nullptr, WNOHANG);
    }
}

// (d) Lo mismo con la rama del padre vacía y el hijo en el else -> SÍ avisa
void mal_solo_cierra_el_hijo_en_el_else(int sd) {
    for (;;) {
        int c;
        if ((c = accept(sd, nullptr, nullptr)) < 0) continue;
        pid_t pid = fork();
        if (pid > 0) {
        } else {
            atender_y_cerrar(c);
            exit(0);
        }
    }
}

// (e) El padre cierra después del bucle: solo cerraría el último cliente
// -> SÍ avisa
void mal_padre_cierra_despues_del_bucle(int sd) {
    int c = -1;
    for (int i = 0; i < 3; i++) {
        c = accept(sd, nullptr, nullptr);
        if (fork() == 0) {
            atender(c);
            close(c);
            exit(0);
        }
    }
    close(c);
}

// (f) Una función propia devuelve el resultado de accept(), y quien la
// llama no lo cierra -> SÍ avisa en la llamada, nombrando la función
int aceptar(int sd) {
    return accept(sd, nullptr, nullptr);
}
void mal_envoltorio_sin_cerrar(int sd) {
    int c = aceptar(sd);
    atender(c);
}

// (g) CONTROL: se cierra en la misma función -> no avisa
void ok_se_cierra(int sd) {
    int c = accept(sd, nullptr, nullptr);
    atender(c);
    close(c);
}

// (h) CONTROL: lo cierra una función propia -> no avisa
void ok_lo_cierra_una_funcion_propia(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        atender_y_cerrar(c);
    }
}

// (i) CONTROL: se cierra una copia -> no avisa
void ok_se_cierra_una_copia(int sd) {
    int c = accept(sd, nullptr, nullptr);
    int cliente = c;
    atender(cliente);
    close(cliente);
}

// (j) CONTROL: servidor con fork() en el que el padre también cierra
// -> no avisa
void ok_padre_e_hijo_cierran(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        pid_t pid = fork();
        if (pid == 0) {
            close(sd);
            atender(c);
            close(c);
            exit(0);
        } else {
            close(c);
        }
    }
}

// (k) CONTROL: cada hijo acepta por su cuenta (procesos creados por
// adelantado) -> no avisa
void ok_cada_hijo_acepta(int sd) {
    for (int i = 0; i < 4; i++) {
        if (fork() == 0) {
            while (true) {
                int c = accept(sd, nullptr, nullptr);
                atender(c);
                close(c);
            }
        }
    }
}

// (l) CONTROL: el descriptor es una variable global que se cierra en otra
// función -> no avisa
int cliente_actual;
void cerrar_actual() {
    close(cliente_actual);
}
void ok_global_cerrada_en_otra_funcion(int sd) {
    cliente_actual = accept(sd, nullptr, nullptr);
    atender(cliente_actual);
    cerrar_actual();
}

// (m) CONTROL: el descriptor se pasa a un hilo, que puede cerrarlo
// -> no avisa
void ok_pasado_a_un_hilo(int sd) {
    int c = accept(sd, nullptr, nullptr);
    std::thread t(atender_y_cerrar, c);
    t.detach();
}

// (n) CONTROL: la función envoltorio se usa bien -> no avisa
void ok_envoltorio_cerrado(int sd) {
    int c = aceptar(sd);
    atender(c);
    close(c);
}

// (o) El descriptor está en una global. Lo cierran el hijo y una manejadora
// de señal, pero la manejadora no se ejecuta una vez por cliente -> SÍ avisa
// que solo cierra el hijo
int cliente_del_hijo;
void al_terminar(int) {
    close(cliente_del_hijo);
    exit(0);
}
void mal_global_solo_la_cierra_el_hijo(int sd) {
    signal(SIGINT, al_terminar);
    while (true) {
        cliente_del_hijo = accept(sd, nullptr, nullptr);
        if (fork() == 0) {
            atender(cliente_del_hijo);
            close(cliente_del_hijo);
            exit(0);
        }
    }
}

// (p) CONTROL: global que el padre cierra llamando a una función propia que
// no la recibe como parámetro -> no avisa
int cliente_del_padre;
void cerrar_cliente_del_padre() {
    close(cliente_del_padre);
}
void ok_global_la_cierra_tambien_el_padre(int sd) {
    while (true) {
        cliente_del_padre = accept(sd, nullptr, nullptr);
        if (fork() == 0) {
            atender(cliente_del_padre);
            exit(0);
        }
        cerrar_cliente_del_padre();
    }
}

// (q) Solo se cierra después del bucle, sin fork(): cada vuelta pisa el
// descriptor anterior -> SÍ avisa
void mal_cierra_despues_del_bucle(int sd) {
    int c;
    while ((c = accept(sd, nullptr, nullptr))) {
        atender(c);
    }
    close(c);
}

// (r) Lo mismo con una salida por error dentro del bucle, que no impide que
// el bucle vuelva a aceptar cuando accept() va bien -> SÍ avisa
void mal_cierra_despues_del_bucle_con_salida_por_error(int sd) {
    int c = -1;
    for (int i = 0; i < 3; i++) {
        c = accept(sd, nullptr, nullptr);
        if (c < 0) return;
        atender(c);
    }
    close(c);
}

// (s) Servidor con fork() en el que el hijo no cierra y el padre solo cierra
// después del bucle -> SÍ avisa que solo se cierra después del bucle
void mal_fork_cierra_despues_del_bucle(int sd) {
    int c = -1;
    for (int i = 0; i < 3; i++) {
        c = accept(sd, nullptr, nullptr);
        if (fork() == 0) {
            atender(c);
            exit(0);
        }
    }
    close(c);
}

// (t) CONTROL: el bucle solo repite mientras accept() falla -> no avisa
void ok_reintenta_mientras_falla(int sd) {
    int c;
    do {
        c = accept(sd, nullptr, nullptr);
    } while (c < 0);
    atender(c);
    close(c);
}

// (u) CONTROL: el bucle sale en cuanto accept() va bien -> no avisa
void ok_sale_al_aceptar(int sd) {
    int c;
    while (true) {
        c = accept(sd, nullptr, nullptr);
        if (c >= 0) break;
    }
    atender(c);
    close(c);
}

// (v) CONTROL: se aceptan diez clientes guardados en un array y se cierran
// todos al final -> no avisa
void ok_diez_clientes_en_un_array(int sd) {
    int clientes[10];
    for (int i = 0; i < 10; i++) {
        clientes[i] = accept(sd, nullptr, nullptr);
    }
    for (int i = 0; i < 10; i++) {
        atender(clientes[i]);
        close(clientes[i]);
    }
}

// --- Los close() que no dejan seguir al bucle, y los que no se ejecutan ---

// (w) Solo se cierra en las ramas de error, que salen de la función: en una
// vuelta normal el bucle vuelve a aceptar sin cerrar -> SÍ avisa
void mal_solo_cierra_en_los_errores(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        if (c < 0) {
            close(c);
            return;
        }
        char buf[4];
        if (read(c, buf, sizeof(buf)) < 0) {
            close(c);
            exit(1);
        }
    }
}

// (x) CONTROL: después del close() viene un break, y el bucle ya no vuelve a
// aceptar, así que nada pisa el descriptor -> no avisa
void ok_cierra_antes_de_un_break(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        char buf[4];
        ssize_t n = read(c, buf, sizeof(buf));
        if (n < 0) {
            close(c);
            break;
        }
    }
}

// (y) CONTROL: el break que sigue al close() sale del bucle que lee, no del
// que acepta -> no avisa
void ok_break_del_bucle_que_lee(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        while (true) {
            char buf[4];
            ssize_t n = read(c, buf, sizeof(buf));
            if (n <= 0) {
                close(c);
                break;
            }
        }
    }
}

// (z) CONTROL: después del close() viene un continue, y la vuelta sigue
// -> no avisa
void ok_cierra_y_continua(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        char buf[4];
        if (read(c, buf, sizeof(buf)) <= 0) {
            close(c);
            continue;
        }
        atender(c);
        close(c);
    }
}

// (aa) Se acepta un solo cliente antes de un bucle infinito del que solo se
// sale con return, y el close() de después no se ejecuta nunca -> SÍ avisa
int mal_cierre_detras_de_un_bucle_infinito(int sd) {
    int c = accept(sd, nullptr, nullptr);
    while (1) {
        char buf[4];
        if (read(c, buf, sizeof(buf)) <= 0) return 1;
    }
    close(c);
    return 0;
}

// (ab) CONTROL: del bucle infinito se sale con break, y el close() sí se
// ejecuta -> no avisa
void ok_bucle_infinito_con_break(int sd) {
    int c = accept(sd, nullptr, nullptr);
    for (;;) {
        char buf[4];
        if (read(c, buf, sizeof(buf)) <= 0) break;
    }
    close(c);
}

// (ac) CONTROL: tras el primer cliente se cierra y se sale de la función con
// un return que está en el bucle de dentro; el de fuera no vuelve a aceptar
// -> no avisa
int ok_return_en_el_bucle_de_dentro(int sd) {
    while (true) {
        bool fin = false;
        while (!fin) {
            int c = accept(sd, nullptr, nullptr);
            if (c < 0) return 1;
            atender(c);
            close(c);
            return 0;
        }
    }
}

// (ad) CONTROL: cada hijo acepta a su cliente, lo cierra y termina con
// exit(); en el hijo es el camino normal, no un caso de error -> no avisa.
// Aquí sí avisa fork-antes-de-accept (SC52), porque es justo su caso.
void ok_cada_hijo_acepta_cierra_y_termina(int sd) {
    while (true) {
        pid_t pid = fork();
        if (pid < 0) exit(1);
        if (pid == 0) {
            int c = accept(sd, nullptr, nullptr);
            if (c < 0) exit(1);
            atender(c);
            close(c);
            exit(0);
        }
        (void)waitpid(pid, nullptr, 0);
    }
}

// (ae) Después del accept() hay un bucle infinito sin break, así que el
// close() de después no se ejecuta nunca y el bucle de fuera no vuelve a
// aceptar; el otro close() solo se hace antes de un return -> SÍ avisa
int mal_bucle_interior_sin_salida(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        if (c < 0) {
            close(c);
            return 1;
        }
        while (1) {
            char buf[4];
            if (read(c, buf, sizeof(buf)) <= 0) return 1;
        }
        close(c);
    }
}

// (af) CONTROL: del bucle interior se sale con break, el close() se ejecuta
// y el bucle de fuera vuelve a aceptar -> no avisa
void ok_bucle_interior_con_break(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        while (1) {
            char buf[4];
            if (read(c, buf, sizeof(buf)) <= 0) break;
        }
        close(c);
    }
}

// (ag) CONTROL: el padre termina después de crear al hijo, así que no vuelve
// a aceptar ni acumula descriptores -> no avisa
void ok_el_padre_termina(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        if (c < 0) exit(1);
        pid_t pid = fork();
        if (pid == 0) {
            atender(c);
            close(c);
            exit(0);
        } else if (pid > 0) {
            exit(0);
        }
    }
}

// (ah) CONTROL: el padre espera al hijo y sale de la función -> no avisa
void ok_el_padre_espera_y_sale(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        if (fork() == 0) {
            atender(c);
            close(c);
            exit(0);
        }
        wait(nullptr);
        return;
    }
}

// (ai) CONTROL: el padre sale del bucle con break -> no avisa
void ok_el_padre_sale_con_break(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        pid_t pid = fork();
        if (pid == 0) {
            atender(c);
            close(c);
            exit(0);
        } else {
            break;
        }
    }
    wait(nullptr);
}

// (aj) El exit() es solo para cuando falla fork(): en una vuelta normal, el
// padre vuelve a aceptar -> SÍ avisa
void mal_solo_sale_si_falla_fork(int sd) {
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        pid_t pid = fork();
        if (pid < 0) exit(1);
        if (pid == 0) {
            atender(c);
            close(c);
            exit(0);
        }
        wait(nullptr);
    }
}

// (ak) El padre solo termina si se cumple otra condición -> SÍ avisa
void mal_el_padre_sale_a_veces(int sd) {
    int clientes = 0;
    while (true) {
        int c = accept(sd, nullptr, nullptr);
        pid_t pid = fork();
        if (pid == 0) {
            atender(c);
            close(c);
            exit(0);
        } else {
            wait(nullptr);
            if (++clientes == 100) exit(0);
        }
    }
}

// (al) El break del padre sale del bucle de dentro, pero el de fuera vuelve a
// aceptar -> SÍ avisa
void mal_break_con_otro_bucle_fuera(int sd) {
    while (true) {
        while (true) {
            int c = accept(sd, nullptr, nullptr);
            pid_t pid = fork();
            if (pid == 0) {
                atender(c);
                close(c);
                exit(0);
            } else {
                break;
            }
        }
        wait(nullptr);
    }
}

int main() {
    int sd = crear_servidor(5000);
    ok_se_cierra(sd);
    close(sd);
    return 0;
}
