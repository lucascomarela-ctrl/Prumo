// Lançamentos que somem da Pluggy e voltam com outro id.
//
// O C6 (pelo MeuPluggy) entrega a compra como PENDING e, quando ela é processada ou o item é
// atualizado, apaga a pendente e cria outra com id novo. Sem cuidado, o Prumo ficava com as duas
// (a antiga, já conferida pelo Lucas, e a nova, sem revisão), e a compra aparecia de novo em
// "Chegaram hoje" e contava duas vezes.
//
// Aqui ficam as regras puras: achar no banco o que a Pluggy não entrega mais e casar o que sumiu
// com o lançamento novo equivalente, para passar a categoria, o dono e a revisão.
// Sem dependências externas, para testar com node --test.

import { parecido } from "./wallet.ts";

export interface TxSumida {
  id: string;
  conta_id: string;
  data: string;
  valor: number | string;
  direcao: string;
  descricao: string;
  status?: string | null;
}

const ehManual = (id: string) => id.startsWith("wallet:") || id.startsWith("planilha:");
const somar = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const dias = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);

// Pendentes gravadas no banco, dentro da janela pedida à Pluggy, que a Pluggy não entregou mais.
// `de` é a data pedida à Pluggy; a data gravada é a de Brasília, então só conta a partir do dia seguinte.
export function sumidasDaJanela<T extends TxSumida>(noBanco: T[], idsPluggy: Set<string>, de: string): T[] {
  const limite = somar(de, 1);
  return noBanco.filter((t) => t.status === "PENDING" && !ehManual(t.id) && t.data >= limite && !idsPluggy.has(t.id));
}

// Casa cada lançamento sumido com um lançamento atual da mesma conta e sentido: data de 2 dias antes a
// 6 depois, mesmo valor (em centavos) ou, em compra internacional (câmbio muda da pendente para a
// processada), até 10% de diferença com descrição parecida. Prefere descrição parecida, valor exato e
// data próxima. Cada lançamento atual recebe um só sumido.
export function casarSumidas(sumidas: TxSumida[], atuais: TxSumida[]): Array<{ sumida: string; atual: string }> {
  const usados = new Set<string>(), pares: Array<{ sumida: string; atual: string }> = [];
  for (const s of [...sumidas].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0))) {
    const cs = Math.round(Number(s.valor) * 100);
    let melhor: { id: string; pontos: number } | null = null;
    for (const a of atuais) {
      if (usados.has(a.id) || a.id === s.id || ehManual(a.id) || a.conta_id !== s.conta_id || a.direcao !== s.direcao) continue;
      const d = dias(s.data, a.data);
      if (d < -2 || d > 6) continue;
      const ca = Math.round(Number(a.valor) * 100), exato = ca === cs;
      const p = parecido(s.descricao, a.descricao);
      if (exato) { if (p === 0 && Math.abs(d) > 1) continue; }
      else if (p < 0.6 || Math.abs(ca - cs) > Math.max(10, cs * 0.1)) continue;
      const pontos = p * 10 - Math.abs(d) + (exato ? 3 : 0);
      if (!melhor || pontos > melhor.pontos) melhor = { id: a.id, pontos };
    }
    if (melhor) { usados.add(melhor.id); pares.push({ sumida: s.id, atual: melhor.id }); }
  }
  return pares;
}

// Marcas do Lucas que passam do sumido para o atual.
export interface Marcas {
  categoria?: string | null; subcategoria?: string | null; essencial?: boolean | null; grupo?: string | null;
  origem_categoria?: string | null; etiquetado_em?: string | null; titular?: string | null; origem_titular?: string | null;
  revisado_em?: string | null; expurgado?: boolean | null; acertado_em?: string | null;
}
export const CAMPOS_MARCAS = "categoria, subcategoria, essencial, grupo, origem_categoria, etiquetado_em, titular, origem_titular, revisado_em, expurgado, acertado_em";

// O que gravar no atual. Se o sumido estava conferido, vale o que o Lucas conferiu (inclusive por cima
// da pré-classificação do novo). Se não, só preenche o que estiver vazio.
export function marcasParaPassar(sumida: Marcas, atual: Marcas): Record<string, unknown> {
  const c: Record<string, unknown> = {};
  const conferida = Boolean(sumida.revisado_em);
  if (sumida.categoria && (conferida || !atual.categoria)) {
    Object.assign(c, { categoria: sumida.categoria, subcategoria: sumida.subcategoria ?? null, essencial: sumida.essencial ?? null, grupo: sumida.grupo ?? null, origem_categoria: sumida.origem_categoria ?? null, etiquetado_em: sumida.etiquetado_em ?? null });
  }
  if (sumida.titular && (conferida || !atual.titular)) Object.assign(c, { titular: sumida.titular, origem_titular: sumida.origem_titular ?? null });
  if (conferida && !atual.revisado_em) c.revisado_em = sumida.revisado_em;
  if (sumida.expurgado && !atual.expurgado) c.expurgado = true;
  if (sumida.acertado_em && !atual.acertado_em) c.acertado_em = sumida.acertado_em;
  return c;
}
