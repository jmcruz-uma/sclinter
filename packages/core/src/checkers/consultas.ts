import Parser from "web-tree-sitter";

// Helper COMPARTIDO (no es una regla): las consultas de tree-sitter, compiladas
// una sola vez. Compilar una cuesta unos 10 ms y el resultado depende solo de
// la gramática y del texto de la consulta, no del fichero que se analiza, así
// que se guarda y se reutiliza en los análisis siguientes. Es seguro porque una
// consulta compilada es inmutable, según la documentación de tree-sitter. No
// hay que llamar a delete() sobre lo que devuelve consulta().

const compiladas = new WeakMap<Parser.Language, Map<string, Parser.Query>>();

/** La consulta `texto` compilada para `language`. */
export function consulta(language: Parser.Language, texto: string): Parser.Query {
  let porTexto = compiladas.get(language);
  if (!porTexto) {
    porTexto = new Map();
    compiladas.set(language, porTexto);
  }
  let query = porTexto.get(texto);
  if (!query) {
    query = language.query(texto);
    porTexto.set(texto, query);
  }
  return query;
}
