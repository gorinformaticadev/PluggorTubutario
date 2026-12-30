/* Structural citation validation; this does not prove legal correctness. */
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
  missingValidity: string[];
}

export interface EvidencePolicy {
  /** For legal conclusions, reject references without a known validity boundary. */
  requireValidityMetadata?: boolean;
}

export function validateEvidence(answer: string, sources: readonly EvidenceSource[], asOf: string, policy: EvidencePolicy = {}): EvidenceCheck {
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
  const missingValidity = policy.requireValidityMetadata ? referencedIds.filter((id) => {
    const source = known.get(id);
    return !!source && source.validFrom == null && source.validUntil == null;
  }) : [];
  const missingReferences = referencedIds.length === 0;
  return {
    valid: !missingReferences && unknownIds.length === 0 && outsideValidity.length === 0 && missingValidity.length === 0,
    referencedIds, unknownIds, missingReferences, outsideValidity, missingValidity,
  };
}
