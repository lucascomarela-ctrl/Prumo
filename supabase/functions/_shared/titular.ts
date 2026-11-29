// Dono de cada compra do cartão (Lucas, outra pessoa ou a empresa).
// Lógica pura, sem dependências, para testar com node --test.

import { padraoDaDescricao } from "./categorizar.ts";

export interface RegraTitular {
  tipo: "cartao" | "padrao";
  valor: string;
  titular: string;
}

export interface Sugestao {
  titular: string;
  origem: "cartao" | "regra";
}

// Só os cartões do C6 têm compras de outras pessoas e da empresa.
export function contaComTitular(conta: { tipo?: string | null; instituicao?: string | null; nome?: string | null } | null | undefined): boolean {
  if (!conta || conta.tipo !== "CREDIT") return false;
  return /\bc6\b/i.test(`${conta.instituicao ?? ""} ${conta.nome ?? ""}`);
}

// Últimos 4 dígitos do cartão usado, como a Pluggy manda (ex.: "1234", "**** 1234", "5162XXXXXXXX1234").
export function finalDoCartao(cardNumber: string | null | undefined): string | null {
  const d = String(cardNumber ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : null;
}

// Ordem: final do cartão (adicional de alguém), depois trecho da descrição.
// Entre regras de descrição, vence a mais longa (mais específica).
export function sugerirTitular(
  t: { descricao: string; finalCartao?: string | null },
  regras: RegraTitular[],
): Sugestao | null {
  const fim = t.finalCartao ?? null;
  if (fim) {
    const r = regras.find((x) => x.tipo === "cartao" && x.valor === fim);
    if (r) return { titular: r.titular, origem: "cartao" };
  }
  const p = padraoDaDescricao(t.descricao);
  if (!p) return null;
  const candidatas = regras
    .filter((x) => x.tipo === "padrao" && x.valor && p.includes(x.valor))
    .sort((a, b) => b.valor.length - a.valor.length);
  return candidatas.length ? { titular: candidatas[0].titular, origem: "regra" } : null;
}
