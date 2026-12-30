/* BarrilFacil — Usuários: o acesso de cada cargo (abas e ações) e o cargo, as unidades e a conta de cada pessoa.
   Quem decide é o servidor: aqui só se mostra e se pede. Os cargos só o Administrador muda. */
(async () => {
  const ctx = await MCLayout.init("usuarios");
  if (!ctx) return;

  const esc = MC.esc;
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const souAdmin = !!ctx.user.admin;
  const edita = MC.pode("usuarios"); // criar, editar e apagar contas
  const gereCargos = MC.pode("cargos"); // só o Administrador

  const tbody = document.getElementById("tbody");
  const elCargos = document.getElementById("cargos");
  const cargo = document.getElementById("cargo");
  const cargoInfo = document.getElementById("cargoInfo");
  const unitsBox = document.getElementById("unitsBox");
  const unidades = document.getElementById("unidades");

  const [units, info] = await Promise.all([MC.call("units:all"), MC.call("cargos:list")]);
  const ABAS = info.abas;
  const GERAIS = info.gerais;
  let cargos = info.cargos;
  const cargoPorId = (id) => cargos.find((c) => c.id === Number(id));
  // Quem não é Administrador não dá o cargo de Administrador (o servidor recusa)
  const cargosParaEscolher = () => cargos.filter((c) => souAdmin || !c.admin);

  async function carregarCargos() {
    const r = await MC.run(() => MC.call("cargos:list"));
    if (!r) return;
    cargos = r.cargos;
    renderCargos();
    montarFormulario();
  }

  /* ---------- Cartões dos cargos ---------- */
  function renderCargos() {
    elCargos.innerHTML = cargos.map((c) => `<article class="cargo-card">
        <h3>${esc(c.nome)}${c.alterado ? '<span class="cargo-tag cargo-tag--alterado">Alterado</span>' : ""}${c.novo ? '<span class="cargo-tag cargo-tag--novo">Novo</span>' : ""}${c.quiosque ? '<span class="cargo-tag cargo-tag--quiosque">Conta do quiosque</span>' : ""}</h3>
        <span class="cargo-contas">${plural(c.usuarios, "usuário", "usuários")}</span>
        <p class="cargo-resumo">${esc(c.resumo)}</p>
        <button type="button" class="btn-ghost" data-cargo="${c.id}">${c.admin || !gereCargos ? "Ver acesso" : "Editar acesso"}</button>
      </article>`).join("")
      + (gereCargos ? `<article class="cargo-card cargo-card--novo"><span class="cargo-contas">Um cargo com outro conjunto de abas e ações</span>
        <button type="button" class="btn-ghost" id="novoCargo">+ Novo cargo</button></article>` : "");
  }
  elCargos.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.id === "novoCargo") abrirCargo(null);
    else if (btn.dataset.cargo) abrirCargo(cargoPorId(btn.dataset.cargo));
  });

  /* ---------- Janela do cargo (no celular, sobe de baixo como uma folha) ---------- */
  function abrirCargo(c) {
    const novo = !c;
    const soVer = !gereCargos || (c && c.admin);
    const operador = cargos.find((x) => x.base === "operador");
    const comeco = c ? c : { acesso: operador ? (operador.padrao || operador).acesso : [], quiosque: false };
    const tem = (k) => comeco.acesso.includes(k);
    const contas = c ? c.usuarios : 0;
    const temNome = !soVer && (novo || c.novo);
    const intro = c && c.admin ? "O Administrador tem acesso a tudo e não pode ser mudado, para ninguém ficar trancado para fora do app."
      : soVer ? `Vale para ${plural(contas, "conta", "contas")} com este cargo. Só o Administrador muda o acesso dos cargos.`
      : novo ? "Dê um nome e marque o que este cargo vê e pode fazer. Ele começa como o Operador."
      : `Vale para ${plural(contas, "conta", "contas")} com este cargo, a partir da próxima tela que abrirem.`;

    const chk = (k, nome, dica, { forte = false, on = false, dis = false } = {}) =>
      `<label class="cg-chk${dis ? " is-dis" : ""}"><input type="checkbox" data-k="${esc(k)}"${on ? " checked" : ""}${dis ? " disabled" : ""}>`
      + `<span>${forte ? `<b>${esc(nome)}</b>` : esc(nome)}${dica ? `<small>${esc(dica)}</small>` : ""}</span></label>`;
    const abasHtml = ABAS.map((a) => {
      const on = tem(a.id);
      return `<div class="cg-aba${on ? "" : " is-off"}" data-aba="${esc(a.id)}">
        ${chk(a.id, a.nome, a.principal ? "Fica na barra de baixo no celular" : "Fica em Mais", { forte: true, on, dis: soVer })}
        ${a.acoes.length ? `<div class="cg-subs">${a.acoes.map((x) => chk(x.id, x.nome, x.dica, { on: on && tem(x.id), dis: soVer || !on })).join("")}</div>` : ""}
      </div>`;
    }).join("");

    const overlay = MC.openOverlay(`<h2 id="cgTitulo">${novo ? "Novo cargo" : `Acesso do cargo ${esc(c.nome)}`}</h2>
      <p class="mc-modal-intro">${esc(intro)}</p>
      ${temNome ? `<div class="cg-bloco"><label class="form-label" for="cgNome">Nome do cargo</label>
        <input id="cgNome" class="form-control" maxlength="40" value="${novo ? "" : esc(c.nome)}" placeholder="Ex.: Quiosque" autocomplete="off"></div>` : ""}
      ${!soVer && c && c.padrao ? `<div class="cg-bloco"><button type="button" class="btn-ghost" id="cgPadrao">Voltar ao padrão do ${esc(c.nome)}</button></div>` : ""}
      <fieldset class="cg-grupo"><legend>Abas e o que pode fazer em cada uma</legend><div class="cg-abas" id="cgAbas">${abasHtml}</div></fieldset>
      <fieldset class="cg-grupo"><legend>Em todas as abas</legend><div class="cg-gerais" id="cgGerais">${GERAIS.map((g) => chk(g.id, g.nome, g.dica, { on: tem(g.id), dis: soVer })).join("")}</div></fieldset>
      <fieldset class="cg-grupo"><legend>Conta do quiosque</legend>
        <label class="cg-chk${soVer ? " is-dis" : ""}"><input type="checkbox" id="cgQuiosque"${comeco.quiosque ? " checked" : ""}${soVer ? " disabled" : ""}>
          <span><b>Conta compartilhada do quiosque</b><small>Pergunta “Quem está fazendo?” em toda ação e a sessão dura 12 horas sem uso. Use no cargo do celular que fica na loja.</small></span></label>
      </fieldset>
      <div class="cg-previa"><b>Menu que este cargo vai ver</b><div class="cg-pnav" id="cgPrevia"></div></div>
      <p class="field-error cg-erro" id="cgErr" aria-live="polite"></p>
      <div class="mc-modal-actions cg-acoes">
        ${!soVer && c && c.novo ? '<button type="button" class="btn-ghost btn-ghost--apagar cg-apagar" id="cgApagar">Apagar cargo</button>' : ""}
        <button type="button" class="btn-ghost" id="cgCancelar">${soVer ? "Fechar" : "Cancelar"}</button>
        ${soVer ? "" : '<button type="button" class="btn btn-mc btn-mc-sm" id="cgSalvar">Salvar acesso</button>'}
      </div>`);
    overlay.classList.add("mc-overlay--folha");
    const modal = overlay.querySelector(".mc-modal");
    modal.classList.add("mc-modal--cargo");
    modal.setAttribute("aria-labelledby", "cgTitulo");
    const $ = (id) => overlay.querySelector(`#${id}`);
    const errEl = $("cgErr");
    const erro = (m) => { errEl.textContent = m; };
    const fechar = () => overlay.remove();

    // O que está marcado agora (ação de aba desmarcada fica desligada e não conta)
    const marcadas = () => [...overlay.querySelectorAll("input[data-k]:checked:not(:disabled)")].map((i) => i.dataset.k);
    const previa = () => {
      const lista = soVer ? comeco.acesso : marcadas();
      const abas = ABAS.filter((a) => lista.includes(a.id));
      const mais = abas.filter((a) => !a.principal).length;
      $("cgPrevia").innerHTML = (abas.filter((a) => a.principal).map((a) => `<span>${esc(a.nome)}</span>`).join("")
        + (mais ? `<span class="cg-mais">Mais (${mais})</span>` : "")) || "<span>Nenhuma aba</span>";
    };
    // Ligar ou desligar uma aba: as ações dela acompanham (marcar a aba já marca as ações; dá para desmarcar depois)
    const acertarAba = (box, on, marcarAcoes) => {
      box.classList.toggle("is-off", !on);
      box.querySelectorAll(".cg-subs input").forEach((i) => {
        i.disabled = !on;
        i.closest(".cg-chk").classList.toggle("is-dis", !on);
        if (!on) i.checked = false;
        else if (marcarAcoes) i.checked = true;
      });
    };
    if (!soVer) {
      $("cgAbas").addEventListener("change", (e) => {
        const box = e.target.closest(".cg-aba");
        if (box && e.target.dataset.k === box.dataset.aba) acertarAba(box, e.target.checked, true);
        erro(""); previa();
      });
      $("cgGerais").addEventListener("change", () => erro(""));
      if ($("cgPadrao")) $("cgPadrao").addEventListener("click", () => {
        const p = c.padrao;
        overlay.querySelectorAll(".cg-aba").forEach((box) => {
          const on = p.acesso.includes(box.dataset.aba);
          box.querySelector(`input[data-k="${box.dataset.aba}"]`).checked = on;
          acertarAba(box, on, false);
          box.querySelectorAll(".cg-subs input").forEach((i) => { i.checked = on && p.acesso.includes(i.dataset.k); });
        });
        $("cgGerais").querySelectorAll("input").forEach((i) => { i.checked = p.acesso.includes(i.dataset.k); });
        $("cgQuiosque").checked = !!p.quiosque;
        erro(""); previa();
      });
      $("cgSalvar").addEventListener("click", async () => {
        const nomeEl = $("cgNome");
        const nome = nomeEl ? nomeEl.value.trim() : c.nome;
        if (nomeEl && !nome) { nomeEl.focus(); return erro("Dê um nome para o cargo."); }
        const acesso = marcadas();
        if (!ABAS.some((a) => acesso.includes(a.id))) return erro("Marque pelo menos uma aba. Sem nenhuma, a pessoa entra e não vê nada.");
        const quiosque = $("cgQuiosque").checked;
        const btn = $("cgSalvar");
        btn.disabled = true;
        erro("");
        try {
          if (novo) await MC.call("cargos:create", { nome, acesso, quiosque });
          else await MC.call("cargos:update", { id: c.id, nome: nomeEl ? nome : undefined, acesso, quiosque });
        } catch (err) {
          btn.disabled = false;
          return erro(err.message);
        }
        fechar();
        MC.toast(novo ? `Cargo ${nome} criado. Escolha ele no usuário, na lista de baixo.`
          : `Acesso do cargo ${nome} salvo para ${plural(contas, "conta", "contas")}.`);
        carregarCargos();
        load();
      });
      if ($("cgApagar")) $("cgApagar").addEventListener("click", async () => {
        if (contas) return erro(`Não dá para apagar: ${plural(contas, "conta usa", "contas usam")} este cargo. Troque o cargo delas antes.`);
        const btn = $("cgApagar");
        btn.disabled = true;
        try {
          await MC.call("cargos:delete", { id: c.id });
        } catch (err) {
          btn.disabled = false;
          return erro(err.message);
        }
        fechar();
        MC.toast(`Cargo ${c.nome} apagado.`);
        carregarCargos();
      });
    }
    $("cgCancelar").addEventListener("click", fechar);
    overlay.addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });
    previa();
    ($("cgNome") || $("cgCancelar")).focus({ preventScroll: true }); // a janela abre no começo, mesmo com o foco no botão de baixo
  }

  /* ---------- Novo usuário ---------- */
  function montarFormulario() {
    if (!edita) return;
    const atual = Number(cargo.value) || (cargos.find((c) => c.base === "operador") || {}).id;
    cargo.innerHTML = cargosParaEscolher().map((c) => `<option value="${c.id}"${c.id === atual ? " selected" : ""}>${esc(c.nome)}</option>`).join("");
    syncCargo();
  }
  function syncCargo() {
    const c = cargoPorId(cargo.value);
    unitsBox.classList.toggle("d-none", !!(c && c.admin));
    cargoInfo.textContent = c ? `${c.admin ? "Todas as unidades. " : ""}${c.resumo}${c.quiosque ? " Conta do quiosque: pergunta quem está fazendo e fica 12 horas sem pedir senha." : ""}` : "";
  }
  if (edita) {
    unidades.innerHTML = units
      .map((u) => `<label class="check-item"><input type="checkbox" value="${u.id}"><span>${esc(u.nome_curto)}</span></label>`)
      .join("") || `<span class="t-muted">Cadastre uma unidade primeiro (aba Unidades).</span>`;
    cargo.addEventListener("change", syncCargo);
    document.getElementById("formUser").addEventListener("submit", async (e) => {
      e.preventDefault();
      const c = cargoPorId(cargo.value);
      const unidadeIds = c && c.admin ? [] : [...unidades.querySelectorAll("input:checked")].map((i) => Number(i.value));
      const f = { nome: document.getElementById("nome").value, email: document.getElementById("email").value, cargoId: Number(cargo.value), unidadeIds };
      const r = await MC.run(() => MC.call("users:create", f));
      if (!r) return;
      e.target.reset();
      montarFormulario();
      load();
      carregarCargos();
      MC.showSecret({ title: "Usuário criado", intro: `Senha temporária para ${r.email}:`, secret: r.senha });
    });
  } else {
    document.getElementById("painelNovo").remove();
  }

  /* ---------- Lista de usuários ---------- */
  function situacao(u) {
    if (!u.ativo) return ["inativo", "Inativo"];
    if (u.bloqueado) return ["bloqueado", "Bloqueado"];
    if (u.trocar_senha || !u.email) return ["primeiro", "Aguardando 1º acesso"];
    return ["disponivel", "Ativo"];
  }
  // Conta de outro Administrador: só o Administrador mexe
  const mexe = (u) => edita && (souAdmin || !u.admin);

  let users = [];
  const sorter = MC.sortable(document.querySelector(".table-card table"), {
    0: (u) => u.nome, 1: (u) => u.email || u.usuario, 2: (u) => u.cargoNome,
    3: (u) => (u.admin ? "Todas" : u.unidades.join(", ")), 4: (u) => situacao(u)[1],
  }, { key: "usuarios", onChange: () => render() });

  function celulaCargo(u) {
    const eu = u.id === ctx.user.id;
    if (!edita || (!eu && !mexe(u))) return esc(u.cargoNome);
    const opcoes = (eu ? cargos : cargosParaEscolher())
      .map((c) => `<option value="${c.id}"${c.id === u.cargo_id ? " selected" : ""}>${esc(c.nome)}</option>`).join("");
    return `<select class="form-select cargo-sel" data-sel="${u.id}" aria-label="Cargo de ${esc(u.nome)}"${eu ? " disabled" : ""}>${opcoes}</select>`
      + (eu ? '<span class="cargo-trava">Você não troca o seu próprio cargo.</span>' : "");
  }

  function render() {
    tbody.innerHTML = sorter.apply(users).map((u) => {
      const [cls, label] = situacao(u);
      const eu = u.id === ctx.user.id;
      const quiosques = u.admin ? "Todas" : u.unidades.length ? esc(u.unidades.join(", ")) : '<span class="t-muted">Nenhuma</span>';
      const acoes = !mexe(u) ? "" : `
          ${!u.admin && !eu ? `<button class="btn-ghost" data-act="units" data-id="${u.id}">Unidades</button>` : ""}
          ${u.bloqueado ? `<button class="btn-ghost" data-act="unlock" data-id="${u.id}">Desbloquear</button>` : ""}
          <button class="btn-ghost" data-act="reset" data-id="${u.id}">Gerar senha temporária</button>
          ${eu ? "" : `<button class="btn-ghost ${u.ativo ? "btn-ghost--danger" : ""}" data-act="toggle" data-id="${u.id}">${u.ativo ? "Desativar" : "Reativar"}</button>`}
          ${eu ? "" : `<button class="btn-ghost btn-ghost--apagar" data-act="delete" data-id="${u.id}">Apagar</button>`}`;
      return `<tr>
        <td class="t-strong">${esc(u.nome)}${eu ? ' <span class="t-muted">(você)</span>' : ""}</td><td>${esc(u.email || u.usuario)}</td>
        <td class="td-cargo">${celulaCargo(u)}</td><td>${quiosques}</td>
        <td><span class="op-badge op-badge--${cls}">${label}</span></td>
        <td><div class="row-actions">${acoes}</div></td></tr>`;
    }).join("");
  }

  async function load() {
    const list = await MC.run(() => MC.call("users:list"));
    if (!list) return;
    users = list;
    render();
  }

  /* Trocar o cargo pela lista. Para Administrador, confirma antes. Saindo de Administrador (ou sem unidade nenhuma),
     pergunta as unidades: os outros cargos só veem as unidades marcadas. */
  tbody.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-sel]");
    if (!sel) return;
    const user = users.find((u) => u.id === Number(sel.dataset.sel));
    const novo = cargoPorId(sel.value);
    const voltar = () => { sel.value = String(user.cargo_id); };
    if (!user || !novo) return voltar();
    let feito;
    if (novo.admin) {
      if (!await MC.confirm({
        title: "Passar para Administrador",
        text: `${user.nome} vai ter acesso a tudo, em todas as unidades, inclusive usuários e cargos. Deseja continuar?`,
        confirmLabel: "Passar para Administrador",
        type: "err",
      })) return voltar();
      feito = await MC.run(() => MC.call("users:setRole", { id: user.id, cargoId: novo.id, unidadeIds: [] }));
    } else if (user.admin || !user.unidadeIds.length) {
      const marcar = (id) => user.unidadeIds.includes(id) || (units.length === 1 && !user.unidadeIds.length);
      feito = await MC.dialog({
        title: `${user.nome} como ${novo.nome}`,
        intro: `Marque as unidades que ${user.nome} pode acessar como ${novo.nome}. A pessoa só vê e altera o que for marcado.`,
        fields: [{ id: "ids", label: "Unidades", type: "checks", options: units.map((u) => ({ value: u.id, label: u.nome_curto, checked: marcar(u.id) })) }],
        submitLabel: "Salvar cargo",
        onSubmit: (v) => MC.call("users:setRole", { id: user.id, cargoId: novo.id, unidadeIds: v.ids.map(Number) }),
      });
    } else {
      feito = await MC.run(() => MC.call("users:setRole", { id: user.id, cargoId: novo.id, unidadeIds: user.unidadeIds }));
    }
    if (!feito) return voltar();
    MC.toast(`${user.nome} agora é ${novo.nome}.`);
    load();
    carregarCargos();
  });

  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const user = users.find((u) => u.id === id);
    if (btn.dataset.act === "toggle") {
      if (user.ativo && !await MC.confirm({
        title: "Desativar usuário",
        text: `Desativar ${user.nome}? A pessoa perderá acesso ao BarrilFácil.`,
        confirmLabel: "Desativar usuário",
        type: "err",
      })) return;
      if (await MC.run(() => MC.call("users:toggle", { id }), "Situação do usuário atualizada.")) load();
    } else if (btn.dataset.act === "unlock") {
      if (await MC.run(() => MC.call("users:unlock", { id }), "Usuário desbloqueado.")) load();
    } else if (btn.dataset.act === "units") {
      const saved = await MC.dialog({
        title: `Unidades de ${user.nome}`,
        intro: "Marque as unidades que esta pessoa pode acessar. Ela só vê e altera o que for marcado.",
        fields: [{ id: "ids", label: "Unidades", type: "checks", options: units.map((u) => ({ value: u.id, label: u.nome_curto, checked: user.unidadeIds.includes(u.id) })) }],
        submitLabel: "Salvar acesso",
        onSubmit: (v) => MC.call("users:setUnits", { id, unidadeIds: v.ids.map(Number) }),
      });
      if (saved) { MC.toast("Acesso atualizado."); load(); }
    } else if (btn.dataset.act === "delete") {
      apagar(user);
    } else if (btn.dataset.act === "reset") {
      if (!await MC.confirm({
        title: "Gerar senha temporária",
        text: `A senha atual de ${user.nome} deixará de funcionar. Deseja continuar?`,
        confirmLabel: "Gerar nova senha",
        type: "err",
      })) return;
      const r = await MC.run(() => MC.call("users:resetPassword", { id }));
      if (r) { load(); MC.showSecret({ title: "Senha temporária gerada", intro: `Nova senha para ${r.email}:`, secret: r.senha }); }
    }
  });

  /* Apagar de vez. Sem histórico: só confirma. Com histórico: só passando o histórico para a outra conta da pessoa. */
  async function apagar(user) {
    const prev = await MC.run(() => MC.call("users:deletePreview", { id: user.id }));
    if (!prev) return;
    const quem = `${prev.usuario.nome} (${prev.usuario.email})`;

    if (!prev.total) {
      if (!await MC.confirm({
        title: "Apagar usuário",
        text: `Apagar ${quem}? Isso não pode ser desfeito.`,
        confirmLabel: "Apagar usuário",
        type: "err",
      })) return;
      if (await MC.run(() => MC.call("users:delete", { id: user.id }))) {
        MC.toast(`${prev.usuario.nome} foi apagado.`);
        load();
        carregarCargos();
      }
      return;
    }

    const contagens = [
      ["Engates", plural(prev.engates, "engate", "engates")],
      ["Movimentações", plural(prev.movimentacoes, "movimentação", "movimentações")],
      ["Transferências", plural(prev.transferencias, "transferência", "transferências")],
      ...(prev.pesagens ? [["Pesagens", plural(prev.pesagens, "pesagem", "pesagens")]] : []),
      ...(prev.inventarios ? [["Inventários", plural(prev.inventarios, "inventário", "inventários")]] : []),
    ];
    const r = await MC.dialog({
      title: "Apagar usuário com histórico",
      type: "err",
      intro: `${quem} tem histórico no sistema:`,
      html: `<dl class="notice-lines mb-3">${contagens.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
        <p class="apagar-aviso">Use só quando for a mesma pessoa com outra conta (por exemplo, cadastro com e-mail errado). Se a pessoa saiu da empresa, desative em vez de apagar.</p>`,
      fields: [{
        id: "destino", label: "Passar o histórico para", type: "select", value: "",
        options: [{ value: "", label: "Escolha a outra conta da pessoa" }]
          .concat(prev.outros.map((o) => ({ value: o.id, label: `${o.nome} (${o.email})${o.ativo ? "" : " · inativo"}` }))),
      }],
      submitLabel: "Passar histórico e apagar",
      onOpen: (overlay) => {
        const sel = overlay.querySelector("#mcf_destino");
        const ok = overlay.querySelector('[type="submit"]');
        const sync = () => { ok.disabled = !sel.value; };
        sel.addEventListener("change", sync);
        sync();
      },
      onSubmit: async (v) => {
        if (!v.destino) throw new Error("Escolha para quem passar o histórico.");
        const res = await MC.call("users:delete", { id: user.id, destinoId: Number(v.destino) });
        return { res, destino: prev.outros.find((o) => o.id === Number(v.destino)) };
      },
    });
    if (!r) return;
    MC.toast(`${prev.usuario.nome} foi apagado. O histórico (${plural(r.res.total, "registro", "registros")}) passou para ${r.destino ? r.destino.nome : "a outra conta"}.`);
    load();
    carregarCargos();
  }

  renderCargos();
  montarFormulario();
  load();
})();
