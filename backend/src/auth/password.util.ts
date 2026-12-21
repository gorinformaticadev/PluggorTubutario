import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';

export const BCRYPT_ROUNDS = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateTemporaryPassword(): string {
  for (;;) {
    const candidate = randomBytes(12).toString('base64url');
    if (/[A-Za-z]/.test(candidate) && /[0-9]/.test(candidate)) {
      return candidate;
    }
  }
}

export function normalizePhone(input: string): string {
  return String(input ?? '').replace(/\D/g, '');
}

export function isValidPhone(phone: string): boolean {
  return phone.length >= 10 && phone.length <= 15;
}

export function passwordPolicyError(password: string, phone: string): string | null {
  if (typeof password !== 'string') {
    return 'Senha inválida.';
  }
  if (password.length < 12) {
    return 'A senha deve ter pelo menos 12 caracteres.';
  }
  if (password.length > 128) {
    return 'A senha deve ter no máximo 128 caracteres.';
  }
  if (!/[A-Za-z]/.test(password)) {
    return 'A senha deve conter pelo menos uma letra.';
  }
  if (!/[0-9]/.test(password)) {
    return 'A senha deve conter pelo menos um número.';
  }
  if (phone && password.includes(phone)) {
    return 'A senha não pode conter o telefone do usuário.';
  }
  return null;
}
