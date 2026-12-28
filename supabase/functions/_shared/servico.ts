// Operações compartilhadas pelas funções: banco de dados e Pluggy.

import { juntarPatrimonio, type ItemPatrimonio } from "./patrimonio.ts";
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { categorizar, padraoDaDescricao, Regra } from "./categorizar.ts";
import { mesclarCategorias } from "./categorias.ts";
import { Extrato, idContaExtrato } from "./extrato.ts";
import { categorizarComIA, type ItemParaIA, type SugestaoIA } from "./ia.ts";
import { linhaConta, linhaTransacao, Pluggy, PluggyTransacao } from "./pluggy.ts";
import { contaComTitular, RegraTitular, sugerirTitular } from "./titular.ts";
import { hojeBrasilia } from "./datas.ts";
import { filtrarDuplicadas, type TxComparavel } from "./duplicadas.ts";
import { conciliar as conciliarCom, escolherConta, lerValor, repetidosWallet } from "./wallet.ts";
import { nomeCurtoConta, type ContaFechamento } from "./fechamento.ts";
import { CAMPOS_MARCAS, casarSumidas, marcasParaPassar, sumidasDaJanela, type Marcas, type TxSumida } from "./sumidas.ts";

export function env(nome: string, obrigatoria = true): string {
  const v = Deno.env.get(nome) ?? "";
  if (obrigatoria && !v) throw new Error(`Variável ${nome} não configurada`);
  return v;
}

export function banco(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
}

export function pluggyConfigurada(): boolean {
  return Boolean(Deno.env.get("PLUGGY_CLIENT_ID") && Deno.env.get("PLUGGY_CLIENT_SECRET"));
}

export function pluggy(): Pluggy {
  return new Pluggy(env("PLUGGY_CLIENT_ID"), env("PLUGGY_CLIENT_SECRET"));
}

// Comparação em tempo constante do segredo compartilhado.
export function segredoValido(recebido: string | null, variavel = "PRUMO_SEGREDO"): boolean {
  const esperado = env(variavel);
  if (!recebido || recebido.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= recebido.charCodeAt(i) ^ esperado.charCodeAt(i);
  return dif === 0;
}

export function json(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
}

function verificar<T>(r: { data: T; error: { message: string } | null }, oQue: string): T {
  if (r.error) throw new Error(`${oQue}: ${r.error.message}`);
  return r.data;
}

// ---------- Itens, contas e transações ----------

export function itensConfigurados(): string[] {
  return env("PLUGGY_ITEM_IDS", false).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

export async function todosOsItens(sb: SupabaseClient): Promise<string[]> {
  const doBanco = verificar(await sb.from("itens").select("id"), "listar itens") as Array<{ id: string }>;
  return [...new Set([...itensConfigurados(), ...doBanco.map((i) => i.id)])];
}

// Último estado lido de cada item (para o resultado da sincronização mostrar quando o banco atualizou).
const ultimoItem = new Map<string, { status?: string; executionStatus?: string | null; lastUpdatedAt?: string | null; banco?: string | null }>();

// Pede a todos os itens uma atualização no banco. Quem não aceita (MeuPluggy) só é anotado.
export async function pedirAtualizacoes(sb: SupabaseClient) {
  if (!pluggyConfigurada()) return [];
  const p = pluggy();
  const r: unknown[] = [];
  for (const id of await todosOsItens(sb)) {
    try {
      const it = await p.pedirAtualizacao(id);
      r.push({ itemId: id, pedido: true, status: it.status ?? null });
    } catch (e) {
      r.push({ itemId: id, pedido: false, motivo: String(e).slice(0, 200) });
    }
  }
  return r;
}

// Atualiza item, contas e investimentos. Devolve as contas do item.
export async function atualizarItem(sb: SupabaseClient, p: Pluggy, itemId: string) {
  const item = await p.item(itemId);
  ultimoItem.set(itemId, item);
  const conector = item.connector?.name ?? null;
  const contas = await p.contas(itemId);
  const linhas = contas.map((c) => linhaConta(c, conector));
  // Quando o nome da conta não revela o banco, mantém o que já estava gravado (ex.: ajuste manual).
  const { data: antes } = await sb.from("contas").select("id, instituicao").eq("item_id", itemId);
  const gravada = new Map((antes ?? []).map((c: { id: string; instituicao: string | null }) => [c.id, c.instituicao]));
  for (const l of linhas) {
    const velha = gravada.get(l.id);
    if (/pluggy/i.test(l.instituicao ?? "") && velha && !/pluggy/i.test(velha)) l.instituicao = velha;
  }
  // O conector do MeuPluggy se chama "MeuPluggy" para todos; o banco real vem das contas.
  const instituicao = linhas.find((l) => l.instituicao && !/pluggy/i.test(l.instituicao))?.instituicao ?? conector;
  ultimoItem.set(itemId, { ...item, banco: instituicao });
  verificar(
    await sb.from("itens").upsert({ id: itemId, instituicao, status: item.status ?? null, atualizado_em: item.updatedAt ?? null }),
    "gravar item",
  );
  if (linhas.length) {
    verificar(await sb.from("contas").upsert(linhas), "gravar contas");
  }
  const invest = await p.investimentos(itemId);
  if (invest.length) {
    verificar(
      await sb.from("investimentos").upsert(
        invest.map((i) => ({
          id: i.id,
          item_id: itemId,
          nome: i.name,
          tipo: i.type ?? null,
          saldo: i.balance ?? null,
          dados: i,
          atualizado_em: new Date().toISOString(),
        })),
      ),
      "gravar investimentos",
    );
    // Uma foto por dia (Brasília) do saldo de cada investimento, para a evolução do patrimônio.
    const dia = hojeBrasilia();
    verificar(
      await sb.from("investimentos_historico").upsert(invest.map((i) => ({ investimento_id: i.id, dia, saldo: i.balance ?? null }))),
      "gravar histórico dos investimentos",
    );
  }
  return contas;
}

export async function gravarTransacoes(sb: SupabaseClient, txs: PluggyTransacao[]): Promise<number> {
  if (!txs.length) return 0;
  const linhas = txs.map(linhaTransacao);
  for (let i = 0; i < linhas.length; i += 500) {
    verificar(await sb.from("transacoes").upsert(linhas.slice(i, i + 500)), "gravar transações");
  }
  return linhas.length;
}

// Conexão refeita (ids novos): tira da primeira importação o que já existe na conta antiga
// do mesmo banco e tipo, de outra conexão.
async function semRepetirContaAntiga(sb: SupabaseClient, contaId: string, itemId: string, txs: PluggyTransacao[], de: string) {
  const { data: conta } = await sb.from("contas").select("instituicao, tipo").eq("id", contaId).maybeSingle();
  if (!conta) return txs;
  const irmas = verificar(
    await sb.from("contas").select("id").eq("instituicao", conta.instituicao).eq("tipo", conta.tipo).neq("id", contaId).neq("item_id", itemId),
    "listar contas antigas",
  ) as Array<{ id: string }>;
  if (!irmas.length) return txs;
  const existentes: TxComparavel[] = [];
  for (let i = 0; i < 20000; i += 1000) {
    const pagina = verificar(
      await sb.from("transacoes").select("data, valor, direcao, descricao").in("conta_id", irmas.map((x) => x.id)).gte("data", de).order("id").range(i, i + 999),
      "ler transações antigas",
    ) as TxComparavel[];
    existentes.push(...pagina);
    if (pagina.length < 1000) break;
  }
  const comLinha = txs.map((t) => ({ t, ...linhaTransacao(t) }));
  const ficam = filtrarDuplicadas(comLinha, existentes).map((x) => x.t);
  console.log(`Conta nova ${contaId}: ${txs.length - ficam.length} já existiam na conexão antiga`);
  return ficam;
}

// Sincroniza um item: contas e transações dos últimos `dias` dias.
// Na primeira vez (conta sem transações) busca 365 dias.
export async function sincronizarItem(sb: SupabaseClient, p: Pluggy, itemId: string, dias = 10) {
  const contas = await atualizarItem(sb, p, itemId);
  let total = 0;
  const sumidas: Array<{ sumidas: number; ignorado?: string }> = [];
  const ultimas: Array<{ conta: string; recebidas: number; maisRecente: string | null }> = [];
  for (const c of contas) {
    const { count } = await sb.from("transacoes").select("id", { count: "exact", head: true }).eq("conta_id", c.id);
    const nova = (count ?? 0) === 0;
    const janela = nova ? 365 : dias;
    const de = new Date(Date.now() - janela * 86400000).toISOString().slice(0, 10);
    let txs = await p.transacoesDesde(c.id, de);
    // Diagnóstico: data do lançamento mais recente que a Pluggy entregou para a conta.
    ultimas.push({ conta: `${c.type === "CREDIT" ? "cartão" : "conta"} ${c.marketingName || c.name}`.slice(0, 40), recebidas: txs.length, maisRecente: txs.reduce((m, t) => (t.date > m ? t.date : m), "").slice(0, 16) || null });
    if (nova && txs.length) txs = await semRepetirContaAntiga(sb, c.id, itemId, txs, de);
    total += await gravarTransacoes(sb, txs);
    if (!nova) sumidas.push(await guardarSumidasDaConta(sb, c.id, txs, de));
  }
  const reaproveitadas = await reaproveitarMarcas(sb, contas.map((c) => c.id));
  const it = ultimoItem.get(itemId);
  const nSumidas = sumidas.reduce((n, x) => n + x.sumidas, 0);
  return { itemId, banco: it?.banco ?? null, contas: contas.length, transacoes: total, sumidas: nSumidas, reaproveitadas, status: it?.status ?? null, execucao: it?.executionStatus ?? null, bancoAtualizouEm: it?.lastUpdatedAt ?? null, ultimas };
}

// ---------- Lançamentos que somem e voltam com outro id ----------
// O C6 apaga a compra pendente e a recria com id novo. O que a Pluggy não entrega mais sai de
// transacoes, mas fica guardado em transacoes_sumidas com as marcas do Lucas, e a revisão passa
// para o lançamento novo equivalente (reaproveitarMarcas). Ver sumidas.ts.

const COLS_SUMIDA = `id, conta_id, data, valor, direcao, descricao, status, ${CAMPOS_MARCAS}`;
type LinhaSumida = TxSumida & Marcas & Record<string, unknown>;

// Guarda e tira de transacoes os lançamentos dados. Nunca mexe em Wallet e planilha.
export async function guardarSumidas(sb: SupabaseClient, linhas: LinhaSumida[], motivo: string): Promise<number> {
  const ls = linhas.filter((l) => !l.id.startsWith("wallet:") && !l.id.startsWith("planilha:"));
  if (!ls.length) return 0;
  const agora = new Date().toISOString();
  const marcas = (l: LinhaSumida) => Object.fromEntries(CAMPOS_MARCAS.split(", ").map((k) => [k, l[k] ?? null]));
  for (let i = 0; i < ls.length; i += 200) {
    const lote = ls.slice(i, i + 200);
    verificar(
      await sb.from("transacoes_sumidas").upsert(lote.map((l) => ({
        id: l.id, conta_id: l.conta_id, data: l.data, valor: l.valor, direcao: l.direcao, descricao: l.descricao, status: l.status ?? null,
        marcas: marcas(l), linha: l, motivo, sumiu_em: agora, passou_para: null, passou_em: null,
      }))),
      "guardar lançamentos sumidos",
    );
    verificar(await sb.from("transacoes").delete().in("id", lote.map((l) => l.id)).not("id", "like", "wallet:%").not("id", "like", "planilha:%"), "tirar lançamentos sumidos");
  }
  return ls.length;
}

// Webhook transactions/deleted: guarda antes de apagar, pelo mesmo caminho.
export async function guardarSumidasPorId(sb: SupabaseClient, ids: string[], motivo: string): Promise<number> {
  if (!ids.length) return 0;
  const linhas = verificar(await sb.from("transacoes").select("*").in("id", ids), "ler lançamentos apagados na Pluggy") as LinhaSumida[];
  return guardarSumidas(sb, linhas, motivo);
}

// Pendentes da conta, na janela pedida à Pluggy, que a Pluggy não entregou mais.
async function guardarSumidasDaConta(sb: SupabaseClient, contaId: string, txs: PluggyTransacao[], de: string, aplicar = true) {
  if (!txs.length) return { sumidas: 0, ignorado: "a Pluggy não entregou nada nesta conta" };
  const noBanco = verificar(
    await sb.from("transacoes").select("*").eq("conta_id", contaId).eq("status", "PENDING").gte("data", de).limit(5000),
    "ler pendentes da conta",
  ) as LinhaSumida[];
  const sumidas = sumidasDaJanela(noBanco, new Set(txs.map((t) => t.id)), de);
  // Trava de segurança: se sumir quase tudo, é mais provável a Pluggy ter falhado do que o banco ter apagado.
  if (sumidas.length > 5 && sumidas.length > txs.length) {
    console.error(`Conta ${contaId}: ${sumidas.length} pendentes sumiram e só ${txs.length} vieram; nada foi tirado`);
    return { sumidas: 0, ignorado: `${sumidas.length} sumiram e só ${txs.length} vieram` };
  }
  return { sumidas: aplicar ? await guardarSumidas(sb, sumidas, "sumiu da Pluggy") : sumidas.length };
}

// Passa categoria, dono e revisão dos sumidos (dos últimos 90 dias, ainda sem destino) para os
// lançamentos novos equivalentes que ainda não foram conferidos.
export async function reaproveitarMarcas(sb: SupabaseClient, contaIds: string[], aplicar = true): Promise<number> {
  if (!contaIds.length) return 0;
  const limite = new Date(Date.now() - 90 * 86400000).toISOString();
  verificar(await sb.from("transacoes_sumidas").delete().lt("sumiu_em", limite), "limpar sumidos antigos");
  const sumidas = verificar(
    await sb.from("transacoes_sumidas").select("id, conta_id, data, valor, direcao, descricao, marcas").in("conta_id", contaIds).is("passou_para", null).order("data").limit(2000),
    "ler sumidos",
  ) as Array<TxSumida & { marcas: Marcas }>;
  if (!sumidas.length) return 0;
  const de = new Date(Date.parse(sumidas[0].data + "T12:00:00Z") - 2 * 86400000).toISOString().slice(0, 10);
  const ate = new Date(Date.parse(sumidas[sumidas.length - 1].data + "T12:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
  const atuais = verificar(
    await sb.from("transacoes").select(`id, conta_id, data, valor, direcao, descricao, ${CAMPOS_MARCAS}`).in("conta_id", contaIds).is("revisado_em", null).gte("data", de).lte("data", ate).limit(5000),
    "ler lançamentos atuais",
  ) as Array<TxSumida & Marcas>;
  const porId = new Map(atuais.map((a) => [a.id, a]));
  const sumPorId = new Map(sumidas.map((x) => [x.id, x]));
  const pares = casarSumidas(sumidas, atuais);
  if (!aplicar) return pares.length;
  const agora = new Date().toISOString();
  for (const p of pares) {
    const campos = marcasParaPassar(sumPorId.get(p.sumida)!.marcas ?? {}, porId.get(p.atual)!);
    if (Object.keys(campos).length) verificar(await sb.from("transacoes").update(campos).eq("id", p.atual), "passar marcas do lançamento sumido");
    verificar(await sb.from("transacoes_sumidas").update({ passou_para: p.atual, passou_em: agora }).eq("id", p.sumida), "anotar destino do sumido");
  }
  return pares.length;
}

// Conferência (e limpeza única) numa janela maior que a da sincronização. Só números na resposta.
export async function revisarSumidas(sb: SupabaseClient, diasJanela: number, aplicar: boolean) {
  const r: unknown[] = [];
  if (!pluggyConfigurada()) return r;
  const p = pluggy();
  const de = new Date(Date.now() - diasJanela * 86400000).toISOString().slice(0, 10);
  for (const itemId of itensConfigurados()) {
    try {
      const contas = await p.contas(itemId);
      for (const c of contas) {
        const txs = await p.transacoesDesde(c.id, de);
        const noBanco = verificar(await sb.from("transacoes").select(`id, conta_id, data, valor, direcao, descricao, status, ${CAMPOS_MARCAS}`).eq("conta_id", c.id).gte("data", de).limit(5000), "ler a conta") as Array<TxSumida & Marcas>;
        const somem = sumidasDaJanela(noBanco, new Set(txs.map((t) => t.id)), de);
        const idsSomem = new Set(somem.map((t) => t.id));
        const pares = casarSumidas(somem, noBanco.filter((t) => !idsSomem.has(t.id) && !t.revisado_em));
        const conferidas = new Set(somem.filter((t) => t.revisado_em).map((t) => t.id));
        const g = await guardarSumidasDaConta(sb, c.id, txs, de, aplicar);
        r.push({
          conta: `${c.type === "CREDIT" ? "cartão" : "conta"} ${c.marketingName || c.name}`.trim().slice(0, 40),
          pluggy: txs.length, noBanco: noBanco.length, pendentesNoBanco: noBanco.filter((t) => t.status === "PENDING").length,
          sumidas: somem.length, sumidasConferidas: conferidas.size, casam: pares.length, casamConferidas: pares.filter((x) => conferidas.has(x.sumida)).length,
          postadasQueSumiram: noBanco.filter((t) => t.status !== "PENDING" && !t.id.includes(":") && t.data > de && !txs.some((x) => x.id === t.id)).length,
          tiradas: aplicar ? g.sumidas : 0, ignorado: g.ignorado ?? null,
        });
      }
      const casam = await reaproveitarMarcas(sb, contas.map((c) => c.id), aplicar);
      r.push({ itemId, reaproveitadas: casam });
    } catch (e) {
      r.push({ itemId, erro: String(e).slice(0, 200) });
    }
  }
  return r;
}

// ---------- Extratos importados (OFX/CSV) ----------

export async function importarExtrato(sb: SupabaseClient, e: Extrato) {
  const contaId = idContaExtrato(e);
  if (contaId !== "manual-ticket") {
    const nome = `${e.instituicao ?? "Banco"} ${e.tipoConta === "CREDIT" ? "cartão" : "conta"}`;
    verificar(
      await sb.from("contas").upsert({
        id: contaId,
        tipo: e.tipoConta,
        nome,
        numero: e.numeroConta,
        instituicao: e.instituicao,
        atualizado_em: new Date().toISOString(),
      }),
      "gravar conta do extrato",
    );
  }

  const linhas = e.lancamentos.map((t) => ({
    id: `${contaId}:${t.idExterno}`,
    conta_id: contaId,
    data: t.data,
    descricao: t.descricao.slice(0, 300),
    valor: t.valor,
    direcao: t.direcao,
    status: "POSTED",
    atualizado_em: new Date().toISOString(),
  }));

  let novas = 0;
  for (let i = 0; i < linhas.length; i += 500) {
    const lote = linhas.slice(i, i + 500);
    const existentes = verificar(
      await sb.from("transacoes").select("id").in("id", lote.map((l) => l.id)),
      "conferir duplicadas",
    ) as Array<{ id: string }>;
    const jaTem = new Set(existentes.map((x) => x.id));
    const inserir = lote.filter((l) => !jaTem.has(l.id));
    if (inserir.length) verificar(await sb.from("transacoes").insert(inserir), "gravar extrato");
    novas += inserir.length;
  }

  const datas = e.lancamentos.map((t) => t.data).sort();
  return { contaId, novas, repetidas: linhas.length - novas, de: datas[0] ?? null, ate: datas[datas.length - 1] ?? null };
}

// ---------- Histórico de planilha ----------
// Lançamentos antigos (antes do Open Finance) vindos da planilha mensal do Lucas, já categorizados por ele.
// Entram como revisados, com categoria manual, e nunca duplicam: o id vem pronto do app.
export type LinhaHistorico = {
  id: string; conta: string; data: string; descricao: string; valor: number; direcao: "DEBIT" | "CREDIT";
  categoria: string | null; subcategoria: string | null; essencial: boolean | null; grupo: string | null;
};
export const CONTA_PLANILHA = "planilha-historico";

export async function importarHistorico(sb: SupabaseClient, linhas: LinhaHistorico[]) {
  const contas = verificar(await sb.from("contas").select("id, tipo, instituicao"), "listar contas") as Array<{ id: string; tipo: string; instituicao: string | null }>;
  const ids = new Set(contas.map((c) => c.id));
  if (linhas.some((l) => l.conta === CONTA_PLANILHA) && !ids.has(CONTA_PLANILHA)) {
    verificar(await sb.from("contas").upsert({ id: CONTA_PLANILHA, tipo: "MANUAL", nome: "Planilha (histórico)", instituicao: "Planilha", atualizado_em: new Date().toISOString() }), "gravar conta da planilha");
    ids.add(CONTA_PLANILHA);
  }
  const proprio = verificar(await sb.from("titulares").select("nome").eq("tipo", "proprio").limit(1), "titular próprio") as Array<{ nome: string }>;
  const dono = proprio[0]?.nome ?? null;
  const credito = new Set(contas.filter((c) => c.tipo === "CREDIT").map((c) => c.id));
  const agora = new Date().toISOString();
  const tudo = linhas.filter((l) => ids.has(l.conta)).map((l) => ({
    id: l.id,
    conta_id: l.conta,
    data: l.data,
    descricao: l.descricao.slice(0, 300),
    valor: l.valor,
    direcao: l.direcao,
    status: "POSTED",
    categoria: l.categoria,
    subcategoria: l.categoria ? l.subcategoria : null,
    essencial: l.categoria ? l.essencial : null,
    grupo: l.grupo,
    origem_categoria: l.categoria ? "manual" : null,
    revisado_em: l.categoria ? agora : null,
    etiquetado_em: l.categoria ? agora : null,
    titular: credito.has(l.conta) && dono ? dono : null,
    origem_titular: credito.has(l.conta) && dono ? "manual" : null,
    atualizado_em: agora,
  }));
  let novas = 0;
  for (let i = 0; i < tudo.length; i += 100) {
    const lote = tudo.slice(i, i + 100); // lotes pequenos: a lista de ids vai na URL da consulta
    const existentes = verificar(await sb.from("transacoes").select("id").in("id", lote.map((l) => l.id)), "conferir duplicadas") as Array<{ id: string }>;
    const jaTem = new Set(existentes.map((x) => x.id));
    const inserir = lote.filter((l) => !jaTem.has(l.id));
    if (inserir.length) verificar(await sb.from("transacoes").insert(inserir), "gravar histórico");
    novas += inserir.length;
  }
  return { recebidas: linhas.length, novas, repetidas: tudo.length - novas, contaInvalida: linhas.length - tudo.length };
}

// ---------- Renda de outra pessoa da casa (visão Família) ----------
// A renda de quem divide a casa (titular do tipo "pessoa") fica numa conta MANUAL própria, com o
// titular em cada lançamento. O app só a usa na visão Família; na visão Pessoal ela não aparece.
// Ids "planilha:renda-..." para nunca duplicar, ficar fora do fechamento e poder ser removida.
// A projeção (valor e dia do salário que se repete até haver reajuste) fica em config "renda_pessoa".
export const CONTA_RENDA = "renda-pessoa";
export type LinhaRenda = { id: string; data: string; descricao: string; valor: number; categoria: string };
export type ProjecaoRenda = { valor: number; dia: number; desde: string };

export async function gravarRendaPessoa(sb: SupabaseClient, titular: string, linhas: LinhaRenda[], projecao: ProjecaoRenda | null) {
  const agora = new Date().toISOString();
  verificar(await sb.from("contas").upsert({ id: CONTA_RENDA, tipo: "MANUAL", nome: `Renda ${titular}`, instituicao: "Renda", atualizado_em: agora }), "gravar conta da renda");
  let novas = 0;
  for (let i = 0; i < linhas.length; i += 100) {
    const lote = linhas.slice(i, i + 100).map((l) => ({
      id: l.id, conta_id: CONTA_RENDA, data: l.data, descricao: l.descricao.slice(0, 300), valor: l.valor, direcao: "CREDIT", status: "POSTED",
      categoria: l.categoria, origem_categoria: "manual", revisado_em: agora, etiquetado_em: agora,
      titular, origem_titular: "manual", atualizado_em: agora,
    }));
    const existentes = verificar(await sb.from("transacoes").select("id").in("id", lote.map((l) => l.id)), "conferir duplicadas") as Array<{ id: string }>;
    const jaTem = new Set(existentes.map((x) => x.id));
    const inserir = lote.filter((l) => !jaTem.has(l.id));
    if (inserir.length) verificar(await sb.from("transacoes").insert(inserir), "gravar renda");
    novas += inserir.length;
  }
  if (projecao) verificar(await sb.from("config").upsert({ chave: "renda_pessoa", valor: { titular, conta: CONTA_RENDA, ...projecao }, atualizado_em: agora }), "gravar projeção da renda");
  return { recebidas: linhas.length, novas, repetidas: linhas.length - novas, projecao };
}

// FGTS e previdência (fora dos bancos): grava o saldo do último extrato de cada item.
export async function gravarPatrimonio(sb: SupabaseClient, novos: ItemPatrimonio[], remover: string[]) {
  const atual = verificar(await sb.from("config").select("valor").eq("chave", "patrimonio").maybeSingle(), "ler patrimônio") as { valor: { itens?: ItemPatrimonio[] } } | null;
  const itens = juntarPatrimonio(atual?.valor?.itens ?? [], novos, remover);
  verificar(await sb.from("config").upsert({ chave: "patrimonio", valor: { itens }, atualizado_em: new Date().toISOString() }), "gravar patrimônio");
  return { itens };
}

export async function removerHistorico(sb: SupabaseClient, ids: string[]) {
  const daPlanilha = ids.filter((id) => id.startsWith("planilha:"));
  if (!daPlanilha.length) return { apagadas: 0 };
  const apagadas = verificar(
    await sb.from("transacoes").delete().in("id", daPlanilha).like("id", "planilha:%").select("id"),
    "apagar histórico",
  ) as Array<{ id: string }>;
  return { apagadas: apagadas.length };
}

// ---------- Categorização ----------

export async function categorizarPendentes(sb: SupabaseClient): Promise<{ regras: number; ia: number; restantes: number }> {
  const pendentes = verificar(
    await sb
      .from("transacoes")
      .select("id, descricao, valor, direcao, categoria_pluggy, tipo_operacao, mcc, doc_pagador, doc_recebedor, contas(tipo, nome, instituicao)")
      .is("categoria", null)
      .order("data", { ascending: false })
      .limit(1000),
    "listar pendentes",
  ) as any[];
  if (!pendentes.length) return { regras: 0, ia: 0, restantes: 0 };

  const regras = verificar(
    await sb.from("regras").select("padrao, categoria, prioridade, subcategoria, essencial, grupo"),
    "listar regras",
  ) as Regra[];
  const docs = verificar(await sb.from("contas").select("documento_titular"), "listar titulares") as Array<{ documento_titular: string | null }>;
  const docsProprios = new Set(docs.map((d) => d.documento_titular ?? "").filter(Boolean));

  // Memória do histórico: o que já foi classificado (à mão, por regra ou pelo sistema) ensina as
  // compras do mesmo estabelecimento. Vale quando ao menos 60% das anteriores foram para a mesma categoria.
  const memoria = new Map<string, Map<string, { n: number; sub: string | null; ess: boolean | null }>>();
  for (let de = 0; de < 50000; de += 1000) {
    const pag = verificar(
      await sb.from("transacoes").select("descricao, categoria, subcategoria, essencial")
        .not("categoria", "is", null).in("origem_categoria", ["manual", "regra", "sistema"]).range(de, de + 999),
      "ler histórico",
    ) as Array<{ descricao: string; categoria: string; subcategoria: string | null; essencial: boolean | null }>;
    for (const h of pag) {
      const p = padraoDaDescricao(h.descricao); if (p.length < 3) continue;
      if (!memoria.has(p)) memoria.set(p, new Map());
      const m = memoria.get(p)!, c = m.get(h.categoria) ?? { n: 0, sub: h.subcategoria, ess: h.essencial };
      c.n++; m.set(h.categoria, c);
    }
    if (pag.length < 1000) break;
  }
  const pelaMemoria = (descricao: string) => {
    const m = memoria.get(padraoDaDescricao(descricao)); if (!m) return null;
    let total = 0, melhor: [string, { n: number; sub: string | null; ess: boolean | null }] | null = null;
    for (const e of m) { total += e[1].n; if (!melhor || e[1].n > melhor[1].n) melhor = e; }
    return melhor && melhor[1].n / total >= 0.6 ? { categoria: melhor[0], subcategoria: melhor[1].sub, essencial: melhor[1].ess } : null;
  };
  const paraIA: any[] = [];
  // Agrupa as que recebem a mesma categoria e grava em lotes: uma chamada por transação estourava
  // o tempo da função quando chegavam centenas de compras de uma vez.
  const lotes = new Map<string, { campos: Record<string, unknown>; ids: string[] }>();
  let porRegra = 0;
  for (const t of pendentes) {
    const conta = t.contas ?? {};
    const r = categorizar(
      {
        descricao: t.descricao,
        direcao: t.direcao,
        tipoConta: conta.tipo ?? "BANK",
        categoriaPluggy: t.categoria_pluggy,
        tipoOperacao: t.tipo_operacao,
        mcc: t.mcc,
        docPagador: t.doc_pagador,
        docRecebedor: t.doc_recebedor,
      },
      regras,
      docsProprios,
    );
    if (r) {
      const campos = {
        categoria: r.categoria,
        origem_categoria: r.origem,
        subcategoria: r.subcategoria ?? null,
        essencial: r.essencial ?? null,
        grupo: r.grupo ?? null,
      };
      const k = JSON.stringify(campos);
      if (!lotes.has(k)) lotes.set(k, { campos, ids: [] });
      lotes.get(k)!.ids.push(t.id);
      porRegra++;
    } else {
      const h = pelaMemoria(t.descricao);
      if (h) {
        const campos = { categoria: h.categoria, origem_categoria: "regra", subcategoria: h.subcategoria, essencial: h.essencial, grupo: null };
        const k = JSON.stringify(campos);
        if (!lotes.has(k)) lotes.set(k, { campos, ids: [] });
        lotes.get(k)!.ids.push(t.id);
        porRegra++;
        continue;
      }
      paraIA.push(t);
    }
  }
  for (const l of lotes.values()) {
    for (let i = 0; i < l.ids.length; i += 200) {
      verificar(await sb.from("transacoes").update(l.campos).in("id", l.ids.slice(i, i + 200)), "categorizar");
    }
  }

  // No máximo 400 por vez para a IA, para caber no tempo da função; o resto vai na próxima rodada.
  const subs = await subcategoriasPorCategoria(sb);
  const sugestoes = await categorizarComIA(paraIA.slice(0, 400).map((t) => paraItemIA(t)), subs, await tiposDeCategoria(sb));
  await gravarSugestoes(sb, sugestoes, true);
  return { regras: porRegra, ia: sugestoes.size, restantes: paraIA.length - sugestoes.size };
}

// deno-lint-ignore no-explicit-any
function paraItemIA(t: any, comCategoria = false): ItemParaIA {
  return {
    id: t.id,
    descricao: t.descricao,
    valor: Number(t.valor),
    direcao: t.direcao,
    conta: `${t.contas?.instituicao ?? ""} ${t.contas?.tipo === "CREDIT" ? "cartão" : "conta"}`.trim(),
    categoria: comCategoria ? t.categoria : null,
  };
}

async function subcategoriasPorCategoria(sb: SupabaseClient): Promise<Map<string, string[]>> {
  const linhas = verificar(await sb.from("subcategorias").select("categoria, nome").order("nome"), "listar subcategorias") as Array<{ categoria: string; nome: string }>;
  const m = new Map<string, string[]>();
  for (const l of linhas) { if (!m.has(l.categoria)) m.set(l.categoria, []); m.get(l.categoria)!.push(l.nome); }
  return m;
}

// Agrupa sugestões iguais e grava em lotes de 200. Com novaCategoria, grava também a categoria e a
// origem "ia"; sem ela, só completa subcategoria e essencial que ainda estão vazios.
async function gravarSugestoes(sb: SupabaseClient, sugestoes: Map<string, SugestaoIA>, novaCategoria: boolean) {
  const grupos = new Map<string, { campos: Record<string, unknown>; ids: string[] }>();
  for (const [id, s] of sugestoes) {
    const partes: Array<[string, Record<string, unknown>]> = [];
    if (novaCategoria) {
      partes.push([`c|${s.categoria}|${s.subcategoria}|${s.essencial}`, { categoria: s.categoria, origem_categoria: "ia", subcategoria: s.subcategoria, essencial: s.essencial }]);
    } else {
      if (s.subcategoria) partes.push([`s|${s.subcategoria}`, { subcategoria: s.subcategoria }]);
      if (s.essencial !== null) partes.push([`e|${s.essencial}`, { essencial: s.essencial }]);
    }
    for (const [k, campos] of partes) {
      if (!grupos.has(k)) grupos.set(k, { campos, ids: [] });
      grupos.get(k)!.ids.push(id);
    }
  }
  for (const g of grupos.values()) {
    for (let i = 0; i < g.ids.length; i += 200) {
      let q = sb.from("transacoes").update(g.campos).in("id", g.ids.slice(i, i + 200));
      if (!novaCategoria) q = "subcategoria" in g.campos ? q.is("subcategoria", null) : q.is("essencial", null);
      verificar(await q, "gravar sugestões da IA");
    }
  }
}

// Completa subcategoria e essencial das transações que já têm categoria mas ficaram sem eles.
// Primeiro pela memória (mesmo estabelecimento já com subcategoria, 60% ou mais iguais), depois pela IA.
// Nunca muda a categoria nem sobrescreve o que já está preenchido.
export async function completarEtiquetas(sb: SupabaseClient, limiteIA = 400): Promise<{ memoria: number; ia: number; restantes: number }> {
  const subs = await subcategoriasPorCategoria(sb);
  const comSubs = [...subs.keys()];
  const tipos = await tiposDeCategoria(sb);
  // deno-lint-ignore no-explicit-any
  const faltando: any[] = [];
  for (let de = 0; de < 20000; de += 1000) {
    const pag = verificar(
      await sb.from("transacoes").select("id, descricao, valor, direcao, categoria, subcategoria, essencial, contas(tipo, instituicao)")
        .not("categoria", "is", null).or("subcategoria.is.null,essencial.is.null").is("etiquetado_em", null)
        .order("data", { ascending: false }).range(de, de + 999),
      "listar sem subcategoria",
    ) as any[];
    for (const t of pag) {
      const precisaSub = t.subcategoria == null && comSubs.includes(t.categoria);
      const precisaEss = t.essencial == null && tipos[t.categoria] === "despesa";
      if (precisaSub || precisaEss) faltando.push(t);
    }
    if (pag.length < 1000) break;
  }
  if (!faltando.length) return { memoria: 0, ia: 0, restantes: 0 };

  // Memória: categoria + estabelecimento -> subcategoria e essencial mais comuns.
  const memoria = new Map<string, Map<string, number>>();
  for (let de = 0; de < 50000; de += 1000) {
    const pag = verificar(
      await sb.from("transacoes").select("descricao, categoria, subcategoria, essencial")
        .not("subcategoria", "is", null).range(de, de + 999),
      "ler histórico de subcategorias",
    ) as Array<{ descricao: string; categoria: string; subcategoria: string; essencial: boolean | null }>;
    for (const h of pag) {
      const k = `${h.categoria}|${padraoDaDescricao(h.descricao)}`;
      if (!memoria.has(k)) memoria.set(k, new Map());
      const v = JSON.stringify([h.subcategoria, h.essencial]);
      memoria.get(k)!.set(v, (memoria.get(k)!.get(v) ?? 0) + 1);
    }
    if (pag.length < 1000) break;
  }
  const pelaMemoria = new Map<string, SugestaoIA>();
  const paraIA: ItemParaIA[] = [];
  for (const t of faltando) {
    const m = memoria.get(`${t.categoria}|${padraoDaDescricao(t.descricao)}`);
    let achou = false;
    if (m) {
      let total = 0, melhor: [string, number] | null = null;
      for (const e of m) { total += e[1]; if (!melhor || e[1] > melhor[1]) melhor = e; }
      if (melhor && melhor[1] / total >= 0.6) {
        const [sub, ess] = JSON.parse(melhor[0]) as [string, boolean | null];
        pelaMemoria.set(t.id, { categoria: t.categoria, subcategoria: sub, essencial: ess });
        achou = ess !== null || tipos[t.categoria] !== "despesa";
      }
    }
    if (!achou) paraIA.push(paraItemIA(t, true));
  }
  await gravarSugestoes(sb, pelaMemoria, false);
  const sugestoes = await categorizarComIA(paraIA.slice(0, limiteIA), subs, tipos);
  await gravarSugestoes(sb, sugestoes, false);
  // Marca as que já passaram, mesmo sem subcategoria que sirva, para não voltarem à IA.
  const vistos = [...pelaMemoria.keys(), ...sugestoes.keys()];
  const agora = new Date().toISOString();
  for (let i = 0; i < vistos.length; i += 200) {
    verificar(await sb.from("transacoes").update({ etiquetado_em: agora }).in("id", vistos.slice(i, i + 200)), "marcar etiquetadas");
  }
  return { memoria: pelaMemoria.size, ia: sugestoes.size, restantes: paraIA.length - sugestoes.size };
}

// Correção manual: grava a categoria e, se pedido, cria uma regra e aplica às
// transações parecidas que ainda não foram corrigidas à mão.
export interface ExtrasCategoria {
  subcategoria?: string | null;
  essencial?: boolean | null;
  grupo?: "Pessoal" | "Compartilhado" | "Casamento" | null;
}

export async function corrigirCategoria(
  sb: SupabaseClient,
  id: string,
  categoria: string,
  criarRegra = true,
  extras: ExtrasCategoria = {},
) {
  const t = verificar(
    await sb.from("transacoes").select("id, descricao").eq("id", id).maybeSingle(),
    "buscar transação",
  ) as { id: string; descricao: string } | null;
  if (!t) return null;
  const detalhes = {
    subcategoria: extras.subcategoria ?? null,
    essencial: extras.essencial ?? null,
    grupo: extras.grupo ?? null,
  };
  verificar(
    await sb.from("transacoes").update({ categoria, origem_categoria: "manual", revisado_em: new Date().toISOString(), ...detalhes, etiquetado_em: null }).eq("id", t.id),
    "corrigir",
  );

  const padrao = padraoDaDescricao(t.descricao);
  let afetadas = 0;
  if (criarRegra && padrao.length >= 3) {
    verificar(
      await sb.from("regras").upsert({ padrao, categoria, prioridade: 100, ...detalhes }, { onConflict: "padrao" }),
      "gravar regra",
    );
    const parecidas = verificar(
      await sb.from("transacoes").select("id, descricao").or("origem_categoria.is.null,origem_categoria.neq.manual").ilike("descricao", `%${padrao.split(" ")[0]}%`),
      "buscar parecidas",
    ) as Array<{ id: string; descricao: string }>;
    const alvo = parecidas.filter((p) => padraoDaDescricao(p.descricao).includes(padrao) && p.id !== t.id);
    // Em lotes de 200 numa chamada só, em vez de uma por transação (era o que deixava lento).
    const ids = alvo.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 200) {
      verificar(await sb.from("transacoes").update({ categoria, origem_categoria: "regra", ...detalhes, etiquetado_em: null }).in("id", ids.slice(i, i + 200)), "aplicar regra");
    }
    afetadas = alvo.length;
  }
  return { descricao: t.descricao, padrao, afetadas };
}

// ---------- Dados para o app ----------

// Tudo o que o app precisa para montar as telas. O app calcula os painéis no aparelho,
// então novas visões não exigem mudar o servidor.
// `recentes`: carga rápida para abrir o app (só as transações com data ou chegada a partir de
// `recentes.data` / `recentes.criado`, sem o histórico dos investimentos). O app junta com o que já tem.
export async function dadosDoApp(sb: SupabaseClient, desde: string, recentes?: { data: string; criado: string }) {
  const [contas, investimentos, categorias, itens, subcategorias, titulares, regrasTitular, metas, diario, invHist, fechamentos, renda, patrimonio] = await Promise.all([
    sb.from("contas").select("id, tipo, subtipo, nome, instituicao, saldo, atualizado_em"),
    sb.from("investimentos").select("id, item_id, nome, tipo, saldo, dados, atualizado_em"),
    sb.from("categorias").select("nome, tipo, ordem, icone, essencial").order("ordem"),
    sb.from("itens").select("id, instituicao, status, atualizado_em"),
    sb.from("subcategorias").select("categoria, nome, essencial").order("categoria").order("nome"),
    sb.from("titulares").select("nome, tipo, ordem").order("ordem").order("nome"),
    sb.from("regras_titular").select("tipo, valor, titular"),
    sb.from("metas").select("categoria, teto"),
    sb.from("diario").select("dia, zerou").gte("dia", desde).order("dia"),
    recentes
      ? Promise.resolve({ data: [], error: null })
      : sb.from("investimentos_historico").select("investimento_id, dia, saldo").gte("dia", desde).order("dia").limit(20000),
    sb.from("fechamentos").select("dia, enviado_em, total, resumo").order("dia", { ascending: false }).limit(14),
    sb.from("config").select("valor").eq("chave", "renda_pessoa").maybeSingle(),
    sb.from("config").select("valor").eq("chave", "patrimonio").maybeSingle(),
  ]);

  // O PostgREST devolve no máximo 1000 linhas por página.
  const transacoes: unknown[] = [];
  for (let de = 0; de < 50000; de += 1000) {
    let q = sb
      .from("transacoes")
      .select("id, codigo, conta_id, data, descricao, valor, direcao, status, categoria, subcategoria, essencial, grupo, origem_categoria, parcela, final_cartao, titular, origem_titular, acertado_em, revisado_em, expurgado, criado_em");
    q = recentes ? q.or(`data.gte.${recentes.data},criado_em.gte.${recentes.criado}`) : q.gte("data", desde);
    const pagina = verificar(
      await q
        .order("data", { ascending: false })
        .order("codigo", { ascending: false })
        .range(de, de + 999),
      "listar transações",
    ) as unknown[];
    transacoes.push(...pagina);
    if (pagina.length < 1000) break;
  }

  return {
    geradoEm: new Date().toISOString(),
    ...(recentes ? { parcial: recentes } : {}),
    contas: verificar(contas, "listar contas"),
    investimentos: verificar(investimentos, "listar investimentos"),
    categorias: verificar(categorias, "listar categorias"),
    subcategorias: verificar(subcategorias, "listar subcategorias"),
    itens: verificar(itens, "listar itens"),
    titulares: verificar(titulares, "listar titulares"),
    regrasTitular: verificar(regrasTitular, "listar regras de titular"),
    metas: verificar(metas, "listar metas"),
    diario: verificar(diario, "listar diário"),
    investimentosHistorico: verificar(invHist, "listar histórico dos investimentos"),
    fechamentos: verificar(fechamentos, "listar fechamentos"),
    rendaPessoa: renda.data?.valor ?? null,
    patrimonio: patrimonio.data?.valor?.itens ?? [],
    transacoes,
  };
}

// Sincroniza todos os itens da Pluggy (se configurada) e categoriza o que estiver pendente.
export async function sincronizarTudo(sb: SupabaseClient) {
  const resultados: unknown[] = [];
  if (pluggyConfigurada()) {
    const p = pluggy();
    for (const id of await todosOsItens(sb)) {
      try {
        resultados.push(await sincronizarItem(sb, p, id));
      } catch (e) {
        console.error("Falha no item", id, String(e));
        resultados.push({ itemId: id, erro: String(e) });
      }
    }
  }
  // Gastos do Wallet que o banco já entregou passam suas marcas para o lançamento do banco.
  const wallet = await conciliarWallet(sb).catch((e) => { console.error("conciliar wallet", String(e)); return null; });
  // O dono vem antes da categorização, que pode demorar (IA) e não deve impedir esta etapa.
  const titulares = await atribuirTitulares(sb);
  const categorizacao = await categorizarPendentes(sb);
  // Etiquetas só quando a IA da categorização usou pouco do tempo da função.
  const etiquetas = categorizacao.ia < 100 ? await completarEtiquetas(sb, 200) : null;
  return { itens: resultados, wallet, categorizacao, etiquetas, titulares };
}

// ---------- Titular das compras do cartão, acertos, metas e diário ----------

async function contasComTitular(sb: SupabaseClient): Promise<string[]> {
  const contas = verificar(await sb.from("contas").select("id, tipo, nome, instituicao"), "listar contas") as Array<
    { id: string; tipo: string; nome: string; instituicao: string | null }
  >;
  return contas.filter(contaComTitular).map((c) => c.id);
}

// Aplica as regras de titular às compras do cartão que ainda não têm dono.
// Nunca mexe no que o Lucas definiu à mão.
export async function atribuirTitulares(sb: SupabaseClient): Promise<number> {
  const contas = await contasComTitular(sb);
  if (!contas.length) return 0;
  const regras = verificar(await sb.from("regras_titular").select("tipo, valor, titular"), "listar regras de titular") as RegraTitular[];
  if (!regras.length) return 0;
  const pendentes = verificar(
    await sb.from("transacoes").select("id, descricao, final_cartao").in("conta_id", contas).is("titular", null).limit(5000),
    "listar sem titular",
  ) as Array<{ id: string; descricao: string; final_cartao: string | null }>;
  // Junta por dono e origem e grava em lotes de 200: uma chamada por transação estourava o tempo
  // da função quando chegavam muitas compras de uma vez.
  const lotes = new Map<string, { titular: string; origem: string; ids: string[] }>();
  for (const t of pendentes) {
    const s = sugerirTitular({ descricao: t.descricao, finalCartao: t.final_cartao }, regras);
    if (!s) continue;
    const k = `${s.titular}|${s.origem}`;
    if (!lotes.has(k)) lotes.set(k, { titular: s.titular, origem: s.origem, ids: [] });
    lotes.get(k)!.ids.push(t.id);
  }
  let n = 0;
  for (const l of lotes.values()) {
    for (let i = 0; i < l.ids.length; i += 200) {
      verificar(
        await sb.from("transacoes").update({ titular: l.titular, origem_titular: l.origem }).in("id", l.ids.slice(i, i + 200)).is("titular", null),
        "aplicar titular",
      );
    }
    n += l.ids.length;
  }
  return n;
}

// Define o dono de uma compra. Com regra "padrao", vale para o estabelecimento;
// com "cartao", para todo o cartão com aquele final. As compras já definidas à mão ficam como estão.
export async function definirTitular(sb: SupabaseClient, id: string, titular: string, regra: "padrao" | "cartao" | null) {
  const t = verificar(
    await sb.from("transacoes").select("id, descricao, final_cartao, conta_id").eq("id", id).maybeSingle(),
    "buscar transação",
  ) as { id: string; descricao: string; final_cartao: string | null; conta_id: string } | null;
  if (!t) return null;
  verificar(
    await sb.from("transacoes").update({ titular, origem_titular: "manual", revisado_em: new Date().toISOString() }).eq("id", id),
    "definir titular",
  );
  let afetadas = 0;
  const valor = regra === "cartao" ? t.final_cartao : regra === "padrao" ? padraoDaDescricao(t.descricao) : null;
  if (regra && valor && valor.length >= 3) {
    verificar(await sb.from("regras_titular").upsert({ tipo: regra, valor, titular }, { onConflict: "tipo,valor" }), "gravar regra de titular");
    const contas = await contasComTitular(sb);
    const candidatas = verificar(
      await sb
        .from("transacoes")
        .select("id, descricao, final_cartao")
        .in("conta_id", contas)
        .or("origem_titular.is.null,origem_titular.neq.manual")
        .neq("id", id)
        .limit(5000),
      "buscar parecidas",
    ) as Array<{ id: string; descricao: string; final_cartao: string | null }>;
    const alvo = candidatas.filter((c) =>
      regra === "cartao" ? c.final_cartao === valor : padraoDaDescricao(c.descricao).includes(valor)
    );
    const ids = alvo.map((c) => c.id);
    for (let i = 0; i < ids.length; i += 200) {
      verificar(
        await sb.from("transacoes").update({ titular, origem_titular: regra === "cartao" ? "cartao" : "regra" }).in("id", ids.slice(i, i + 200)),
        "aplicar regra de titular",
      );
    }
    afetadas = alvo.length;
  }
  return { afetadas, regra: valor };
}

// Dono fixo de um cartão pelo final (adicional de alguém ou cartão da empresa).
export async function regraCartao(sb: SupabaseClient, final: string, titular: string) {
  verificar(await sb.from("regras_titular").upsert({ tipo: "cartao", valor: final, titular }, { onConflict: "tipo,valor" }), "gravar regra de cartão");
  const contas = await contasComTitular(sb);
  if (!contas.length) return { afetadas: 0 };
  const alvo = verificar(
    await sb.from("transacoes").select("id").in("conta_id", contas).eq("final_cartao", final).or("origem_titular.is.null,origem_titular.neq.manual"),
    "buscar compras do cartão",
  ) as Array<{ id: string }>;
  for (let i = 0; i < alvo.length; i += 200) {
    verificar(
      await sb.from("transacoes").update({ titular, origem_titular: "cartao" }).in("id", alvo.slice(i, i + 200).map((a) => a.id)),
      "aplicar regra de cartão",
    );
  }
  return { afetadas: alvo.length };
}

// Aplica a mesma categoria a transações escolhidas pelo Lucas (as parecidas que ele aprovou).
// Não cria regra: só vale para essas.
export async function aplicarCategoria(
  sb: SupabaseClient,
  ids: string[],
  categoria: string,
  extras: { subcategoria: string | null; essencial: boolean | null },
) {
  const agora = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    verificar(
      await sb.from("transacoes").update({ categoria, origem_categoria: "manual", revisado_em: agora, ...extras, etiquetado_em: null }).in("id", ids.slice(i, i + 200)),
      "aplicar categoria",
    );
  }
  return { aplicadas: ids.length, revisado_em: agora };
}

// Confirma de uma vez as categorias sugeridas pela IA (só as que ainda são da IA).
// Com `todas` (validação do fechamento do dia), grava também a revisão das que vieram por regra.
export async function confirmarLote(sb: SupabaseClient, ids: string[], todas = false) {
  const agora = new Date().toISOString();
  let n = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const r = verificar(
      await sb.from("transacoes").update({ origem_categoria: "manual", revisado_em: agora }).in("id", ids.slice(i, i + 200)).eq("origem_categoria", "ia").select("id"),
      "confirmar em lote",
    ) as Array<{ id: string }>;
    n += r.length;
    if (todas) {
      const outras = verificar(
        await sb.from("transacoes").update({ revisado_em: agora }).in("id", ids.slice(i, i + 200)).is("revisado_em", null).not("categoria", "is", null).select("id"),
        "validar em lote",
      ) as Array<{ id: string }>;
      n += outras.length;
    }
  }
  return { confirmadas: n, revisado_em: agora };
}

export async function acertar(sb: SupabaseClient, ids: string[], desfazer = false) {
  if (!ids.length) return { acertadas: 0 };
  const quando = desfazer ? null : new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    verificar(await sb.from("transacoes").update({ acertado_em: quando }).in("id", ids.slice(i, i + 200)), "acertar");
  }
  return { acertadas: ids.length, acertado_em: quando };
}

// Tira (ou devolve) gastos das análises: reembolso pela empresa ou outra situação fora do comum.
// A parte de pessoa (compras no cartão dela e "Transferência <nome>") nunca é expurgada.
export async function expurgar(sb: SupabaseClient, ids: string[], valor: boolean) {
  if (valor) {
    const pessoas = (verificar(await sb.from("titulares").select("nome").eq("tipo", "pessoa"), "titulares de pessoa") as Array<{ nome: string }>).map((x) => x.nome);
    if (pessoas.length) {
      const cats = pessoas.map((n) => `Transferência ${n}`);
      const bloqueadas = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const r = verificar(await sb.from("transacoes").select("id, titular, categoria").in("id", ids.slice(i, i + 200)), "ler para expurgar") as Array<{ id: string; titular: string | null; categoria: string | null }>;
        for (const t of r) if ((t.titular && pessoas.includes(t.titular)) || (t.categoria && cats.includes(t.categoria))) bloqueadas.add(t.id);
      }
      ids = ids.filter((x) => !bloqueadas.has(x));
    }
  }
  for (let i = 0; i < ids.length; i += 200) {
    verificar(await sb.from("transacoes").update({ expurgado: valor }).in("id", ids.slice(i, i + 200)), "expurgar");
  }
  return { expurgadas: ids.length, expurgado: valor };
}

export async function salvarMeta(sb: SupabaseClient, categoria: string, teto: number | null) {
  if (teto == null) verificar(await sb.from("metas").delete().eq("categoria", categoria), "apagar meta");
  else verificar(await sb.from("metas").upsert({ categoria, teto }), "gravar meta");
  return { ok: true };
}

export async function novoTitular(sb: SupabaseClient, nome: string, tipo: "pessoa" | "empresa") {
  verificar(await sb.from("titulares").upsert({ nome, tipo, ordem: tipo === "empresa" ? 90 : 50 }, { onConflict: "nome" }), "gravar titular");
  return { ok: true };
}

// Marca o dia de hoje no diário do jogo. "zerou" nunca volta para falso no mesmo dia.
export async function registrarDia(sb: SupabaseClient, dia: string, zerou: boolean) {
  if (zerou) verificar(await sb.from("diario").upsert({ dia, zerou: true }), "gravar diário");
  else verificar(await sb.from("diario").upsert({ dia, zerou: false }, { onConflict: "dia", ignoreDuplicates: true }), "gravar diário");
  return { ok: true };
}

// ---------- Uso do app ----------
export async function registrarUso(sb: SupabaseClient, eventos: Array<{ em?: string; evento: string; detalhe?: unknown }>) {
  const linhas = eventos.map((e) => ({ em: e.em ?? new Date().toISOString(), evento: e.evento, detalhe: e.detalhe ?? null }));
  if (linhas.length) verificar(await sb.from("uso").insert(linhas), "gravar uso");
  // Guarda só os últimos 180 dias.
  const limite = new Date(Date.now() - 180 * 864e5).toISOString();
  verificar(await sb.from("uso").delete().lt("em", limite), "limpar uso antigo");
  return { gravados: linhas.length };
}

// Resumo agregado do uso dos últimos dias: contagens por evento e por detalhe principal.
export async function resumoDoUso(sb: SupabaseClient, dias = 30) {
  const desde = new Date(Date.now() - dias * 864e5).toISOString();
  const linhas = verificar(await sb.from("uso").select("em, evento, detalhe").gte("em", desde).order("em").limit(20000), "ler uso") as Array<
    { em: string; evento: string; detalhe: Record<string, unknown> | null }
  >;
  const cont: Record<string, Record<string, number>> = {};
  const diasUso = new Set<string>();
  for (const l of linhas) {
    diasUso.add(l.em.slice(0, 10));
    const d = l.detalhe ?? {};
    const chave = ["tela", "campo", "origem", "via"].map((k) => d[k]).filter(Boolean).join(" · ") || "-";
    cont[l.evento] ??= {};
    cont[l.evento][chave] = (cont[l.evento][chave] ?? 0) + (typeof d.n === "number" ? d.n : 1);
  }
  const top = Object.fromEntries(Object.entries(cont).map(([e, m]) => [e, Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 15))]));
  return { dias, diasComUso: diasUso.size, eventos: linhas.length, porEvento: top };
}

// Tipos de todas as categorias: as fixas do código mais as criadas pelo Lucas no app.
export async function tiposDeCategoria(sb: SupabaseClient) {
  const linhas = verificar(await sb.from("categorias").select("nome, tipo"), "listar categorias") as Array<{ nome: string; tipo: string }>;
  return mesclarCategorias(linhas);
}

// Nova categoria criada pelo app. Entra no fim da lista do seu tipo.
export async function novaCategoria(sb: SupabaseClient, nome: string, tipo: "despesa" | "receita" | "neutro", icone: string | null) {
  const ultima = verificar(await sb.from("categorias").select("ordem").order("ordem", { ascending: false }).limit(1), "ler ordem") as Array<{ ordem: number | null }>;
  const ordem = (Number(ultima[0]?.ordem) || 0) + 10;
  verificar(await sb.from("categorias").insert({ nome, tipo, ordem, icone }), "gravar categoria");
  return { nome, tipo, ordem, icone };
}

export async function novaSubcategoria(sb: SupabaseClient, categoria: string, nome: string) {
  verificar(await sb.from("subcategorias").upsert({ categoria, nome }, { onConflict: "categoria,nome" }), "gravar subcategoria");
  return { categoria, nome };
}

// Essencial definido pelo Lucas para a categoria inteira ou para uma subcategoria (null = não definido).
export async function definirEssencial(sb: SupabaseClient, categoria: string, subcategoria: string | null, valor: boolean | null) {
  if (subcategoria) {
    verificar(await sb.from("subcategorias").upsert({ categoria, nome: subcategoria, essencial: valor }, { onConflict: "categoria,nome" }), "gravar essencial da subcategoria");
  } else {
    verificar(await sb.from("categorias").update({ essencial: valor }).eq("nome", categoria), "gravar essencial da categoria");
  }
  return { ok: true };
}

// ---------- Apple Wallet ----------
// Gasto avisado na hora pelo atalho do iPhone. Fica como pendente (id "wallet:...") até o banco
// entregar o mesmo lançamento pelo Open Finance; aí a conciliação passa as marcas para o do banco e apaga este.

export const CONTA_WALLET = "manual-wallet";

export async function tokenWalletValido(sb: SupabaseClient, recebido: string | null): Promise<boolean> {
  if (!recebido || recebido.length < 20) return false;
  const { data } = await sb.from("config").select("valor").eq("chave", "wallet").maybeSingle();
  const esperado = data?.valor?.token;
  if (typeof esperado !== "string" || esperado.length !== recebido.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

export async function registrarWallet(sb: SupabaseClient, c: Record<string, unknown>) {
  const valor = lerValor(c.valor);
  if (!valor) return { erro: "Valor ausente ou zero. Confira o campo Valor do atalho" };
  const limpo = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const comerciante = limpo(c.comerciante, 200), cartao = limpo(c.cartao, 80);
  if (!comerciante) return { erro: "Comerciante ausente. Confira o campo Comerciante do atalho" };

  const contas = verificar(await sb.from("contas").select("id, tipo, nome, instituicao"), "listar contas") as ContaFechamento[];
  const conta = escolherConta(cartao, contas) ?? CONTA_WALLET;
  const dia = hojeBrasilia();

  // O atalho pode disparar duas vezes, às vezes com outro nome de comerciante: o mesmo valor nos últimos 10 minutos não entra de novo.
  const antes = new Date(Date.now() - 10 * 60e3).toISOString();
  const repetido = verificar(
    await sb.from("transacoes").select("id").like("id", "wallet:%").eq("valor", valor).gte("criado_em", antes).limit(1),
    "conferir repetido",
  ) as Array<{ id: string }>;
  if (repetido.length) return { ok: true, repetido: true, id: repetido[0].id };

  const id = `wallet:${crypto.randomUUID()}`;
  verificar(
    await sb.from("transacoes").insert({ id, conta_id: conta, data: dia, descricao: comerciante, valor, direcao: "DEBIT", status: "PENDING" }),
    "gravar gasto do Wallet",
  );
  return { ok: true, id, conta, valor, comerciante };
}

// Passa as marcas do gasto do Wallet (categoria, dono, revisão) para o lançamento do banco que chegou
// e apaga o do Wallet. Roda antes da categorização, para o do banco herdar o que já estava classificado.
export async function conciliarWallet(sb: SupabaseClient): Promise<{ conciliados: number; pendentes: number }> {
  const todos = verificar(
    await sb.from("transacoes").select("id, conta_id, data, valor, descricao, criado_em").like("id", "wallet:%").order("data").limit(500),
    "listar gastos do Wallet",
  ) as Array<{ id: string; conta_id: string; data: string; valor: number; descricao: string; criado_em: string }>;
  // Avisos repetidos do mesmo pagamento viram um só antes de conciliar com o banco.
  const repetidos = new Set(repetidosWallet(todos, CONTA_WALLET));
  if (repetidos.size) verificar(await sb.from("transacoes").delete().in("id", [...repetidos]).like("id", "wallet:%"), "apagar avisos repetidos do Wallet");
  const w = todos.filter((x) => !repetidos.has(x.id));
  if (!w.length) return { conciliados: 0, pendentes: 0 };
  const menor = w[0].data, maior = w[w.length - 1].data;
  const de = new Date(Date.parse(menor + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
  const ate = new Date(Date.parse(maior + "T12:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
  const candidatas = verificar(
    await sb.from("transacoes").select("id, conta_id, data, valor, descricao").eq("direcao", "DEBIT").not("id", "like", "wallet:%").not("id", "like", "planilha:%").gte("data", de).lte("data", ate).limit(5000),
    "listar lançamentos do banco",
  ) as Array<{ id: string; conta_id: string; data: string; valor: number; descricao: string }>;
  const contas = verificar(await sb.from("contas").select("id, tipo, nome, instituicao"), "listar contas") as ContaFechamento[];
  const porConta = new Map(contas.map((c) => [c.id, c]));
  const bancoDe = (id: string) => { const c = porConta.get(id); return c ? nomeCurtoConta(c).replace(/\s+(cartão|conta|investimentos|manual)$/, "") : null; };
  const pares = conciliarCom(w, candidatas, bancoDe, CONTA_WALLET);
  let n = 0;
  for (const p of pares) {
    const [antiga, nova] = await Promise.all([
      sb.from("transacoes").select("categoria, subcategoria, essencial, grupo, origem_categoria, titular, origem_titular, revisado_em, expurgado, acertado_em, etiquetado_em").eq("id", p.wallet).maybeSingle(),
      sb.from("transacoes").select("categoria, titular").eq("id", p.banco).maybeSingle(),
    ]);
    const a = antiga.data, b = nova.data;
    if (a && b) {
      const campos: Record<string, unknown> = {};
      if (!b.categoria && a.categoria) Object.assign(campos, { categoria: a.categoria, subcategoria: a.subcategoria, essencial: a.essencial, grupo: a.grupo, origem_categoria: a.origem_categoria, etiquetado_em: a.etiquetado_em });
      if (!b.titular && a.titular) Object.assign(campos, { titular: a.titular, origem_titular: a.origem_titular });
      if (a.revisado_em) campos.revisado_em = a.revisado_em;
      if (a.expurgado) campos.expurgado = true;
      if (a.acertado_em) campos.acertado_em = a.acertado_em;
      if (Object.keys(campos).length) verificar(await sb.from("transacoes").update(campos).eq("id", p.banco), "passar marcas do Wallet");
    }
    verificar(await sb.from("transacoes").delete().eq("id", p.wallet).like("id", "wallet:%"), "apagar gasto conciliado");
    n++;
  }
  return { conciliados: n, pendentes: w.length - n };
}

// Últimas tentativas do atalho (também as recusadas), para o Perfil mostrar se o aviso chegou ao servidor.
export async function anotarTentativaWallet(sb: SupabaseClient, resultado: string, corpo?: Record<string, unknown>) {
  try {
    const { data } = await sb.from("config").select("valor").eq("chave", "wallet_log").maybeSingle();
    const antes = Array.isArray(data?.valor?.itens) ? data!.valor.itens : [];
    const item = { em: new Date().toISOString(), resultado, cartao: String(corpo?.cartao ?? "").slice(0, 40) || null, valor: String(corpo?.valor ?? "").slice(0, 20) || null };
    await sb.from("config").upsert({ chave: "wallet_log", valor: { itens: [item, ...antes].slice(0, 8) }, atualizado_em: new Date().toISOString() });
  } catch (e) {
    console.error("anotar tentativa wallet", String(e));
  }
}
