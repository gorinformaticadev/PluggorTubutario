# TributAI

Assistente de inteligência artificial local para orientações tributárias (Reforma Tributária: CBS, IBS e Imposto Seletivo) e para configuração de sistemas empresariais cadastrados.

- 100% em infraestrutura própria, com Ollama e modelos locais (sem APIs pagas).
- Sem Docker, sem Kubernetes, sem exigência de GPU.
- Backend NestJS + Prisma + SQLite; frontend Next.js + TypeScript; Nginx + systemd.

## Estado atual

**Fases 1 a 8 e Fase 11 (validação em VPS real) concluídas.** Veja `RELATORIO_EXECUCAO.md` para os testes e evidências.

O que existe no repositório:

- `install.sh` — instalador autônomo, idempotente, com `--check`, `--restore`, `--update`, `--uninstall` e `--purge`, HTTPS via Certbot e rollback automático em falha de atualização.
- `backend/` — API NestJS: saúde, autenticação por sessão (cookie `HttpOnly`), troca obrigatória de senha, bloqueio após 5 falhas, limite de tentativas por IP, gestão de usuários, Privacy Guard, documentos com RAG, chat com Ollama, painel administrativo, feed de atualizações tributárias e backup pelo painel.
- `frontend/` — Next.js: login, troca de senha, aceite dos Termos de Uso e Privacidade (LGPD) no primeiro acesso, painel, chat, documentos, atualizações, usuários e backup.
- `deploy/` — templates de systemd e Nginx.
- `scripts/` — `backup.sh`, `restore.sh`, `update.sh`, `diagnose.sh`, `test-all.sh`.
- `docs/` — documentação de instalação e relatórios.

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
sudo /opt/tributai/scripts/diagnose.sh   # diagnóstico somente leitura (ciente de HTTPS)
sudo /opt/tributai/scripts/backup.sh     # gera backup com hash e manifesto
sudo /opt/tributai/scripts/restore.sh    # restaura o backup válido mais recente
sudo ./install.sh --update               # backup + atualização + testes (com rollback)
sudo ./install.sh --uninstall            # remove app/dados; preserva backups
sudo ./install.sh --uninstall --purge --yes  # remove tudo, inclusive backups
```

No `--update`, o domínio é recuperado de `/opt/tributai/config/install.json` e o HTTPS é reaplicado com o certificado existente (não é preciso repetir `--domain`/`--email`). Quando o HTTPS está ativo, os testes do instalador e o `diagnose.sh` acessam o Nginx por `https://<domínio>` com `--resolve` para `127.0.0.1`.

O backup pelo painel (`/backup`, restrito a `SUPER_ADMIN`) executa `/opt/tributai/scripts/backup.sh` como o usuário do serviço `tributai`; o diretório `/opt/tributai/backups` pertence a `tributai:tributai` (700) e os arquivos são criados com permissão 600.

## Desenvolvimento local

Para desenvolver e testar sem atualizar o VPS:

```bash
ollama pull qwen2.5:1.5b     # uma vez; modelo local para o chat
bash scripts/dev.sh          # sobe backend (3001) e frontend (3000) com recarga automática
```

Acesse `http://127.0.0.1:3000`. O script cria o banco local em `.dev/tributai.db`, aplica as migrations e, se o banco estiver vazio, cria o administrador local (`5500000000000` / `DevLocal123!`, configurável por `DEV_ADMIN_PHONE` e `DEV_ADMIN_PASSWORD`). Logs e configuração local ficam em `.dev/`, que não é versionado. O frontend recarrega ao salvar; o backend recompila e reinicia com `tsc --watch` + `node --watch`. Encerre com `Ctrl+C`.

## Base de conhecimento e leitura de links

Na página **Conhecimento** (`/documentos`), o administrador pode cadastrar documentos de dois tipos: `Conhecimento` e `Atualização tributária`.

- **Conteúdo digitado**: cole o texto no campo Conteúdo. Ele é dividido em trechos e indexado para busca.
- **Link (http/https)**: informe o link em Fonte (ou no Conteúdo). O backend lê a página, extrai o texto principal e também lê páginas relacionadas do mesmo site (artigos, subcategorias, versões) dentro de limites configuráveis. Cada trecho guarda o título e a URL da página de origem. O campo Conteúdo fica opcional e serve como anotação.
- **Sincronização**: cada documento com link tem o botão **Sincronizar link**; o botão **Sincronizar todos os links** relê todos os links cadastrados. A data da última leitura, o número de páginas lidas e o último erro aparecem no cartão do documento.
- **Limites** (variáveis de ambiente opcionais): `LINK_MAX_PAGES` (padrão 18 páginas por link), `LINK_MAX_CHARS` (padrão 150000 caracteres por link) e `LINK_PAGE_CHARS` (padrão 12000 caracteres por página).
- **Segurança**: somente links públicos http/https são aceitos. Endereços locais/privados, redirecionamentos para a rede interna, arquivos binários e páginas muito grandes são bloqueados (proteção SSRF). O Privacy Guard mascara CPF, CNPJ, e-mail, telefone, cartão e RG antes de armazenar.
- **Páginas que dependem de JavaScript ou exigem login** não retornam texto útil; nesse caso o sistema mostra um erro claro e o administrador pode colar o conteúdo manualmente.

O chat busca os trechos mais relevantes da base (busca lexical BM25 em português, com normalização de acentos, remoção de palavras vazias e radicalização simples) e responde somente com base nesses trechos, citando as fontes. Se a pergunta citar um código/numero ausente da base ou não houver trecho relevante, o chat informa que não encontrou a informação. Embeddings semânticos são opcionais: defina `OLLAMA_EMBED_MODEL` com um modelo de embeddings disponível no Ollama (ex.: `nomic-embed-text`) para somar a busca vetorial à lexical; sem isso, a busca lexical continua funcionando.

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
