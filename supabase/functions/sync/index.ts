// Sincronização periódica (rede de segurança caso algum webhook falhe) e configuração inicial.
//
// POST /functions/v1/sync                       -> sincroniza todos os itens e categoriza
// POST /functions/v1/sync {"acao":"configurar"} -> registra os webhooks na Pluggy
// POST /functions/v1/sync {"acao":"categorizar"} -> só dono e categoria das pendentes
// POST /functions/v1/sync {"acao":"fechamento"}  -> alerta do fechamento do dia no celular (1 por dia)
// POST /functions/v1/sync {"acao":"atualizar_bancos"} -> pede aos bancos dados novos (chegam minutos depois)
// POST /functions/v1/sync {"acao":"sumidas","dias":60,"aplicar":false} -> confere (ou limpa) pendentes que a Pluggy recriou com outro id
//
// Também é chamada pelo agendador do próprio banco (pg_cron), com o cabeçalho X-Prumo-Cron
// igual ao token guardado na tabela config (gerado no banco, nunca no repositório).
//
// Exige o cabeçalho X-Prumo-Segredo. Chamado pelo GitHub Actions.

import { fechamentoDoDia } from "../_shared/push.ts";
import { atribuirTitulares, banco, pedirAtualizacoes, categorizarPendentes, completarEtiquetas, env, json, pluggy, pluggyConfigurada, revisarSumidas, segredoValido, sincronizarTudo } from "../_shared/servico.ts";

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

// deno-lint-ignore no-explicit-any
async function tokenCronValido(sb: any, recebido: string | null): Promise<boolean> {
  if (!recebido || recebido.length < 20) return false;
  const { data } = await sb.from("config").select("valor").eq("chave", "cron").maybeSingle();
  const esperado = data?.valor?.token;
  if (typeof esperado !== "string" || esperado.length !== recebido.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

let enderecoGuardado = false;
// deno-lint-ignore no-explicit-any
async function guardarEndereco(sb: any) {
  if (enderecoGuardado) return;
  const url = env("SUPABASE_URL", false);
  if (!url) return;
  const { data } = await sb.from("config").select("valor").eq("chave", "funcoes").maybeSingle();
  if (data?.valor?.url !== url) await sb.from("config").upsert({ chave: "funcoes", valor: { url }, atualizado_em: new Date().toISOString() });
  enderecoGuardado = true;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);
  const sb0 = banco();
  if (!segredoValido(req.headers.get("x-prumo-segredo")) && !(await tokenCronValido(sb0, req.headers.get("x-prumo-cron")))) {
    return json({ erro: "não autorizado" }, 401);
  }
  // Guarda o endereço das funções para o agendador do banco saber onde chamar.
  await guardarEndereco(sb0);

  const corpo = await req.json().catch(() => ({}));
  try {
    if (corpo?.acao === "configurar") return json(await configurar());
    if (corpo?.acao === "atualizar_bancos") return json({ pedidos: await pedirAtualizacoes(banco()) });
    if (corpo?.acao === "sumidas") {
      const dias = Math.min(Math.max(Number(corpo?.dias) || 60, 5), 180);
      return json({ dias, aplicar: corpo?.aplicar === true, contas: await revisarSumidas(banco(), dias, corpo?.aplicar === true) });
    }
    // Diagnóstico da revisão: só contagens por hora (Brasília), sem descrições nem valores.
    if (corpo?.acao === "diagnostico_revisao") {
      const sb = banco();
      const desde = new Date(Date.now() - 4 * 86400000).toISOString();
      const hora = (iso: string) => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(5, 13).replace("T", " ") + "h";
      const contar = (lista: string[]) => lista.reduce((m: Record<string, number>, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
      const { data: uso } = await sb.from("uso").select("em, evento").gte("em", desde).order("em").limit(5000);
      const { data: rev } = await sb.from("transacoes").select("revisado_em").gte("revisado_em", desde).limit(5000);
      const { data: novos } = await sb.from("transacoes").select("criado_em, revisado_em, origem_categoria").gte("criado_em", desde).not("id", "like", "planilha:%").limit(5000);
      return json({
        uso: contar((uso ?? []).filter((u: { evento: string }) => u.evento !== "tela" && u.evento !== "filtro").map((u: { em: string; evento: string }) => `${hora(u.em)} ${u.evento}`)),
        revisadas: contar((rev ?? []).map((r: { revisado_em: string }) => hora(r.revisado_em))),
        novos: { total: novos?.length ?? 0, semRevisao: (novos ?? []).filter((t: { revisado_em: string | null }) => !t.revisado_em).length },
      });
    }
    if (corpo?.acao === "fechamento") return json(await fechamentoDoDia(banco(), corpo?.forcar === true));
    // Só dono e categoria, sem buscar nada na Pluggy: para zerar pendentes na hora.
    if (corpo?.acao === "categorizar") { const sb = banco(); const titulares = await atribuirTitulares(sb); const categorizacao = await categorizarPendentes(sb); return json({ titulares, categorizacao, etiquetas: await completarEtiquetas(sb, categorizacao.ia < 100 ? 400 : 100) }); }
    return json(await sincronizarTudo(banco()));
  } catch (e) {
    console.error(String(e));
    return json({ erro: String(e) }, 500);
  }
});
