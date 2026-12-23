-- SVENHL Fantasy points in whole numbers: every scoring value times 20, so no game is ever
-- worth a fraction of a point (a save was 0.05, a penalty minute -0.25).
--
-- The balance between stats doesn't change, and neither do prices: they come from how players'
-- points per game rank against each other (skaters) or where they fall between the lowest and
-- highest (goalies), and both stay the same when every value is scaled alike.
-- Points are worked out from the stats when they are read, so every team's points follow at once.

update public.scoring set points = case event
  when 'goal' then 40
  when 'assist' then 20
  when 'blocked_shot' then 4
  when 'penalty_minute' then -5
  when 'win' then 40
  when 'shutout' then 60
  when 'save' then 1
  else points * 20
end;

-- Saved standings, so they stay comparable with the points shown from now on
update public.rank_snapshots set points = points * 20;
