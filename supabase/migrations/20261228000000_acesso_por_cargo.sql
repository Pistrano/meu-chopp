-- ==========================================================
-- BarrilFacil — acesso de cada cargo (abas e ações escolhidas pelo administrador) e "Quem fez" certo no Histórico
-- Rodar à mão no SQL Editor do Supabase ANTES do deploy: primeiro no BarrilFacil-Beta, depois no BarrilFacil-Lojas.
-- Roda depois do SQL do relatório de perdas (20261127000000_relatorio_perdas.sql).
-- Pode rodar mais de uma vez.
--
-- O que faz:
--   - cargos: tabela nova (nome, base, acesso, quiosque). Sementes Administrador (base admin), Gerente (base gerente) e
--     Operador (base operador, conta do quiosque), com o acesso de hoje;
--   - usuarios.cargo_id: o cargo de cada pessoa, preenchido pelo cargo de hoje. usuarios.cargo continua (o servidor
--     antigo lê essa coluna): um gatilho deixa as duas sempre combinando. Cargo novo grava "operador" em
--     usuarios.cargo, o cargo de fábrica que não dá mais poder;
--   - fn_usuario_apagar: o "último administrador ativo" passa a olhar o cargo Administrador (base admin);
--   - fn_relatorio_barris_detalhe: devolve também o funcionário, a conta e se a conta é de quiosque (o servidor novo
--     mostra "Não informado, pela conta X"). engatado_por e retirado_por continuam iguais para o servidor antigo.
--
-- Não apaga nem muda nenhum dado que já existe. O servidor antigo continua funcionando depois deste SQL.
-- ==========================================================
begin;

-- Segurança: se existir uma tabela public.cargos diferente da esperada, para aqui.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'cargos')
     and not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'cargos' and column_name = 'acesso') then
    raise exception 'Já existe uma tabela public.cargos diferente da esperada. Nada foi alterado.';
  end if;
end $$;

-- 1) Cargos ------------------------------------------------------------------------------------
-- base: os três de fábrica ('admin', 'gerente', 'operador'); nulo nos cargos criados na tela Usuários.
-- acesso: as chaves marcadas (abas "aba:..." e ações). O Administrador tem tudo pelo código, não pelo que está aqui.
-- quiosque: conta compartilhada do celular da loja (pergunta "Quem está fazendo?" e fica 12 h logada).
create table if not exists public.cargos (
  id             bigint generated always as identity primary key,
  nome           text not null,
  base           text check (base in ('admin', 'gerente', 'operador')),
  acesso         text[] not null default '{}',
  quiosque       boolean not null default false,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  atualizado_por bigint references public.usuarios (id) on delete set null
);
create unique index if not exists cargos_nome_lower_uq on public.cargos (lower(nome));
create unique index if not exists cargos_base_uq on public.cargos (base) where base is not null;

-- RLS ligado e sem policies, como as outras tabelas (só o servidor acessa)
alter table public.cargos enable row level security;

-- Sementes: o acesso de hoje de cada cargo (só se ainda não existirem)
insert into public.cargos (nome, base, acesso, quiosque)
select 'Administrador', 'admin', array[
  'aba:dashboard', 'aba:barris', 'barris:cadastrar', 'barris:recolher', 'aba:torneiras', 'torneiras:engatar',
  'torneiras:horario', 'aba:historico', 'auditoria', 'aba:catalogo', 'catalogo:editar', 'aba:relatorio', 'aba:perdas',
  'aba:transferencias', 'transferencias:enviar', 'aba:pesagem', 'pesagem:pesar', 'pesagem:taras', 'aba:vendas', 'vendas',
  'aba:funcionarios', 'funcionarios', 'aba:quiosques', 'unidades', 'aba:usuarios', 'usuarios', 'dinheiro', 'exportar'], false
where not exists (select 1 from public.cargos where base = 'admin');

insert into public.cargos (nome, base, acesso, quiosque)
select 'Gerente', 'gerente', array[
  'aba:dashboard', 'aba:barris', 'barris:cadastrar', 'barris:recolher', 'aba:torneiras', 'torneiras:engatar',
  'torneiras:horario', 'aba:historico', 'aba:catalogo', 'catalogo:editar', 'aba:relatorio', 'aba:perdas',
  'aba:transferencias', 'transferencias:enviar', 'aba:pesagem', 'pesagem:pesar', 'pesagem:taras', 'aba:vendas', 'vendas',
  'aba:funcionarios', 'funcionarios', 'dinheiro'], false
where not exists (select 1 from public.cargos where base = 'gerente');

insert into public.cargos (nome, base, acesso, quiosque)
select 'Operador', 'operador', array[
  'aba:dashboard', 'aba:barris', 'barris:cadastrar', 'barris:recolher', 'aba:torneiras', 'torneiras:engatar',
  'aba:historico', 'aba:catalogo', 'aba:relatorio', 'aba:perdas', 'aba:transferencias', 'transferencias:enviar',
  'aba:pesagem', 'pesagem:pesar'], true
where not exists (select 1 from public.cargos where base = 'operador');

-- 2) O cargo de cada usuário ---------------------------------------------------------------------
-- Cargo com usuários não é apagado (on delete restrict).
alter table public.usuarios add column if not exists cargo_id bigint references public.cargos (id) on delete restrict;
update public.usuarios u set cargo_id = c.id from public.cargos c where c.base = u.cargo and u.cargo_id is null;
alter table public.usuarios alter column cargo_id set not null;
create index if not exists usuarios_cargo_id_idx on public.usuarios (cargo_id);

-- usuarios.cargo e usuarios.cargo_id sempre combinando:
--   - o servidor antigo cria usuário e troca cargo só por usuarios.cargo: o gatilho acha o cargo de fábrica;
--   - o servidor novo grava cargo_id: o gatilho põe em usuarios.cargo a base do cargo (cargo novo = 'operador').
create or replace function public.fn_usuarios_cargo_combinar()
returns trigger language plpgsql set search_path = public as $$
declare v_id bigint;
begin
  if new.cargo_id is null then
    -- insert do servidor antigo (só usuarios.cargo): o cargo de fábrica com esse nome. Valor inválido fica no Operador
    -- e o check de usuarios.cargo recusa.
    select id into new.cargo_id from cargos where base = coalesce(new.cargo, 'operador');
    if new.cargo_id is null then select id into new.cargo_id from cargos where base = 'operador'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.cargo_id is not distinct from old.cargo_id then
    -- troca de cargo pelo servidor antigo (só usuarios.cargo): o cargo de fábrica com esse nome. Valor inválido: o
    -- cargo_id não muda e o check de usuarios.cargo recusa.
    if new.cargo is distinct from old.cargo then
      select id into v_id from cargos where base = new.cargo;
      if v_id is not null then new.cargo_id := v_id; end if;
    end if;
    return new;
  end if;
  -- cargo_id gravado (servidor novo): usuarios.cargo segue a base do cargo (cargo novo = 'operador')
  select coalesce(base, 'operador') into new.cargo from cargos where id = new.cargo_id;
  return new;
end $$;

drop trigger if exists usuarios_cargo_combinar on public.usuarios;
create trigger usuarios_cargo_combinar before insert or update of cargo, cargo_id on public.usuarios
  for each row execute function public.fn_usuarios_cargo_combinar();

-- 3) Apagar usuário: o "último administrador ativo" é pelo cargo Administrador ----------------------
create or replace function public.fn_usuario_apagar(p_usuario bigint, p_destino bigint, p_admin bigint)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_user usuarios%rowtype;
  v_admin boolean;
  v_engates int;
  v_movs int;
  v_transf int;
  v_pesagens int;
  v_invent int;
  v_audit int;
  v_total int;
begin
  if p_usuario = p_admin then
    raise exception 'Você não pode apagar o seu próprio usuário.';
  end if;

  select * into v_user from usuarios where id = p_usuario for update;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
  v_admin := coalesce((select c.base = 'admin' from cargos c where c.id = v_user.cargo_id), v_user.cargo = 'admin');

  -- Trava os administradores ativos: dois apagamentos ao mesmo tempo não deixam o sistema sem nenhum
  if v_admin and v_user.ativo then
    perform 1 from usuarios x join cargos c on c.id = x.cargo_id where c.base = 'admin' and x.ativo order by x.id for update of x;
    if not exists (select 1 from usuarios x join cargos c on c.id = x.cargo_id
                    where c.base = 'admin' and x.ativo and x.id <> p_usuario) then
      raise exception 'Não é possível apagar o último administrador ativo.';
    end if;
  end if;

  select count(*) into v_engates from engates
   where engatado_por = p_usuario or retirado_por = p_usuario or engate_lancado_por = p_usuario or retirada_lancada_por = p_usuario;
  select count(*) into v_movs from movimentacoes where usuario_id = p_usuario;
  select count(*) into v_transf from transferencias where solicitante_id = p_usuario or recebedor_id = p_usuario;
  select count(*) into v_pesagens from pesagens where usuario_id = p_usuario;
  select count(*) into v_invent from inventarios where usuario_id = p_usuario;
  select count(*) into v_audit from auditoria where usuario_id = p_usuario;
  v_total := v_engates + v_movs + v_transf + v_pesagens + v_invent;

  if v_total > 0 and p_destino is null then
    raise exception 'Este usuário tem histórico (% engate(s), % movimentação(ões), % transferência(s)%). Escolha para quem passar o histórico antes de apagar.',
      v_engates, v_movs, v_transf,
      case when v_pesagens + v_invent > 0 then format(', %s pesagem(ns), %s inventário(s)', v_pesagens, v_invent) else '' end;
  end if;

  if p_destino is not null then
    if p_destino = p_usuario then
      raise exception 'Escolha outro usuário para receber o histórico.';
    end if;
    perform 1 from usuarios where id = p_destino for share;
    if not found then
      raise exception 'O usuário escolhido para receber o histórico não existe mais.';
    end if;
    update engates set engatado_por = p_destino where engatado_por = p_usuario;
    update engates set retirado_por = p_destino where retirado_por = p_usuario;
    update engates set engate_lancado_por = p_destino where engate_lancado_por = p_usuario;
    update engates set retirada_lancada_por = p_destino where retirada_lancada_por = p_usuario;
    update movimentacoes set usuario_id = p_destino where usuario_id = p_usuario;
    update transferencias set solicitante_id = p_destino where solicitante_id = p_usuario;
    update transferencias set recebedor_id = p_destino where recebedor_id = p_usuario;
    update pesagens set usuario_id = p_destino where usuario_id = p_usuario;
    update inventarios set usuario_id = p_destino where usuario_id = p_usuario;
    update taras set criado_por = p_destino where criado_por = p_usuario;
    update tamanhos_barril set criado_por = p_destino where criado_por = p_usuario;
    update custos_chope set criado_por = p_destino where criado_por = p_usuario;
    update importacoes_vendas set usuario_id = p_destino where usuario_id = p_usuario;
    update importacoes_vendas set cancelada_por = p_destino where cancelada_por = p_usuario;
    update cargos set atualizado_por = p_destino where atualizado_por = p_usuario;
    update auditoria set usuario_id = p_destino where usuario_id = p_usuario;
  else
    update engates set engate_lancado_por = null where engate_lancado_por = p_usuario;
    update engates set retirada_lancada_por = null where retirada_lancada_por = p_usuario;
    update taras set criado_por = null where criado_por = p_usuario;
    update tamanhos_barril set criado_por = null where criado_por = p_usuario;
    update custos_chope set criado_por = null where criado_por = p_usuario;
    update importacoes_vendas set usuario_id = null where usuario_id = p_usuario;
    update importacoes_vendas set cancelada_por = null where cancelada_por = p_usuario;
    update cargos set atualizado_por = null where atualizado_por = p_usuario;
    update auditoria
       set usuario_id = null,
           detalhe = ltrim(coalesce(detalhe, '') || ' [usuário apagado: ' || coalesce(v_user.email, v_user.usuario) || ']')
     where usuario_id = p_usuario;
  end if;

  delete from usuarios where id = p_usuario;

  return jsonb_build_object(
    'engates', v_engates, 'movimentacoes', v_movs, 'transferencias', v_transf,
    'pesagens', v_pesagens, 'inventarios', v_invent,
    'auditoria', v_audit, 'total', v_total);
end $$;

-- 4) Detalhe do relatório de barris: quem engatou e quem retirou, separados ------------------------
-- engatado_por e retirado_por continuam como eram (o servidor antigo usa). Novos: o funcionário, a conta e se a conta
-- é de um cargo de quiosque, para o servidor novo mostrar "Não informado, pela conta X".
create or replace function public.fn_relatorio_barris_detalhe(p_unidades bigint[], p_de timestamptz, p_ate timestamptz,
                                                              p_chope text)
returns json language sql stable set search_path = public as $$
  with primeiro as (
    select distinct on (e.barril_id) e.barril_id, e.unidade_id, e.engatado_em, e.retirado_em, e.torneira_numero,
           e.engatado_por, e.engatado_func_id, e.retirado_por, e.retirado_func_id
      from engates e
     where e.unidade_id = any(p_unidades)
       and e.barril_id in (select n.barril_id from engates n
                            where n.unidade_id = any(p_unidades) and n.engatado_em >= p_de and n.engatado_em < p_ate)
     order by e.barril_id, e.engatado_em, e.id
  )
  select coalesce(json_agg(json_build_object(
           'id', b.id, 'codigo', b.codigo, 'tamanho_l', b.tamanho_l, 'validade', b.validade,
           'engatado_em', p.engatado_em, 'retirado_em', p.retirado_em, 'torneira', p.torneira_numero,
           'unidade', u.nome_curto,
           'engatado_por', coalesce(fe.nome, ue.nome),
           'retirado_por', case when p.retirado_em is not null then coalesce(fr.nome, ur.nome) end,
           'engatado_func', fe.nome, 'engatado_conta', ue.nome, 'engatado_conta_quiosque', coalesce(ce.quiosque, false),
           'retirado_func', case when p.retirado_em is not null then fr.nome end,
           'retirado_conta', case when p.retirado_em is not null then ur.nome end,
           'retirado_conta_quiosque', coalesce(cr.quiosque, false))
         order by p.engatado_em, b.codigo), '[]'::json)
    from primeiro p
    join barris b on b.id = p.barril_id
    left join chopes c on c.id = b.chope_id
    left join unidades u on u.id = p.unidade_id
    left join funcionarios fe on fe.id = p.engatado_func_id
    left join usuarios ue on ue.id = p.engatado_por
    left join cargos ce on ce.id = ue.cargo_id
    left join funcionarios fr on fr.id = p.retirado_func_id
    left join usuarios ur on ur.id = p.retirado_por
    left join cargos cr on cr.id = ur.cargo_id
   where p.engatado_em >= p_de and p.engatado_em < p_ate
     and lower(coalesce(c.nome, nullif(btrim(b.chope_nome), ''), nullif(btrim(b.estilo), ''), 'Sem nome'))
         = lower(btrim(p_chope))
$$;

-- Permissões: as funções só podem ser executadas pelo servidor (service_role)
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('fn_usuarios_cargo_combinar', 'fn_usuario_apagar', 'fn_relatorio_barris_detalhe') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;

-- Faz a API do Supabase enxergar a tabela, a coluna e as funções novas na hora
notify pgrst, 'reload schema';

-- Conferência (opcional):
--   select c.nome, c.base, c.quiosque, count(u.id) as usuarios
--     from cargos c left join usuarios u on u.cargo_id = c.id group by c.id order by c.id;
--   select count(*) as sem_cargo from usuarios where cargo_id is null;   -- tem de dar 0
