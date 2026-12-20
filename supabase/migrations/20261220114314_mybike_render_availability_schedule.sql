create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule('mybike-render-availability', '*/10 * * * *', $job$
  select net.http_get(
    url := 'https://mybikee.onrender.com/mybike-startup.html',
    timeout_milliseconds := 20000
  )
  where (current_timestamp at time zone 'Europe/Paris')::time >= time '08:30'
    and (current_timestamp at time zone 'Europe/Paris')::time < time '19:00';
$job$);