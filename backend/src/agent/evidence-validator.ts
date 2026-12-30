/* Deterministic citation validation for future fiscal-agent responses.
 * This module does not assess the legal correctness of a cited statement.
 * It must be used before an answer is presented as verified.
 */
export interface EvidenceSource {
  id: string;
  title: string;
  url?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface EvidenceCheck {
  valid: boolean;
  referencedIds: string[];
  unknownIds: string[];
  missingReferences: boolean;
  outsideValidity: string[];
}

/** Validate citation identifiers and source validity against an explicit ISO date.
 * Dates must be YYYY-MM-DD; malformed dates fail closed.
 * A source without validity metadata is not treated as proof of current law.
 */
export function validateEvidence(answer: string, sources: readonly EvidenceSource[], asOf: string): EvidenceCheck {
  const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  if (!isDate(asOf)) throw new Error('asOf must be a valid ISO calendar date (YYYY-MM-DD)');
  const known = new Map(sources.map((s) => [s.id, s]));
  const referencedIds = [...new Set(Array.from(answer.matchAll(/\[((?:W)?\d+)\]/g), (m) => m[1]))];
  const unknownIds = referencedIds.filter((id) => !known.has(id));
  const outsideValidity = referencedIds.filter((id) => {
    const source = known.get(id);
    if (!source) return false;
    return (source.validFrom != null && (!isDate(source.validFrom) || asOf < source.validFrom)) ||
      (source.validUntil != null && (!isDate(source.validUntil) || asOf > source.validUntil));
  });
  const missingReferences = referencedIds.length === 0;
  return { valid: !missingReferences && unknownIds.length === 0 && outsideValidity.length === 0,
    referencedIds, unknownIds, missingReferences, outsideValidity };
}
