#include <unistd.h>

void f(char* buffer) {
    (void)read(0, buffer, 8);
}

ssize_t read_n(int fd, void* data, size_t n);
void g(char* buffer) {
    (void)read_n(0, buffer, 8);
}
