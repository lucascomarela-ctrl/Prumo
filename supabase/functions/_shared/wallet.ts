// Gastos do Apple Wallet: o atalho do iPhone manda cartão, comerciante e valor na hora do pagamento.
// Aqui ficam as regras puras (sem dependências externas): ler o valor, escolher a conta e conciliar
// com o lançamento que o banco entrega depois pelo Open Finance.

import { normalizar } from "./categorias.ts";
import { nomeCurtoConta, type ContaFechamento } from "./fechamento.ts";

// Aceita "R$ 45,90", "45,90", "45.90", "1.234,56", "1,234.56", "BRL 12" ou número.
// Devolve null se não for um valor positivo.
export function lerValor(bruto: unknown): number | null {
  if (typeof bruto === "number") return Number.isFinite(bruto) && bruto > 0 ? Math.round(bruto * 100) / 100 : null;
  let s = String(bruto ?? "").replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return null;
  const ponto = s.lastIndexOf("."), virgula = s.lastIndexOf(",");
  if (ponto >= 0 && virgula >= 0) {
    const dec = Math.max(ponto, virgula) === ponto ? "." : ",";
    s = dec === "." ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  } else if (virgula >= 0) {
    s = s.length - virgula - 1 === 3 && s.indexOf(",") === virgula && !/^0,/.test(s) ? s.replace(",", "") : s.replace(/,/g, ".");
  } else if (ponto >= 0) {
    const varios = s.indexOf(".") !== ponto;
    s = varios || (s.length - ponto - 1 === 3 && !/^0\./.test(s)) ? s.replace(/\./g, "") : s;
  }
  const v = Number(s);
  return Number.isFinite(v) && v > 0 && v < 10_000_000 ? Math.round(v * 100) / 100 : null;
}

// Banco citado no nome do cartão do Wallet ("C6 Carbon", "Nubank", "Itaú Azul"...).
export function bancoDoCartao(nomeCartao: string): string | null {
  const n = normalizar(nomeCartao);
  if (/\bc6\b|carbon|bandeirado/.test(n)) return "C6";
  if (/nu ?bank|\bnu\b|ultravioleta|platinum/.test(n)) return "Nubank";
  if (/itau|personnalite|uniclass/.test(n)) return "Itaú";
  if (/btg/.test(n)) return "BTG";
  return null;
}

const bancoDaConta = (c: ContaFechamento) => nomeCurtoConta(c).replace(/\s+(cartão|conta|investimentos|manual)$/, "");

// Conta onde o gasto do Wallet entra: do banco do cartão (crédito, ou conta se o nome citar débito).
// Sem banco reconhecido, devolve null e o servidor usa a conta manual "Apple Wallet".
export function escolherConta(nomeCartao: string, contas: ContaFechamento[]): string | null {
  const banco = bancoDoCartao(nomeCartao);
  if (!banco) return null;
  const doBanco = contas.filter((c) => c.tipo !== "MANUAL" && c.tipo !== "INVESTMENT" && bancoDaConta(c) === banco);
  const debito = /debito/.test(normalizar(nomeCartao));
  const pref = doBanco.find((c) => (debito ? c.tipo === "BANK" : c.tipo === "CREDIT")) ?? doBanco[0];
  return pref?.id ?? null;
}

export interface LancWallet { id: string; conta_id: string; data: string; valor: number | string; descricao: string }
export interface CandidataBanco extends LancWallet { }

const palavras = (s: string) => new Set(normalizar(s).replace(/[^a-z0-9 ]/g, " ").split(" ").filter((p) => p.length >= 3));
export function parecido(a: string, b: string): number {
  const x = palavras(a), y = palavras(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const p of x) if ([...y].some((q) => q === p || q.startsWith(p) || p.startsWith(q))) n++;
  return n / Math.min(x.size, y.size);
}
const dias = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);

// Casa cada gasto do Wallet com o lançamento do banco: mesmo valor (centavos), banco igual quando a conta
// do Wallet é real, e data até 1 dia antes ou 6 dias depois. Escolhe o de descrição mais parecida e depois o
// de data mais próxima. Cada lançamento do banco serve a um só gasto.
export function conciliar(
  wallet: LancWallet[],
  banco: CandidataBanco[],
  bancoDe: (contaId: string) => string | null,
  contaManual: string,
): Array<{ wallet: string; banco: string }> {
  const usados = new Set<string>(), pares: Array<{ wallet: string; banco: string }> = [];
  for (const w of [...wallet].sort((a, b) => (a.data < b.data ? -1 : 1))) {
    const cents = Math.round(Number(w.valor) * 100);
    const bw = w.conta_id === contaManual ? null : bancoDe(w.conta_id);
    let melhor: { id: string; pontos: number } | null = null;
    for (const c of banco) {
      if (usados.has(c.id) || Math.round(Number(c.valor) * 100) !== cents) continue;
      const d = dias(w.data, c.data);
      if (d < -1 || d > 6) continue;
      if (bw && bancoDe(c.conta_id) !== bw) continue;
      const pontos = parecido(w.descricao, c.descricao) * 10 - Math.abs(d) + (c.conta_id === w.conta_id ? 2 : 0);
      if (!melhor || pontos > melhor.pontos) melhor = { id: c.id, pontos };
    }
    if (melhor) { usados.add(melhor.id); pares.push({ wallet: w.id, banco: melhor.id }); }
  }
  return pares;
}

export interface WalletCriado { id: string; conta_id: string; data: string; valor: number | string; criado_em: string }

// O Atalhos às vezes avisa o mesmo pagamento duas vezes, com nomes diferentes do comerciante.
// Gastos do Wallet com o mesmo valor e dia, avisados com até 10 minutos de diferença, são um só:
// fica o que tem conta de banco reconhecida (depois o mais antigo) e os outros são devolvidos para apagar.
export function repetidosWallet(lista: WalletCriado[], contaManual: string): string[] {
  const grupos = new Map<string, WalletCriado[]>();
  for (const w of lista) {
    const k = `${w.data}|${Math.round(Number(w.valor) * 100)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), w]);
  }
  const apagar: string[] = [];
  for (const g of grupos.values()) {
    const ord = [...g].sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em));
    const cachos: WalletCriado[][] = [];
    for (const w of ord) {
      const c = cachos[cachos.length - 1];
      if (c && Date.parse(w.criado_em) - Date.parse(c[c.length - 1].criado_em) <= 10 * 60e3) c.push(w);
      else cachos.push([w]);
    }
    for (const c of cachos) {
      if (c.length < 2) continue;
      const fica = c.find((w) => w.conta_id !== contaManual) ?? c[0];
      for (const w of c) if (w !== fica) apagar.push(w.id);
    }
  }
  return apagar;
}
