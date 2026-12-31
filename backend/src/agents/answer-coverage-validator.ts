import { validateEvidence, type EvidenceSource } from '../agent/evidence-validator';

export interface AnswerCoverage {
  valid: boolean;
  uncitedLines: number[];
  unknownReferences: string[];
}

/** Structural guard only: references are not proof that a claim is true.
 * Fail closed if no substantive cited content is present.
 */
export function validateAnswerCoverage(answer: string, sources: readonly EvidenceSource[], asOf: string): AnswerCoverage {
  const citationCheck = validateEvidence(answer, sources, asOf);
  const uncitedLines: number[] = [];
  let substantiveLines = 0;
  answer.split(/\r?\n/).forEach((line, index) => {
    const normalized = line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim();
    if (!normalized || /^#{1,6}\s+/.test(normalized)) return;
    substantiveLines += 1;
    if (!/\[(?:W)?\d+\]/.test(normalized)) uncitedLines.push(index + 1);
  });
  return {
    valid: substantiveLines > 0 && sources.length > 0 && citationCheck.valid && uncitedLines.length === 0,
    uncitedLines,
    unknownReferences: citationCheck.unknownIds,
  };
}
