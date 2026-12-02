// Quando uma conexão é refeita no banco (ex.: Nubank reconectado), a Pluggy cria conta e transações
// com ids novos. Na primeira importação da conta nova, tira o que já existe na conta antiga do mesmo
// banco e tipo (mesma data, valor, sentido e descrição), para não duplicar o histórico.
// Lógica pura, sem dependências externas.

export interface TxComparavel {
  data: string;
  valor: number | string;
  direcao: string;
  descricao: string;
}

const chave = (t: TxComparavel) =>
  `${t.data}|${Number(t.valor).toFixed(2)}|${t.direcao}|${String(t.descricao).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()}`;

// Devolve as novas que não têm par nas existentes. Duas compras iguais no mesmo dia contam como duas.
export function filtrarDuplicadas<T extends TxComparavel>(novas: T[], existentes: TxComparavel[]): T[] {
  const sobra = new Map<string, number>();
  for (const e of existentes) sobra.set(chave(e), (sobra.get(chave(e)) ?? 0) + 1);
  return novas.filter((n) => {
    const k = chave(n), q = sobra.get(k) ?? 0;
    if (q > 0) { sobra.set(k, q - 1); return false; }
    return true;
  });
}
