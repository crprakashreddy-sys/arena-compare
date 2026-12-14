-- zingd: AI trip planner daily limits (per person, India time). Safe to re-run.
create table if not exists public.trip_ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  kind text not null check (kind in ('plan', 'tweak', 'note')),
  n int not null default 0,
  primary key (user_id, day, kind)
);
alter table public.trip_ai_usage enable row level security; -- no policies: only the server writes here

-- Server only: count one use. Returns how many are left today, or -1 if the limit is reached.
create or replace function public.take_trip_ai(u uuid, k text) returns int
language plpgsql security definer set search_path = public as $$
declare cap int := case k when 'plan' then 5 when 'tweak' then 15 else 30 end;
        d date := (now() at time zone 'Asia/Kolkata')::date;
        used int;
begin
  insert into trip_ai_usage (user_id, day, kind, n) values (u, d, k, 1)
    on conflict (user_id, day, kind) do update set n = trip_ai_usage.n + 1 where trip_ai_usage.n < cap
    returning n into used;
  if used is null then return -1; end if;
  return cap - used;
end $$;
revoke all on function public.take_trip_ai(uuid, text) from public, anon, authenticated;

-- Server only: give a use back when the AI call failed.
create or replace function public.refund_trip_ai(u uuid, k text) returns void
language sql security definer set search_path = public as $$
  update trip_ai_usage set n = greatest(0, n - 1) where user_id = u and kind = k and day = (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.refund_trip_ai(uuid, text) from public, anon, authenticated;

-- For the app: AI trip plans I have left today.
create or replace function public.my_trip_ai_left() returns int
language sql security definer set search_path = public as $$
  select 5 - coalesce((select n from trip_ai_usage where user_id = auth.uid() and kind = 'plan' and day = (now() at time zone 'Asia/Kolkata')::date), 0);
$$;
grant execute on function public.my_trip_ai_left() to authenticated;
