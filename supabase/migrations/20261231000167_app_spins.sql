-- Migration 167: 360° spins taken with our iPhone and Android apps (build 17; register section 121).
--
--   * A spin says how it was made: from a video, from photos, or (from now on) in our app, which takes its pictures by
--     itself as the seller walks once round what's listed. It's the same spin either way, with the same limits, rights and
--     rules (migrations 88, 136 and 144), and the dealer dashboard says which it was.
--   * Nothing else here changes: how far round someone is comes from their device's own motion sensors and stays on it, and
--     a spin that hasn't been sent yet is only on the device it was taken with.
--   * The background blur (migration 144) is drawn by our own servers now, not on the seller's device, so it works the same
--     from the website and both apps. The database never knew where it was drawn: spin_blur_save() is as it was.

alter table public.lot_spins drop constraint if exists lot_spins_source;
alter table public.lot_spins add constraint lot_spins_source check (source in ('video', 'photos', 'app'));

-- Saves a spin (migration 144's, with 'app').
create or replace function public.spin_save(p_lot bigint, p_key uuid, p_frames int, p_width int, p_height int, p_reverse boolean, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := spin_ready(p_lot); v_store bigint := (r->>'store')::bigint;
  old lot_spins%rowtype; v_lim jsonb := spin_limits();
begin
  if p_key is null then raise exception 'spin:the spin''s pictures didn''t come through, so try again'; end if;
  if p_frames is null or p_frames < (v_lim->>'min_frames')::int or p_frames > (v_lim->>'max_frames')::int then
    raise exception 'spin:a spin is % to % pictures', v_lim->>'min_frames', v_lim->>'max_frames';
  end if;
  if p_width is null or p_height is null or p_width < (v_lim->>'min_width')::int or p_width > (v_lim->>'max_width')::int
     or p_height < (v_lim->>'min_height')::int or p_height > (v_lim->>'max_height')::int then
    raise exception 'spin:the spin''s pictures are an odd size, so make it again';
  end if;
  if coalesce(p_source, '') not in ('video', 'photos', 'app') then raise exception 'spin:say whether the spin was made from a video, from photos or in our app'; end if;
  if exists (select 1 from lot_spins where key = p_key or blur_key = p_key) then raise exception 'spin:that spin has been saved already'; end if;
  select * into old from lot_spins where lot_id = p_lot;
  insert into lot_spins (lot_id, key, frames, width, height, reverse, source, made_by, made_at)
  values (p_lot, p_key, p_frames, p_width, p_height, coalesce(p_reverse, false), p_source, auth.uid(), now())
  on conflict (lot_id) do update set key = excluded.key, frames = excluded.frames, width = excluded.width, height = excluded.height,
    reverse = excluded.reverse, source = excluded.source, made_by = excluded.made_by, made_at = excluded.made_at,
    blur_key = null, blurred_at = null, blurred_by = null;
  perform store_activity_add(v_store, auth.uid(), case when old.lot_id is null then 'spin' else 'spin_again' end,
    jsonb_build_object('lot', p_lot, 'title', r->>'title', 'frames', p_frames));
  return jsonb_build_object('ok', true, 'lot', p_lot,
    'spin', jsonb_build_object('key', p_key, 'frames', p_frames, 'width', p_width, 'height', p_height, 'reverse', coalesce(p_reverse, false), 'source', p_source),
    'gone', spin_gone(old.key, old.frames), 'blur_gone', spin_gone(old.blur_key, old.frames));
end $$;

-- The terms say who draws the blur now (seller terms section 11).
update public.settings set value = value || '{"buyer_version": "2026-12-30", "seller_version": "2026-12-30"}'::jsonb where key = 'terms';
