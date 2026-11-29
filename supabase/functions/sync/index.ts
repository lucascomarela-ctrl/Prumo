// Sincronização periódica (rede de segurança caso algum webhook falhe) e configuração inicial.
//
// POST /functions/v1/sync                       -> sincroniza todos os itens e categoriza
// POST /functions/v1/sync {"acao":"configurar"} -> registra webhooks na Pluggy e no Telegram
//
// Exige o cabeçalho X-Prumo-Segredo.

import {
  banco,
  categorizarPendentes,
  env,
  json,
  pluggy,
  pluggyConfigurada,
  segredoValido,
  sincronizarItem,
  todosOsItens,
} from "../_shared/servico.ts";

const EVENTOS_PLUGGY = [
  "item/created",
  "item/updated",
  "item/error",
  "item/deleted",
  "item/waiting_user_action",
  "item/login_succeeded",
  "transactions/created",
  "transactions/updated",
  "transactions/deleted",
];

async function configurar() {
  const base = `${env("SUPABASE_URL")}/functions/v1`;
  const segredo = env("PRUMO_SEGREDO");
  const criados: string[] = [];
  // Sem as chaves da Pluggy, o Prumo funciona só com extratos importados pelo Telegram.
  if (pluggyConfigurada()) {
    const p = pluggy();
    const urlPluggy = `${base}/pluggy-webhook`;
    const existentes = await p.webhooks();
    for (const evento of EVENTOS_PLUGGY) {
      if (!existentes.some((w) => w.url === urlPluggy && w.event === evento)) {
        await p.criarWebhook(urlPluggy, evento, { "X-Prumo-Segredo": segredo });
        criados.push(evento);
      }
    }
  }

  let telegram = "não configurado";
  const token = env("TELEGRAM_BOT_TOKEN", false);
  if (token) {
    const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: `${base}/telegram-bot`, secret_token: segredo, allowed_updates: ["message"] }),
    });
    telegram = r.ok ? "ok" : `erro ${r.status}: ${await r.text()}`;
  }

  return { webhooksPluggyCriados: criados, telegram };
}

async function sincronizar() {
  const sb = banco();
  const resultados = [];
  const p = pluggyConfigurada() ? pluggy() : null;
  const itens = p ? await todosOsItens(sb) : [];
  for (const id of itens) {
    try {
      resultados.push(await sincronizarItem(sb, p!, id));
    } catch (e) {
      console.error("Falha no item", id, String(e));
      resultados.push({ itemId: id, erro: String(e) });
    }
  }
  const categorizacao = await categorizarPendentes(sb);
  return { itens: resultados, categorizacao };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-prumo-segredo"))) return json({ erro: "não autorizado" }, 401);

  const corpo = await req.json().catch(() => ({}));
  try {
    if (corpo?.acao === "configurar") return json(await configurar());
    return json(await sincronizar());
  } catch (e) {
    console.error(String(e));
    return json({ erro: String(e) }, 500);
  }
});
