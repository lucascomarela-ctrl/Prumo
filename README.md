# Prumo

App pessoal de controle de gastos. Puxa as contas e cartões pelo Open Finance (via MeuPluggy), categoriza cada transação automaticamente e manda um resumo semanal de entradas e despesas pelo Telegram.

## Como funciona

```
Bancos (C6, Itaú, BTG, Nubank)
        │  Open Finance, autorizado por você no app de cada banco
        ▼
MeuPluggy (atualiza 1 vez por dia, grátis)
        │  webhook "transações novas"            GitHub Actions (a cada 6 h e toda segunda 8 h)
        ▼                                                  │
Supabase: funções + banco Postgres  ◄──────────────────────┘
        │  categoriza: sistema → suas regras → Pluggy → MCC → palavras-chave → IA
        ▼
Telegram: resumo semanal, lançamentos do Ticket, correções
```

**O que entra e o que não entra nos totais**

- Pagamento de fatura do cartão não conta como despesa (as compras do cartão já foram contadas uma a uma).
- Transferência entre contas suas (mesmo CPF dos dois lados) não conta.
- Aplicação e resgate de investimento não contam. Rendimento conta como receita.
- Estorno no cartão abate da categoria da compra.

**Tempo real:** o MeuPluggy atualiza as conexões a cada 24 horas. O Prumo recebe o aviso na hora em que a atualização acontece e categoriza na sequência, mas o gasto aparece com até um dia de atraso.

**Ticket:** não participa do Open Finance. Os gastos são lançados pelo bot do Telegram (`/ticket 32,50 almoço`).

## Comandos do bot

| Comando | O que faz |
|---|---|
| `/ticket 32,50 almoço restaurante` | Lança um gasto no Ticket (data de hoje) |
| `/ticket 32,50 almoço 27/11` | Lança com data |
| `/ticket recarga 1200` | Registra o crédito mensal do Ticket |
| `/cat 123 Mercado` | Corrige a categoria da transação #123 e cria uma regra para as próximas |
| `/semana` | Resumo da semana atual até agora |
| `/semana passada` | Resumo da semana anterior |
| `/categorias` | Lista as categorias |
| Arquivo OFX ou CSV (com legenda, ex.: `c6 cartão`) | Importa o extrato, sem duplicar o que já existe |

## Configuração, passo a passo

Nenhuma senha de banco passa pelo Prumo. Você autoriza cada banco no próprio app dele, dentro do MeuPluggy.

### 1. MeuPluggy (conectar os bancos)

1. Crie uma conta em [meu.pluggy.ai](https://meu.pluggy.ai).
2. Conecte C6, Itaú, BTG e Nubank. Para cada um, o site manda você para o app do banco, onde você aprova o compartilhamento.
3. O plano gratuito aceita até 5 conexões.

### 2. Pluggy (chaves de acesso)

1. Entre em [dashboard.pluggy.ai](https://dashboard.pluggy.ai) **com a mesma conta** do MeuPluggy.
2. Crie uma aplicação (Applications → New).
3. Abra a aplicação → **Demo** → **Connect Account** e escolha o conector **MeuPluggy** (não escolha o banco direto). Entre com a conta do MeuPluggy e autorize cada banco.
4. Em **Connected Items**, copie o id de cada banco (são os `itemId`).
5. Copie o **Client ID** e gere o **Client Secret** (ele só aparece uma vez).

### 3. Telegram (onde chegam os resumos)

1. No Telegram, fale com o [@BotFather](https://t.me/BotFather), mande `/newbot` e siga as instruções. Guarde o **token** que ele devolve.
2. Mande qualquer mensagem para o seu bot novo.
3. Abra no navegador `https://api.telegram.org/bot<TOKEN>/getUpdates` (troque `<TOKEN>`) e copie o número em `"chat":{"id": ...}`. Esse é o **chat id**.

### 4. Supabase (servidor e banco)

1. Crie uma conta em [supabase.com](https://supabase.com) e um projeto novo, na região **South America (São Paulo)**. Guarde a **senha do banco**.
2. O **Project ref** é o código no endereço do projeto (`https://supabase.com/dashboard/project/<ref>`).
3. Gere um **Access token** em Account → Access Tokens.

### 5. Claude (opcional, para categorizar o que as regras não resolverem)

Crie uma chave em [console.anthropic.com](https://console.anthropic.com). Sem ela, o Prumo funciona igual e deixa essas transações como "sem categoria" para você corrigir pelo bot.

### 6. Segredos no GitHub

No repositório: **Settings → Secrets and variables → Actions → New repository secret**. Cadastre:

| Nome | Valor |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Access token do passo 4 |
| `SUPABASE_PROJECT_REF` | Project ref do passo 4 |
| `SUPABASE_DB_PASSWORD` | Senha do banco do passo 4 |
| `PLUGGY_CLIENT_ID` | (opcional) Client ID do passo 2 |
| `PLUGGY_CLIENT_SECRET` | (opcional) Client Secret do passo 2 |
| `PLUGGY_ITEM_IDS` | (opcional) Os itemIds do passo 2, separados por vírgula |
| `TELEGRAM_BOT_TOKEN` | Token do passo 3 |
| `TELEGRAM_CHAT_ID` | Chat id do passo 3 |
| `PRUMO_SEGREDO` | Uma senha aleatória só com letras e números, com 32 caracteres ou mais |
| `ANTHROPIC_API_KEY` | (opcional) Chave do passo 5 |

Opcional: em **Variables**, `PRUMO_MODELO_IA` troca o modelo da IA (padrão `claude-opus-5-5`; `claude-haiku-5-5` sai mais barato).

### 7. Publicar e ligar

1. Aba **Actions → Publicar no Supabase → Run workflow**. Isso cria as tabelas e publica as funções.
2. Aba **Actions → Agendamentos → Run workflow**, tarefa **configurar**. Isso registra os avisos da Pluggy e do Telegram.
3. Mesma tela, tarefa **sincronizar**. A primeira vez busca até 12 meses de histórico.
4. No Telegram, mande `/semana` para o bot.

Depois disso tudo roda sozinho: sincronização a cada 6 horas como rede de segurança, avisos da Pluggy assim que chegam transações novas e resumo toda segunda às 8 h (horário de Brasília).

## Sem MeuPluggy: importando extratos

Se um banco não conectar pelo MeuPluggy, o Prumo funciona com extratos baixados do próprio banco. Os passos 1 e 2 e os segredos da Pluggy viram opcionais.

1. Baixe o extrato no app ou internet banking em OFX (de preferência) ou CSV. O Nubank exporta OFX e CSV pelo app; o Itaú exporta OFX pelo internet banking.
2. Mande o arquivo para o bot no Telegram. Na legenda, escreva o banco e, se for fatura, a palavra cartão. Exemplos: `itau conta`, `c6 cartão`, `btg`.
3. O bot responde quantos lançamentos eram novos. Mandar o mesmo período de novo não duplica nada.

Cuidado: se um mesmo banco vier pelo MeuPluggy e também por arquivo, as transações ficam em dobro. Use um caminho por banco.

## Manutenção

- **Consentimento vencido:** o Open Finance pede renovação periódica. Se um banco parar de atualizar, reconecte no MeuPluggy.
- **Banco novo no MeuPluggy:** autorize também na aplicação da Pluggy (passo 2.3) e acrescente o itemId em `PLUGGY_ITEM_IDS`.
- **Testes:** `npm test` (Node 22 ou mais novo).

## Estrutura

```
supabase/
  migrations/              esquema do banco
  functions/
    _shared/               lógica compartilhada (categorização, resumo, Pluggy, Telegram)
    pluggy-webhook/        recebe os avisos da Pluggy
    sync/                  sincronização periódica e configuração inicial
    weekly-summary/        resumo semanal
    telegram-bot/          comandos do Telegram
.github/workflows/         publicação, agendamentos e testes
tests/                     testes da lógica (node --test)
```
