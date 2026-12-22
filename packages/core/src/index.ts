// Punto de entrada público de @sclinter/core. Tanto el CLI como
// la extensión de VS Code consumen la herramienta a través de este
// fichero — no importan directamente de src/checkers/ ni src/rules/.
export { VERSION } from "./version";
export { CODIGOS, FAMILIAS, familiaDe, codigosValidos } from "./rules/codigos";
export { Rule, RULES } from "./rules/index";
export { EntradaDelCatalogo, catalogoPublico } from "./rules/catalogo";
export { ReportFinding, RangedFinding, OpcionesDeInforme, buildReport, buildRangedReport, formatReport, formatInformeIlegible, mensajeReglasFallidas } from "./rules/report";
