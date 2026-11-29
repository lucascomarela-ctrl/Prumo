// Categorização em camadas. Arquivo sem dependências externas, para poder
// ser testado no Node e usado nas funções do Supabase (Deno).
//
// Ordem das camadas:
//   1. sistema  : pagamento de fatura, transferência entre contas próprias, investimentos
//   2. regra    : regras cadastradas pelo Lucas (têm prioridade sobre o resto)
//   3. pluggy   : categoria que a Pluggy devolver (pode vir vazia no MeuPluggy)
//   4. mcc      : código do tipo de estabelecimento, nas compras de cartão
//   5. palavra  : palavras-chave conhecidas (ifood, uber, posto...)
//   Se nada resolver, devolve null e a transação vai para a IA.

import { normalizar } from "./categorias.ts";

export type Origem = "sistema" | "regra" | "pluggy" | "mcc" | "palavra" | "ia" | "manual";

export interface TransacaoParaCategorizar {
  descricao: string;
  direcao: "DEBIT" | "CREDIT";
  tipoConta: "BANK" | "CREDIT" | "MANUAL";
  categoriaPluggy?: string | null;
  tipoOperacao?: string | null;
  mcc?: number | null;
  docPagador?: string | null;
  docRecebedor?: string | null;
}

export interface Regra {
  padrao: string;
  categoria: string;
  prioridade: number;
}

export interface Resultado {
  categoria: string;
  origem: Origem;
}

const soDigitos = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

// ---------- 1. Sistema ----------

const RE_FATURA = /\b(pagamento|pagto|pgto|pag)\b.*\bfatura\b|\bfatura\b.*\b(cartao|pagamento)\b|pagamento recebido/;
const RE_INVEST = /\b(aplicacao|aplic|resgate|cdb|lci|lca|tesouro|fundo|previdencia|corretora|invest)/;

function camadaSistema(t: TransacaoParaCategorizar, docsProprios: Set<string>): Resultado | null {
  const d = normalizar(t.descricao);
  const op = t.tipoOperacao ?? "";
  const cp = (t.categoriaPluggy ?? "").toLowerCase();

  if (op === "PAGAMENTO_FATURA" || cp === "credit card payment" || RE_FATURA.test(d)) {
    return { categoria: "Pagamento de fatura", origem: "sistema" };
  }

  const pag = soDigitos(t.docPagador);
  const rec = soDigitos(t.docRecebedor);
  if (cp === "same person transfer" || (pag && rec && pag === rec && docsProprios.has(pag))) {
    return { categoria: "Transferência entre contas", origem: "sistema" };
  }

  if (op === "RENDIMENTO_APLIC_FINANCEIRA") {
    return { categoria: "Rendimentos", origem: "sistema" };
  }
  if (op === "RESGATE_APLIC_FINANCEIRA" || (t.tipoConta === "BANK" && RE_INVEST.test(d))) {
    return { categoria: "Investimentos", origem: "sistema" };
  }
  if (op === "FOLHA_PAGAMENTO" || op === "PORTABILIDADE_SALARIO") {
    return { categoria: "Salário", origem: "sistema" };
  }
  return null;
}

// ---------- 2. Regras do Lucas ----------

function camadaRegras(t: TransacaoParaCategorizar, regras: Regra[]): Resultado | null {
  const d = normalizar(t.descricao);
  const ordenadas = [...regras].sort((a, b) => b.prioridade - a.prioridade || b.padrao.length - a.padrao.length);
  for (const r of ordenadas) {
    const p = normalizar(r.padrao);
    if (p && d.includes(p)) return { categoria: r.categoria, origem: "regra" };
  }
  return null;
}

// ---------- 3. Categoria da Pluggy ----------

// Trechos do nome da categoria da Pluggy (em inglês) -> categoria do Prumo.
// A ordem importa: os mais específicos vêm primeiro.
const MAPA_PLUGGY: Array<[string, string]> = [
  ["salary", "Salário"],
  ["retirement", "Outras receitas"],
  ["interest", "Impostos e taxas"],
  ["fixed income", "Investimentos"],
  ["variable income", "Investimentos"],
  ["investment", "Investimentos"],
  ["food delivery", "Restaurantes e delivery"],
  ["eating out", "Restaurantes e delivery"],
  ["groceries", "Mercado"],
  ["food and drinks", "Restaurantes e delivery"],
  ["gas station", "Combustível"],
  ["parking", "Transporte"],
  ["toll", "Transporte"],
  ["taxi", "Transporte"],
  ["ride", "Transporte"],
  ["public transport", "Transporte"],
  ["car rental", "Transporte"],
  ["automotive", "Transporte"],
  ["transport", "Transporte"],
  ["airport", "Viagem"],
  ["airline", "Viagem"],
  ["accomodation", "Viagem"],
  ["accommodation", "Viagem"],
  ["travel", "Viagem"],
  ["pharmacy", "Saúde"],
  ["dentist", "Saúde"],
  ["hospital", "Saúde"],
  ["health", "Saúde"],
  ["gym", "Saúde"],
  ["wellness", "Saúde"],
  ["education", "Educação"],
  ["course", "Educação"],
  ["streaming", "Assinaturas e serviços"],
  ["telecom", "Contas da casa"],
  ["internet", "Contas da casa"],
  ["mobile", "Contas da casa"],
  ["electricity", "Contas da casa"],
  ["water", "Contas da casa"],
  ["utilities", "Contas da casa"],
  ["rent", "Moradia"],
  ["housing", "Moradia"],
  ["houseware", "Compras"],
  ["pet", "Pets"],
  ["donation", "Presentes e doações"],
  ["tax", "Impostos e taxas"],
  ["bank fee", "Impostos e taxas"],
  ["insurance", "Contas da casa"],
  ["cinema", "Lazer"],
  ["sport", "Lazer"],
  ["leisure", "Lazer"],
  ["gambling", "Lazer"],
  ["digital service", "Assinaturas e serviços"],
  ["services", "Assinaturas e serviços"],
  ["shopping", "Compras"],
  ["electronics", "Compras"],
  ["clothing", "Compras"],
];

function camadaPluggy(t: TransacaoParaCategorizar): Resultado | null {
  const cp = (t.categoriaPluggy ?? "").toLowerCase().trim();
  if (!cp) return null;
  // Categorias genéricas de transferência ou receita não dizem muito; deixa para as outras camadas.
  if (cp.startsWith("transfer") || cp === "income" || cp === "non-recurring income") return null;
  for (const [trecho, categoria] of MAPA_PLUGGY) {
    if (cp.includes(trecho)) {
      // Despesa que entra como crédito (estorno) continua na mesma categoria e abate o gasto.
      return { categoria, origem: "pluggy" };
    }
  }
  return null;
}

// ---------- 4. MCC (código do estabelecimento) ----------

function camadaMcc(t: TransacaoParaCategorizar): Resultado | null {
  const m = t.mcc ?? 0;
  if (!m) return null;
  const c = (categoria: string): Resultado => ({ categoria, origem: "mcc" });
  if ([5411, 5422, 5441, 5451, 5462, 5499, 5300].includes(m)) return c("Mercado");
  if ([5812, 5813, 5814].includes(m)) return c("Restaurantes e delivery");
  if ([5541, 5542, 5983].includes(m)) return c("Combustível");
  if ([4111, 4121, 4131, 4784, 7523, 7512].includes(m)) return c("Transporte");
  if (m >= 3000 && m <= 3350) return c("Viagem"); // companhias aéreas
  if ((m >= 3351 && m <= 3999) || [4511, 4722, 7011].includes(m)) return c("Viagem");
  if ([5912, 8011, 8021, 8031, 8041, 8042, 8043, 8049, 8050, 8062, 8071, 8099, 7997].includes(m)) return c("Saúde");
  if ([8211, 8220, 8241, 8244, 8249, 8299, 5942, 5943].includes(m)) return c("Educação");
  if ([4812, 4814, 4899, 4900].includes(m)) return c("Contas da casa");
  if ([5815, 5816, 5817, 5818].includes(m)) return c("Assinaturas e serviços");
  if ([7832, 7922, 7929, 7991, 7996, 7998, 7999, 5813].includes(m)) return c("Lazer");
  if ([742, 5995].includes(m)) return c("Pets");
  if ([9311, 9399, 9222].includes(m)) return c("Impostos e taxas");
  if (m >= 5000 && m <= 5999) return c("Compras");
  return null;
}

// ---------- 5. Palavras-chave ----------

const PALAVRAS: Array<[RegExp, string]> = [
  [/\b(ifood|rappi|ze delivery|aiqfome|restaurante|lanchonete|padaria|pizzaria|burger|mcdonald|bk |outback|coco bambu|cafe)/, "Restaurantes e delivery"],
  [/\b(supermercado|mercado|carrefour|assai|atacadao|extrabom|perim|epa |bh supermercados|pao de acucar|hortifruti|sacolao|atacarejo)/, "Mercado"],
  [/\b(posto|shell|ipiranga|petrobras|br mania|combustivel|gasolina)/, "Combustível"],
  [/\b(uber|99 ?app|99 ?pop|99 ?taxi|cabify|estacionamento|sem parar|conectcar|veloe|pedagio|metro|onibus|transcol)/, "Transporte"],
  [/\b(drogaria|farmacia|raia|drogasil|pague menos|pacheco|hospital|clinica|laboratorio|unimed|odonto|dentista)/, "Saúde"],
  [/\b(netflix|spotify|disney|hbo|max |prime video|amazon prime|youtube|apple com|google one|icloud|deezer|globoplay|chatgpt|openai|anthropic|claude)/, "Assinaturas e serviços"],
  [/\b(edp|cesan|energisa|cemig|light |enel|vivo|claro|tim |oi |net virtua|condominio)/, "Contas da casa"],
  [/\b(aluguel|imobiliaria)/, "Moradia"],
  [/\b(escola|faculdade|curso|udemy|alura|livraria)/, "Educação"],
  [/\b(latam|gol |azul |airbnb|booking|hotel|pousada|decolar|123 ?milhas)/, "Viagem"],
  [/\b(iof|tarifa|anuidade|juros|multa|ipva|iptu|darf|imposto)/, "Impostos e taxas"],
  [/\b(petz|cobasi|petshop|pet shop|veterinari)/, "Pets"],
  [/\b(cinema|cinemark|ingresso|sympla|eventim|show|teatro)/, "Lazer"],
  [/\b(amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine luiza|americanas|shein|aliexpress|renner|riachuelo|c a |zara|decathlon|kabum)/, "Compras"],
  [/\b(salario|folha|pagto salario|proventos)/, "Salário"],
  [/\b(rendimento|remuneracao|juros sobre capital|dividendo)/, "Rendimentos"],
  [/\b(estorno|reembolso|cashback|devolucao)/, "Reembolsos"],
];

function camadaPalavras(t: TransacaoParaCategorizar): Resultado | null {
  const d = " " + normalizar(t.descricao) + " ";
  for (const [re, categoria] of PALAVRAS) {
    if (re.test(d)) {
      // Estorno ou cashback em cartão abate gasto; em conta corrente é receita.
      if (categoria === "Reembolsos" && t.tipoConta === "CREDIT") continue;
      // Uma palavra de despesa num crédito de conta corrente provavelmente é estorno: deixa para a IA.
      if (t.direcao === "CREDIT" && t.tipoConta === "BANK" && !["Salário", "Rendimentos", "Reembolsos"].includes(categoria)) continue;
      return { categoria, origem: "palavra" };
    }
  }
  return null;
}

// ---------- Função principal ----------

export function categorizar(
  t: TransacaoParaCategorizar,
  regras: Regra[] = [],
  docsProprios: Set<string> = new Set(),
): Resultado | null {
  return (
    camadaSistema(t, docsProprios) ??
    camadaRegras(t, regras) ??
    camadaPluggy(t) ??
    camadaMcc(t) ??
    camadaPalavras(t)
  );
}

// Padrão sugerido para criar uma regra a partir de uma correção manual:
// tira números, datas e códigos do fim da descrição e guarda o "nome" do estabelecimento.
export function padraoDaDescricao(descricao: string): string {
  const d = normalizar(descricao)
    .replace(/\b(pix|ted|doc|compra|pagamento|pagto|pgto|debito|credito|cartao|elo|visa|master|parc|parcela)\b/g, " ")
    .replace(/\b\d+([\/.-]\d+)*\b/g, " ")
    .replace(/\*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return d.split(" ").slice(0, 3).join(" ");
}
