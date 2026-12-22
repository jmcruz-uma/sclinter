import * as vscode from "vscode";
import * as path from "node:path";
import Parser from "web-tree-sitter";
import { buildRangedReport, mensajeReglasFallidas, RangedFinding } from "./rules/report";

let parser: Parser | undefined;
let cppLanguage: Parser.Language | undefined;
let diagnostics: vscode.DiagnosticCollection;
// Si una regla falla, el mensaje sale una sola vez por sesión: el mismo fallo
// se repetiría en cada guardado.
let falloMostrado = false;
// La versión de cada documento que ya se ha analizado, para no repetir el
// análisis cuando varios sucesos seguidos hablan del mismo cambio.
const analizadas = new WeakMap<vscode.TextDocument, number>();

const LANGUAGES_SOPORTADAS = new Set(["cpp", "c"]);

async function ensureParserReady(context: vscode.ExtensionContext): Promise<void> {
  if (parser && cppLanguage) return;

  await Parser.init();

  const wasmPath = vscode.Uri.joinPath(context.extensionUri, "assets", "tree-sitter-cpp.wasm").fsPath;
  cppLanguage = await Parser.Language.load(wasmPath);

  const nuevo = new Parser();
  nuevo.setLanguage(cppLanguage);
  parser = nuevo;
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
  if (!LANGUAGES_SOPORTADAS.has(document.languageId)) {
    // Puede tener avisos de antes, si se le acaba de cambiar el lenguaje.
    diagnostics.delete(document.uri);
    return;
  }
  if (!parser || !cppLanguage) return;

  analizadas.set(document, document.version);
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
  const fallidas: string[] = [];
  const alFallar = (codigo: string, error: unknown) => {
    fallidas.push(codigo);
    console.error(`Error interno de sclinter en la regla ${codigo}:`, error);
  };
  let findings: RangedFinding[];
  try {
    findings = buildRangedReport(tree, cppLanguage, {
      isC,
      desactivadas: reglasDesactivadas(document),
      alFallar,
    });
  } finally {
    tree.delete();
  }
  if (fallidas.length > 0 && !falloMostrado) {
    falloMostrado = true;
    vscode.window.showWarningMessage(mensajeReglasFallidas(fallidas.sort()));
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

/** Quita los avisos que dejan de ser ciertos sin que nadie guarde el fichero en
 * VS Code: porque se borra, se renombra o cambia desde fuera (con git, desde la
 * terminal o con otro editor). Los de un fichero que solo se cierra se
 * conservan, como hace VS Code con los errores de compilar. */
function mantenerAvisosAlDia(context: vscode.ExtensionContext, parserListo: Promise<void>): void {
  const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // Los ficheros que hay que volver a analizar esperan en una cola y se
  // atienden de uno en uno, con una pausa entre ellos: un cambio de rama de git
  // puede modificar muchos a la vez, y analizarlos seguidos bloquearía el
  // proceso que sclinter comparte con las demás extensiones.
  const cola = new Map<string, vscode.Uri>();
  let atendiendo = false;

  async function atenderCola(): Promise<void> {
    if (atendiendo) return;
    atendiendo = true;
    await parserListo;
    await pausa(300); // para juntar los sucesos seguidos de un mismo fichero
    for (const [clave, uri] of cola) {
      cola.delete(clave);
      let document: vscode.TextDocument;
      try {
        // Si no estaba abierto, al abrirlo lo analiza onDidOpenTextDocument.
        document = await vscode.workspace.openTextDocument(uri);
      } catch {
        diagnostics.delete(uri); // ya no existe o no se puede leer
        continue;
      }
      await pausa(20);
      if (document.isDirty || analizadas.get(document) === document.version) continue;
      try {
        revisarDocumento(document);
      } catch (error) {
        console.error("Error interno de sclinter al revisar un fichero:", error);
      }
    }
    atendiendo = false;
  }

  function encolar(uri: vscode.Uri): void {
    cola.set(uri.toString(), uri);
    void atenderCola();
  }

  /** Quita los avisos de un fichero, o los de todos los de una carpeta. */
  function olvidar(uri: vscode.Uri): void {
    const suyos: vscode.Uri[] = [];
    diagnostics.forEach((u) => {
      if (u.path === uri.path || u.path.startsWith(uri.path + "/")) suyos.push(u);
    });
    for (const u of suyos) diagnostics.delete(u);
  }

  const abierto = (uri: vscode.Uri) =>
    vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());

  // VS Code ya vigila por su cuenta las carpetas abiertas; esto solo se apunta
  // a sus sucesos. No añade carpetas ni consulta el disco.
  const vigia = vscode.workspace.createFileSystemWatcher("**/*");
  context.subscriptions.push(
    vigia,
    vigia.onDidDelete(olvidar),
    vigia.onDidChange((uri) => {
      if (diagnostics.get(uri)?.length) encolar(uri);
    }),
    // Un fichero abierto que se borra y se vuelve a crear, como hacen algunos
    // programas al guardar: al borrarse ha perdido sus avisos.
    vigia.onDidCreate((uri) => {
      const document = abierto(uri);
      if (!document) return;
      analizadas.delete(document);
      encolar(uri);
    }),
    // Lo que se borra o se renombra dentro de VS Code se sabe al momento.
    vscode.workspace.onDidDeleteFiles((e) => e.files.forEach(olvidar)),
    vscode.workspace.onDidRenameFiles((e) => e.files.forEach((f) => olvidar(f.oldUri))),
    // Un documento que cambia y queda sin cambios por guardar se ha recargado
    // del disco. Mientras se escribe no se analiza nada.
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (!document.isDirty && LANGUAGES_SOPORTADAS.has(document.languageId)) encolar(document.uri);
    }),
    // Fuera de una carpeta abierta no hay vigilancia, así que los avisos de un
    // fichero suelto podrían quedarse antiguos: se quitan al cerrarlo.
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (!vscode.workspace.getWorkspaceFolder(document.uri)) diagnostics.delete(document.uri);
    })
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  diagnostics = vscode.languages.createDiagnosticCollection("sclinter");
  context.subscriptions.push(diagnostics);

  // El parser se inicializa una vez, en segundo plano, al activar la
  // extensión — así el primer guardado/apertura no tiene que esperar a
  // cargar el WASM además de analizar el fichero.
  // Si no se puede cargar, se dice: sin el mensaje, la falta de avisos parecería
  // indicar que el código está bien.
  const parserListo = ensureParserReady(context).catch((error) => {
    console.error("Error interno de sclinter al arrancar:", error);
    vscode.window.showErrorMessage(
      "sclinter no ha podido arrancar por un error interno, así que no revisará ningún fichero. " +
        "Prueba a reiniciar VS Code o a reinstalar la extensión."
    );
  });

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

  mantenerAvisosAlDia(context, parserListo);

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
