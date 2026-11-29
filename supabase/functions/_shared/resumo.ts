// Montagem do resumo semanal. Sem dependências externas.

import { tipoDaCategoria } from "./categorias.ts";

export interface TransacaoResumo {
  codigo: number;
  data: string; // yyyy-mm-dd, horário de Brasília
  descricao: string;
  valor: number; // sempre positivo
  direcao: "DEBIT" | "CREDIT";
  categoria: string | null;
  conta: string;
}

// O Brasil não tem horário de verão desde 2019, então Brasília é sempre UTC-3.
const OFFSET_BRT_MS = 3 * 60 * 60 * 1000;

export function hojeBrasilia(agora: Date = new Date()): string {
  return new Date(agora.getTime() - OFFSET_BRT_MS).toISOString().slice(0, 10);
}

// A Pluggy manda datas em UTC. Quando vem só a data (meia-noite UTC), usa a data como está;
// quando vem com horário, converte para Brasília.
export function dataPluggyParaBrasilia(iso: string): string {
  if (/T00:00:00(\.000)?Z$/.test(iso)) return iso.slice(0, 10);
  return new Date(new Date(iso).getTime() - OFFSET_BRT_MS).toISOString().slice(0, 10);
}

export function somarDias(data: string, dias: number): string {
  const d = new Date(data + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Semana de segunda a domingo que contém a data informada.
export function semanaDe(data: string): { inicio: string; fim: string } {
  const d = new Date(data + "T12:00:00Z");
  const diaSemana = (d.getUTCDay() + 6) % 7; // segunda = 0
  const inicio = somarDias(data, -diaSemana);
  return { inicio, fim: somarDias(inicio, 6) };
}

// Valor com sinal do ponto de vista do tipo da categoria:
// despesa: débito soma, crédito (estorno) abate. Receita: crédito soma, débito abate.
function valorAssinado(t: TransacaoResumo): { tipo: "despesa" | "receita" | "neutro" | null; v: number } {
  const tipo = tipoDaCategoria(t.categoria);
  if (tipo === "despesa") return { tipo, v: t.direcao === "DEBIT" ? t.valor : -t.valor };
  if (tipo === "receita") return { tipo, v: t.direcao === "CREDIT" ? t.valor : -t.valor };
  return { tipo, v: 0 };
}

export interface Totais {
  entradas: number;
  despesas: number;
  porCategoria: Map<string, number>;
  semCategoria: TransacaoResumo[];
}

export function totalizar(transacoes: TransacaoResumo[]): Totais {
  const porCategoria = new Map<string, number>();
  const semCategoria: TransacaoResumo[] = [];
  let entradas = 0;
  let despesas = 0;
  for (const t of transacoes) {
    if (!t.categoria) {
      semCategoria.push(t);
      continue;
    }
    const { tipo, v } = valorAssinado(t);
    if (tipo === "despesa") {
      despesas += v;
      porCategoria.set(t.categoria, (porCategoria.get(t.categoria) ?? 0) + v);
    } else if (tipo === "receita") {
      entradas += v;
    }
  }
  return { entradas, despesas, porCategoria, semCategoria };
}

export function brl(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function ddmm(data: string): string {
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Gera o texto (HTML do Telegram) do resumo da semana [inicio, fim],
// comparando com a média das 4 semanas anteriores.
export function montarResumo(todas: TransacaoResumo[], inicio: string, fim: string): string {
  const daSemana = todas.filter((t) => t.data >= inicio && t.data <= fim);
  const ini4 = somarDias(inicio, -28);
  const anteriores = todas.filter((t) => t.data >= ini4 && t.data < inicio);

  const sem = totalizar(daSemana);
  const ant = totalizar(anteriores);
  const mediaDespesas = ant.despesas / 4;
  const mediaEntradas = ant.entradas / 4;

  const linhas: string[] = [];
  linhas.push(`<b>Prumo: semana de ${ddmm(inicio)} a ${ddmm(fim)}</b>`);
  linhas.push("");
  linhas.push(`Entradas: <b>${brl(sem.entradas)}</b> (média 4 semanas: ${brl(mediaEntradas)})`);
  linhas.push(`Despesas: <b>${brl(sem.despesas)}</b> (média 4 semanas: ${brl(mediaDespesas)})`);
  const saldo = sem.entradas - sem.despesas;
  linhas.push(`Saldo da semana: <b>${brl(saldo)}</b>`);

  if (mediaDespesas > 0) {
    const varPct = ((sem.despesas - mediaDespesas) / mediaDespesas) * 100;
    const sinal = varPct >= 0 ? "acima" : "abaixo";
    linhas.push(`Gastos ${Math.abs(varPct).toFixed(0)}% ${sinal} da média.`);
  }

  const cats = [...sem.porCategoria.entries()].filter(([, v]) => Math.abs(v) >= 0.01).sort((a, b) => b[1] - a[1]);
  if (cats.length) {
    linhas.push("");
    linhas.push("<b>Despesas por categoria</b>");
    for (const [cat, v] of cats) {
      const media = (ant.porCategoria.get(cat) ?? 0) / 4;
      const alerta = media > 0 && v > media * 1.3 && v - media > 50 ? " ⚠️" : "";
      linhas.push(`• ${esc(cat)}: ${brl(v)} (média ${brl(media)})${alerta}`);
    }
  }

  const maiores = daSemana
    .filter((t) => t.direcao === "DEBIT" && tipoDaCategoria(t.categoria) === "despesa")
    .sort((a, b) => b.valor - a.valor)
    .slice(0, 5);
  if (maiores.length) {
    linhas.push("");
    linhas.push("<b>Maiores gastos</b>");
    for (const t of maiores) {
      linhas.push(`• ${ddmm(t.data)} ${esc(t.descricao)}: ${brl(t.valor)} (${esc(t.categoria ?? "")}, ${esc(t.conta)})`);
    }
  }

  if (sem.semCategoria.length) {
    linhas.push("");
    linhas.push(`<b>Sem categoria (${sem.semCategoria.length})</b>`);
    for (const t of sem.semCategoria.slice(0, 10)) {
      const sinal = t.direcao === "DEBIT" ? "-" : "+";
      linhas.push(`• #${t.codigo} ${ddmm(t.data)} ${esc(t.descricao)}: ${sinal}${brl(t.valor)}`);
    }
    linhas.push("Para corrigir: <code>/cat 123 Mercado</code>");
  }

  return linhas.join("\n");
}
