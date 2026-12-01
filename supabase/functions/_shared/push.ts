// Alerta no celular por Web Push (padrão dos navegadores, sem Telegram nem serviço pago).
// As chaves VAPID são geradas pelo próprio servidor na primeira vez e ficam na tabela config.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { hojeBrasilia } from "./datas.ts";
import { montarFechamento } from "./fechamento.ts";

const CONTATO = "https://lucascomarela-ctrl.github.io/Prumo/";

function verificar<T>(r: { data: T; error: { message: string } | null }, oQue: string): T {
  if (r.error) throw new Error(`Falha ao ${oQue}: ${r.error.message}`);
  return r.data;
}

async function chavesVapid(sb: SupabaseClient) {
  const lidas = verificar(await sb.from("config").select("valor").eq("chave", "vapid").maybeSingle(), "ler chaves do alerta") as { valor: unknown } | null;
  let exportadas = lidas?.valor as webpush.ExportedVapidKeys | undefined;
  if (!exportadas) {
    const novas = await webpush.exportVapidKeys(await webpush.generateVapidKeys({ extractable: true }));
    // Se duas chamadas gerarem ao mesmo tempo, fica a primeira gravada.
    verificar(await sb.from("config").upsert({ chave: "vapid", valor: novas }, { onConflict: "chave", ignoreDuplicates: true }), "gravar chaves do alerta");
    const relidas = verificar(await sb.from("config").select("valor").eq("chave", "vapid").single(), "ler chaves do alerta") as { valor: unknown };
    exportadas = relidas.valor as webpush.ExportedVapidKeys;
  }
  return await webpush.importVapidKeys(exportadas, { extractable: false });
}

export async function chavePublicaPush(sb: SupabaseClient): Promise<string> {
  return await webpush.exportApplicationServerKey(await chavesVapid(sb));
}

export interface InscricaoPush {
  endpoint: string;
  keys: { auth: string; p256dh: string };
}

export function inscricaoValida(s: unknown): s is InscricaoPush {
  // deno-lint-ignore no-explicit-any
  const x = s as any;
  return !!x && typeof x.endpoint === "string" && /^https:\/\/[^\s]{10,800}$/.test(x.endpoint) &&
    typeof x.keys?.auth === "string" && x.keys.auth.length <= 200 &&
    typeof x.keys?.p256dh === "string" && x.keys.p256dh.length <= 200;
}

export async function inscreverPush(sb: SupabaseClient, s: InscricaoPush) {
  verificar(await sb.from("push_inscricoes").upsert({ endpoint: s.endpoint, chaves: s.keys, falhas: 0 }), "gravar aparelho");
  return { ok: true };
}

export async function removerPush(sb: SupabaseClient, endpoint: string) {
  verificar(await sb.from("push_inscricoes").delete().eq("endpoint", endpoint), "remover aparelho");
  return { ok: true };
}

export interface Notificacao {
  titulo: string;
  corpo: string;
  url?: string;
  tag?: string;
}

// Manda para todos os aparelhos inscritos. Aparelho que não existe mais (410) é removido.
export async function enviarPush(sb: SupabaseClient, n: Notificacao) {
  const lista = verificar(await sb.from("push_inscricoes").select("endpoint, chaves, falhas"), "listar aparelhos") as Array<{ endpoint: string; chaves: { auth: string; p256dh: string }; falhas: number }>;
  if (!lista.length) return { aparelhos: 0, enviados: 0 };
  const servidor = await webpush.ApplicationServer.new({ contactInformation: CONTATO, vapidKeys: await chavesVapid(sb) });
  const msg = JSON.stringify({ title: n.titulo, body: n.corpo, url: n.url ?? "./", tag: n.tag ?? "prumo" });
  let enviados = 0;
  for (const a of lista) {
    try {
      await servidor.subscribe({ endpoint: a.endpoint, keys: a.chaves }).pushTextMessage(msg, { urgency: webpush.Urgency.High, ttl: 12 * 3600 });
      enviados++;
      await sb.from("push_inscricoes").update({ ultimo_envio: new Date().toISOString(), falhas: 0 }).eq("endpoint", a.endpoint);
    } catch (e) {
      const sumiu = e instanceof webpush.PushMessageError && e.isGone();
      console.warn("Falha no alerta", sumiu ? "(aparelho saiu)" : String(e));
      if (sumiu || a.falhas >= 9) await sb.from("push_inscricoes").delete().eq("endpoint", a.endpoint);
      else await sb.from("push_inscricoes").update({ falhas: a.falhas + 1 }).eq("endpoint", a.endpoint);
    }
  }
  return { aparelhos: lista.length, enviados };
}

// Fechamento do dia: o que chegou desde o último fechamento (ou nas últimas 24 h), por conta,
// com quantos ainda esperam validação. Um por dia, a não ser que `forcar`.
export async function fechamentoDoDia(sb: SupabaseClient, forcar = false) {
  const dia = hojeBrasilia();
  const ultimos = verificar(await sb.from("fechamentos").select("dia, enviado_em").order("enviado_em", { ascending: false }).limit(1), "ler fechamentos") as Array<{ dia: string; enviado_em: string }>;
  if (!forcar && ultimos[0]?.dia === dia) return { jaEnviado: true, dia };
  const desde = ultimos[0]?.enviado_em ?? new Date(Date.now() - 24 * 3600e3).toISOString();
  const [txs, contas] = await Promise.all([
    sb.from("transacoes").select("conta_id, valor, direcao, revisado_em").gt("criado_em", desde).not("id", "like", "planilha:%").limit(5000),
    sb.from("contas").select("id, tipo, nome, instituicao"),
  ]);
  const f = montarFechamento(verificar(txs, "ler lançamentos novos") as never[], verificar(contas, "ler contas") as never[]);
  const envio = await enviarPush(sb, { titulo: f.titulo, corpo: f.corpo, url: "./?tela=fechamento", tag: "fechamento" });
  verificar(await sb.from("fechamentos").upsert({ dia, enviado_em: new Date().toISOString(), total: f.total, resumo: { desde, pendentes: f.pendentes, porConta: f.porConta, ...envio } }), "gravar fechamento");
  return { dia, desde, ...f, ...envio };
}
