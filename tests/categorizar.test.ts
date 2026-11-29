import { test } from "node:test";
import assert from "node:assert/strict";
import { categorizar, padraoDaDescricao } from "../supabase/functions/_shared/categorizar.ts";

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
  const r = categorizar({ ...base, descricao: "IFOOD *MERCADO EXTRA" }, [{ padrao: "ifood mercado", categoria: "Mercado", prioridade: 100 }]);
  assert.deepEqual(r, { categoria: "Mercado", origem: "regra" });
});

test("categoria da Pluggy é traduzida", () => {
  assert.equal(categorizar({ ...base, descricao: "XPTO LTDA", categoriaPluggy: "Food delivery" })?.categoria, "Restaurantes e delivery");
  assert.equal(categorizar({ ...base, descricao: "XPTO LTDA", categoriaPluggy: "Gas stations" })?.categoria, "Combustível");
});

test("MCC do cartão", () => {
  assert.deepEqual(categorizar({ ...base, descricao: "ESTAB 123", mcc: 5411 }), { categoria: "Mercado", origem: "mcc" });
  assert.equal(categorizar({ ...base, descricao: "ESTAB 123", mcc: 5912 })?.categoria, "Saúde");
});

test("palavras-chave comuns", () => {
  assert.equal(categorizar({ ...base, descricao: "UBER *TRIP HELP.UBER.COM" })?.categoria, "Transporte");
  assert.equal(categorizar({ ...base, descricao: "DROGASIL 1234" })?.categoria, "Saúde");
  assert.equal(categorizar({ ...base, descricao: "NETFLIX.COM" })?.categoria, "Assinaturas e serviços");
  assert.equal(categorizar({ ...base, descricao: "EXTRABOM SUPERMERCADOS" })?.categoria, "Mercado");
  assert.equal(categorizar({ ...base, descricao: "POSTO SHELL VILA VELHA" })?.categoria, "Combustível");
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
