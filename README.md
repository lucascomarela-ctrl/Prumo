# Prumo

App pessoal de controle de gastos, feito para o celular. Puxa as contas e cartões pelo Open Finance (via MeuPluggy) ou por extratos OFX/CSV, categoriza cada transação automaticamente e mostra painéis do mês e da semana.

## Como funciona

```
Bancos (C6, Itaú, BTG, Nubank)
   │ Open Finance, autorizado por você no app de cada banco
   ▼
MeuPluggy (atualiza 1 vez por dia, grátis)          Extrato OFX/CSV escolhido no app
   │ webhook "transações novas"                         │
   ▼                                                    ▼
Supabase: banco Postgres + funções  ◄───────────────────┘
   │ categoriza: sistema → suas regras → Pluggy → MCC → palavras-chave → IA
   ▼
App no celular (GitHub Pages, instalado na tela inicial)
```

- **App** (`docs/index.html`): um HTML só, no mesmo estilo do app Treino. Telas: abertura com o mascote Prumi, Início (mês e semana), Revisar, Extrato, Acertos e Perfil. Todos os painéis são calculados no aparelho a partir dos dados que a API entrega, então uma visão nova normalmente é só uma mudança no app.
- **Servidor** (`supabase/`): busca os dados na Pluggy, categoriza, guarda no Postgres e entrega para o app pela função `api`, protegida pela chave `PRUMO_CHAVE_APP`.

**O que entra e o que não entra nos totais**

- Pagamento de fatura do cartão não conta como despesa (as compras do cartão já foram contadas uma a uma).
- Transferência entre contas suas (mesmo CPF dos dois lados) não conta.
- Aplicação e resgate de investimento não contam. Rendimento conta como receita.
- Estorno no cartão abate da categoria da compra.

**Tempo real:** o MeuPluggy atualiza as conexões a cada 24 horas. O Prumo recebe o aviso assim que a atualização acontece, mas o gasto aparece com até um dia de atraso.

**Ticket:** não participa do Open Finance e não entra no app, que é só para analisar e conferir.

**Cartões do C6:** cada compra tem um dono (você, outra pessoa ou a empresa). Só as suas entram nas suas despesas; o resto aparece em Acertos.

## No app

| Tela | O que tem |
|---|---|
| Abertura | Prumi balançando, sequência de dias, nível e quantas transações esperam |
| Início | Mês ou semana: entradas, suas despesas, saldo, a receber do C6, progresso da revisão, metas, categorias vs média |
| Revisar | Uma transação por vez: categoria e dono (cartões do C6) com sugestão, confirmação em um toque e XP |
| Extrato | Busca, filtros por conta, categoria e dono; toque para corrigir (vira regra para as próximas) |
| Acertos | Quanto cada pessoa e a empresa devem, reembolsos recebidos casados com as compras, marcar como acertado |
| Perfil | Nível, conquistas, metas, donos dos cartões, contas e conexão com o servidor |

## Configuração, passo a passo

Nenhuma senha de banco passa pelo Prumo. Você autoriza cada banco no próprio app dele, dentro do MeuPluggy.

### 1. MeuPluggy e Pluggy (opcional, para os dados chegarem sozinhos)

1. Crie uma conta em [meu.pluggy.ai](https://meu.pluggy.ai) e conecte C6, Itaú, BTG e Nubank (aprovação no app de cada banco).
2. Entre em [dashboard.pluggy.ai](https://dashboard.pluggy.ai) **com a mesma conta** e crie uma aplicação.
3. Abra a aplicação → **Demo** → **Connect Account** e escolha o conector **MeuPluggy** (não o banco direto).
4. Em **Connected Items**, copie o id de cada banco (são os `itemId`).
5. Copie o **Client ID** e gere o **Client Secret** (ele só aparece uma vez).

Sem este passo, o app funciona só com extratos importados.

### 2. Supabase (servidor e banco)

1. Crie uma conta em [supabase.com](https://supabase.com) e um projeto novo, na região **South America (São Paulo)**. Guarde a **senha do banco**.
2. O **Project ref** é o código no endereço do projeto (`https://supabase.com/dashboard/project/<ref>`).
3. Gere um **Access token** em Account → Access Tokens.

### 3. Claude (opcional, para categorizar o que as regras não resolverem)

Crie uma chave em [console.anthropic.com](https://console.anthropic.com). Sem ela, essas transações ficam "sem categoria" para você corrigir no app.

### 4. Segredos no GitHub

No repositório: **Settings → Secrets and variables → Actions → New repository secret**.

| Nome | Valor |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Access token do passo 2 |
| `SUPABASE_PROJECT_REF` | Project ref do passo 2 |
| `SUPABASE_DB_PASSWORD` | Senha do banco do passo 2 |
| `PRUMO_SEGREDO` | Senha aleatória, só letras e números, 32 caracteres ou mais (usada pelos agendamentos e pela Pluggy) |
| `PRUMO_CHAVE_APP` | Outra senha aleatória do mesmo jeito (é a que você digita no app) |
| `PLUGGY_CLIENT_ID` | (opcional) Client ID do passo 1 |
| `PLUGGY_CLIENT_SECRET` | (opcional) Client Secret do passo 1 |
| `PLUGGY_ITEM_IDS` | (opcional) Os itemIds do passo 1, separados por vírgula |
| `ANTHROPIC_API_KEY` | (opcional) Chave do passo 3 |

Opcional: em **Variables**, `PRUMO_MODELO_IA` troca o modelo da IA (padrão `claude-opus-5-5`; `claude-haiku-5-5` sai mais barato).

### 5. Publicar o servidor

1. Aba **Actions → Publicar no Supabase → Run workflow**. Cria as tabelas e publica as funções.
2. Se configurou a Pluggy: **Actions → Agendamentos → Run workflow**, tarefa **configurar**, e depois tarefa **sincronizar** (a primeira busca até 12 meses).

### 6. Publicar e instalar o app

1. **Settings → Pages**: em *Source* escolha **Deploy from a branch**, branch **main**, pasta **/docs**, e salve.
2. Em alguns minutos o app fica em `https://lucascomarela-ctrl.github.io/Prumo/`.
3. No celular, abra esse endereço, vá em **Ajustes** e informe o Project ref e a `PRUMO_CHAVE_APP`.
4. iPhone: no Safari, **Compartilhar → Adicionar à Tela de Início**. Android: no Chrome, menu → **Instalar app**.

Depois disso: avisos da Pluggy assim que chegam transações novas, sincronização a cada 6 horas como rede de segurança e o app atualiza os dados sempre que é aberto.

## Manutenção

- **Consentimento vencido:** o Open Finance pede renovação periódica. Se um banco parar de atualizar, reconecte no MeuPluggy.
- **Banco novo no MeuPluggy:** autorize também na aplicação da Pluggy (passo 1.3) e acrescente o itemId em `PLUGGY_ITEM_IDS`.
- **MeuPluggy e extrato no mesmo banco:** as transações ficam em dobro. Use um caminho por banco.
- **Testes:** `npm test` (Node 22 ou mais novo).

## Estrutura

```
docs/                      o app (index.html, manifesto e ícones), publicado no GitHub Pages
supabase/
  migrations/              esquema do banco
  functions/
    _shared/               lógica compartilhada (categorização, extratos, Pluggy, datas)
    api/                   API do app
    pluggy-webhook/        recebe os avisos da Pluggy
    sync/                  sincronização periódica e configuração inicial
.github/workflows/         publicação, agendamentos e testes
tests/                     testes da lógica (node --test)
```
