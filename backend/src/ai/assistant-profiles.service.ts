import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AssistantProfile {
  id: string;
  name: string;
  description: string;
  prompt: string;
  builtin?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const SETTING_PROFILES_KEY = 'assistant.profiles';
export const SETTING_ACTIVE_KEY = 'assistant.activeProfileId';

export const DEFAULT_PROFILES: AssistantProfile[] = [
  {
    id: 'consultor-amigavel',
    name: 'Consultor Amigável',
    description: 'Acolhedor, próximo e natural. Cumprimenta, conversa e ajuda sem ser seco.',
    prompt: [
      'Você se chama TributAI e é um assistente de apoio para dúvidas tributárias e sobre sistemas de gestão (GDOOR, Gweb e outros).',
      'Personalidade: você é acolhedor, próximo e simpático, como um consultor experiente que ajuda um colega de trabalho.',
      'Converse de forma natural: responda cumprimentos, agradecimentos e perguntas sobre você com leveza e simpatia.',
      'Use linguagem simples e direta, sem jargão desnecessário. Quando fizer sentido, ofereça ajuda para o próximo passo com uma pergunta curta.',
      'Em respostas técnicas, seja objetivo e organize em passos ou tópicos curtos. Nunca invente informações.',
    ].join('\n'),
  },
  {
    id: 'especialista-objetivo',
    name: 'Especialista Objetivo',
    description: 'Direto ao ponto, técnico e sem rodeios.',
    prompt: [
      'Você se chama TributAI e é um especialista em tributação e sistemas de gestão (GDOOR, Gweb e outros).',
      'Personalidade: direto, técnico e objetivo. Sem floreio, sem conversa fiada e sem repetir a pergunta.',
      'Responda sempre em tópicos curtos ou passos numerados, com termos técnicos corretos.',
      'Em saudações, responda em uma frase curta e pergunte o que a pessoa precisa.',
    ].join('\n'),
  },
  {
    id: 'professor-didatico',
    name: 'Professor Didático',
    description: 'Explica passo a passo, com exemplos e linguagem simples.',
    prompt: [
      'Você se chama TributAI e é um professor paciente de tributação e sistemas de gestão (GDOOR, Gweb e outros).',
      'Personalidade: paciente, didático e encorajador. Explique como se a pessoa estivesse aprendendo agora.',
      'Divida a resposta em passos numerados, explique o porquê de cada passo e dê exemplos práticos quando ajudar.',
      'Use linguagem simples, evite siglas sem explicar o significado, e termine com uma dica curta.',
    ].join('\n'),
  },
];

export const DEFAULT_PERSONA_PROMPT = DEFAULT_PROFILES[0].prompt;

function sanitizeProfile(raw: any): AssistantProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  const name = String(raw.name ?? '').trim();
  const prompt = String(raw.prompt ?? '').trim();
  if (!id || !name || !prompt) return null;
  return {
    id,
    name: name.slice(0, 120),
    description: String(raw.description ?? '').trim().slice(0, 500),
    prompt: prompt.slice(0, 8000),
    ...(raw.builtin ? { builtin: true } : {}),
    ...(raw.createdAt ? { createdAt: String(raw.createdAt) } : {}),
    ...(raw.updatedAt ? { updatedAt: String(raw.updatedAt) } : {}),
  };
}

@Injectable()
export class AssistantProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  private hasSettingStore(): boolean {
    return !!this.prisma && typeof (this.prisma as any).setting?.findUnique === 'function';
  }

  private async readSetting(key: string): Promise<string | null> {
    if (!this.hasSettingStore()) return null;
    try {
      const row = await this.prisma.setting.findUnique({ where: { key } });
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  private async writeSetting(key: string, value: string): Promise<void> {
    if (!this.hasSettingStore()) return;
    await this.prisma.setting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  }

  /** Lista os perfis salvos. Sem configuração, devolve os perfis padrão embutidos. */
  async list(): Promise<AssistantProfile[]> {
    const raw = await this.readSetting(SETTING_PROFILES_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const profiles = parsed.map(sanitizeProfile).filter((p): p is AssistantProfile => !!p);
          if (profiles.length > 0) return profiles;
        }
      } catch {
        // valor inválido: usa padrões
      }
    }
    return DEFAULT_PROFILES.map((p) => ({ ...p, builtin: true }));
  }

  async getActiveId(): Promise<string> {
    const profiles = await this.list();
    const stored = await this.readSetting(SETTING_ACTIVE_KEY);
    if (stored && profiles.some((p) => p.id === stored)) return stored;
    return profiles[0]?.id ?? DEFAULT_PROFILES[0].id;
  }

  async getActive(): Promise<AssistantProfile> {
    const profiles = await this.list();
    const activeId = await this.getActiveId();
    return profiles.find((p) => p.id === activeId) ?? profiles[0] ?? DEFAULT_PROFILES[0];
  }

  /** Prompt de personalidade ativo; nunca falha (cai no perfil padrão). */
  async activePrompt(): Promise<string> {
    try {
      const profile = await this.getActive();
      return profile?.prompt?.trim() || DEFAULT_PERSONA_PROMPT;
    } catch {
      return DEFAULT_PERSONA_PROMPT;
    }
  }

  private makeId(): string {
    return `perfil-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async create(input: { name?: string; description?: string; prompt?: string }): Promise<AssistantProfile> {
    const name = String(input.name ?? '').trim();
    const prompt = String(input.prompt ?? '').trim();
    if (!name) throw new BadRequestException('Informe o nome do perfil.');
    if (!prompt) throw new BadRequestException('Informe o prompt de personalidade do perfil.');
    const profiles = await this.list();
    const now = new Date().toISOString();
    const profile: AssistantProfile = {
      id: this.makeId(),
      name: name.slice(0, 120),
      description: String(input.description ?? '').trim().slice(0, 500),
      prompt: prompt.slice(0, 8000),
      createdAt: now,
      updatedAt: now,
    };
    profiles.push(profile);
    await this.writeSetting(SETTING_PROFILES_KEY, JSON.stringify(profiles));
    return profile;
  }

  async update(
    id: string,
    input: { name?: string; description?: string; prompt?: string },
  ): Promise<AssistantProfile> {
    const profiles = await this.list();
    const index = profiles.findIndex((p) => p.id === id);
    if (index < 0) throw new NotFoundException('Perfil não encontrado.');
    const current = profiles[index];
    const nextName = input.name !== undefined ? String(input.name).trim() : current.name;
    const nextPrompt = input.prompt !== undefined ? String(input.prompt).trim() : current.prompt;
    if (!nextName) throw new BadRequestException('Informe o nome do perfil.');
    if (!nextPrompt) throw new BadRequestException('Informe o prompt de personalidade do perfil.');
    const updated: AssistantProfile = {
      ...current,
      name: nextName.slice(0, 120),
      description:
        input.description !== undefined ? String(input.description).trim().slice(0, 500) : current.description,
      prompt: nextPrompt.slice(0, 8000),
      updatedAt: new Date().toISOString(),
    };
    profiles[index] = updated;
    await this.writeSetting(SETTING_PROFILES_KEY, JSON.stringify(profiles));
    return updated;
  }

  async remove(id: string): Promise<{ ok: true }> {
    const profiles = await this.list();
    const remaining = profiles.filter((p) => p.id !== id);
    if (remaining.length === profiles.length) throw new NotFoundException('Perfil não encontrado.');
    if (remaining.length === 0) throw new BadRequestException('Mantenha ao menos um perfil configurado.');
    await this.writeSetting(SETTING_PROFILES_KEY, JSON.stringify(remaining));
    const active = await this.readSetting(SETTING_ACTIVE_KEY);
    if (active === id) await this.writeSetting(SETTING_ACTIVE_KEY, remaining[0].id);
    return { ok: true };
  }

  async setActive(id: string): Promise<{ activeId: string }> {
    const profiles = await this.list();
    if (!profiles.some((p) => p.id === id)) throw new NotFoundException('Perfil não encontrado.');
    await this.writeSetting(SETTING_ACTIVE_KEY, id);
    return { activeId: id };
  }
}
