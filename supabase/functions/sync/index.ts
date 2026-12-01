// Sincronização periódica (rede de segurança caso algum webhook falhe) e configuração inicial.
//
// POST /functions/v1/sync                       -> sincroniza todos os itens e categoriza
// POST /functions/v1/sync {"acao":"configurar"} -> registra os webhooks na Pluggy
// POST /functions/v1/sync {"acao":"categorizar"} -> só dono e categoria das pendentes
// POST /functions/v1/sync {"acao":"fechamento"}  -> alerta do fechamento do dia no celular (1 por dia)
//
// Exige o cabeçalho X-Prumo-Segredo. Chamado pelo GitHub Actions.

import { fechamentoDoDia } from "../_shared/push.ts";
import { atribuirTitulares, banco, categorizarPendentes, completarEtiquetas, env, json, pluggy, pluggyConfigurada, segredoValido, sincronizarTudo } from "../_shared/servico.ts";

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
  if (!pluggyConfigurada()) return { webhooksPluggyCriados: [], aviso: "Pluggy não configurada" };
  const urlPluggy = `${env("SUPABASE_URL")}/functions/v1/pluggy-webhook`;
  const segredo = env("PRUMO_SEGREDO");
  const p = pluggy();
  const existentes = await p.webhooks();
  const criados: string[] = [];
  for (const evento of EVENTOS_PLUGGY) {
    if (!existentes.some((w) => w.url === urlPluggy && w.event === evento)) {
      await p.criarWebhook(urlPluggy, evento, { "X-Prumo-Segredo": segredo });
      criados.push(evento);
    }
  }
  return { webhooksPluggyCriados: criados };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  if (!segredoValido(req.headers.get("x-prumo-segredo"))) return json({ erro: "não autorizado" }, 401);

  const corpo = await req.json().catch(() => ({}));
  try {
    if (corpo?.acao === "configurar") return json(await configurar());
    if (corpo?.acao === "fechamento") return json(await fechamentoDoDia(banco(), corpo?.forcar === true));
    // Só dono e categoria, sem buscar nada na Pluggy: para zerar pendentes na hora.
    if (corpo?.acao === "categorizar") { const sb = banco(); const titulares = await atribuirTitulares(sb); const categorizacao = await categorizarPendentes(sb); return json({ titulares, categorizacao, etiquetas: await completarEtiquetas(sb, categorizacao.ia < 100 ? 400 : 100) }); }
    return json(await sincronizarTudo(banco()));
  } catch (e) {
    console.error(String(e));
    return json({ erro: String(e) }, 500);
  }
});
