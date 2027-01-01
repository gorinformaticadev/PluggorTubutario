import { detectSmallTalk } from '../ai/small-talk';

export type DecisionIntent =
  | 'social'
  | 'general'
  | 'internal'
  | 'tax'
  | 'external'
  | 'operations'
  | 'insufficient';

export type DecisionRoute =
  | 'direct'
  | 'general'
  | 'internal-first'
  | 'web-first'
  | 'clarify';

export interface DecisionPlan {
  intent: DecisionIntent;
  route: DecisionRoute;
  clarification?: string;
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const TAX_TERMS = /\b(cst|csosn|ncm|cfop|icms|ibs|cbs|iss|issqn|ipi|pis|cofins|tribut|fiscal|legislac|aliquota|imposto|nota fiscal|nf-e|nfe|reforma tributaria)\b/;
const CURRENT_TERMS = /\b(vigente|atual|atualmente|hoje|ultima versao|mais recente|nova lei|mudanca|alteracao|publicad|revogad|em vigor|legislac|lei|decreto|portaria|instrucao normativa|pesquise|pesquisa na internet|pesquisa na web|fontes oficiais)\b/;
const INTERNAL_TERMS = /\b(minha empresa|nossa empresa|minha organizacao|nossa organizacao|processo interno|base interna|nosso sistema|configuracao interna|documento cadastrado|documentacao cadastrada|pluggor|tributai)\b/;
const OPERATION_TERMS = /\b(configur|integrac|instal|conectar|cadastro|parametriz|gdoor|gweb|sistema|api|provedor|usuario|permissao)\b/;
const TAX_CODE_QUESTION = /\b(qual|que)\s+(?:o\s+)?(?:cst|ncm|cfop)\s+(?:devo|uso|utilizo|usar|utilizar|informar|aplicar)\b/;
const PRODUCT_CONTEXT = /\b(produto|mercadoria|servico|operacao|entrada|saida|venda|compra|finalidade|origem|destino|estado|uf|descricao|ncm|cest)\b/;

export class DecisionEngine {
  classify(message: string): DecisionPlan {
    const text = normalize(message).replace(/\s+/g, ' ').trim();
    if (!text) {
      return { intent: 'insufficient', route: 'clarify', clarification: 'Descreva sua dúvida para eu poder ajudar.' };
    }
    if (detectSmallTalk(message)) return { intent: 'social', route: 'direct' };

    if (TAX_CODE_QUESTION.test(text) && !PRODUCT_CONTEXT.test(text)) {
      return {
        intent: 'insufficient',
        route: 'clarify',
        clarification: 'Para orientar sobre CST, NCM ou CFOP, preciso da descrição e finalidade do produto ou serviço, da operação e das UFs de origem e destino.',
      };
    }

    const explicitResearch = /\b(pesquise|pesquisa|consulte|verifique)\b.*\b(internet|web|site|fonte|atual|vigente|oficial)\b/.test(text);
    const timeSensitive = CURRENT_TERMS.test(text);
    if (explicitResearch || timeSensitive) {
      return { intent: TAX_TERMS.test(text) ? 'tax' : 'external', route: 'web-first' };
    }
    if (INTERNAL_TERMS.test(text)) return { intent: 'internal', route: 'internal-first' };
    if (OPERATION_TERMS.test(text)) return { intent: 'operations', route: 'internal-first' };
    if (TAX_TERMS.test(text)) return { intent: 'tax', route: 'internal-first' };

    if (/^(o que e|o que significa|defina|explique|quem foi|onde fica|qual (?:e )?a capital)\b/.test(text)) {
      return { intent: 'general', route: 'general' };
    }

    return { intent: 'internal', route: 'internal-first' };
  }
}
