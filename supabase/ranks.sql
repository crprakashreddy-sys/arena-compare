-- zingd: ranks, all-time and city leaderboards, charger mayors, and points for status updates.
-- Run after zing_places.sql. Safe to re-run.

-- All-time leaderboard (lifetime Zing Score from zings).
create or replace view public.rank_leaderboard as
  select p.id as user_id, p.display_name, p.car_model, p.city, coalesce(p.vehicle_verified, false) as vehicle_verified,
         coalesce(sum(c.zap_score), 0)::int as points, count(c.id)::int as zings
    from public.profiles p
    join public.checkins c on c.user_id = p.id and not c.hidden
   group by p.id
  having coalesce(sum(c.zap_score), 0) > 0;
grant select on public.rank_leaderboard to anon, authenticated;

-- Charger "mayor": most zings at this charger in the last 30 days (ties go to whoever got there first).
create or replace function public.charger_mayor(cid text)
returns table (user_id uuid, display_name text, zings int)
language sql stable security definer set search_path = public as $$
  select c.user_id, p.display_name, count(*)::int
    from checkins c join profiles p on p.id = c.user_id
   where c.charger_id = cid and not c.hidden and c.zap_score > 0
     and c.created_at > now() - interval '30 days'
   group by c.user_id, p.display_name
   order by count(*) desc, min(c.created_at)
   limit 1
$$;
grant execute on function public.charger_mayor(text) to anon, authenticated;

-- Points for keeping the map honest: +15 when you're on site and report that a charger's
-- status changed (it went down, or it's working again) since the last zing there.
create or replace function public.status_update_bonus() returns trigger
language plpgsql security definer set search_path = public as $$
declare prev text;
begin
  if new.charger_id is null or coalesce(new.zap_score, 0) <= 0 or coalesce(new.distance_m, 99999) > 200 then
    return new;
  end if;
  select status into prev from checkins
   where charger_id = new.charger_id and not hidden and created_at > now() - interval '24 hours'
   order by created_at desc limit 1;
  if prev is not null and prev <> new.status then
    new.zap_score := new.zap_score + 15;
    new.score_breakdown := coalesce(new.score_breakdown, '[]'::jsonb)
      || jsonb_build_object('label', case when new.status = 'broken' then 'Reported it down' when prev = 'broken' then 'Reported it working again' else 'Status update' end, 'points', 15);
  end if;
  return new;
end $$;
-- Runs after score_zap (triggers fire in name order: "checkins_score" < "checkins_status_bonus").
drop trigger if exists checkins_status_bonus on public.checkins;
create trigger checkins_status_bonus before insert on public.checkins
  for each row execute function public.status_update_bonus();
