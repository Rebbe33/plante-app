-- =====================================================================
-- Comptes utilisateurs : chacun ses données (plantes, soins, souhaits, emplacements, photos).
--
-- ORDRE À SUIVRE
--   1. Déploie la nouvelle version de l'appli, ouvre-la et CRÉE TON COMPTE (écran de connexion).
--   2. Remplace TON_EMAIL ci-dessous par l'adresse de ce compte, puis lance tout le script
--      dans le SQL Editor de Supabase.
--   3. Tes données actuelles te sont rattachées. Ton amie crée son compte et repart de zéro.
--
-- Le script est relançable sans risque.
-- =====================================================================

do $$
declare
  v_email text := 'TON_EMAIL';   -- <<< ton adresse e-mail (celle de ton compte dans l'appli)
  v_uid uuid;
  t text;
  r record;
begin
  select id into v_uid from auth.users where lower(email) = lower(v_email);
  if v_uid is null then
    raise exception 'Aucun compte avec l''adresse « % » : crée d''abord ton compte dans l''appli, puis remplace TON_EMAIL par cette adresse.', v_email;
  end if;

  foreach t in array array['plantes_plants', 'plantes_tasks', 'plantes_logs', 'plantes_wishlist', 'plantes_spots'] loop
    if to_regclass('public.' || t) is null then continue; end if;

    -- propriétaire de chaque ligne (rempli tout seul à la création)
    execute format('alter table public.%I add column if not exists user_id uuid default auth.uid() references auth.users(id) on delete cascade', t);
    -- les données existantes sont rattachées à ton compte
    execute format('update public.%I set user_id = $1 where user_id is null', t) using v_uid;
    execute format('alter table public.%I alter column user_id set not null', t);
    execute format('create index if not exists %I on public.%I (user_id)', t || '_user_idx', t);

    -- on repart d'une base propre côté sécurité : plus aucun accès anonyme
    execute format('alter table public.%I enable row level security', t);
    for r in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', r.policyname, t);
    end loop;
  end loop;

  -- la liste de souhaits est unique par personne (et non plus pour toute la base)
  if to_regclass('public.plantes_wishlist') is not null then
    for r in
      select indexname from pg_indexes
      where schemaname = 'public' and tablename = 'plantes_wishlist'
        and indexdef ilike 'create unique index%' and indexname not like '%pkey'
        and indexname <> 'plantes_wishlist_user_uniq'
    loop
      execute format('drop index public.%I', r.indexname);
    end loop;
    create unique index if not exists plantes_wishlist_user_uniq
      on public.plantes_wishlist (user_id, lower(genus), lower(name));
  end if;
end $$;

-- ---------- Accès : chacun ne voit et ne modifie que ses lignes ----------

create policy plantes_own on public.plantes_plants for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy plantes_own on public.plantes_wishlist for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- (si la table des emplacements n'existe pas encore, cette partie est ignorée)
do $$
begin
  if to_regclass('public.plantes_spots') is not null then
    execute 'create policy plantes_own on public.plantes_spots for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())';
  end if;
end $$;

-- soins et historique : en plus, la plante visée doit t'appartenir
create policy plantes_own on public.plantes_tasks for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.plantes_plants p where p.id = plant_id and p.user_id = auth.uid()));

create policy plantes_own on public.plantes_logs for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.plantes_plants p where p.id = plant_id and p.user_id = auth.uid()));

-- ---------- Photos : on n'écrit que dans le dossier de ses propres plantes ----------
-- (les photos restent lisibles par leur adresse, qui contient un identifiant impossible à deviner)

do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') ilike '%plantes-photos%' or coalesce(with_check, '') ilike '%plantes-photos%')
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy plantes_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'plantes-photos' and exists (
    select 1 from public.plantes_plants p where p.id::text = (storage.foldername(name))[1] and p.user_id = auth.uid()));

create policy plantes_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'plantes-photos' and exists (
    select 1 from public.plantes_plants p where p.id::text = (storage.foldername(name))[1] and p.user_id = auth.uid()));

create policy plantes_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'plantes-photos' and exists (
    select 1 from public.plantes_plants p where p.id::text = (storage.foldername(name))[1] and p.user_id = auth.uid()));

create policy plantes_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'plantes-photos' and exists (
    select 1 from public.plantes_plants p where p.id::text = (storage.foldername(name))[1] and p.user_id = auth.uid()));

notify pgrst, 'reload schema';
