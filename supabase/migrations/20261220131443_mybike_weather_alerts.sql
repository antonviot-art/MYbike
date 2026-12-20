create table public.mybike_weather_alerts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  last_sent_on date,
  unique (user_id, endpoint)
);
alter table public.mybike_weather_alerts enable row level security;
revoke all on public.mybike_weather_alerts from public, anon, authenticated;
grant select, insert, update, delete on public.mybike_weather_alerts to service_role;
grant usage on sequence public.mybike_weather_alerts_id_seq to service_role;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'mybike_weather_job') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'mybike_weather_job');
  end if;
end $$;

create function public.mybike_verify_weather_job(candidate text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'mybike_weather_job' and decrypted_secret = candidate
  );
$$;
revoke all on function public.mybike_verify_weather_job(text) from public, anon, authenticated;
grant execute on function public.mybike_verify_weather_job(text) to service_role;

select cron.schedule('mybike-weather-reminders', '5 6,7 * * *', $job$
  select net.http_post(
    url := 'https://ihdsmzbdrdchrudquhzm.supabase.co/functions/v1/mybike-discussion-push',
    headers := jsonb_build_object('x-mybike-weather-job', decrypted_secret),
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets
  where name = 'mybike_weather_job'
    and extract(hour from now() at time zone 'Europe/Paris') = 8;
$job$);