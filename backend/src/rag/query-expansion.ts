/**
 * Expansão semântica leve para português (sem dependência externa).
 * Cada grupo relaciona termos equivalentes/abreviações usados em dúvidas
 * tributárias e de sistemas de gestão. A expansão só aumenta a recuperação
 * (recall): os termos originais continuam com peso maior.
 *
 * Inclui siglas e códigos frequentes do domínio fiscal (CST, NCM, CFOP, IBS, CBS,
 * ICMS, PIS, COFINS, etc.). O casamento é por palavra/frase inteira, evitando
 * que uma sigla curta dispare dentro de outra palavra.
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
  ['ibs', 'cbs', 'imposto sobre bens e servicos', 'contribuicao sobre bens e servicos'],
  ['cst', 'codigo de situacao tributaria', 'situacao tributaria'],
  ['csosn', 'codigo de situacao tributaria', 'simples nacional'],
  ['ncm', 'nomenclatura comum do mercosul', 'classificacao fiscal', 'codigo ncm'],
  ['cfop', 'codigo fiscal de operacoes', 'natureza da operacao'],
  ['icms', 'imposto sobre circulacao de mercadorias', 'circulacao de mercadorias'],
  ['ipi', 'imposto sobre produtos industrializados', 'produtos industrializados'],
  ['pis', 'cofins', 'contribuicao social', 'pis cofins'],
  ['iss', 'issqn', 'imposto sobre servicos', 'prestacao de servicos'],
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
    const terms = group.map((term) => normalizeTerm(term));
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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Verifica se o termo aparece como palavra/frase inteira na consulta normalizada. */
function containsTerm(normalizedQuery: string, term: string): boolean {
  if (!term) return false;
  const pattern = new RegExp(`(?:^|\\s)${escapeRegex(term)}(?:\\s|$)`);
  return pattern.test(normalizedQuery);
}

/**
 * Retorna termos de expansão para uma consulta já normalizada.
 * Detecta palavras/frases do dicionário contidas na consulta.
 */
export function expandQueryTerms(normalizedQuery: string, existingTerms: string[]): string[] {
  const expansions = new Set<string>();
  const existing = new Set(existingTerms.map((t) => normalizeTerm(t)));
  const query = normalizeTerm(normalizedQuery);
  for (const [term, aliases] of SYNONYMS) {
    if (!containsTerm(query, term)) {
      continue;
    }
    for (const alias of aliases) {
      if (existing.has(alias)) continue;
      for (const piece of alias.split(' ')) {
        if (piece.length >= 2 && !existing.has(piece)) {
          expansions.add(piece);
        }
      }
    }
  }
  return Array.from(expansions);
}

export function hasSynonym(term: string): boolean {
  return SYNONYMS.has(normalizeTerm(term));
}
