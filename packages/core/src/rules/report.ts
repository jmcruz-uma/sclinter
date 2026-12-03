import Parser from "web-tree-sitter";
import { RULES } from "./index";
import { codigoDe } from "./codigos";
import { VERSION } from "../version";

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
  opts: { isC?: boolean } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const rules = opts.isC ? RULES.filter((r) => !r.cppOnly) : RULES;

  for (const rule of rules) {
    for (const f of rule.run(tree, language)) {
      const before = code.slice(0, f.startIndex);
      const line = before.split("\n").length;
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
  opts: { isC?: boolean } = {}
): RangedFinding[] {
  const findings: RangedFinding[] = [];
  const rules = opts.isC ? RULES.filter((r) => !r.cppOnly) : RULES;

  for (const rule of rules) {
    for (const f of rule.run(tree, language)) {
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

export function formatReport(fileName: string, findings: ReportFinding[]): string {
  const lines: string[] = [];
  lines.push(`=== sclinter ${VERSION} · informe sobre ${fileName} ===`);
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
