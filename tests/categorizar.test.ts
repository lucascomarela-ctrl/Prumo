import { test } from "node:test";
import assert from "node:assert/strict";
import { categorizar, padraoDaDescricao } from "../supabase/functions/_shared/categorizar.ts";
import { mesclarCategorias } from "../supabase/functions/_shared/categorias.ts";

const base = { direcao: "DEBIT" as const, tipoConta: "CREDIT" as const };

test("pagamento de fatura não vira despesa", () => {
  assert.equal(categorizar({ ...base, tipoConta: "BANK", descricao: "PAGAMENTO FATURA CARTAO C6" })?.categoria, "Pagamento de fatura");
  assert.equal(categorizar({ ...base, direcao: "CREDIT", descricao: "Pagamento recebido", tipoOperacao: "PAGAMENTO_FATURA" })?.categoria, "Pagamento de fatura");
});

test("transferência entre contas do próprio titular", () => {
  const r = categorizar(
    { ...base, tipoConta: "BANK", descricao: "PIX ENVIADO", docPagador: "111.222.333-44", docRecebedor: "11122233344" },
    [],
    new Set(["11122233344"]),
  );
  assert.equal(r?.categoria, "Transferência entre contas");
  assert.equal(r?.origem, "sistema");
});

test("PIX para outra pessoa não é transferência própria", () => {
  const r = categorizar(
    { ...base, tipoConta: "BANK", descricao: "PIX ENVIADO JOAO", docPagador: "11122233344", docRecebedor: "99988877766" },
    [],
    new Set(["11122233344"]),
  );
  assert.equal(r, null);
});

test("regra do usuário vence a palavra-chave", () => {
  const r = categorizar({ ...base, descricao: "IFOOD *MERCADO EXTRA" }, [{ padrao: "ifood mercado", categoria: "Supermercado", prioridade: 100 }]);
  assert.deepEqual(r, { categoria: "Supermercado", origem: "regra" });
});

test("categoria da Pluggy é traduzida", () => {
  assert.equal(categorizar({ ...base, descricao: "XPTO LTDA", categoriaPluggy: "Food delivery" })?.categoria, "Alimentação");
  assert.equal(categorizar({ ...base, descricao: "XPTO LTDA", categoriaPluggy: "Gas stations" })?.categoria, "Transporte");
});

test("MCC do cartão", () => {
  assert.deepEqual(categorizar({ ...base, descricao: "ESTAB 123", mcc: 5411 }), { categoria: "Supermercado", origem: "mcc" });
  assert.equal(categorizar({ ...base, descricao: "ESTAB 123", mcc: 5912 })?.categoria, "Saúde");
});

test("palavras-chave comuns", () => {
  assert.equal(categorizar({ ...base, descricao: "UBER *TRIP HELP.UBER.COM" })?.categoria, "Transporte");
  assert.equal(categorizar({ ...base, descricao: "DROGASIL 1234" })?.categoria, "Saúde");
  assert.equal(categorizar({ ...base, descricao: "NETFLIX.COM" })?.categoria, "Contas de Casa");
  assert.equal(categorizar({ ...base, descricao: "EXTRABOM SUPERMERCADOS" })?.categoria, "Supermercado");
  assert.equal(categorizar({ ...base, descricao: "POSTO SHELL VILA VELHA" })?.categoria, "Transporte");
});

test("salário e investimentos na conta corrente", () => {
  assert.equal(categorizar({ ...base, tipoConta: "BANK", direcao: "CREDIT", descricao: "CREDITO", tipoOperacao: "FOLHA_PAGAMENTO" })?.categoria, "Salário");
  assert.equal(categorizar({ ...base, tipoConta: "BANK", descricao: "APLICACAO CDB BTG" })?.categoria, "Investimentos");
});

test("sem pista nenhuma, vai para a IA", () => {
  assert.equal(categorizar({ ...base, descricao: "ABC COMERCIO 9921" }), null);
});

test("padrão da regra a partir da descrição", () => {
  assert.equal(padraoDaDescricao("PIX ENVIADO 27/11 PADARIA PAO QUENTE 1234"), "enviado padaria pao");
  assert.equal(padraoDaDescricao("IFOOD *RESTAURANTE 02/03"), "ifood restaurante");
});

test("regra devolve subcategoria, essencial e grupo quando existem", () => {
  const r = categorizar(
    { ...base, descricao: "ENERGISA MS DISTRIB" },
    [{ padrao: "energisa", categoria: "Contas de Casa", prioridade: 100, subcategoria: "Energia", essencial: true, grupo: "Compartilhado" }],
  );
  assert.deepEqual(r, { categoria: "Contas de Casa", origem: "regra", subcategoria: "Energia", essencial: true, grupo: "Compartilhado" });
});

test("lojas de roupa viram Vestuário e compras gerais Coisas para casa", () => {
  assert.equal(categorizar({ ...base, descricao: "RENNER LOJA 123" })?.categoria, "Vestuário");
  assert.equal(categorizar({ ...base, descricao: "AMAZON MARKETPLACE" })?.categoria, "Coisas para casa");
});

test("mesclarCategorias junta as criadas no app e ignora tipo inválido", () => {
  const t = mesclarCategorias([{ nome: "Pets", tipo: "despesa" }, { nome: "Bico", tipo: "receita" }, { nome: "X", tipo: "outro" }]);
  assert.equal(t["Pets"], "despesa");
  assert.equal(t["Bico"], "receita");
  assert.equal(t["X"], undefined);
  assert.equal(t["Supermercado"], "despesa");
});
