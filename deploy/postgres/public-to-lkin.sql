-- Таблицы LKIN, созданные прежней версией в схеме public, переезжают в схему lkin.
-- Данные, ключи и индексы переезжают вместе с таблицами. Перед запуском: остановить LKIN и сделать pg_dump всей базы.
--   psql -U postgres -d veza_lk -v ON_ERROR_STOP=1 -f deploy/postgres/public-to-lkin.sql
-- База должна быть только для LKIN и LKOUT: переезжают все таблицы public. Роль lkin_app уже создана (init-roles.sh).
BEGIN;
DO $$
DECLARE t record;
BEGIN
  IF to_regclass('public."User"') IS NULL OR to_regclass('public."DocRegister"') IS NULL THEN
    RAISE EXCEPTION 'В схеме public нет таблиц LKIN: переносить нечего';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'lkin') THEN
    RAISE EXCEPTION 'В схеме lkin уже есть таблицы: перенос отменён, чтобы не смешать два набора данных';
  END IF;
  CREATE SCHEMA IF NOT EXISTS lkin AUTHORIZATION lkin_app;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I SET SCHEMA lkin', t.tablename);
    EXECUTE format('ALTER TABLE lkin.%I OWNER TO lkin_app', t.tablename);
  END LOOP;
END $$;
COMMIT;
