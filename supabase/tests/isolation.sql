-- Multi-user isolation + honesty-invariant regression test.
--
-- Run against the bonsai project after any migration touching RLS or grants:
--   supabase db execute --file supabase/tests/isolation.sql
-- (or paste into the SQL editor). It raises on the first failure and cleans
-- up after itself. Silence means everything passed.
--
-- Runs as the `authenticated` role with a real auth.uid(), because running as
-- the table owner bypasses RLS entirely and proves nothing.

do $$
declare
  alice uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  bob   uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  a_plant uuid; b_plant uuid; a_dev uuid;
  visible int; leaked int; dummy text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (alice,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','alice@test.local','x',now(),now(),now()),
         (bob,  '00000000-0000-0000-0000-000000000000','authenticated','authenticated','bob@test.local','x',now(),now(),now());

  insert into public.plants (owner_id, name) values (alice,'Alice Juniper') returning id into a_plant;
  insert into public.plants (owner_id, name) values (bob,'Bob Maple')      returning id into b_plant;
  insert into public.devices (owner_id, plant_id, token_hash) values (alice, a_plant, 'hash-alice') returning id into a_dev;
  insert into public.readings (plant_id, device_id, moisture, source) values (a_plant, a_dev, 33.3, 'device');
  insert into public.readings (plant_id, device_id, moisture, source) values (a_plant, a_dev, 44.4, 'simulated');

  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub', alice, 'role','authenticated')::text, true);

  -- tenancy ------------------------------------------------------------
  select count(*) into visible from public.plants;
  if visible <> 1 then raise exception 'FAIL: Alice sees % plants, expected 1', visible; end if;

  select count(*) into leaked from public.readings where plant_id = b_plant;
  if leaked <> 0 then raise exception 'FAIL: Alice can read Bob''s readings'; end if;

  -- honesty invariant ----------------------------------------------------
  -- readings_live must exclude simulated rows even for the owner.
  select count(*) into visible from public.readings_live where plant_id = a_plant;
  if visible <> 1 then raise exception 'FAIL: readings_live returned % rows, expected 1', visible; end if;

  -- no client role may forge sensor data --------------------------------
  begin
    insert into public.readings (plant_id, device_id, moisture, source) values (a_plant, a_dev, 99, 'device');
    raise exception 'FAIL: authenticated could INSERT a reading';
  exception when insufficient_privilege then null; end;

  begin
    insert into public.plants (owner_id, name) values (bob, 'forged');
    raise exception 'FAIL: Alice created a plant owned by Bob';
  exception when insufficient_privilege then null; end;

  -- device secrets -------------------------------------------------------
  -- NB: a column-level REVOKE does not subtract from a table-level GRANT.
  -- This asserts the table grant was dropped and columns re-granted individually.
  begin
    select token_hash into dummy from public.devices limit 1;
    raise exception 'FAIL: authenticated can read devices.token_hash';
  exception when insufficient_privilege then null; end;

  select count(*) into visible from public.devices;
  if visible <> 1 then raise exception 'FAIL: Alice cannot list her own devices'; end if;

  begin
    update public.devices set token_hash = 'attacker' where id = a_dev;
    raise exception 'FAIL: authenticated could overwrite a device secret';
  exception when insufficient_privilege then null; end;

  perform set_config('role','postgres',true);
  raise notice 'ALL ISOLATION CHECKS PASSED';
  delete from auth.users where id in (alice, bob);
end $$;
