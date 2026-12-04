import { RULES } from "./index";
import { codigoDe, familiaDe } from "./codigos";

/** Una regla tal como se presenta al estudiante: código, familia y resumen. */
export interface EntradaDelCatalogo {
  codigo: string;
  familia: string;
  resumen: string;
}

/** Todas las reglas tal como se presentan al estudiante, ordenadas por código.
 * Es la única fuente del listado del --help del CLI y de la lista de reglas
 * desactivables de la extensión. */
export function catalogoPublico(): EntradaDelCatalogo[] {
  return RULES.map((r) => {
    const codigo = codigoDe(r.id);
    return { codigo, familia: familiaDe(codigo), resumen: r.resumen };
  }).sort((a, b) => a.codigo.localeCompare(b.codigo));
}
