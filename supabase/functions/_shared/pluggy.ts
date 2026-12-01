// Cliente mínimo da API da Pluggy (https://docs.pluggy.ai). Usa só fetch.

import { dataPluggyParaBrasilia } from "./datas.ts";
import { finalDoCartao } from "./titular.ts";

const BASE = "https://api.pluggy.ai";

export interface PluggyConta {
  id: string;
  itemId: string;
  type: "BANK" | "CREDIT";
  subtype: string;
  name: string;
  marketingName?: string | null;
  number?: string | null;
  balance?: number | null;
  taxNumber?: string | null;
}

export interface PluggyTransacao {
  id: string;
  accountId: string;
  date: string;
  description: string;
  descriptionRaw?: string | null;
  amount: number;
  type: "DEBIT" | "CREDIT";
  status?: string | null;
  category?: string | null;
  operationType?: string | null;
  creditCardMetadata?: {
    installmentNumber?: number | null;
    totalInstallments?: number | null;
    payeeMCC?: number | null;
    cardNumber?: string | null;
  } | null;
  paymentData?: {
    payer?: { documentNumber?: { value?: string | null } | null } | null;
    receiver?: { documentNumber?: { value?: string | null } | null } | null;
  } | null;
}

export interface PluggyItem {
  id: string;
  status?: string;
  updatedAt?: string;
  lastUpdatedAt?: string | null;
  executionStatus?: string | null;
  connector?: { name?: string } | null;
}

export interface PluggyInvestimento {
  id: string;
  itemId: string;
  name: string;
  type?: string | null;
  balance?: number | null;
  // Demais campos (rentabilidade, valor aplicado, vencimento, taxa, emissor...) vão inteiros para `dados`.
  [campo: string]: unknown;
}

export class Pluggy {
  private apiKey: string | null = null;
  private expiraEm = 0;

  private clientId: string;
  private clientSecret: string;

  constructor(clientId: string, clientSecret: string) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
  }

  private async chave(): Promise<string> {
    if (this.apiKey && Date.now() < this.expiraEm) return this.apiKey;
    const r = await fetch(`${BASE}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: this.clientId, clientSecret: this.clientSecret }),
    });
    if (!r.ok) throw new Error(`Pluggy /auth falhou: ${r.status} ${await r.text()}`);
    this.apiKey = (await r.json()).apiKey as string;
    this.expiraEm = Date.now() + 90 * 60 * 1000; // a chave vale 2 horas; renova antes
    return this.apiKey;
  }

  async get<T>(caminhoOuUrl: string, metodo = "GET", corpo?: unknown): Promise<T> {
    const url = caminhoOuUrl.startsWith("http") ? caminhoOuUrl : `${BASE}${caminhoOuUrl}`;
    if (!url.startsWith(BASE + "/")) throw new Error(`URL fora da Pluggy recusada: ${url}`);
    const r = await fetch(url, {
      method: metodo,
      headers: { "X-API-KEY": await this.chave(), "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    if (!r.ok) throw new Error(`Pluggy ${metodo} ${url} falhou: ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  }

  item(itemId: string) {
    return this.get<PluggyItem>(`/items/${encodeURIComponent(itemId)}`);
  }

  // Pede ao banco dados novos (PATCH /items/{id}). O resultado chega alguns minutos depois.
  // Itens do MeuPluggy (proxy) recusam: esses atualizam sozinhos uma vez por dia.
  pedirAtualizacao(itemId: string) {
    return this.get<PluggyItem>(`/items/${encodeURIComponent(itemId)}`, "PATCH", {});
  }

  async contas(itemId: string): Promise<PluggyConta[]> {
    const r = await this.get<{ results: PluggyConta[] }>(`/accounts?itemId=${encodeURIComponent(itemId)}`);
    return r.results ?? [];
  }

  async investimentos(itemId: string): Promise<PluggyInvestimento[]> {
    try {
      const r = await this.get<{ results: PluggyInvestimento[] }>(`/investments?itemId=${encodeURIComponent(itemId)}`);
      return r.results ?? [];
    } catch (e) {
      console.warn("Investimentos indisponíveis para o item", itemId, String(e));
      return [];
    }
  }

  // Percorre todas as páginas de /v2/transactions a partir de uma URL inicial.
  async paginar(urlInicial: string): Promise<PluggyTransacao[]> {
    const todas: PluggyTransacao[] = [];
    let url: string | null = urlInicial;
    let paginas = 0;
    while (url && paginas < 200) {
      const r: { results: PluggyTransacao[]; next: string | null } = await this.get(url);
      todas.push(...(r.results ?? []));
      url = r.next ? `${BASE}/v2/transactions${r.next}` : null;
      paginas++;
    }
    return todas;
  }

  transacoesDesde(accountId: string, dataDe: string) {
    return this.paginar(`${BASE}/v2/transactions?accountId=${encodeURIComponent(accountId)}&dateFrom=${dataDe}`);
  }

  async transacoesPorIds(accountId: string, ids: string[]): Promise<PluggyTransacao[]> {
    const out: PluggyTransacao[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const lote = ids.slice(i, i + 500).map(encodeURIComponent).join(",");
      out.push(...(await this.paginar(`${BASE}/v2/transactions?accountId=${encodeURIComponent(accountId)}&ids=${lote}`)));
    }
    return out;
  }

  async webhooks(): Promise<Array<{ id: string; url: string; event: string }>> {
    const r = await this.get<{ results: Array<{ id: string; url: string; event: string }> }>("/webhooks");
    return r.results ?? [];
  }

  criarWebhook(url: string, event: string, headers: Record<string, string>) {
    return this.get("/webhooks", "POST", { url, event, headers });
  }
}

// Converte uma transação da Pluggy no formato da tabela "transacoes".
// Não inclui as colunas de categoria, para que uma nova sincronização
// nunca apague uma categoria já definida (principalmente as manuais).
export function linhaTransacao(t: PluggyTransacao) {
  const cc = t.creditCardMetadata ?? null;
  const parcela = cc?.totalInstallments && cc.totalInstallments > 1
    ? `${cc.installmentNumber ?? "?"}/${cc.totalInstallments}`
    : null;
  return {
    id: t.id,
    conta_id: t.accountId,
    data: dataPluggyParaBrasilia(t.date),
    descricao: (t.description || t.descriptionRaw || "(sem descrição)").slice(0, 300),
    valor: Math.round(Math.abs(t.amount) * 100) / 100,
    direcao: t.type,
    status: t.status ?? null,
    categoria_pluggy: t.category ?? null,
    tipo_operacao: t.operationType ?? null,
    mcc: cc?.payeeMCC ?? null,
    parcela,
    final_cartao: finalDoCartao(cc?.cardNumber),
    doc_pagador: t.paymentData?.payer?.documentNumber?.value ?? null,
    doc_recebedor: t.paymentData?.receiver?.documentNumber?.value ?? null,
    atualizado_em: new Date().toISOString(),
  };
}

// O conector do MeuPluggy se chama "MeuPluggy" para todos os bancos. O banco real
// vem do nome da conta (BTG Banking, itau, Nubank...). Sem pista, mantém o conector.
export function instituicaoReal(nomeConta: string | null | undefined, conector: string | null): string | null {
  const n = (nomeConta ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/btg/.test(n)) return "BTG";
  if (/\bitau/.test(n)) return "Itaú";
  if (/nubank|\bnu\b|nu pagamentos/.test(n)) return "Nubank";
  if (/\bc6\b/.test(n)) return "C6 Bank";
  return conector;
}

export function linhaConta(c: PluggyConta, conector: string | null) {
  const nome = c.marketingName || c.name;
  return {
    id: c.id,
    item_id: c.itemId,
    tipo: c.type,
    subtipo: c.subtype,
    nome,
    numero: c.number ?? null,
    instituicao: instituicaoReal(`${nome} ${c.name}`, conector),
    documento_titular: c.taxNumber ? c.taxNumber.replace(/\D/g, "") : null,
    saldo: c.balance ?? null,
    atualizado_em: new Date().toISOString(),
  };
}
