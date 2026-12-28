/* ==========================================================
   BarrilFacil — testes: acesso de cada cargo (abas e ações escolhidas na tela Usuários), conta do quiosque e
   "Quem fez" ("Não informado, pela conta X" nas ações sem funcionário de uma conta de quiosque)
   Rodar:  npm test   (precisa do Supabase local; veja "Rodar os testes" no README)
   ========================================================== */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { SEM_BANCO, banco, limparBanco, startServer, client, setupAdmin, makeUser } = require("./helpers");
const { montar } = require("./fixtures/perdas-cenario");

const SEM_PERMISSAO = /Você não tem permissão para esta ação/;
const ESCOLHA = /Escolha quem está fazendo antes de salvar/;
const SEM_ABA = /Marque pelo menos uma aba\. Sem nenhuma, a pessoa entra e não vê nada\./;
const MIN = 60 * 1000;

// O acesso de hoje (o mesmo de tests/usuarios.test.js)
const OPERADOR = ["aba:dashboard", "aba:barris", "barris:cadastrar", "barris:recolher", "aba:torneiras", "torneiras:engatar",
  "aba:historico", "aba:catalogo", "aba:relatorio", "aba:perdas", "aba:transferencias", "transferencias:enviar", "aba:pesagem", "pesagem:pesar"];
const GERENTE = ["aba:dashboard", "aba:barris", "barris:cadastrar", "barris:recolher", "aba:torneiras", "torneiras:engatar",
  "torneiras:horario", "aba:historico", "aba:catalogo", "catalogo:editar", "aba:relatorio", "aba:perdas", "aba:transferencias",
  "transferencias:enviar", "aba:pesagem", "pesagem:pesar", "pesagem:taras", "aba:vendas", "vendas", "aba:funcionarios", "funcionarios", "dinheiro"];
const SEM_DINHEIRO = GERENTE.filter((k) => k !== "dinheiro");

// Campos de dinheiro em qualquer profundidade da resposta
const DINHEIRO = ["custo_litro", "reais", "sem_preco", "custo", "custoLitro", "precos", "venda"];
const chaves = (o, acc = new Set()) => {
  if (Array.isArray(o)) o.forEach((x) => chaves(x, acc));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { acc.add(k); chaves(v, acc); }
  return acc;
};
const dinheiroEm = (o) => DINHEIRO.filter((k) => chaves(o).has(k));
const csvLinhas = (csv) => csv.replace(/^﻿/, "").split("\r\n").map((l) => (l ? l.slice(1, -1).split('";"') : []));

const somaDias = (dia, n) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe("acesso de cada cargo", { skip: SEM_BANCO }, () => {
  let srv, admin, gerente, operador, hoje, validade, chope;
  const u = {};
  const t = {};
  const c = {};   // cargos
  const f = {};   // funcionários

  const consulta = async (q) => { const { data, error } = await q; assert.ifError(error); return data; };
  const cargoDe = async (nome) => (await admin.ok("cargos:list")).cargos.find((x) => x.nome === nome);
  const idDe = async (email) => (await consulta(banco().from("usuarios").select("id").eq("email", email)))[0].id;
  const ultimaAuditoria = async (acao) =>
    (await consulta(banco().from("auditoria").select("detalhe").eq("acao", acao).order("id", { ascending: false }).limit(1)))[0];
  const barril = async (who, unitId, codigo) => (await admin.ok("barris:list", { unitId })).find((b) => b.codigo === codigo);
  const historico = async (unitId, codigo) =>
    (await admin.ok("history:list", { unitId, q: codigo })).filter((m) => m.codigo === codigo).reverse(); // mais antigo primeiro
  const entrar = async (email) => {
    const x = client(srv.base);
    await x.ok("auth:login", { identifier: email, password: "SenhaForte123" });
    return x;
  };

  before(async () => {
    await limparBanco();
    srv = await startServer();
    admin = await setupAdmin(srv.base);
    u.centro = (await admin.ok("units:create", { razaoSocial: "Bar do Centro Bebidas Ltda", nome: "Bar do Centro", nomeCurto: "Centro", cnpj: "11.222.333/0001-81", endereco: "Av. Brasil, 100, Centro, Cuiabá - MT" })).id;
    u.porto = (await admin.ok("units:create", { razaoSocial: "Bar do Porto Bebidas Ltda", nome: "Bar do Porto", nomeCurto: "Porto", cnpj: "11.444.777/0001-61", endereco: "Rua do Porto, 200, Cuiabá - MT" })).id;
    await admin.ok("taps:create", { unitId: u.centro, quantidade: 2 });
    const torneiras = (await admin.ok("units:details", { id: u.centro })).torneiras;
    t.um = torneiras.find((x) => x.numero === 1).id;
    t.dois = torneiras.find((x) => x.numero === 2).id;
    f.ana = (await admin.ok("funcionarios:create", { nome: "Ana Souza", unidadeIds: [u.porto] })).id;
    chope = (await admin.ok("chopes:create", { nome: "Chopp Pilsen", custoLitro: 12 })).id;
    hoje = (await admin.ok("config:get")).hoje;
    validade = somaDias(hoje, 5);
    gerente = await makeUser(srv.base, admin, { nome: "Gina", email: "gina@barrilfacil.test", cargo: "gerente", unidadeIds: [u.centro] });
    operador = await makeUser(srv.base, admin, { nome: "Otávio", email: "otavio@barrilfacil.test", cargo: "operador", unidadeIds: [u.centro] });
    // o cenário do relatório de perdas (Bar do Centro, inventários A a D, com preços): para ver que R$ não sai
    const gravar = async (tabela, linha) => (await consulta(banco().from(tabela).insert(linha).select("id").single())).id;
    c.inv = await montar(gravar, { centro: u.centro, porto: u.porto, usuario: await idDe("eduardo@barrilfacil.test") });
  });
  after(async () => { if (srv) await srv.stop(); });

  /* ---------------- Os de fábrica ---------------- */
  test("os três cargos de fábrica têm o acesso de hoje; o Operador é conta do quiosque", async () => {
    const r = await admin.ok("cargos:list");
    assert.deepEqual(r.cargos.map((x) => [x.nome, x.base, x.quiosque, x.alterado, x.novo]), [
      ["Administrador", "admin", false, false, false], ["Gerente", "gerente", false, false, false], ["Operador", "operador", true, false, false]]);
    assert.deepEqual(r.cargos.find((x) => x.base === "gerente").acesso, GERENTE);
    assert.deepEqual(r.cargos.find((x) => x.base === "operador").acesso, OPERADOR);
    assert.equal(r.cargos.find((x) => x.base === "admin").resumo, "Tudo, sempre.");
    assert.equal(r.cargos.find((x) => x.base === "operador").resumo,
      "9 abas: Painel, Barris, Torneiras, Histórico, Chopes, Relatório de barris, Relatório de perdas, Transferências, Pesagem. Não vê R$.");
    assert.deepEqual(r.cargos.map((x) => x.usuarios), [1, 1, 1]);
    assert.ok(r.abas.length === 13 && r.gerais.map((g) => g.id).join() === "dinheiro,exportar");
    // a sessão de cada um traz o cargo
    const g = await gerente.ok("session:bootstrap");
    assert.equal(g.user.cargoId, r.cargos[1].id);
    assert.deepEqual(g.user.abas, ["dashboard", "barris", "torneiras", "historico", "catalogo", "relatorio", "perdas", "transferencias", "pesagem", "vendas", "funcionarios"]);
    assert.equal((await operador.ok("auth:me")).inatividadeMs, 12 * 60 * MIN);
    assert.equal(g.user.inatividadeMs, 15 * MIN);
    const lista = await admin.ok("users:list");
    assert.deepEqual(lista.map((x) => [x.nome, x.cargoNome, x.admin]), [["Eduardo", "Administrador", true], ["Gina", "Gerente", false], ["Otávio", "Operador", false]]);
  });

  /* ---------------- Só o Administrador mexe em cargos ---------------- */
  test("só o Administrador cria, edita, apaga e restaura cargos; Administrador não muda; de fábrica não são apagados", async () => {
    const gerenteCargo = await cargoDe("Gerente");
    const adminCargo = await cargoDe("Administrador");
    for (const [rota, dados] of [["cargos:create", { nome: "X", acesso: ["aba:dashboard"] }], ["cargos:update", { id: gerenteCargo.id, acesso: GERENTE }],
      ["cargos:delete", { id: gerenteCargo.id }], ["cargos:restaurar", { id: gerenteCargo.id }], ["cargos:list", {}]])
      await gerente.fail(rota, dados, SEM_PERMISSAO);
    await admin.fail("cargos:update", { id: adminCargo.id, acesso: ["aba:dashboard"] }, /Administrador tem acesso a tudo e não pode ser mudado/);
    await admin.fail("cargos:restaurar", { id: adminCargo.id }, /não pode ser mudado/);
    await admin.fail("cargos:delete", { id: adminCargo.id }, /de fábrica e não é apagado/);
    await admin.fail("cargos:delete", { id: gerenteCargo.id }, /de fábrica e não é apagado/);
    assert.equal((await consulta(banco().from("cargos").select("id"))).length, 3);
  });

  test("validação: pelo menos uma aba, chaves conhecidas e nome que não repete", async () => {
    await admin.fail("cargos:create", { nome: "Vazio", acesso: [] }, SEM_ABA);
    await admin.fail("cargos:create", { nome: "Só R$", acesso: ["dinheiro", "exportar"] }, SEM_ABA);
    await admin.fail("cargos:create", { nome: "Só ação", acesso: ["barris:cadastrar"] }, SEM_ABA); // ação sem a aba não conta
    await admin.fail("cargos:create", { nome: "Estranho", acesso: ["aba:dashboard", "apagar:tudo"] }, /Acesso desconhecido: apagar:tudo/);
    await admin.fail("cargos:create", { nome: "  ", acesso: ["aba:dashboard"] }, /Dê um nome para o cargo/);
    await admin.fail("cargos:create", { nome: "gerente", acesso: ["aba:dashboard"] }, /Já existe um cargo chamado gerente\./);
    const g = await cargoDe("Gerente");
    await admin.fail("cargos:update", { id: g.id, acesso: [] }, SEM_ABA);
    assert.equal((await consulta(banco().from("cargos").select("id"))).length, 3);
  });

  /* ---------------- Cargo novo com algumas abas ---------------- */
  test("cargo novo com algumas abas: o resto some do menu e as rotas recusam", async () => {
    // barris:cadastrar sem a aba Barris: não vale (sai ao salvar)
    const r = await admin.ok("cargos:create", { nome: "Conferente", acesso: ["aba:dashboard", "aba:historico", "aba:pesagem", "barris:cadastrar"], quiosque: false });
    c.conferente = r.id;
    assert.deepEqual(r.acesso, ["aba:dashboard", "aba:historico", "aba:pesagem"]);
    assert.equal(r.resumo, "3 abas: Painel, Histórico, Pesagem. Não vê R$.");
    assert.equal(r.novo, true);
    assert.equal((await ultimaAuditoria("cargo_criado")).detalhe, "Conferente: 3 abas: Painel, Histórico, Pesagem. Não vê R$.");
    const conf = await makeUser(srv.base, admin, { nome: "Carlos", email: "carlos@barrilfacil.test", cargoId: c.conferente, unidadeIds: [u.centro] });
    const boot = await conf.ok("session:bootstrap");
    assert.deepEqual(boot.user.abas, ["dashboard", "historico", "pesagem"]);
    assert.equal(boot.user.cargoLabel, "Conferente");
    assert.equal(boot.user.cargo, "operador"); // o servidor antigo enxerga o cargo novo como operador
    assert.equal((await consulta(banco().from("usuarios").select("cargo").eq("email", "carlos@barrilfacil.test")))[0].cargo, "operador");
    // abas marcadas abrem
    await conf.ok("dashboard:get", { unitId: u.centro });
    await conf.ok("history:list", { unitId: u.centro });
    await conf.ok("inventarios:atual", { unitId: u.centro });
    await conf.ok("taras:list", {});
    // abas desmarcadas: recusa
    for (const [rota, dados] of [["barris:emptyList", { unitId: u.centro }], ["transfer:list", { unitId: u.centro }], ["taps:history", { torneiraId: t.um }],
      ["reports:barrels", { de: hoje, ate: hoje }], ["perdas:periodos", { unitId: u.centro }], ["chopes:list", {}], ["vendas:importacoes", { unitId: u.centro }],
      ["users:list", {}], ["units:adminList", {}]])
      await conf.fail(rota, dados, SEM_PERMISSAO);
    // ação desmarcada (aba marcada): recusa
    const b = await admin.ok("barris:create", { codigo: "CF1", chopeId: chope, tamanho: 30, validade, unitId: u.centro });
    const cf1 = await barril(admin, u.centro, "CF1");
    assert.ok(b && cf1);
    await conf.fail("pesagens:registrar", { barrilId: cf1.id, metodo: "estimativa", nivel: 50 }, SEM_PERMISSAO);
    await conf.fail("inventarios:iniciar", { unitId: u.centro }, SEM_PERMISSAO);
    // ação de aba desmarcada: recusa
    await conf.fail("barris:create", { codigo: "CF2", chopeId: chope, tamanho: 30, validade, unitId: u.centro }, SEM_PERMISSAO);
    await conf.fail("barris:use", { id: cf1.id, torneiraId: t.um, unitId: u.centro }, SEM_PERMISSAO);
    // mesmo gravada direto no banco, a ação de aba desmarcada não vale (sessão nova lê o cargo do banco)
    await consulta(banco().from("cargos").update({ acesso: ["aba:dashboard", "aba:historico", "aba:pesagem", "barris:cadastrar", "pesagem:pesar"] }).eq("id", c.conferente).select("id"));
    const conf2 = await entrar("carlos@barrilfacil.test");
    const me = await conf2.ok("auth:me");
    assert.ok(!me.permissoes.includes("barris:cadastrar") && me.permissoes.includes("pesagem:pesar"));
    await conf2.fail("barris:create", { codigo: "CF2", chopeId: chope, tamanho: 30, validade, unitId: u.centro }, SEM_PERMISSAO);
    c.conf = conf;
  });

  test("mudança no acesso do cargo vale na próxima chamada, sem sair e entrar", async () => {
    const conf = c.conf;
    await conf.fail("barris:emptyList", { unitId: u.centro }, SEM_PERMISSAO);
    const r = await admin.ok("cargos:update", { id: c.conferente, acesso: ["aba:dashboard", "aba:historico", "aba:pesagem", "pesagem:pesar", "aba:barris", "barris:cadastrar"] });
    assert.equal(r.usuarios, 1);
    await conf.ok("barris:emptyList", { unitId: u.centro });
    await conf.ok("barris:create", { codigo: "CF2", chopeId: chope, tamanho: 30, validade, unitId: u.centro });
    assert.deepEqual((await conf.ok("session:bootstrap")).user.abas, ["dashboard", "barris", "historico", "pesagem"]);
    // a auditoria diz o que entrou (a ação gravada direto no banco já estava lá)
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe, "Cargo Conferente: entrou Barris, Barris: Cadastrar barris que chegaram");
    // e o que saiu; renomear um cargo novo também fica na auditoria
    await admin.ok("cargos:update", { id: c.conferente, nome: "Conferente de estoque", acesso: ["aba:dashboard", "aba:barris", "barris:cadastrar", "aba:pesagem", "pesagem:pesar"] });
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe, "Cargo Conferente de estoque: nome Conferente → Conferente de estoque; saiu Histórico");
    await conf.fail("history:list", { unitId: u.centro }, SEM_PERMISSAO);
    assert.equal((await conf.ok("auth:me")).cargoLabel, "Conferente de estoque");
  });

  /* ---------------- Sem R$ ---------------- */
  test("dinheiro desmarcado: nenhuma rota devolve R$ (perdas, Painel do computador e preços)", async () => {
    c.supervisor = (await admin.ok("cargos:create", { nome: "Supervisor", acesso: SEM_DINHEIRO })).id;
    const sup = await makeUser(srv.base, admin, { nome: "Sueli", email: "sueli@barrilfacil.test", cargoId: c.supervisor, unidadeIds: [u.centro] });
    const rel = await sup.ok("perdas:relatorio", { unitId: u.centro, inventarioDe: c.inv.A, inventarioAte: c.inv.B });
    assert.equal(rel.dinheiro, false);
    assert.deepEqual(dinheiroEm(rel), []);
    assert.deepEqual(dinheiroEm(await sup.ok("perdas:periodos", { unitId: u.centro })), []);
    const painel = await sup.ok("dashboard:computador", { unitId: u.centro });
    assert.deepEqual(dinheiroEm(painel), []);
    assert.deepEqual(dinheiroEm(await sup.ok("chopes:list", { custos: true, todos: true })), []);
    await sup.fail("chopes:custos", { id: chope }, SEM_PERMISSAO);
    await sup.fail("chopes:precos", { id: chope, custoLitro: 10 }, SEM_PERMISSAO);
    // edita o catálogo sem preço: o chope novo sai só com o nome (os preços mandados são ignorados)
    const novo = await sup.ok("chopes:create", { nome: "Chopp Weiss", custoLitro: 30 });
    assert.equal((await consulta(banco().from("custos_chope").select("id").eq("chope_id", novo.id))).length, 0);
    await sup.ok("chopes:update", { id: novo.id, nome: "Chopp Weiss Novo" });
    // o Gerente (com R$) continua vendo
    const ger = await gerente.ok("perdas:relatorio", { unitId: u.centro, inventarioDe: c.inv.A, inventarioAte: c.inv.B });
    assert.equal(ger.dinheiro, true);
    assert.equal(ger.total.reais, 120.62);
    assert.ok((await gerente.ok("chopes:list", { custos: true })).some((x) => x.custo));
  });

  /* ---------------- Conta do quiosque ---------------- */
  test("cargo com funções de gerente e conta do quiosque: pergunta quem está fazendo e a sessão dura 12 h", async () => {
    c.quiosque = (await admin.ok("cargos:create", { nome: "Quiosque", acesso: SEM_DINHEIRO, quiosque: true })).id;
    assert.equal((await ultimaAuditoria("cargo_criado")).detalhe, `Quiosque: 11 abas: Painel, Barris, Torneiras, Histórico, Chopes, Relatório de barris, Relatório de perdas, Transferências, Pesagem, Vendas, Funcionários. Não vê R$. Conta do quiosque.`);
    const loja = await makeUser(srv.base, admin, { nome: "Loja Porto", email: "porto@barrilfacil.test", cargoId: c.quiosque, unidadeIds: [u.porto] });
    const me = await loja.ok("auth:me");
    assert.equal(me.quiosque, true);
    assert.equal(me.inatividadeMs, 12 * 60 * MIN);
    assert.ok(me.permissoes.includes("torneiras:horario") && me.permissoes.includes("vendas") && !me.permissoes.includes("dinheiro"));
    const dados = { codigo: "QP1", chopeId: chope, tamanho: 30, validade, unitId: u.porto };
    await loja.fail("barris:create", dados, ESCOLHA);
    await loja.ok("barris:create", { ...dados, funcionarioId: f.ana });
    const h = await historico(u.porto, "QP1");
    assert.deepEqual([h[0].responsavel, h[0].responsavel_conta, h[0].funcionario], ["Ana Souza", null, "Ana Souza"]);
    // a limpeza de sessões trata a conta do quiosque como a do operador (12 h): a sessão parada há 1 h continua
    const id = await idDe("porto@barrilfacil.test");
    assert.ok((await consulta(banco().from("sessoes").select("token_hash").eq("usuario_id", id))).length >= 1);
    // tirar a marca: volta a ser conta pessoal (15 min, sem perguntar o nome)
    await admin.ok("cargos:update", { id: c.quiosque, acesso: SEM_DINHEIRO, quiosque: false });
    assert.equal((await loja.ok("auth:me")).inatividadeMs, 15 * MIN);
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe, "Cargo Quiosque: conta do quiosque desligada");
    await loja.ok("barris:create", { codigo: "QP2", chopeId: chope, tamanho: 30, validade, unitId: u.porto });
    assert.equal((await historico(u.porto, "QP2"))[0].responsavel, "Loja Porto");
    await admin.ok("cargos:update", { id: c.quiosque, acesso: SEM_DINHEIRO, quiosque: true });
  });

  /* ---------------- "Quem fez" das ações antigas ---------------- */
  test("ações sem funcionário de uma conta que hoje é de quiosque: \"Não informado\", pela conta; conta pessoal: o nome", async () => {
    // a conta da loja começa como Gerente (conta pessoal: não pergunta o nome) e faz o dia a dia
    const loja = await makeUser(srv.base, admin, { nome: "Loja Centro", email: "loja@barrilfacil.test", cargo: "gerente", unidadeIds: [u.centro, u.porto] });
    const id = await idDe("loja@barrilfacil.test");
    await loja.ok("barris:create", { codigo: "LC1", chopeId: chope, tamanho: 30, validade, unitId: u.centro });
    await loja.ok("barris:create", { codigo: "LC2", chopeId: chope, tamanho: 30, validade, unitId: u.centro });
    const lc1 = await barril(admin, u.centro, "LC1");
    const lc2 = await barril(admin, u.centro, "LC2");
    await loja.ok("barris:use", { id: lc1.id, torneiraId: t.dois, unitId: u.centro });
    await loja.ok("transfer:create", { barrilId: lc2.id, destinoId: u.porto });
    await admin.ok("barris:create", { codigo: "AD1", chopeId: chope, tamanho: 30, validade, unitId: u.centro });
    assert.deepEqual((await historico(u.centro, "LC1")).map((m) => [m.responsavel, m.responsavel_conta]), [["Loja Centro", null], ["Loja Centro", null]]);

    // o administrador passa a conta para o cargo Quiosque
    await admin.ok("users:setRole", { id, cargoId: c.quiosque, unidadeIds: [u.centro, u.porto] });
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe, `loja@barrilfacil.test: Gerente → Quiosque, unidades ${u.centro}, ${u.porto}`);
    const h = await historico(u.centro, "LC1");
    assert.deepEqual(h.map((m) => [m.responsavel, m.responsavel_conta, m.usuario, m.funcionario]),
      [[null, "Loja Centro", "Loja Centro", null], [null, "Loja Centro", "Loja Centro", null]]);
    // conta pessoal continua com o nome dela
    assert.deepEqual((await historico(u.centro, "AD1")).map((m) => [m.responsavel, m.responsavel_conta]), [["Eduardo", null]]);
    // Painel do celular, torneiras, histórico da torneira e transferências: a mesma regra
    const mov = (await admin.ok("dashboard:get", { unitId: u.centro })).movimentacoes.find((m) => m.codigo === "LC1");
    assert.deepEqual([mov.responsavel, mov.responsavel_conta], [null, "Loja Centro"]);
    const tap = (await admin.ok("taps:board", { unitId: u.centro })).torneiras.find((x) => x.numero === 2);
    assert.deepEqual([tap.engatado_por, tap.engatado_por_conta], [null, "Loja Centro"]);
    const eng = (await admin.ok("taps:history", { torneiraId: t.dois })).engates[0];
    assert.deepEqual([eng.engatado_por, eng.engatado_por_conta], [null, "Loja Centro"]);
    const tr = (await admin.ok("transfer:list", { unitId: u.centro })).find((x) => x.codigo === "LC2");
    assert.deepEqual([tr.solicitante, tr.solicitante_conta], [null, "Loja Centro"]);
    // relatório de barris (detalhe e CSV)
    const det = await admin.ok("reports:barrelsDetail", { de: hoje, ate: hoje, chope: "Chopp Pilsen" });
    const d = det.find((x) => x.codigo === "LC1");
    assert.deepEqual([d.engatado_por, d.engatado_por_conta], [null, "Loja Centro"]);
    const relCsv = csvLinhas((await admin.ok("reports:barrelsExport", { de: hoje, ate: hoje })).csv);
    assert.equal(relCsv.find((l) => l[1] === "#LC1")[8], "Não informado, pela conta Loja Centro");
    // CSV do Histórico: Responsável = a conta, Funcionário vazio (como já era)
    const hist = csvLinhas((await admin.ok("history:export", { unitId: u.centro, q: "LC1" })).csv);
    const linha = hist.find((l) => l[1] === "#LC1" && l[3] === "Utilização");
    assert.deepEqual([linha[7], linha[8]], ["Loja Centro", ""]);
    // estoque (CSV): a última ação do barril
    const est = csvLinhas((await admin.ok("barris:exportStock", { unitId: u.centro })).csv);
    assert.equal(est.find((l) => l[0] === "#LC1")[7], "Não informado, pela conta Loja Centro");
    assert.equal(est.find((l) => l[0] === "#AD1")[7], "Eduardo");
  });

  test("pesagem de inventário sem funcionário, de conta que hoje é de quiosque: \"Não informado\", pela conta", async () => {
    const bia = await makeUser(srv.base, admin, { nome: "Loja Bia", email: "bia@barrilfacil.test", cargo: "gerente", unidadeIds: [u.centro] });
    const inv = (await admin.ok("inventarios:iniciar", { unitId: u.centro })).inventario.id;
    const lc1 = await barril(admin, u.centro, "LC1");
    await bia.ok("pesagens:registrar", { barrilId: lc1.id, inventarioId: inv, metodo: "estimativa", nivel: 50 });
    let p = (await admin.ok("inventarios:atual", { unitId: u.centro })).barris.find((b) => b.codigo === "LC1").pesagem;
    assert.deepEqual([p.quem, p.quem_conta], ["Loja Bia", null]);
    await admin.ok("users:setRole", { id: await idDe("bia@barrilfacil.test"), cargoId: c.quiosque, unidadeIds: [u.centro] });
    p = (await admin.ok("inventarios:atual", { unitId: u.centro })).barris.find((b) => b.codigo === "LC1").pesagem;
    assert.deepEqual([p.quem, p.quem_conta], [null, "Loja Bia"]);
  });

  /* ---------------- Quem cuida de usuários sem ser Administrador ---------------- */
  test("só o Administrador passa alguém para Administrador e mexe na conta de outro Administrador", async () => {
    c.rh = (await admin.ok("cargos:create", { nome: "RH", acesso: ["aba:dashboard", "aba:usuarios", "usuarios"] })).id;
    const rh = await makeUser(srv.base, admin, { nome: "Rita", email: "rita@barrilfacil.test", cargoId: c.rh, unidadeIds: [u.centro] });
    const eduardo = await idDe("eduardo@barrilfacil.test");
    const gina = await idDe("gina@barrilfacil.test");
    await rh.fail("users:create", { nome: "Novo Admin", email: "novoadmin@barrilfacil.test", cargo: "admin" }, /Só o Administrador passa alguém para Administrador/);
    await rh.fail("users:setRole", { id: gina, cargo: "admin" }, /Só o Administrador passa alguém para Administrador/);
    for (const rota of ["users:resetPassword", "users:unlock", "users:toggle", "users:deletePreview", "users:delete"])
      await rh.fail(rota, { id: eduardo }, /Só o Administrador mexe na conta de outro Administrador/);
    await rh.fail("users:setRole", { id: eduardo, cargoId: c.rh, unidadeIds: [u.centro] }, /Só o Administrador mexe na conta de outro Administrador/);
    await rh.fail("users:setRole", { id: await idDe("rita@barrilfacil.test"), cargo: "gerente", unidadeIds: [u.centro] }, /próprio cargo/);
    await rh.fail("users:setUnits", { id: await idDe("rita@barrilfacil.test"), unidadeIds: [u.centro, u.porto] }, /Você não troca as suas próprias unidades/);
    // vê os cargos, mas não mexe
    assert.ok((await rh.ok("cargos:list")).cargos.length >= 5);
    await rh.fail("cargos:create", { nome: "Mais acesso", acesso: ["aba:dashboard"] }, SEM_PERMISSAO);
    await rh.fail("cargos:update", { id: c.rh, nome: "RH", acesso: ["aba:dashboard", "aba:usuarios", "usuarios", "aba:quiosques", "unidades"] }, SEM_PERMISSAO);
    // o resto, sim
    await rh.ok("users:create", { nome: "Nina", email: "nina@barrilfacil.test", cargoId: c.supervisor, unidadeIds: [u.centro] });
    await rh.ok("users:setRole", { id: await idDe("nina@barrilfacil.test"), cargo: "operador", unidadeIds: [u.centro] });
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe, "nina@barrilfacil.test: Supervisor → Operador, unidades " + u.centro);
    // cargo novo sem unidade: a mensagem diz o cargo
    await admin.fail("users:create", { nome: "Sem Loja", email: "semloja@barrilfacil.test", cargoId: c.rh, unidadeIds: [] }, /ao menos uma unidade para o cargo RH/);
    await admin.fail("users:create", { nome: "Sem Cargo", email: "semcargo@barrilfacil.test", cargoId: 999999, unidadeIds: [u.centro] }, /Cargo inválido/);
  });

  /* ---------------- Apagar e voltar ao padrão ---------------- */
  test("cargo com usuários não é apagado; sem usuários, é; voltar ao padrão", async () => {
    await admin.fail("cargos:delete", { id: c.rh }, /Não dá para apagar: 1 conta usa este cargo\. Troque o cargo delas antes\./);
    await admin.ok("users:setRole", { id: await idDe("rita@barrilfacil.test"), cargo: "operador", unidadeIds: [u.centro] });
    assert.deepEqual(await admin.ok("cargos:delete", { id: c.rh }), { nome: "RH" });
    assert.equal((await ultimaAuditoria("cargo_apagado")).detalhe, "RH");
    assert.equal((await consulta(banco().from("cargos").select("id").eq("id", c.rh))).length, 0);

    // Gerente sem R$ e com conta do quiosque: "Alterado"; volta ao padrão
    const g = await cargoDe("Gerente");
    await admin.ok("cargos:update", { id: g.id, acesso: SEM_DINHEIRO, quiosque: true });
    assert.equal((await cargoDe("Gerente")).alterado, true);
    assert.equal((await gerente.ok("auth:me")).quiosque, true);
    const r = await admin.ok("cargos:restaurar", { id: g.id });
    assert.deepEqual([r.alterado, r.quiosque], [false, false]);
    assert.deepEqual(r.acesso, GERENTE);
    assert.equal((await ultimaAuditoria("cargo_alterado")).detalhe,
      "Cargo Gerente: voltou ao padrão; entrou Ver valores em dinheiro (R$); conta do quiosque desligada");
    assert.deepEqual((await gerente.ok("auth:me")).permissoes, GERENTE);
    await admin.fail("cargos:restaurar", { id: c.supervisor }, /Só Gerente e Operador têm um padrão/);
  });
});
