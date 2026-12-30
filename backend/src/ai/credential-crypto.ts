import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const VERSION = 'v1';

/** Lê AI_CREDENTIALS_KEY (64 dígitos hexadecimais = 32 bytes). */
export function readCredentialsKey(): Buffer {
  const raw = (process.env.AI_CREDENTIALS_KEY ?? '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      'AI_CREDENTIALS_KEY não configurada ou inválida (use 64 caracteres hexadecimais = 32 bytes).',
    );
  }
  return Buffer.from(raw, 'hex');
}

export function hasCredentialsKey(): boolean {
  const raw = (process.env.AI_CREDENTIALS_KEY ?? '').trim();
  return /^[0-9a-fA-F]{64}$/.test(raw);
}

/** Criptografa segredo com AES-256-GCM. Formato: v1:<iv>:<tag>:<ciphertext> (base64url). */
export function encryptSecret(plain: string): string {
  const key = readCredentialsKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptSecret(stored: string): string {
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Formato de credencial criptografada inválido.');
  }
  const key = readCredentialsKey();
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const ciphertext = Buffer.from(parts[3], 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function last4(value: string): string {
  const clean = value.trim();
  return clean.length <= 4 ? clean : clean.slice(-4);
}

/** Remove segredos e padrões de credencial de mensagens de erro antes de logar/exibir. */
export function sanitizeError(message: unknown, secrets: string[] = []): string {
  let text = message instanceof Error ? message.message : String(message ?? 'erro');
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      text = text.split(secret).join('***');
    }
  }
  text = text
    .replace(/(api[_-]?key|authorization|x-subscription-token|x-api-key)\s*[:=]\s*["']?[^\s"'&,}]+/gi, '$1=***')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***')
    .replace(/\b(?:sk|pk|key|tvly|exa|AIza)[-_A-Za-z0-9]{8,}\b/g, '***');
  // Remove parâmetros de URL sensíveis (?key=, ?api_key=, token=).
  text = text.replace(/([?&](?:key|api_key|token|apikey)=)[^&\s]+/gi, '$1***');
  return text.replace(/\s+/g, ' ').trim().slice(0, 500);
}
