create table public.mybike_push_keys (
 id boolean primary key default true check (id),
 public_key text not null,
 private_key text not null
);
create table public.mybike_push_subscriptions (
 user_id uuid not null references auth.users(id) on delete cascade,
 room text not null check (length(room) <= 120),
 endpoint text not null check (length(endpoint) <= 2048),
 p256dh text not null,
 auth text not null,
 primary key (user_id, room, endpoint)
);
create index mybike_push_subscriptions_room_idx on public.mybike_push_subscriptions (room);
create table public.mybike_push_delivery (
 message_id uuid primary key references public.group_records(id) on delete cascade
);
alter table public.mybike_push_keys enable row level security;
alter table public.mybike_push_subscriptions enable row level security;
alter table public.mybike_push_delivery enable row level security;
revoke all on public.mybike_push_keys, public.mybike_push_subscriptions, public.mybike_push_delivery from public, anon, authenticated;
grant select,insert,update,delete on public.mybike_push_keys, public.mybike_push_subscriptions, public.mybike_push_delivery to service_role;