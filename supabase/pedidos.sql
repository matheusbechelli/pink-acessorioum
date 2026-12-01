-- Histórico de pedidos do painel. Rodar uma vez no SQL Editor do Supabase.
-- Tem nome de cliente: só o login que fechou o pedido consegue ler (o site público não vê nada).

create table if not exists public.pedidos (
  id        uuid primary key,
  user_id   uuid not null default auth.uid() references auth.users (id),
  criado_em timestamptz not null default now(),
  estado    text not null default 'fechado' check (estado in ('fechado', 'desfeito')),
  desfazer  uuid,            -- quem pediu para desfazer a baixa (evita devolver o estoque duas vezes)
  dados     jsonb not null   -- cliente, itens, totais e a mensagem enviada
);

create index if not exists pedidos_user_data_idx on public.pedidos (user_id, criado_em desc);

alter table public.pedidos enable row level security;
revoke all on public.pedidos from anon, authenticated;
grant select, insert, update on public.pedidos to authenticated;

drop policy if exists "pedidos_do_proprio_login" on public.pedidos;
create policy "pedidos_do_proprio_login" on public.pedidos for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

notify pgrst, 'reload schema';
