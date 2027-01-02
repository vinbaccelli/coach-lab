-- Data safety (docs/KNOWN_ISSUES.md 167-169). Safe to run more than once.
-- RUN THIS ONLY AFTER the app version that belongs to it is live: the older version reads every column of the Academy
-- forum, the e-mail addresses too, and its forum page would show an error.
--
-- Before running, look for rows that already break rule 1 (each line should give 0):
--   select count(*) from public.player_entries  e join public.players p on p.id = e.player_id where p.coach_id <> e.coach_id;
--   select count(*) from public.player_sessions s join public.players p on p.id = s.player_id where p.coach_id <> s.coach_id;
--   select count(*) from public.player_metrics  m join public.players p on p.id = m.player_id where p.coach_id <> m.coach_id;
--   select count(*) from public.player_shares   s join public.players p on p.id = s.player_id where p.coach_id <> s.coach_id;

-- 1. A row about a player may only be written by the coach who has that player, when it is made and when it is changed.
--    The newer tables (trackers, nutrition, meals) already have this rule.
drop policy if exists "entries_insert_own" on public.player_entries;
create policy "entries_insert_own" on public.player_entries for insert with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_entries.player_id and p.coach_id = auth.uid()));
drop policy if exists "entries_update_own" on public.player_entries;
create policy "entries_update_own" on public.player_entries for update using (auth.uid() = coach_id) with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_entries.player_id and p.coach_id = auth.uid()));

drop policy if exists "player_sessions_insert_own" on public.player_sessions;
create policy "player_sessions_insert_own" on public.player_sessions for insert with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_sessions.player_id and p.coach_id = auth.uid()));
drop policy if exists "player_sessions_update_own" on public.player_sessions;
create policy "player_sessions_update_own" on public.player_sessions for update using (auth.uid() = coach_id) with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_sessions.player_id and p.coach_id = auth.uid()));

drop policy if exists "player_metrics_update_own" on public.player_metrics;
create policy "player_metrics_update_own" on public.player_metrics for update using (auth.uid() = coach_id) with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_metrics.player_id and p.coach_id = auth.uid()));

drop policy if exists "player_shares_update_own" on public.player_shares;
create policy "player_shares_update_own" on public.player_shares for update using (auth.uid() = coach_id) with check (
  auth.uid() = coach_id and exists (select 1 from public.players p where p.id = player_shares.player_id and p.coach_id = auth.uid()));

-- 2. The Academy forum: for signed-in members only, and nobody can read another member's e-mail address.
do $$
begin
  if to_regclass('public.academy_questions') is null or to_regclass('public.academy_replies') is null or to_regclass('public.academy_votes') is null then
    raise notice 'Academy forum tables are not there: skipped';
    return;
  end if;

  drop policy if exists "Anyone can read questions" on public.academy_questions;
  drop policy if exists "Members read questions" on public.academy_questions;
  create policy "Members read questions" on public.academy_questions for select to authenticated using (true);
  drop policy if exists "Anyone can read replies" on public.academy_replies;
  drop policy if exists "Members read replies" on public.academy_replies;
  create policy "Members read replies" on public.academy_replies for select to authenticated using (true);
  drop policy if exists "Anyone can read votes" on public.academy_votes;
  drop policy if exists "Users read own votes" on public.academy_votes;
  create policy "Users read own votes" on public.academy_votes for select to authenticated using (auth.uid() = user_id);

  revoke select on public.academy_questions, public.academy_replies, public.academy_votes from anon, authenticated;
  grant select (id, user_id, user_name, title, body, category, upvotes, created_at) on public.academy_questions to authenticated;
  grant select (id, question_id, user_id, user_name, body, is_coach_answer, upvotes, created_at) on public.academy_replies to authenticated;
  grant select on public.academy_votes to authenticated;

  -- The page used to show the part before the @ of the address when a post had no name: keep it as the name.
  update public.academy_questions set user_name = split_part(user_email, '@', 1) where user_name = '';
  update public.academy_replies set user_name = split_part(user_email, '@', 1) where user_name = '';

  -- A new post starts with no votes and is not marked as the coach's answer by its own author.
  drop policy if exists "Auth users can insert questions" on public.academy_questions;
  create policy "Auth users can insert questions" on public.academy_questions for insert with check (auth.uid() = user_id and upvotes = 0);
  drop policy if exists "Auth users can insert replies" on public.academy_replies;
  create policy "Auth users can insert replies" on public.academy_replies for insert with check (auth.uid() = user_id and upvotes = 0 and not is_coach_answer);

  -- The number of votes is kept by the database: a member may not change somebody else's post, so the app never could.
  create or replace function public.academy_count_votes() returns trigger language plpgsql security definer set search_path = '' as $f$
  declare v record;
  begin
    if tg_op = 'DELETE' then v := old; else v := new; end if;
    if v.question_id is not null then
      update public.academy_questions q set upvotes = (select count(*) from public.academy_votes a where a.question_id = q.id) where q.id = v.question_id;
    end if;
    if v.reply_id is not null then
      update public.academy_replies r set upvotes = (select count(*) from public.academy_votes a where a.reply_id = r.id) where r.id = v.reply_id;
    end if;
    return null;
  end $f$;
  revoke all on function public.academy_count_votes() from public, anon, authenticated;
  drop trigger if exists academy_votes_count on public.academy_votes;
  create trigger academy_votes_count after insert or delete on public.academy_votes for each row execute function public.academy_count_votes();
  update public.academy_questions q set upvotes = (select count(*) from public.academy_votes a where a.question_id = q.id);
  update public.academy_replies r set upvotes = (select count(*) from public.academy_votes a where a.reply_id = r.id);

  create index if not exists academy_questions_user_idx on public.academy_questions (user_id);
  create index if not exists academy_replies_user_idx on public.academy_replies (user_id);
end $$;

-- 3. A review on a coach page waits for the coach: nobody can publish one by sending "approved" along.
do $$
begin
  if to_regclass('public.coach_reviews') is not null then
    drop policy if exists "Anyone can submit a review" on public.coach_reviews;
    create policy "Anyone can submit a review" on public.coach_reviews for insert with check (approved = false);
    create index if not exists coach_reviews_profile_idx on public.coach_reviews (profile_id);
  end if;
end $$;

-- 4. Reads by these columns walked through the whole table.
create index if not exists coach_profiles_user_idx on public.coach_profiles (user_id);
