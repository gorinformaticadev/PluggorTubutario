import { validateEvidence, type EvidenceSource } from '../agent/evidence-validator';

export interface AnswerCoverage {
  valid: boolean;
  uncitedLines: number[];
  unknownReferences: string[];
}

/** Structural guard only: references are not proof that a claim is true.
 * Fail closed if any substantive answer line has no valid citation.
 */
export function validateAnswerCoverage(answer: string, sources: readonly EvidenceSource[], asOf: string): AnswerCoverage {
  const citationCheck = validateEvidence(answer, sources, asOf);
  const uncitedLines: number[] = [];
  answer.split(/\r?\n/).forEach((line, index) => {
    const normalized = line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim();
    if (!normalized || /^#{1,6}\s+/.test(normalized)) return;
    if (!/\[(?:W)?\d+\]/.test(normalized)) uncitedLines.push(index + 1);
  });
  return {
    valid: citationCheck.valid && uncitedLines.length === 0,
    uncitedLines,
    unknownReferences: citationCheck.unknownIds,
  };
}
