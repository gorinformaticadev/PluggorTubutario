import { validateEvidence, type EvidenceSource } from '../agent/evidence-validator';

export interface AnswerCoverage {
  valid: boolean;
  uncitedLines: number[];
  unknownReferences: string[];
}

/** Structural guard only: citations do not prove semantic support. */
export function validateAnswerCoverage(answer: string, sources: readonly EvidenceSource[], asOf: string): AnswerCoverage {
  const citationCheck = validateEvidence(answer, sources, asOf);
  const uncitedLines: number[] = [];
  let substantiveLines = 0;
  answer.split(/\r?\n/).forEach((line, index) => {
    const normalized = line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim();
    if (!normalized || /^#{1,6}\s+/.test(normalized)) return;
    // A citation alone is not an answer. Require some actual text besides references and punctuation.
    const claim = normalized.replace(/\[(?:W)?\d+\]/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
    if (!claim) {
      uncitedLines.push(index + 1);
      return;
    }
    substantiveLines += 1;
    if (!/\[(?:W)?\d+\]/.test(normalized)) uncitedLines.push(index + 1);
  });
  return {
    valid: substantiveLines > 0 && sources.length > 0 && citationCheck.valid && uncitedLines.length === 0,
    uncitedLines,
    unknownReferences: citationCheck.unknownIds,
  };
}
