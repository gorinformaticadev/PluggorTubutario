/**
 * Expansão semântica leve para português (sem dependência externa).
 * Cada grupo relaciona termos equivalentes/abreviações usados em dúvidas
 * tributárias e de sistemas de gestão. A expansão só aumenta a recuperação
 * (recall): os termos originais continuam com peso maior.
 */

const SYNONYM_GROUPS: string[][] = [
  ['nota fiscal', 'nf', 'nfe', 'nf-e', 'nota fiscal eletronica', 'documento fiscal'],
  ['imposto', 'tributo', 'taxa', 'tributario', 'fiscal'],
  ['empresa', 'contribuinte', 'cnpj', 'negocio'],
  ['cancelar', 'cancelamento', 'cancelada', 'excluir', 'estorno'],
  ['prazo', 'vencimento', 'data limite', 'quando pagar'],
  ['certificado', 'certificado digital', 'a1', 'a3', 'e-cnpj'],
  ['simples nacional', 'das', 'mei', 'microempresa'],
  ['reforma tributaria', 'ibs', 'cbs', 'iva', 'imposto sobre valor agregado'],
  ['sped', 'escrituracao', 'efd', 'fiscal digital'],
  ['gdoor', 'gweb', 'sistema de gestao', 'erp'],
  ['declaracao', 'declarar', 'informe', 'dirf', 'dctf'],
  ['configurar', 'configuracao', 'ajustar', 'habilitar', 'parametrizar'],
  ['erro', 'falha', 'problema', 'invalido', 'rejeicao'],
  ['senha', 'acesso', 'login', 'autenticacao'],
  ['relatorio', 'consulta', 'listagem', 'extrato'],
  ['backup', 'copia de seguranca', 'restauracao'],
  ['emissao', 'emitir', 'gerar nota', 'gerar'],
  ['cliente', 'tomador', 'destinatario'],
  ['produto', 'item', 'mercadoria', 'servico'],
  ['estoque', 'inventario', 'saldo'],
  ['boleto', 'cobranca', 'titulo', 'febraban'],
  ['pagamento', 'pagar', 'liquidacao', 'baixa'],
  ['rejeicao', 'rejeitado', 'denegado', 'recusado'],
];

const normalizedGroup = (group: string[]) => group.map((term) => normalizeTerm(term));

function normalizeTerm(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SYNONYMS: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of SYNONYM_GROUPS) {
    const terms = normalizedGroup(group);
    for (const term of terms) {
      const current = map.get(term) ?? [];
      for (const other of terms) {
        if (other !== term && !current.includes(other)) {
          current.push(other);
        }
      }
      map.set(term, current);
    }
  }
  return map;
})();

/**
 * Retorna termos de expansão para uma consulta já normalizada.
 * Detecta frases do dicionário contidas na consulta.
 */
export function expandQueryTerms(normalizedQuery: string, existingTerms: string[]): string[] {
  const expansions = new Set<string>();
  const existing = new Set(existingTerms);
  for (const [term, aliases] of SYNONYMS) {
    if (!normalizedQuery.includes(term)) {
      continue;
    }
    for (const alias of aliases) {
      for (const piece of alias.split(' ')) {
        if (piece.length >= 3 && !existing.has(piece)) {
          expansions.add(piece);
        }
      }
    }
  }
  return Array.from(expansions);
}

export function hasSynonym(term: string): boolean {
  return SYNONYMS.has(term);
}
