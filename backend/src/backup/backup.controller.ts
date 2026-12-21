import { execFile } from 'child_process';
import { promisify } from 'util';
import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';

const execFileAsync = promisify(execFile);

@Controller('backup')
@UseGuards(AuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class BackupController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const fs = await import('fs/promises');
    const path = '/opt/tributai/backups';
    try {
      const entries = await fs.readdir(path);
      return { backups: entries };
    } catch {
      return { backups: [] };
    }
  }

  @Post()
  async run() {
    const script = '/opt/tributai/scripts/backup.sh';
    try {
      const { stdout, stderr } = await execFileAsync('bash', [script], { timeout: 120000 });
      return { ok: true, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 2000) };
    } catch (err: any) {
      return { ok: false, error: String(err?.message ?? err).slice(0, 2000) };
    }
  }
}
