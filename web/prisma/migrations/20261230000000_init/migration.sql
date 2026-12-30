-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "token" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "account_id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMPTZ(6),
    "refresh_token_expires_at" TIMESTAMPTZ(6),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verifications" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limits" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "last_request" BIGINT NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profiles" (
    "id" UUID NOT NULL,
    "email" TEXT,
    "display_name" TEXT,
    "avatar_url" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plants" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "species" TEXT,
    "substrate" TEXT,
    "photo_url" TEXT,
    "trigger_pct" REAL NOT NULL DEFAULT 30,
    "refill_pct" REAL NOT NULL DEFAULT 45,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "plant_id" UUID,
    "name" TEXT,
    "token_hash" TEXT NOT NULL,
    "last_seq" BIGINT NOT NULL DEFAULT 0,
    "firmware_version" TEXT,
    "last_seen_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "calibration_dry" INTEGER,
    "calibration_wet" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "readings" (
    "id" BIGSERIAL NOT NULL,
    "plant_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "ts" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT,
    "moisture" REAL,
    "raw_adc" INTEGER,
    "temp_c" REAL,
    "humidity" REAL,
    "lux" REAL,
    "weight_g" REAL,
    "source" TEXT NOT NULL,

    CONSTRAINT "readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "readings_hourly" (
    "plant_id" UUID NOT NULL,
    "hour" TIMESTAMPTZ(6) NOT NULL,
    "moisture_avg" REAL,
    "moisture_min" REAL,
    "moisture_max" REAL,
    "temp_avg" REAL,
    "humidity_avg" REAL,
    "lux_avg" REAL,
    "weight_avg" REAL,
    "n" INTEGER NOT NULL,

    CONSTRAINT "readings_hourly_pkey" PRIMARY KEY ("plant_id","hour")
);

-- CreateTable
CREATE TABLE "watering_events" (
    "id" UUID NOT NULL,
    "plant_id" UUID NOT NULL,
    "device_id" UUID,
    "ts" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trigger_type" TEXT NOT NULL,
    "trigger_moisture" REAL,
    "duration_seconds" REAL NOT NULL,
    "volume_ml" REAL,
    "verified" BOOLEAN,
    "source" TEXT NOT NULL,
    "notes" TEXT,

    CONSTRAINT "watering_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "desired_state" (
    "plant_id" UUID NOT NULL,
    "watering_enabled" BOOLEAN NOT NULL DEFAULT false,
    "trigger_pct" REAL,
    "refill_pct" REAL,
    "window_start_hour" SMALLINT,
    "window_end_hour" SMALLINT,
    "max_run_seconds" INTEGER NOT NULL DEFAULT 300,
    "cooldown_hours" INTEGER NOT NULL DEFAULT 24,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "desired_state_pkey" PRIMARY KEY ("plant_id")
);

-- CreateTable
CREATE TABLE "plant_journal" (
    "id" UUID NOT NULL,
    "plant_id" UUID NOT NULL,
    "ts" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entry_type" TEXT NOT NULL DEFAULT 'note',
    "title" TEXT,
    "content" TEXT,
    "tags" TEXT[],

    CONSTRAINT "plant_journal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photos" (
    "id" UUID NOT NULL,
    "plant_id" UUID NOT NULL,
    "storage_path" TEXT NOT NULL,
    "taken_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnoses" (
    "id" UUID NOT NULL,
    "plant_id" UUID NOT NULL,
    "photo_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT NOT NULL,
    "summary" TEXT,
    "findings" JSONB,
    "confidence" REAL,

    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" UUID NOT NULL,
    "plant_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "severity" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(6),

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
    "route" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" BIGINT NOT NULL DEFAULT 0,
    "output_tokens" BIGINT NOT NULL DEFAULT 0,
    "cache_read_tokens" BIGINT NOT NULL DEFAULT 0,
    "cache_write_tokens" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("user_id","day","route")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");

-- CreateIndex
CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "rate_limits_key_key" ON "rate_limits"("key");

-- CreateIndex
CREATE INDEX "plants_owner_id_idx" ON "plants"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_token_hash_key" ON "devices"("token_hash");

-- CreateIndex
CREATE INDEX "devices_owner_id_idx" ON "devices"("owner_id");

-- CreateIndex
CREATE INDEX "devices_plant_id_idx" ON "devices"("plant_id");

-- CreateIndex
CREATE INDEX "readings_plant_id_ts_idx" ON "readings"("plant_id", "ts" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "readings_device_id_seq_key" ON "readings"("device_id", "seq");

-- CreateIndex
CREATE INDEX "watering_events_plant_id_ts_idx" ON "watering_events"("plant_id", "ts");

-- CreateIndex
CREATE INDEX "plant_journal_plant_id_ts_idx" ON "plant_journal"("plant_id", "ts");

-- CreateIndex
CREATE INDEX "photos_plant_id_taken_at_idx" ON "photos"("plant_id", "taken_at");

-- CreateIndex
CREATE INDEX "diagnoses_plant_id_created_at_idx" ON "diagnoses"("plant_id", "created_at");

-- CreateIndex
CREATE INDEX "alerts_plant_id_created_at_idx" ON "alerts"("plant_id", "created_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plants" ADD CONSTRAINT "plants_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "readings" ADD CONSTRAINT "readings_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "readings" ADD CONSTRAINT "readings_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "readings_hourly" ADD CONSTRAINT "readings_hourly_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watering_events" ADD CONSTRAINT "watering_events_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watering_events" ADD CONSTRAINT "watering_events_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "desired_state" ADD CONSTRAINT "desired_state_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plant_journal" ADD CONSTRAINT "plant_journal_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "photos" ADD CONSTRAINT "photos_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_plant_id_fkey" FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------
-- Everything below is written by hand: Prisma can't describe it.
-- ---------------------------------------------------------------

alter table plants
  add constraint plants_refill_above_trigger check (refill_pct > trigger_pct),
  add constraint plants_pct_range check (trigger_pct between 0 and 100 and refill_pct between 0 and 100);

alter table readings
  add constraint readings_source check (source in ('device', 'simulated', 'manual')),
  add constraint readings_moisture_range check (moisture between 0 and 100);

alter table watering_events
  add constraint watering_events_trigger_type check (trigger_type in ('moisture_low', 'scheduled', 'manual', 'emergency')),
  add constraint watering_events_source check (source in ('device', 'simulated', 'manual'));

alter table desired_state
  add constraint desired_state_window_start check (window_start_hour between 0 and 23),
  add constraint desired_state_window_end check (window_end_hour between 0 and 23);

alter table alerts
  add constraint alerts_severity check (severity in ('info', 'warning', 'critical'));

alter table profiles
  add constraint profiles_role check (role in ('user', 'admin'));

-- Only real device data is "live". Everything the app shows as a current
-- reading must come through here.
create view readings_live with (security_invoker = true) as
  select * from readings where source = 'device';

-- The app's own role has no rights here.
create schema private;

-- Addresses that become admin once confirmed. Filled in by hand, so no
-- address is kept in this public repository.
create table private.bootstrap_admin_emails (email text primary key);

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger plants_touch_updated_at before update on plants
  for each row execute function private.touch_updated_at();
create trigger desired_state_touch_updated_at before update on desired_state
  for each row execute function private.touch_updated_at();
create trigger profiles_touch_updated_at before update on profiles
  for each row execute function private.touch_updated_at();

-- Runs for every kind of sign-up. An address counts for admin only once it is
-- confirmed; otherwise anyone could type an admin's address and get the role.
create function private.sync_profile() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  is_admin boolean := new.email_verified and exists (
    select 1 from private.bootstrap_admin_emails b where lower(b.email) = lower(new.email));
begin
  insert into profiles (id, email, display_name, avatar_url, role)
  values (new.id, new.email, new.name, new.image, case when is_admin then 'admin' else 'user' end)
  on conflict (id) do update
    set email = excluded.email,
        role  = case when is_admin then 'admin' else profiles.role end;
  return new;
end $$;
revoke all on function private.sync_profile() from public;

create trigger users_sync_profile after insert or update of email, email_verified on users
  for each row execute function private.sync_profile();
