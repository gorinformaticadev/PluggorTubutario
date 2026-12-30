import { Injectable } from '@nestjs/common';
import { RagService, type SearchResult, type ChatTurn } from '../rag/rag.service';
import { OrganizationsService } from '../organizations/organizations.service';

export interface FiscalInvestigationRequest {
  userId: string;
  orgId?: string | null;
  question: string;
  history?: ChatTurn[];
  /** Public, redacted query explicitly provided by the caller. Never send fiscal attachments or the raw question to the web. */
  publicWebQuery?: string;
}

export interface FiscalInvestigationResult {
  base: SearchResult[];
  web: SearchResult[];
  searchedWeb: boolean;
  evidenceAvailable: boolean;
}

/** Retrieves private ERP evidence and optional public sources independently.
 * This service does not generate legal conclusions or authorize fiscal changes.
 */
@Injectable()
export class FiscalInvestigationService {
  constructor(
    private readonly rag: RagService,
    private readonly organizations: OrganizationsService,
  ) {}

  async investigate(input: FiscalInvestigationRequest): Promise<FiscalInvestigationResult> {
    if (!input.userId?.trim()) throw new Error('Authenticated user required');
    if (!input.question?.trim()) throw new Error('Question required');
    const orgId = input.orgId?.trim() || null;
    if (orgId) await this.organizations.assertMembership(input.userId, orgId, 'USER');
    const base = await this.rag.search(input.question, undefined, input.history ?? [], {
      orgIds: orgId ? [orgId] : [],
      orgId: orgId ?? undefined,
    });
    // Explicit opt-in prevents leaking raw NF-e, client names or conversation context to web search.
    const publicQuery = input.publicWebQuery?.trim();
    if (!publicQuery) return { base, web: [], searchedWeb: false, evidenceAvailable: base.length > 0 };
    if (publicQuery.length > 300 || /[<>\r\n]/.test(publicQuery)) throw new Error('Invalid public search query');
    // Do not search web with obvious CPF/CNPJ digit sequences. Callers must redact first.
    if (/\b\d{11}\b|\b\d{14}\b|\b\d{44}\b/.test(publicQuery.replace(/[.\/-]/g, ''))) {
      throw new Error('Public query contains possible fiscal identifiers');
    }
    const web = await this.rag.searchWeb(publicQuery);
    return { base, web, searchedWeb: true, evidenceAvailable: base.length + web.length > 0 };
  }
}
