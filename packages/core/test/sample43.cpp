#include <cstdio>
#include <cstdlib>
#include <string>

// Control de argc-argv-desajuste: `argc - 1` es ARITMÉTICA, no una
// comparación. Acceder a argv[1] sin validar argc NO debe disparar por
// confundir la resta con "argc comparado contra 1" (falso positivo real).
int usa_argc_en_resta(int argc, char* argv[]) {
    int num = argc - 1;
    std::string t = argv[1];
    (void)num; (void)t;
    return 0;
}

// CONTROL que SÍ debe avisar: comparación real que garantiza argv[0..1],
// pero se accede a argv[2].
int valida_argc_de_verdad(int argc, char* argv[]) {
    if (argc < 2) return 1;
    std::string a = argv[1];
    std::string b = argv[2];
    (void)a; (void)b;
    return 0;
}

// CONTROL de falso positivo (repro real de transport-performance-lab,
// server.cpp — patrón idéntico en las 5 implementaciones del repo): la
// guarda inicial es una disyunción cerrada (argc queda en [2,4]) y cada
// argv[i] posterior está bajo un `if` más estrecho que lo cubre. NINGÚN
// acceso a argv aquí debe disparar SC31.
int guardas_compuestas_ok(int argc, char* argv[]) {
    if (argc < 2 || argc > 4) return 1;
    std::string ruta = argv[1];               // argc >= 2  -> OK
    int p = 0, t = 0;
    if (argc >= 3) p = std::stoi(argv[2]);    // argc >= 3  -> OK
    if (argc == 4) t = std::stoi(argv[3]);    // argc == 4  -> OK
    (void)ruta; (void)p; (void)t;
    return 0;
}

// CONTROL que SÍ debe avisar pese a la guarda de disyunción: argc en
// [2,4] garantiza como mucho argv[0..1], pero se accede a argv[4] sin
// ninguna comprobación más estrecha.
int disyuncion_pero_se_pasa(int argc, char* argv[]) {
    if (argc < 2 || argc > 4) return 1;
    std::string x = argv[4];
    (void)x;
    return 0;
}

// CONTROL que SÍ debe avisar: el `if` que envuelve el acceso es
// demasiado flojo — `argc >= 2` no garantiza argv[2].
int if_envolvente_demasiado_flojo(int argc, char* argv[]) {
    if (argc >= 2) {
        std::string y = argv[2];
        (void)y;
    }
    return 0;
}

// PASO 0 (dos pasos: primero "¿se comprobó argc en absoluto?", luego
// lo de siempre) — CONTROL que SÍ debe avisar: `argc` no se menciona
// en ningún punto de la función, y se accede a argv[1] a ciegas.
int sin_comprobar_argc_en_absoluto(int argc, char* argv[]) {
    std::string a = argv[1];
    (void)a;
    return argc;
}

// PASO 0 — CONTROL que NO debe avisar: argv[0] (el nombre del
// programa) siempre es válido, se compruebe argc o no.
int solo_argv0_sin_comprobar(int argc, char* argv[]) {
    std::string nombre = argv[0];
    (void)nombre;
    return argc;
}

// PASO 0 — CONTROL que NO debe avisar: la función NO declara `argc`
// como parámetro propio, solo recibe `argv` (presumiblemente ya
// validado por quien la llama). Sin `argc` en el ámbito de esta
// función no hay nada que ella pudiera comprobar — exigirlo sería
// análisis interprocedural, explícitamente fuera de alcance (ver
// CLAUDE.md, límite intra-función).
void auxiliar_sin_parametro_argc(char* argv[]) {
    std::string a = argv[2];
    (void)a;
}

// CONTROL que SÍ debe avisar: la rama de la comparación avisa por pantalla
// pero no termina, así que el programa sigue y lee argv[2] aunque falten
// argumentos.
int guarda_que_no_corta(int argc, char* argv[]) {
    if (argc < 3) {
        std::puts("Uso: programa origen destino");
    }
    std::string d = argv[2];
    (void)d;
    return 0;
}

// Función propia que nunca vuelve: acaba siempre en exit().
void uso_y_sal() {
    std::puts("Uso: programa origen destino");
    std::exit(1);
}

// Función propia que avisa y vuelve: no corta el programa.
void solo_avisa() {
    std::puts("Uso: programa origen destino");
}

// CONTROL que NO debe avisar: la rama llama a una función propia que acaba
// en exit(), así que la comparación garantiza argv[0]..argv[2].
int guarda_con_funcion_que_no_vuelve(int argc, char* argv[]) {
    if (argc < 3) uso_y_sal();
    std::string d = argv[2];
    (void)d;
    return 0;
}

// CONTROL que SÍ debe avisar: la misma guarda garantiza argv[0]..argv[2],
// pero se accede a argv[3].
int guarda_con_funcion_que_no_vuelve_se_pasa(int argc, char* argv[]) {
    if (argc < 3) uso_y_sal();
    std::string d = argv[3];
    (void)d;
    return 0;
}

// CONTROL que SÍ debe avisar: la función propia de la rama vuelve, así que
// el programa sigue adelante aunque falten argumentos.
int guarda_con_funcion_que_vuelve(int argc, char* argv[]) {
    if (argc < 3) solo_avisa();
    std::string d = argv[2];
    (void)d;
    return 0;
}

// CONTROL que SÍ debe avisar: `std::string d(argv[2]);` lo analiza el
// árbol como la declaración de una función, pero es el mismo acceso a
// argv[2], y nada comprueba argc.
int construccion_entre_parentesis_sin_comprobar(int argc, char* argv[]) {
    std::string d(argv[2]);
    (void)d;
    return argc;
}

// CONTROL que NO debe avisar: la misma construcción, con argc comprobado.
int construccion_entre_parentesis_comprobada(int argc, char* argv[]) {
    if (argc != 3) return 1;
    std::string d(argv[2]);
    (void)d;
    return 0;
}

// ============================================================
// Bucles cuyo límite es argc
// ============================================================

// CONTROL que SÍ debe avisar (una sola vez, aunque haya dos accesos): con
// i < argc, en la última vuelta i vale argc - 1 y se lee argv[argc].
std::size_t bucle_menor_que_argc_con_i_mas_1(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 1; i < argc; i++) {
        total += std::string(argv[i + 1]).size();
        std::string copia = argv[i + 1];
        (void)copia;
    }
    return total;
}

// CONTROL que SÍ debe avisar: con i <= argc, se lee argv[argc] con argv[i].
std::size_t bucle_menor_o_igual_que_argc(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 1; i <= argc; i++) {
        std::string texto = argv[i];
        total += texto.size();
    }
    return total;
}

// CONTROL que SÍ debe avisar: el mismo bucle, con la construcción entre
// paréntesis.
std::size_t bucle_menor_o_igual_con_parentesis(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 1; i <= argc; ++i) {
        std::string texto(argv[i]);
        total += texto.size();
    }
    return total;
}

// CONTROL que SÍ debe avisar: argv[i + 2] llega hasta argv[argc + 1].
std::size_t bucle_que_se_pasa_dos(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 0; argc > i; i += 1) {
        std::string texto = argv[i + 2];
        total += texto.size();
    }
    return total;
}

// CONTROL que NO debe avisar: el recorrido de siempre.
std::size_t bucle_correcto(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 1; i < argc; i++) {
        std::string texto = argv[i];
        total += texto.size();
    }
    return total;
}

// CONTROL que NO debe avisar: el índice va uno por delante y el límite,
// uno por detrás.
std::size_t bucle_correcto_desplazado(int argc, char* argv[]) {
    std::size_t total = 0;
    for (std::size_t i = 0; i < (std::size_t)argc - 1; i++) {
        std::string texto = argv[i + 1];
        total += texto.size();
    }
    for (int j = 1; j <= argc - 1; j++) {
        std::string texto = argv[j];
        total += texto.size();
    }
    return total;
}

// CONTROL que NO debe avisar: el acceso adelantado está protegido por una
// comprobación de argc.
int bucle_con_opcion_protegida(int argc, char* argv[]) {
    int puerto = 0;
    for (int i = 1; i < argc; i++) {
        if (std::string(argv[i]) == "-p" && i + 1 < argc) {
            puerto = std::stoi(argv[i + 1]);
        }
    }
    return puerto;
}

// CONTROL que NO debe avisar: sizeof() no lee argv[i].
std::size_t bucle_solo_con_sizeof(int argc, char* argv[]) {
    std::size_t total = 0;
    for (int i = 1; i <= argc; i++) {
        total += sizeof(argv[i]);
    }
    return total;
}

// CONTROL que NO debe avisar: el cuerpo también avanza i, así que no se sabe
// qué valores toma.
int bucle_que_avanza_dentro(int argc, char* argv[]) {
    int puerto = 0;
    for (int i = 1; i < argc; i++) {
        if (std::string(argv[i]) == "-p") {
            puerto = std::stoi(argv[++i]);
        }
    }
    return puerto;
}
