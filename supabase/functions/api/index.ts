// API do app de celular. Uma rota só, com a ação no corpo:
//
//   POST /functions/v1/api  { "acao": "dados", "meses": 13 }
//   POST /functions/v1/api  { "acao": "dados", "recentes": true }  -> só os últimos 45 dias e o que chegou nos últimos 10
//   POST /functions/v1/api  { "acao": "categoria", "id": "...", "categoria": "Mercado", "regra": true }
//   POST /functions/v1/api  { "acao": "titular", "id": "...", "titular": "Empresa", "regra": "padrao" | "cartao" | null }
//   POST /functions/v1/api  { "acao": "cartao", "final": "1234", "titular": "Empresa" }
//   POST /functions/v1/api  { "acao": "confirmar", "ids": ["..."], "todas": false }
//   POST /functions/v1/api  { "acao": "aplicar", "ids": ["..."], "categoria": "Supermercado", "subcategoria": null, "essencial": true }
//   POST /functions/v1/api  { "acao": "analise", "resumo": { ... } }
//   POST /functions/v1/api  { "acao": "acertar", "ids": ["..."], "desfazer": false }
//   POST /functions/v1/api  { "acao": "expurgar", "ids": ["..."], "expurgar": true }
//   POST /functions/v1/api  { "acao": "meta", "categoria": "Alimentação", "teto": 1500 }
//   POST /functions/v1/api  { "acao": "pessoa", "nome": "...", "tipo": "pessoa" }
//   POST /functions/v1/api  { "acao": "dia", "zerou": true }
//   POST /functions/v1/api  { "acao": "importar", "nome": "extrato.ofx", "dica": "c6 cartão", "base64": "..." }
//   POST /functions/v1/api  { "acao": "uso", "eventos": [{ "em": "...", "evento": "tela", "detalhe": {...} }] }
//   POST /functions/v1/api  { "acao": "sugestoes" }
//   POST /functions/v1/api  { "acao": "nova_categoria", "nome": "Pets", "tipo": "despesa", "icone": "🐶" }
//   POST /functions/v1/api  { "acao": "nova_categoria", "categoria": "Pets", "subcategoria": "Ração" }
//   POST /functions/v1/api  { "acao": "essencial", "categoria": "Saúde", "subcategoria": null, "valor": true }
//   POST /functions/v1/api  { "acao": "push_chave" }  -> chave pública para inscrever o aparelho
//   POST /functions/v1/api  { "acao": "push_inscrever", "sub": { "endpoint": "...", "keys": { ... } } }
//   POST /functions/v1/api  { "acao": "push_remover", "endpoint": "..." }
//   POST /functions/v1/api  { "acao": "push_teste" }  -> manda agora o fechamento do dia (sem gravar)
//   POST /functions/v1/api  { "acao": "wallet_chave" }  -> endereço e token do atalho do Apple Wallet
//   POST /functions/v1/api  { "acao": "sincronizar" }
//   POST /functions/v1/api  { "acao": "historico_remover", "ids": ["planilha:..."] }  (só ids da planilha)
//   POST /functions/v1/api  { "acao": "renda_pessoa", "titular": "...", "linhas": [{ "id": "planilha:renda-...", "data": "...", "descricao": "...", "valor": 1, "categoria": "Salário" }], "projecao": { "valor": 1, "dia": 30, "desde": "2026-12" } }
//   POST /functions/v1/api  { "acao": "patrimonio", "itens": [{ "id": "fgts-atual", "grupo": "fgts", "nome": "...", "instituicao": "Caixa", "saldo": 1, "data": "2026-12-28", "jam": 0.004, "bruto": 1 }], "remover": [] }
//   POST /functions/v1/api  { "acao": "historico", "linhas": [{ "id": "planilha:...", "conta": "...", "data": "2025-01-31", ... }] }
//
//   POST /functions/v1/api  { "acao": "conta" }                        -> conta ligada (conta única), se houver
//   POST /functions/v1/api  { "acao": "conta_ligar", "sessao": "..." } -> liga a conta (só com a chave do app)
//   POST /functions/v1/api  { "acao": "conta_desligar" }               -> desliga a conta (só com a chave do app)
//
// Exige o cabeçalho X-Prumo-Chave igual a PRUMO_CHAVE_APP, ou "Authorization: Bearer <sessão>" da conta
// ligada (conta única, ver _shared/conta.ts).

import { tiposDeCategoria, novaCategoria, novaSubcategoria } from "../_shared/servico.ts";
import { hojeBrasilia, somarDias } from "../_shared/datas.ts";
import { analisarComIA } from "../_shared/analise.ts";
import { sugerirMelhorias } from "../_shared/sugestoes.ts";
import { lerItemPatrimonio, type ItemPatrimonio } from "../_shared/patrimonio.ts";
import { lerExtrato } from "../_shared/extrato.ts";
import { criarConferir, ligarConta, podeEntrar, sessaoDoCabecalho, type ContaLigada } from "../_shared/conta.ts";
import { chavePublicaPush, enviarPush, inscreverPush, inscricaoValida, removerPush } from "../_shared/push.ts";
import {
  acertar,
  aplicarCategoria,
  atribuirTitulares,
  banco,
  categorizarPendentes,
  confirmarLote,
  corrigirCategoria,
  dadosDoApp,
  definirEssencial,
  importarHistorico,
  gravarRendaPessoa,
  gravarPatrimonio,
  removerHistorico,
  expurgar,
  definirTitular,
  importarExtrato,
  novoTitular,
  regraCartao,
  registrarDia,
  registrarUso,
  resumoDoUso,
  salvarMeta,
  segredoValido,
  sincronizarTudo,
} from "../_shared/servico.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Prumo-Chave, Authorization",
  "Access-Control-Max-Age": "86400",
};

function resposta(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

class ErroDoUsuario extends Error {}
const TIPOS_DESPESA = new Set(["despesa"]);
const exigir = (cond: unknown, msg: string) => {
  if (!cond) throw new ErroDoUsuario(msg);
};

function base64ParaBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const conferirSessao = criarConferir(Deno.env.get("CONTAS_URL") || undefined);
async function contaLigada(): Promise<ContaLigada | null> {
  const { data } = await banco().from("config").select("valor").eq("chave", "conta").maybeSingle();
  return data?.valor?.uid ? data.valor : null;
}

// deno-lint-ignore no-explicit-any
async function executar(c: any, chaveOk = true) {
  const sb = banco();
  switch (c?.acao) {
    case "conta": {
      const atual = await contaLigada();
      return { ligada: !!atual, email: atual?.email ?? null };
    }

    case "conta_ligar": {
      const r = await ligarConta(chaveOk, String(c.sessao || ""), await contaLigada(), conferirSessao);
      exigir(r.gravar, r.erro || "Não foi possível ligar a conta");
      const { error } = await sb.from("config").upsert({ chave: "conta", valor: r.gravar, atualizado_em: new Date().toISOString() });
      if (error) throw new Error(error.message);
      return { ok: true, ligada: true, email: r.gravar!.email };
    }

    case "conta_desligar": {
      exigir(chaveOk, "Para desligar a conta, conecte este aparelho com a chave do app.");
      const { error } = await sb.from("config").delete().eq("chave", "conta");
      if (error) throw new Error(error.message);
      return { ok: true, ligada: false };
    }

    case "dados": {
      const meses = Math.min(Math.max(Number(c.meses) || 13, 1), 36);
      // Carga rápida ao abrir: lançamentos dos últimos 45 dias e tudo o que chegou nos últimos 10.
      if (c.recentes === true) {
        const hoje = hojeBrasilia();
        return await dadosDoApp(sb, somarDias(hoje, -31 * meses), { data: somarDias(hoje, -45), criado: somarDias(hoje, -10) });
      }
      return await dadosDoApp(sb, somarDias(hojeBrasilia(), -31 * meses));
    }

    case "categoria": {
      exigir(typeof c.id === "string" && c.id, "Transação não informada");
      exigir((await tiposDeCategoria(sb))[c.categoria], "Categoria inválida");
      const sub = typeof c.subcategoria === "string" && c.subcategoria ? c.subcategoria.slice(0, 60) : null;
      const grupo = ["Pessoal", "Compartilhado", "Casamento"].includes(c.grupo) ? c.grupo : null;
      const essencial = typeof c.essencial === "boolean" ? c.essencial : null;
      const r = await corrigirCategoria(sb, c.id, c.categoria, c.regra !== false, { subcategoria: sub, essencial, grupo });
      exigir(r, "Transação não encontrada");
      return r;
    }

    case "titular": {
      exigir(typeof c.id === "string" && c.id, "Transação não informada");
      exigir(typeof c.titular === "string" && c.titular, "Escolha de quem é a compra");
      const { data: tit } = await sb.from("titulares").select("nome").eq("nome", c.titular).maybeSingle();
      exigir(tit, "Pessoa não cadastrada");
      const regra = c.regra === "padrao" || c.regra === "cartao" ? c.regra : null;
      const r = await definirTitular(sb, c.id, c.titular, regra);
      exigir(r, "Transação não encontrada");
      return r;
    }

    case "cartao": {
      exigir(/^\d{4}$/.test(String(c.final ?? "")), "Informe os 4 últimos números do cartão");
      const { data: tit } = await sb.from("titulares").select("nome").eq("nome", c.titular ?? "").maybeSingle();
      exigir(tit, "Pessoa não cadastrada");
      return await regraCartao(sb, String(c.final), c.titular);
    }

    case "confirmar": {
      exigir(Array.isArray(c.ids) && c.ids.length && c.ids.length <= 2000 && c.ids.every((x: unknown) => typeof x === "string"), "Nada para confirmar");
      return await confirmarLote(sb, c.ids, c.todas === true);
    }

    case "aplicar": {
      exigir(Array.isArray(c.ids) && c.ids.length && c.ids.length <= 2000 && c.ids.every((x: unknown) => typeof x === "string"), "Nada para aplicar");
      exigir((await tiposDeCategoria(sb))[c.categoria], "Categoria inválida");
      const sub = typeof c.subcategoria === "string" && c.subcategoria ? c.subcategoria.slice(0, 60) : null;
      const essencial = typeof c.essencial === "boolean" ? c.essencial : null;
      return await aplicarCategoria(sb, c.ids, c.categoria, { subcategoria: sub, essencial });
    }

    case "analise": {
      const texto = JSON.stringify(c.resumo ?? null);
      exigir(c.resumo && typeof c.resumo === "object" && texto.length < 40_000, "Resumo inválido");
      const r = await analisarComIA(c.resumo);
      exigir(r, "A análise com IA não está disponível agora");
      return r;
    }

    case "acertar": {
      exigir(Array.isArray(c.ids) && c.ids.length && c.ids.length <= 2000 && c.ids.every((x: unknown) => typeof x === "string"), "Nada para acertar");
      return await acertar(sb, c.ids, c.desfazer === true);
    }

    case "expurgar": {
      exigir(Array.isArray(c.ids) && c.ids.length && c.ids.length <= 2000 && c.ids.every((x: unknown) => typeof x === "string"), "Nada para expurgar");
      return await expurgar(sb, c.ids, c.expurgar !== false);
    }

    case "meta": {
      exigir((await tiposDeCategoria(sb))[c.categoria], "Categoria inválida");
      const teto = c.teto == null || c.teto === "" ? null : Number(c.teto);
      exigir(teto === null || (Number.isFinite(teto) && teto > 0 && teto < 10_000_000), "Valor da meta inválido");
      return await salvarMeta(sb, c.categoria, teto === null ? null : Math.round(teto * 100) / 100);
    }

    case "pessoa": {
      const nome = String(c.nome ?? "").trim().replace(/\s+/g, " ");
      exigir(nome.length >= 2 && nome.length <= 30, "Nome entre 2 e 30 letras");
      exigir(c.tipo === "pessoa" || c.tipo === "empresa", "Tipo inválido");
      return await novoTitular(sb, nome, c.tipo);
    }

    case "dia":
      return await registrarDia(sb, hojeBrasilia(), c.zerou === true);

    case "importar": {
      exigir(typeof c.base64 === "string" && c.base64.length < 7_000_000, "Arquivo ausente ou maior que 5 MB");
      const nome = String(c.nome ?? "extrato");
      exigir(/\.(ofx|csv|txt)$/i.test(nome), "Use um arquivo OFX ou CSV");
      let extrato;
      try {
        extrato = lerExtrato(base64ParaBytes(c.base64), nome, String(c.dica ?? ""));
      } catch (e) {
        throw new ErroDoUsuario(`Não consegui ler o arquivo: ${(e as Error).message}`);
      }
      exigir(extrato.lancamentos.length, "O arquivo não tem lançamentos que eu reconheça");
      exigir(extrato.instituicao, "Não identifiquei o banco. Escolha o banco antes de importar");
      const r = await importarExtrato(sb, extrato);
      const cat = await categorizarPendentes(sb);
      await atribuirTitulares(sb);
      return { ...r, formato: extrato.formato, instituicao: extrato.instituicao, tipoConta: extrato.tipoConta, semCategoria: cat.restantes };
    }

    case "uso": {
      exigir(Array.isArray(c.eventos) && c.eventos.length <= 500, "Eventos inválidos");
      // deno-lint-ignore no-explicit-any
      const ev = c.eventos.filter((e: any) => e && typeof e.evento === "string" && e.evento.length <= 40 && JSON.stringify(e.detalhe ?? null).length < 2000)
        // deno-lint-ignore no-explicit-any
        .map((e: any) => ({ em: typeof e.em === "string" && !isNaN(Date.parse(e.em)) ? e.em : undefined, evento: e.evento, detalhe: e.detalhe ?? null }));
      return await registrarUso(sb, ev);
    }

    case "sugestoes": {
      const uso = await resumoDoUso(sb, 30);
      exigir(uso.eventos >= 20, "Ainda tenho pouco uso registrado. Use o app mais alguns dias");
      const r = await sugerirMelhorias(uso);
      exigir(r, "As sugestões com IA não estão disponíveis agora");
      return { ...r, uso: { dias: uso.diasComUso, eventos: uso.eventos } };
    }

    case "nova_categoria": {
      const limpo = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
      const tipos = await tiposDeCategoria(sb);
      if (c.subcategoria != null) {
        const sub = limpo(c.subcategoria);
        exigir(tipos[c.categoria], "Categoria inválida");
        exigir(sub.length >= 2 && sub.length <= 40, "Nome entre 2 e 40 letras");
        return await novaSubcategoria(sb, c.categoria, sub);
      }
      const nome = limpo(c.nome);
      exigir(nome.length >= 2 && nome.length <= 40, "Nome entre 2 e 40 letras");
      exigir(c.tipo === "despesa" || c.tipo === "receita" || c.tipo === "neutro", "Tipo inválido");
      exigir(!Object.keys(tipos).some((n) => n.toLowerCase() === nome.toLowerCase()), "Essa categoria já existe");
      const icone = limpo(c.icone).slice(0, 8) || null;
      return await novaCategoria(sb, nome, c.tipo, icone);
    }

    case "historico": {
      exigir(Array.isArray(c.linhas) && c.linhas.length && c.linhas.length <= 1000, "Mande de 1 a 1000 linhas");
      const tipos = await tiposDeCategoria(sb);
      const grupos = ["Pessoal", "Compartilhado", "Casamento"];
      // deno-lint-ignore no-explicit-any
      const linhas = c.linhas.map((l: any) => {
        const valor = Math.round(Math.abs(Number(l?.valor)) * 100) / 100;
        exigir(typeof l?.id === "string" && l.id.startsWith("planilha:") && l.id.length <= 80, "Id inválido");
        exigir(typeof l.conta === "string" && l.conta, "Conta não informada");
        exigir(/^\d{4}-\d{2}-\d{2}$/.test(String(l.data)), "Data inválida");
        exigir(typeof l.descricao === "string" && l.descricao.trim(), "Descrição vazia");
        exigir(Number.isFinite(valor) && valor > 0, "Valor inválido");
        exigir(l.direcao === "DEBIT" || l.direcao === "CREDIT", "Sentido inválido");
        const categoria = typeof l.categoria === "string" && tipos[l.categoria] ? l.categoria : null;
        return {
          id: l.id, conta: l.conta, data: l.data, descricao: l.descricao.trim(), valor, direcao: l.direcao, categoria,
          subcategoria: typeof l.subcategoria === "string" && l.subcategoria ? l.subcategoria.slice(0, 60) : null,
          essencial: typeof l.essencial === "boolean" ? l.essencial : null,
          grupo: grupos.includes(l.grupo) ? l.grupo : null,
        };
      });
      return await importarHistorico(sb, linhas);
    }

    case "renda_pessoa": {
      // Renda de quem divide a casa, para a visão Família. Só titular do tipo "pessoa".
      const { data: tit } = await sb.from("titulares").select("nome, tipo").eq("nome", c.titular ?? "").maybeSingle();
      exigir(tit && tit.tipo === "pessoa", "Pessoa não cadastrada");
      const linhasIn = Array.isArray(c.linhas) ? c.linhas : [];
      exigir(linhasIn.length <= 1000, "Mande até 1000 linhas");
      const tipos = await tiposDeCategoria(sb);
      // deno-lint-ignore no-explicit-any
      const linhas = linhasIn.map((l: any) => {
        const valor = Math.round(Math.abs(Number(l?.valor)) * 100) / 100;
        exigir(typeof l?.id === "string" && l.id.startsWith("planilha:renda-") && l.id.length <= 80, "Id inválido");
        exigir(/^\d{4}-\d{2}-\d{2}$/.test(String(l.data)), "Data inválida");
        exigir(typeof l.descricao === "string" && l.descricao.trim(), "Descrição vazia");
        exigir(Number.isFinite(valor) && valor > 0, "Valor inválido");
        exigir(tipos[l.categoria] === "receita" || tipos[l.categoria] === "neutro", "Categoria inválida");
        return { id: l.id, data: l.data, descricao: l.descricao.trim(), valor, categoria: l.categoria };
      });
      let projecao = null;
      if (c.projecao) {
        const valor = Math.round(Number(c.projecao.valor) * 100) / 100, dia = Number(c.projecao.dia);
        exigir(Number.isFinite(valor) && valor >= 0 && Number.isInteger(dia) && dia >= 1 && dia <= 31, "Projeção inválida");
        exigir(/^\d{4}-\d{2}$/.test(String(c.projecao.desde)), "Mês da projeção inválido");
        projecao = { valor, dia, desde: String(c.projecao.desde) };
      }
      exigir(linhas.length || projecao, "Nada para gravar");
      return await gravarRendaPessoa(sb, tit.nome, linhas, projecao);
    }

    case "patrimonio": {
      // FGTS e previdência: saldo do extrato. O mesmo id troca o saldo anterior.
      const entrada = Array.isArray(c.itens) ? c.itens : [], remover = Array.isArray(c.remover) ? c.remover.map(String) : [];
      exigir((entrada.length || remover.length) && entrada.length <= 30 && remover.length <= 30, "Nada para gravar");
      const itens = entrada.map(lerItemPatrimonio);
      const erro = itens.find((i: ItemPatrimonio | string) => typeof i === "string");
      exigir(!erro, String(erro));
      return await gravarPatrimonio(sb, itens as ItemPatrimonio[], remover);
    }

    case "historico_remover": {
      // Só apaga o que veio da planilha (ids "planilha:..."), nunca dado dos bancos.
      exigir(Array.isArray(c.ids) && c.ids.length && c.ids.length <= 100, "Mande de 1 a 100 ids");
      exigir(c.ids.every((id: unknown) => typeof id === "string" && id.startsWith("planilha:") && id.length <= 80), "Id inválido");
      return await removerHistorico(sb, c.ids);
    }

    case "essencial": {
      exigir(TIPOS_DESPESA.has((await tiposDeCategoria(sb))[c.categoria]), "Categoria inválida");
      exigir(c.valor === true || c.valor === false || c.valor === null, "Valor inválido");
      const sub = typeof c.subcategoria === "string" && c.subcategoria ? c.subcategoria.slice(0, 60) : null;
      return await definirEssencial(sb, c.categoria, sub, c.valor);
    }

    case "push_chave":
      return { chave: await chavePublicaPush(sb) };

    case "push_inscrever":
      exigir(inscricaoValida(c.sub), "Inscrição do aparelho inválida");
      return await inscreverPush(sb, c.sub);

    case "push_remover":
      exigir(typeof c.endpoint === "string" && c.endpoint.length <= 900, "Aparelho inválido");
      return await removerPush(sb, c.endpoint);

    case "push_teste": {
      // Mostra como ficaria o fechamento agora, sem marcar o dia como fechado.
      const r = await enviarPush(sb, { titulo: "Próspero: alerta ligado", corpo: "É assim que o fechamento do dia vai chegar, por volta das 19h30.", url: "./?tela=fechamento", tag: "teste" });
      exigir(r.aparelhos, "Nenhum aparelho inscrito. Ative o alerta primeiro");
      return r;
    }

    case "wallet_chave": {
      const { data } = await sb.from("config").select("valor").eq("chave", "wallet").maybeSingle();
      exigir(data?.valor?.token, "Token do Wallet ainda não criado. Publique as migrações");
      const { data: log } = await sb.from("config").select("valor").eq("chave", "wallet_log").maybeSingle();
      return { token: data!.valor.token, tentativas: log?.valor?.itens ?? [], url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/wallet` };
    }

    case "sincronizar":
      return await sincronizarTudo(sb);

    default:
      throw new ErroDoUsuario("Ação desconhecida");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return resposta({ erro: "método não permitido" }, 405);
  const chaveOk = segredoValido(req.headers.get("x-prumo-chave"), "PRUMO_CHAVE_APP");
  const sessao = sessaoDoCabecalho(req.headers.get("authorization"));
  if (!(await podeEntrar(chaveOk, sessao, contaLigada, conferirSessao))) {
    return resposta({ erro: sessao && !chaveOk ? "Esta conta não tem acesso a este app" : "Chave de acesso inválida" }, 401);
  }

  const corpo = await req.json().catch(() => null);
  try {
    return resposta(await executar(corpo, chaveOk));
  } catch (e) {
    if (e instanceof ErroDoUsuario) return resposta({ erro: e.message }, 400);
    console.error(String(e));
    return resposta({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
  }
});
