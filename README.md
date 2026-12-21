# TributAI

Assistente de inteligência artificial local para orientações tributárias (Reforma Tributária: CBS, IBS e Imposto Seletivo) e para configuração de sistemas empresariais cadastrados.

- 100% em infraestrutura própria, com Ollama e modelos locais (sem APIs pagas).
- Sem Docker, sem Kubernetes, sem exigência de GPU.
- Backend NestJS + Prisma + SQLite; frontend Next.js + TypeScript; Nginx + systemd.

## Estado atual

**Fases 1 a 8 concluídas:** instalador, autenticação/segurança, Privacy Guard, RAG + chat, atualização tributária, backup pelo painel e testes finais. Veja `RELATORIO_EXECUCAO.md`. Próxima etapa: validação em VPS real (Fase 11).

O que existe hoje no repositório:

- `install.sh` — instalador autônomo, idempotente, com `--check`, `--restore`, `--update`, `--uninstall`.
- `backend/` — API NestJS mínima com `/api/health` (banco + Ollama) e migração inicial de usuários/configurações.
- `frontend/` — página Next.js mínima que mostra o estado dos serviços.
- `deploy/` — templates de systemd e Nginx.
- `scripts/` — `backup.sh`, `restore.sh`, `update.sh`, `diagnose.sh`.
- `docs/` — documentação de instalação e relatórios.

O chat, o painel administrativo, autenticação, Privacy Guard, RAG, atualização tributária e backup completo pelo painel serão implementados nas fases seguintes, na ordem definida no plano.

## Instalação (Ubuntu/Debian, WSL2 ou VPS)

Requisitos: Ubuntu 22.04+ (ou Debian 12+), root/sudo, systemd ativo, 4 GB de RAM recomendados (mínimo 2 GB), ~5 GB livres em disco (+ espaço para o modelo).

```bash
sudo ./install.sh --check          # verifica o ambiente sem alterar nada
sudo ./install.sh                  # instalação limpa / atualização / restauração automática
sudo ./install.sh --model qwen2.5:1.5b
sudo ./install.sh --domain tributai.exemplo.com.br --email admin@exemplo.com.br
```

Em WSL2, habilite o systemd em `/etc/wsl.conf`:

```ini
[boot]
systemd=true
```

e reinicie o WSL (`wsl --shutdown`).

## Operação

```bash
sudo /opt/tributai/scripts/diagnose.sh   # diagnóstico somente leitura
sudo /opt/tributai/scripts/backup.sh     # gera backup com hash e manifesto
sudo /opt/tributai/scripts/restore.sh    # restaura o backup válido mais recente
sudo ./install.sh --update               # backup + atualização + testes (com rollback)
sudo ./install.sh --uninstall            # remove app/dados; preserva backups
sudo ./install.sh --uninstall --purge --yes  # remove tudo, inclusive backups
```

## Estrutura em produção

```
/opt/tributai/
    app/backend/ e app/frontend/
    data/database/ knowledge/ documents/ embeddings/ feedback/
    models/
    backups/
    logs/
    config/
    scripts/
```

Segredos ficam em `/opt/tributai/config/*.env` (root:tributai, 640). A senha inicial temporária do `SUPER_ADMIN` é exibida apenas ao final da instalação e gravada em `/opt/tributai/config/initial-admin.txt` (root, 600) para uso único.
