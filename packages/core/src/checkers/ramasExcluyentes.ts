import Parser from "web-tree-sitter";

/** ¿El rango de `a` contiene al de `n`? */
export function contiene(a: Parser.SyntaxNode, n: Parser.SyntaxNode): boolean {
  return n.startIndex >= a.startIndex && n.endIndex <= a.endIndex;
}

/** Rama de `ifStmt` en la que cae `node`: "cons" (then), "alt" (else, que
 * en una cadena else-if envuelve al if siguiente CON su condición) o null. */
export function ramaDe(ifStmt: Parser.SyntaxNode, node: Parser.SyntaxNode): "cons" | "alt" | null {
  const cons = ifStmt.childForFieldName("consequence");
  const alt = ifStmt.childForFieldName("alternative");
  if (cons && contiene(cons, node)) return "cons";
  if (alt && contiene(alt, node)) return "alt";
  return null;
}

/** ¿Están `a` y `b` en ramas DISTINTAS del MISMO if/else (incluidas las
 * cadenas else-if y un if anidado dentro del else)? Entonces nunca se
 * ejecutan los dos en la misma pasada.
 *
 * Es una comprobación puramente LÉXICA de ancestros, no un modelado de
 * flujo de control: solo descarta ramas hermanas del mismo if/else. Un nodo
 * dentro de un `if` y otro que viene DESPUÉS del if completo no son
 * excluyentes. */
export function ramasMutuamenteExcluyentes(a: Parser.SyntaxNode, b: Parser.SyntaxNode): boolean {
  let n: Parser.SyntaxNode | null = a;
  while (n) {
    const p: Parser.SyntaxNode | null = n.parent;
    if (p?.type === "if_statement") {
      const rA = ramaDe(p, a);
      const rB = ramaDe(p, b);
      if (rA && rB && rA !== rB) return true;
    }
    n = p;
  }
  return false;
}
