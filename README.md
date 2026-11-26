# Ponto Escala

Aplicação móvel instalável como **PWA** para acompanhar a sua escala mensal, registar o ponto diário, receber lembretes no telemóvel e consultar relatórios de horas trabalhadas.

- **Idioma:** Português de Portugal (`pt-PT`)
- **Fuso horário:** `Europe/Lisbon` (com suporte às mudanças da hora de verão/inverno; instantes guardados em UTC)
- **Privacidade:** Contas individuais com verificação de sessão e propriedade no servidor. Apenas a escala aprovada da própria pessoa é guardada (a fotografia original e os nomes dos colegas não são persistidos na base de dados).

---

## Funcionalidades implementadas

1. **Contas individuais e autenticação** (`/entrar`)
   - Registo, início e fim de sessão com cookies `HttpOnly` e palavras-passe cifradas com `scrypt`.
   - Isolamento estrito por utilizador em todas as rotas de importação, marcação, correção, relatórios e exportação.
2. **Importar a escala** (`/importar`)
   - Câmara do telemóvel, carregamento de **JPG, PNG ou PDF** (com seleção de página em PDFs multipágina) ou preenchimento manual com a legenda.
   - Pré-visualização com **rotação** e **recorte/alinhamento da grelha**, seleção da linha diretamente na imagem ou por lista.
   - Leitura local no navegador (deteção de grelha + classificação de cor em espaço CIE Lab normalizado à luz + OCR local opcional com `tesseract.js`, sem depender de APIs de IA pagas).
   - Suporte completo à legenda de turnos (Bege, Verde, Azul INF., Amarelo, Castanho, Verde-claro/Descanso, Roxo/Férias, `**` Colaborador de recurso), preservação das anotações `1` e `3` para revisão, visibilidade da nota das 37h/semana (-6 min/dia) sem alterar horários automaticamente, e comparação de diferenças ao reimportar preservando os pontos já marcados.
   - Inclui uma **folha de demonstração fictícia (Dezembro 2026)** para testar o fluxo completo sem dados reais.
3. **Hoje e Agenda** (`/hoje`, `/agenda`)
   - Turno previsto, próxima ação e marcações do dia (`Entrada`, `Início do almoço / intervalo`, `Retorno`, `Saída`, além de pausas adicionais dentro do turno quando ativadas).
   - Proteção contra duplo toque (idempotência na interface e na base de dados).
   - Marcação antecipada/tardia, registo de esquecimentos e correções que conservam a hora original e o motivo.
   - Indicação clara de ações **Em falta** e repetição em caso de falha de rede.
4. **Relatórios** (`/relatorios`)
   - Filtro por mês ou intervalo de datas.
   - Cálculo de horas reais apenas a partir de pares válidos (excluindo intervalos de almoço e pausas adicionais) e destaque visual dos dias com ponto incompleto.
   - Exportação **CSV** (formato português `DD/MM/YYYY`, separador `;`, compatível com Excel) e vista otimizada para **Imprimir / Guardar PDF**.
5. **Lembretes no telemóvel e Calendário** (`/lembretes`)
   - PWA com `manifest.webmanifest` e Service Worker (`public/sw.js`) para **Web Push**.
   - Botões **Ativar notificações** e **Enviar notificação de teste**, além de guia passo a passo para instalar e ativar no **iPhone (iOS 16.4+)**.
   - Endpoint autenticado `/api/cron/dispatch-reminders` com deduplicação em base de dados (`reminder_deliveries`).
   - Exportação **`.ics`** com lembretes (`VALARM`) para o calendário do telemóvel.

---

## Requisitos e Instalação Local

- **Node.js 20+** (testado com Node 24)
- **npm 10+**

```bash
# 1. Instalar dependências
npm install

# 2. Copiar o ficheiro de ambiente de exemplo
cp .env.example .env.local
# (Em PowerShell: Copy-Item .env.example .env.local)

# 3. Aplicar migrações (usa PostgreSQL embutido PGlite por defeito em dev)
npm run db:migrate

# 4. Iniciar servidor de desenvolvimento
npm run dev
```

Aceda a `http://localhost:3000`.

> Em desenvolvimento local, se mantiver `DATABASE_URL=pglite://.data/pontoescala`, a aplicação cria automaticamente uma base de dados PostgreSQL local em `.data/pontoescala` sem precisar de instalar um servidor externo. Para testar diretamente contra Neon PostgreSQL, substitua `DATABASE_URL` pela string de ligação do Neon.

---

## Scripts disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Inicia o servidor de desenvolvimento Next.js |
| `npm run build` | Compila a aplicação para produção |
| `npm run start` | Arranca a aplicação compilada |
| `npm run lint` | Executa o ESLint |
| `npm run typecheck` | Verificação de tipos TypeScript (`tsc --noEmit`) |
| `npm test` | Executa a suite de testes automatizados (Vitest) |
| `npm run db:migrate` | Aplica as migrações SQL versionadas em `drizzle/` |
| `npm run hr:bootstrap -- --email=rh@exemplo.pt` | Promove ou cria a primeira conta de Administração / RH |
| `npm run vapid:generate` | Gera um par de chaves VAPID para Web Push |

---

## Configurar a primeira conta de Administração / RH

O registo público em `/entrar` cria sempre contas com o papel **Colaborador**. Para configurar a primeira conta de **Administração / RH**:

```bash
# Promover uma conta já registada:
npm run hr:bootstrap -- --email=rh@exemplo.pt

# Ou criar uma nova conta de RH diretamente:
npm run hr:bootstrap -- --email=rh@exemplo.pt --name="Administração RH" --username=rh --password="PalavraPasseSegura123"
```

---

## Migrações SQL versionadas

1. `drizzle/0000_initial.sql` — Contas, sessões, escalas mensais, dias, marcações de ponto, preferências e subscrições Web Push.
2. `drizzle/0001_hr_swaps_absences_auth.sql` — Compatível com contas e dados existentes: adiciona `username` (único, insensível a maiúsculas), papéis (`colaborador` / `rh`), PIN de 4 dígitos, limitação de tentativas, `employee_profiles`, `overtime_entries`, `shift_swap_requests`, `absence_requests`, `notifications` e `audit_logs`.

---

## Variáveis de Ambiente

Veja `.env.example` para a lista completa (sem segredos):

- `DATABASE_URL` — Ligação PostgreSQL (Neon Free em produção; `pglite://.data/pontoescala` em dev)
- `SESSION_SECRET` — Segredo aleatório (mín. 32 caracteres) para assinar tokens de sessão
- `NEXT_PUBLIC_APP_URL` — URL pública da app (ex.: `https://pontoescala.vercel.app`)
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY` — Chave pública VAPID (Web Push)
- `VAPID_PRIVATE_KEY` — Chave privada VAPID (Web Push)
- `VAPID_SUBJECT` — Identificador `mailto:` ou URL do responsável (ex.: `mailto:suporte@exemplo.pt`)
- `CRON_SECRET` — Segredo Bearer para autenticar chamadas ao agendador de lembretes

---

## Publicação na Vercel com Neon Free

1. **Importar repositório na Vercel**
   - Aceda ao painel da Vercel → **Add New… → Project** e importe `https://github.com/luizmodesto/pontoescala`.
2. **Ligar PostgreSQL no Neon Free (Marketplace)**
   - No projeto da Vercel, abra o separador **Storage → Browse Marketplace → Neon** e adicione uma base de dados **Neon Free**.
   - A integração injeta automaticamente `DATABASE_URL` nos ambientes (separe *Preview/Development* de *Production* usando branches do Neon).
3. **Configurar variáveis de ambiente**
   - Em **Settings → Environment Variables**, adicione `SESSION_SECRET`, `NEXT_PUBLIC_APP_URL`, `CRON_SECRET` e as chaves VAPID (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, geradas com `npm run vapid:generate`).
4. **Aplicar migrações em produção**
   - Localmente (com a `DATABASE_URL` de produção do Neon) ou como passo de pré-deploy:
     ```bash
     DATABASE_URL="postgresql://..." npm run db:migrate
     ```
5. **Configurar o agendador de lembretes (gratuito)**
   - **Nota importante sobre quotas:** O **Vercel Cron** no plano gratuito (*Hobby*) só permite execuções **1 vez por dia**, o que não chega para lembretes de ponto de 5 em 5 minutos.
   - **Recomendação gratuita:** Use um serviço externo gratuito como **[cron-job.org](https://cron-job.org)** (gratuito, permite execuções a cada 1 ou 5 minutos) configurado para fazer `POST` (ou `GET`) a:
     - URL: `https://<o-seu-dominio>.vercel.app/api/cron/dispatch-reminders`
     - Cabeçalho: `Authorization: Bearer <CRON_SECRET>`
     - Frequência: a cada **5 minutos** (a tabela `reminder_deliveries` impede envios duplicados).
