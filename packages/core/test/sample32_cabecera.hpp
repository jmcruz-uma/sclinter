// Cabecera auxiliar de sample32: hace de fichero de definiciones comunes
// incluido por el cliente y el servidor, que la regla no ve al analizar
// sample32.cpp.
#ifndef SAMPLE32_CABECERA_HPP
#define SAMPLE32_CABECERA_HPP
#include <bit>
const bool ES_LITTLE_CABECERA = std::endian::native == std::endian::little;
#endif
