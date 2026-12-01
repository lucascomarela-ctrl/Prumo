// Fechamento diário: resume os lançamentos que chegaram desde o último fechamento,
// por conta, para o alerta no celular. Lógica pura, sem dependências externas.

export interface ContaFechamento {
  id: string;
  tipo?: string | null;
  nome?: string | null;
  instituicao?: string | null;
}

export interface TxFechamento {
  conta_id: string;
  valor: number | string;
  direcao: string;
  revisado_em?: string | null;
}

export interface LinhaFechamento {
  conta: string;
  novos: number;
  pendentes: number;
  saidas: number;
}

// Nome curto da conta: banco + tipo ("C6 cartão", "Itaú conta"). Nunca o nome do conector.
export function nomeCurtoConta(c: ContaFechamento | undefined): string {
  if (!c) return "Outra conta";
  let banco = String(c.instituicao ?? "");
  if (!banco || /pluggy/i.test(banco)) {
    const n = String(c.nome ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    banco = /btg/.test(n) ? "BTG" : /\bitau/.test(n) ? "Itaú" : /\bc6\b|bandeirado|carbon/.test(n) ? "C6" : /nu ?bank|platinum|ultravioleta/.test(n) ? "Nubank" : String(c.nome ?? "Conta");
  }
  banco = banco.replace(/\s*(bank|s\.?a\.?|banco)\s*$/i, "").replace(/^banco\s+/i, "").trim() || banco;
  if (/^ita[uú]/i.test(banco)) banco = "Itaú";
  if (/^nu(\s|$|bank|\s*pagamentos)/i.test(banco)) banco = "Nubank";
  const tipo = c.tipo === "CREDIT" ? "cartão" : c.tipo === "INVESTMENT" ? "investimentos" : c.tipo === "MANUAL" ? "manual" : "conta";
  return `${banco} ${tipo}`;
}

const brl = (v: number) => "R$ " + v.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");

export function montarFechamento(txs: TxFechamento[], contas: ContaFechamento[]) {
  const porId = new Map(contas.map((c) => [c.id, c]));
  const linhas = new Map<string, LinhaFechamento>();
  for (const t of txs) {
    const nome = nomeCurtoConta(porId.get(t.conta_id));
    const l = linhas.get(nome) ?? { conta: nome, novos: 0, pendentes: 0, saidas: 0 };
    l.novos++;
    if (!t.revisado_em) l.pendentes++;
    if (t.direcao === "DEBIT") l.saidas += Number(t.valor) || 0;
    linhas.set(nome, l);
  }
  const porConta = [...linhas.values()].sort((a, b) => b.novos - a.novos || a.conta.localeCompare(b.conta, "pt-BR"));
  for (const l of porConta) l.saidas = Math.round(l.saidas * 100) / 100;
  const total = txs.length;
  const pendentes = porConta.reduce((s, l) => s + l.pendentes, 0);
  const titulo = total
    ? `Fechamento do dia: ${total} ${total === 1 ? "lançamento novo" : "lançamentos novos"}`
    : "Fechamento do dia: nada novo";
  const corpo = total
    ? porConta.slice(0, 4).map((l) => `${l.conta}: ${l.novos}${l.saidas > 0 ? ` (${brl(l.saidas)})` : ""}`).join("\n") +
      (porConta.length > 4 ? `\nE mais ${porConta.length - 4} contas` : "") +
      `\n${pendentes ? `${pendentes} ${pendentes === 1 ? "espera" : "esperam"} sua validação.` : "Tudo já validado."}`
    : "Nenhum lançamento chegou desde o último fechamento.";
  return { total, pendentes, porConta, titulo, corpo };
}
