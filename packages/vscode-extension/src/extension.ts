import * as vscode from "vscode";
import * as path from "node:path";
import Parser from "web-tree-sitter";
import { buildRangedReport, RangedFinding } from "./rules/report";

let parser: Parser | undefined;
let cppLanguage: Parser.Language | undefined;
let diagnostics: vscode.DiagnosticCollection;

const LANGUAGES_SOPORTADAS = new Set(["cpp", "c"]);

async function ensureParserReady(context: vscode.ExtensionContext): Promise<void> {
  if (parser && cppLanguage) return;

  await Parser.init();

  const wasmPath = vscode.Uri.joinPath(context.extensionUri, "assets", "tree-sitter-cpp.wasm").fsPath;
  cppLanguage = await Parser.Language.load(wasmPath);

  parser = new Parser();
  parser.setLanguage(cppLanguage);
}

/** Códigos del ajuste `sclinter.reglasDesactivadas` que se aplican a este
 * documento. El ajuste solo admite códigos válidos (la lista se estampa en el
 * manifiesto al empaquetar); si se escribe a mano uno desconocido en
 * settings.json, VS Code lo marca y aquí no tiene efecto. */
function reglasDesactivadas(document: vscode.TextDocument): string[] {
  return vscode.workspace
    .getConfiguration("sclinter", document.uri)
    .get<string[]>("reglasDesactivadas", [])
    .map((c) => c.trim().toUpperCase());
}

function revisarDocumento(document: vscode.TextDocument): void {
  if (!LANGUAGES_SOPORTADAS.has(document.languageId)) return;
  if (!parser || !cppLanguage) return;

  const code = document.getText();
  const tree = parser.parse(code);

  // isC se decide por la EXTENSIÓN REAL del fichero (igual que el CLI),
  // no por el languageId que VS Code le asigne. Motivo (decisión
  // explícita del profesor): un .c se va a compilar con gcc, no con g++,
  // sea cual sea el modo de lenguaje que el estudiante fuerce manualmente
  // en el editor — el compilador real manda, no la vista del editor.
  const isC = path.extname(document.fileName).toLowerCase() === ".c";
  // El árbol vive en la memoria de WebAssembly, que el recolector de basura no
  // limpia: hay que liberarlo a mano en cada análisis, también si una regla
  // falla. Los avisos solo llevan textos y posiciones, así que no lo necesitan.
  let findings: RangedFinding[];
  try {
    findings = buildRangedReport(tree, cppLanguage, { isC, desactivadas: reglasDesactivadas(document) });
  } finally {
    tree.delete();
  }

  const diagnosticosDelFichero: vscode.Diagnostic[] = findings.map((f) => {
    const range = new vscode.Range(
      document.positionAt(f.startIndex),
      document.positionAt(f.endIndex)
    );
    const diag = new vscode.Diagnostic(range, `(${f.codigo}) ${f.message}`, vscode.DiagnosticSeverity.Warning);
    diag.source = "sclinter";
    diag.code = f.codigo;
    return diag;
  });

  diagnostics.set(document.uri, diagnosticosDelFichero);
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  diagnostics = vscode.languages.createDiagnosticCollection("sclinter");
  context.subscriptions.push(diagnostics);

  // El parser se inicializa una vez, en segundo plano, al activar la
  // extensión — así el primer guardado/apertura no tiene que esperar a
  // cargar el WASM además de analizar el fichero.
  const parserListo = ensureParserReady(context);

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(async (document) => {
      await parserListo;
      revisarDocumento(document);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(async (document) => {
      await parserListo;
      revisarDocumento(document);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("sclinter.revisarAhora", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      await parserListo;
      revisarDocumento(editor.document);
    })
  );

  // Al cambiar las reglas desactivadas, se revisan de nuevo los ficheros
  // abiertos para que el cambio se vea sin tener que guardarlos.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (evento) => {
      if (!evento.affectsConfiguration("sclinter.reglasDesactivadas")) return;
      await parserListo;
      for (const document of vscode.workspace.textDocuments) {
        revisarDocumento(document);
      }
    })
  );

  // Revisar los ficheros .cpp/.c que ya estuvieran abiertos al activar
  // la extensión (por ejemplo, si VS Code se abre directamente sobre un
  // fichero en vez de sobre una carpeta vacía).
  parserListo.then(() => {
    for (const document of vscode.workspace.textDocuments) {
      revisarDocumento(document);
    }
  });
}

export function deactivate(): void {
  diagnostics?.dispose();
}
