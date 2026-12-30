import { Injectable } from '@nestjs/common';

export interface PrivacyMatch {
  type: string;
  original: string;
  masked: string;
}

const PATTERNS: { type: string; regex: RegExp; mask: (m: string) => string }[] = [
  {
    type: 'CPF',
    regex: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
    mask: (m) => '***.***.***-**',
  },
  {
    type: 'CNPJ',
    regex: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g,
    mask: (m) => '**.***.***/****-**',
  },
  {
    type: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    mask: (m) => '[email mascarado]',
  },
  {
    type: 'PHONE',
    regex: /\b(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?\d{4,5}-?\d{4}\b/g,
    mask: (m) => '[telefone mascarado]',
  },
  {
    type: 'CARD',
    regex: /\b(?:\d[ -]*?){13,16}\b/g,
    mask: (m) => '[cartão mascarado]',
  },
  {
    type: 'RG',
    regex: /\b\d{1,2}\.?\d{3}\.?\d{3}-?[0-9Xx]\b/g,
    mask: (m) => '[rg mascarado]',
  },
];

@Injectable()
export class PrivacyService {
  /** Detecta e retorna as ocorrências sensíveis em um texto. */
  detect(text: string): PrivacyMatch[] {
    if (typeof text !== 'string' || !text) return [];
    const matches: PrivacyMatch[] = [];
    for (const p of PATTERNS) {
      p.regex.lastIndex = 0;
      const found = text.match(p.regex);
      if (found) {
        for (const f of found) {
          matches.push({ type: p.type, original: f, masked: p.mask(f) });
        }
      }
    }
    return matches;
  }

  /** Mascara dados sensíveis no texto, retornando o texto seguro. */
  mask(text: string): { masked: string; matches: PrivacyMatch[] } {
    if (typeof text !== 'string' || !text) return { masked: text, matches: [] };
    const matches = this.detect(text);
    let masked = text;
    for (const p of PATTERNS) {
      p.regex.lastIndex = 0;
      masked = masked.replace(p.regex, (m) => p.mask(m));
    }
    return { masked, matches };
  }

  /** Verifica se o texto contém dados sensíveis. */
  hasSensitive(text: string): boolean {
    if (typeof text !== 'string' || !text) return false;
    return PATTERNS.some((p) => {
      p.regex.lastIndex = 0;
      return p.regex.test(text);
    });
  }
}
