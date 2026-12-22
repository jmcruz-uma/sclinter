import Parser from "web-tree-sitter";
import { Rule, RULES } from "./index";
import { codigoDe } from "./codigos";
import { VERSION } from "../version";

/** Opciones comunes a buildReport y buildRangedReport.
 *  - `isC`: el fichero es C (extensión `.c`); se omiten las reglas exclusivas
 *    de C++.
 *  - `desactivadas`: códigos de regla (`SC41`) que no se aplican. Las reglas
 *    desactivadas no llegan a ejecutarse. La validación de los códigos la hace
 *    quien llama (CLI o extensión); aquí un código desconocido no tiene efecto.
 *  - `alFallar`: se llama con el código de cada regla que lanza una excepción,
 *    y el análisis sigue con las demás. Sin él, la excepción llega a quien
 *    llama, para que un fallo no pase nunca inadvertido. */
export interface OpcionesDeInforme {
  isC?: boolean;
  desactivadas?: readonly string[];
  alFallar?: (codigo: string, error: unknown) => void;
}

/** Las reglas que se aplican con estas opciones. */
function reglasAplicables(opts: OpcionesDeInforme) {
  const fuera = new Set(opts.desactivadas ?? []);
  return RULES.filter((r) => !(opts.isC && r.cppOnly) && !fuera.has(codigoDe(r.id)));
}

/** Los avisos de una regla, o ninguno si falla (ver `alFallar`). */
function ejecutar(
  rule: Rule,
  tree: Parser.Tree,
  language: Parser.Language,
  opts: OpcionesDeInforme
): ReturnType<Rule["run"]> {
  try {
    return rule.run(tree, language);
  } catch (error) {
    if (!opts.alFallar) throw error;
    opts.alFallar(codigoDe(rule.id), error);
    return [];
  }
}

export interface ReportFinding {
  ruleId: string;
  codigo: string;
  ruleTitulo: string;
  line: number;
  message: string;
}

export function buildReport(
  code: string,
  tree: Parser.Tree,
  language: Parser.Language,
  opts: OpcionesDeInforme = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const rules = reglasAplicables(opts);

  for (const rule of rules) {
    for (const f of ejecutar(rule, tree, language, opts)) {
      const before = code.slice(0, f.startIndex);
      // Se cuentan los tres finales de línea (\r\n, \n y un \r suelto), como
      // hacen los editores, para que el número coincida con el que ve quien
      // abre el fichero aunque mezcle finales de línea.
      const line = before.split(/\r\n|\r|\n/).length;
      findings.push({
        ruleId: rule.id,
        codigo: codigoDe(rule.id),
        ruleTitulo: rule.titulo,
        line,
        message: f.message,
      });
    }
  }

  findings.sort((a, b) => a.line - b.line);
  return findings;
}

export interface RangedFinding {
  ruleId: string;
  codigo: string;
  ruleTitulo: string;
  message: string;
  startIndex: number;
  endIndex: number;
}

/** Igual que buildReport, pero conserva startIndex/endIndex en vez de reducir a
 * un número de línea — lo necesita la extensión de VS Code para poder
 * subrayar el fragmento exacto, no solo la línea entera. */
export function buildRangedReport(
  tree: Parser.Tree,
  language: Parser.Language,
  opts: OpcionesDeInforme = {}
): RangedFinding[] {
  const findings: RangedFinding[] = [];
  const rules = reglasAplicables(opts);

  for (const rule of rules) {
    for (const f of ejecutar(rule, tree, language, opts)) {
      findings.push({
        ruleId: rule.id,
        codigo: codigoDe(rule.id),
        ruleTitulo: rule.titulo,
        message: f.message,
        startIndex: f.startIndex,
        endIndex: f.endIndex,
      });
    }
  }

  return findings;
}

/** «SC20», «SC20 y SC41», «SC03, SC20 y SC41». */
function enumeracion(codigos: readonly string[]): string {
  if (codigos.length <= 1) return codigos.join("");
  return `${codigos.slice(0, -1).join(", ")} y ${codigos[codigos.length - 1]}`;
}

/** Lo que se dice cuando alguna regla falla. El error es «interno» para que
 * nadie crea que está en el código que se analiza. */
export function mensajeReglasFallidas(codigos: readonly string[]): string {
  return codigos.length === 1
    ? `La regla ${codigos[0]} no se ha podido aplicar a este fichero por un error interno de sclinter.`
    : `Las reglas ${enumeracion(codigos)} no se han podido aplicar a este fichero por un error interno de sclinter.`;
}

export function formatReport(
  fileName: string,
  findings: ReportFinding[],
  desactivadas: readonly string[] = [],
  fallidas: readonly string[] = []
): string {
  const lines: string[] = [];
  lines.push(`=== sclinter ${VERSION} · informe sobre ${fileName} ===`);
  if (desactivadas.length > 0) {
    const lista = [...new Set(desactivadas)].sort();
    lines.push(
      lista.length === 1
        ? `Este análisis no aplica la regla ${lista[0]}.`
        : `Este análisis no aplica las reglas ${enumeracion(lista)}.`
    );
  }
  if (fallidas.length > 0) lines.push(mensajeReglasFallidas([...fallidas].sort()));
  lines.push("");

  if (findings.length === 0) {
    lines.push("Ningún aviso. La herramienta no es infalible, así que esto no garantiza");
    lines.push("que el código sea correcto.");
  } else {
    for (const f of findings) {
      lines.push(`  [línea ${f.line}] (${f.codigo}) ${f.message}`);
    }
    lines.push("");
    const n = findings.length;
    lines.push(`${n} ${n === 1 ? "aviso" : "avisos"}. Cada aviso da pistas sobre un posible error mecánico`);
    lines.push("frecuente, pero conviene revisarlo porque la herramienta no es infalible.");
  }

  return lines.join("\n");
}

/** Informe de un fichero que no se ha podido leer. Lleva la misma cabecera que
 * los demás, para que quien recorra la salida (una persona o un programa)
 * encuentre un informe por cada fichero pedido, y un pie propio que no puede
 * confundirse con «Ningún aviso». */
export function formatInformeIlegible(fileName: string, rutaDada: string): string {
  return [
    `=== sclinter ${VERSION} · informe sobre ${fileName} ===`,
    "",
    `No se puede leer el fichero «${rutaDada}». Puede que no exista o que no tengas`,
    "permiso para leerlo.",
    "",
    "Fichero sin analizar.",
  ].join("\n");
}
