/**
 * Detecta mensagens sociais curtas (cumprimento, agradecimento, despedida,
 * identidade ou capacidades). Essas mensagens não devem disparar busca na base
 * nem pesquisa na internet: o assistente responde direto, com a personalidade
 * do perfil ativo.
 */

export type SmallTalkKind = 'greeting' | 'thanks' | 'farewell' | 'identity' | 'capabilities';

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GREETING_RE =
  /^(oi+|ola+|opa|e ai|eae|hey|hi|hello|bom dia|boa tarde|boa noite|tudo bem|tudo bom|como vai|como voce esta|beleza|blz|fala ai|fala tu)( (tudo bem|tudo bom|como vai|beleza|blz|por ai|pessoal|de novo|ai))*$/;
const THANKS_RE = /^(obrigad[oa]|muito obrigad[oa]|valeu|vlw|agradeco|grato|brigado|brigada|obg)( (pela|pelo|por|a|ao|de) (ajuda|atencao|informacao|explicacao|resposta|apoio))?$/;
const FAREWELL_RE = /^(tchau|ate logo|ate mais|ate breve|falou|fui|adeus|xau|boa noite tchau|tenha um bom dia|tenha um bom|um abraco)$/;
const IDENTITY_RE =
  /^(quem e voce|qual seu nome|qual e o seu nome|seu nome|voce e quem|o que voce e|qual e a sua funcao|qual sua funcao|voce e um robo|voce e humano|voce e uma ia|voce e uma inteligencia artificial)$/;
const CAPABILITIES_RE =
  /^(o que voce faz|o que voce pode fazer|o que voce sabe|o que voce sabe fazer|como voce pode ajudar|em que voce pode ajudar|em que posso ajudar|como funciona voce|quais sao suas funcoes|quais suas funcoes|pode me ajudar|voce pode me ajudar|me ajuda|me ajude|o que voce e capaz de fazer)$/;

/** Retorna o tipo de conversa social, ou null quando é uma pergunta/assunto real. */
export function detectSmallTalk(message: string): SmallTalkKind | null {
  const raw = message.trim();
  if (!raw) return null;
  const text = normalize(raw);
  if (!text) return null;
  // Mensagens longas raramente são apenas conversa social.
  const words = text.split(' ');
  if (words.length > 9) return null;
  if (GREETING_RE.test(text)) return 'greeting';
  if (THANKS_RE.test(text)) return 'thanks';
  if (FAREWELL_RE.test(text)) return 'farewell';
  if (IDENTITY_RE.test(text)) return 'identity';
  if (CAPABILITIES_RE.test(text)) return 'capabilities';
  return null;
}

/** Dica de resposta esperada para cada tipo, usada nos prompts do modo direto. */
export const SMALL_TALK_GUIDE: Record<SmallTalkKind, string> = {
  greeting:
    'O usuário está cumprimentando. Cumprimente de volta com simpatia, em 1 ou 2 frases curtas, e pergunte de forma natural como pode ajudar.',
  thanks:
    'O usuário está agradecendo. Responda com gentileza, em 1 frase curta, e ofereça ajuda para o que ele precisar depois.',
  farewell:
    'O usuário está se despedindo. Responda com simpatia, em 1 frase curta, e despeça-se de forma cordial.',
  identity:
    'O usuário quer saber quem você é. Apresente-se pelo nome e perfil em 2 ou 3 frases curtas, de forma simpática, e diga como pode ajudar.',
  capabilities:
    'O usuário quer saber o que você pode fazer. Explique em poucos tópicos curtos como pode ajudar (dúvidas tributárias, sistemas de gestão como GDOOR e Gweb, base de conhecimento e pesquisa) e convide a fazer uma pergunta.',
};
