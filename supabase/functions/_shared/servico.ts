// Operações compartilhadas pelas funções: banco de dados e Pluggy.

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { categorizar, padraoDaDescricao, Regra } from "./categorizar.ts";
import { Extrato, idContaExtrato } from "./extrato.ts";
import { categorizarComIA } from "./ia.ts";
import { linhaConta, linhaTransacao, Pluggy, PluggyTransacao } from "./pluggy.ts";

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

// Atualiza item, contas e investimentos. Devolve as contas do item.
export async function atualizarItem(sb: SupabaseClient, p: Pluggy, itemId: string) {
  const item = await p.item(itemId);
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
          atualizado_em: new Date().toISOString(),
        })),
      ),
      "gravar investimentos",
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

// Sincroniza um item: contas e transações dos últimos `dias` dias.
// Na primeira vez (conta sem transações) busca 365 dias.
export async function sincronizarItem(sb: SupabaseClient, p: Pluggy, itemId: string, dias = 10) {
  const contas = await atualizarItem(sb, p, itemId);
  let total = 0;
  for (const c of contas) {
    const { count } = await sb.from("transacoes").select("id", { count: "exact", head: true }).eq("conta_id", c.id);
    const janela = (count ?? 0) === 0 ? 365 : dias;
    const de = new Date(Date.now() - janela * 86400000).toISOString().slice(0, 10);
    total += await gravarTransacoes(sb, await p.transacoesDesde(c.id, de));
  }
  return { itemId, contas: contas.length, transacoes: total };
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

  const paraIA: any[] = [];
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
      verificar(
        await sb
          .from("transacoes")
          .update({
            categoria: r.categoria,
            origem_categoria: r.origem,
            subcategoria: r.subcategoria ?? null,
            essencial: r.essencial ?? null,
            grupo: r.grupo ?? null,
          })
          .eq("id", t.id),
        "categorizar",
      );
      porRegra++;
    } else {
      paraIA.push(t);
    }
  }

  const sugestoes = await categorizarComIA(
    paraIA.map((t) => ({
      id: t.id,
      descricao: t.descricao,
      valor: Number(t.valor),
      direcao: t.direcao,
      conta: `${t.contas?.instituicao ?? ""} ${t.contas?.tipo === "CREDIT" ? "cartão" : "conta"}`.trim(),
    })),
  );
  for (const [id, categoria] of sugestoes) {
    verificar(await sb.from("transacoes").update({ categoria, origem_categoria: "ia" }).eq("id", id), "categorizar (IA)");
  }
  return { regras: porRegra, ia: sugestoes.size, restantes: paraIA.length - sugestoes.size };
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
  verificar(await sb.from("transacoes").update({ categoria, origem_categoria: "manual", ...detalhes }).eq("id", t.id), "corrigir");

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
    for (const p of alvo) {
      verificar(await sb.from("transacoes").update({ categoria, origem_categoria: "regra", ...detalhes }).eq("id", p.id), "aplicar regra");
    }
    afetadas = alvo.length;
  }
  return { descricao: t.descricao, padrao, afetadas };
}

// ---------- Dados para o app ----------

// Tudo o que o app precisa para montar as telas. O app calcula os painéis no aparelho,
// então novas visões não exigem mudar o servidor.
export async function dadosDoApp(sb: SupabaseClient, desde: string) {
  const [contas, investimentos, categorias, itens, subcategorias] = await Promise.all([
    sb.from("contas").select("id, tipo, subtipo, nome, instituicao, saldo, atualizado_em"),
    sb.from("investimentos").select("id, item_id, nome, tipo, saldo, atualizado_em"),
    sb.from("categorias").select("nome, tipo, ordem").order("ordem"),
    sb.from("itens").select("id, instituicao, status, atualizado_em"),
    sb.from("subcategorias").select("categoria, nome").order("categoria").order("nome"),
  ]);

  // O PostgREST devolve no máximo 1000 linhas por página.
  const transacoes: unknown[] = [];
  for (let de = 0; de < 50000; de += 1000) {
    const pagina = verificar(
      await sb
        .from("transacoes")
        .select("id, codigo, conta_id, data, descricao, valor, direcao, status, categoria, subcategoria, essencial, grupo, origem_categoria, parcela")
        .gte("data", desde)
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
    contas: verificar(contas, "listar contas"),
    investimentos: verificar(investimentos, "listar investimentos"),
    categorias: verificar(categorias, "listar categorias"),
    subcategorias: verificar(subcategorias, "listar subcategorias"),
    itens: verificar(itens, "listar itens"),
    transacoes,
  };
}

export async function lancarManual(
  sb: SupabaseClient,
  l: { contaId: string; data: string; descricao: string; valor: number; direcao: "DEBIT" | "CREDIT"; categoria: string },
) {
  return verificar(
    await sb
      .from("transacoes")
      .insert({
        id: `manual-${crypto.randomUUID()}`,
        conta_id: l.contaId,
        data: l.data,
        descricao: l.descricao.slice(0, 300),
        valor: Math.round(l.valor * 100) / 100,
        direcao: l.direcao,
        status: "POSTED",
        categoria: l.categoria,
        origem_categoria: "manual",
      })
      .select("id, codigo")
      .single(),
    "lançar",
  );
}

// Só apaga lançamentos manuais; o que veio do banco volta na próxima sincronização.
export async function apagarManual(sb: SupabaseClient, id: string) {
  if (!id.startsWith("manual-") && !id.startsWith("ticket-")) throw new Error("Só lançamentos manuais podem ser apagados");
  verificar(await sb.from("transacoes").delete().eq("id", id), "apagar");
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
  const categorizacao = await categorizarPendentes(sb);
  return { itens: resultados, categorizacao };
}
