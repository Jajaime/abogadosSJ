-- SJ Abogados
-- Validacion de permisos efectivos del rate limiter.
-- Ejecutar exclusivamente como sj_abogados_user.
-- Todas las operaciones DML se revierten.

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    probe_key text;
    affected_rows integer;
    current_attempts integer;
BEGIN

    -- 1. Verificar identidad de la conexion.

    IF current_database() <> 'sj_abogados'
        OR current_user <> 'sj_abogados_user'
        OR session_user <> 'sj_abogados_user'
    THEN
        RAISE EXCEPTION
            'Identidad PostgreSQL no autorizada';
    END IF;

    -- 2. Verificar restricciones del rol.

    IF EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname = current_user
          AND (
              rolsuper
              OR rolcreatedb
              OR rolcreaterole
              OR rolreplication
              OR rolbypassrls
          )
    ) THEN
        RAISE EXCEPTION
            'Privilegios administrativos inesperados';
    END IF;

    IF pg_has_role(
        current_user,
        'sj_abogados_admin',
        'MEMBER'
    ) THEN
        RAISE EXCEPTION
            'Membresia administrativa inesperada';
    END IF;

    -- 3. Verificar permisos del esquema.

    IF NOT has_schema_privilege(
        current_user,
        'public',
        'USAGE'
    ) THEN
        RAISE EXCEPTION
            'Permiso USAGE requerido';
    END IF;

    IF has_schema_privilege(
        current_user,
        'public',
        'CREATE'
    ) THEN
        RAISE EXCEPTION
            'Permiso CREATE no autorizado';
    END IF;

    -- 4. Verificar existencia de la tabla.

    IF to_regclass(
        'public."LoginRateLimit"'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Tabla LoginRateLimit no encontrada';
    END IF;

    -- 5. Verificar propietario.

    IF NOT EXISTS (
        SELECT 1
        FROM pg_class
        WHERE oid = to_regclass(
            'public."LoginRateLimit"'
        )
        AND pg_get_userbyid(relowner) =
            'sj_abogados_admin'
    ) THEN
        RAISE EXCEPTION
            'Propietario de tabla incorrecto';
    END IF;

    -- 6. Verificar permisos DML requeridos.

    IF NOT (
        has_table_privilege(
            current_user,
            'public."LoginRateLimit"',
            'SELECT'
        )
        AND has_table_privilege(
            current_user,
            'public."LoginRateLimit"',
            'INSERT'
        )
        AND has_table_privilege(
            current_user,
            'public."LoginRateLimit"',
            'UPDATE'
        )
        AND has_table_privilege(
            current_user,
            'public."LoginRateLimit"',
            'DELETE'
        )
    ) THEN
        RAISE EXCEPTION
            'Privilegios DML insuficientes';
    END IF;

    -- 7. Rechazar permisos adicionales.

    IF has_table_privilege(
        current_user,
        'public."LoginRateLimit"',
        'TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION
            'Privilegios adicionales no autorizados';
    END IF;

    -- 8. Proteger historial Prisma.

    IF has_table_privilege(
        current_user,
        'public."_prisma_migrations"',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION
            'Historial Prisma desprotegido';
    END IF;

    -- 9. Verificar indice de expiracion.

    IF NOT EXISTS (
        SELECT 1
        FROM pg_index
        WHERE indexrelid = to_regclass(
            'public."LoginRateLimit_expiresAt_idx"'
        )
        AND indrelid = to_regclass(
            'public."LoginRateLimit"'
        )
        AND indisvalid
        AND indisready
    ) THEN
        RAISE EXCEPTION
            'Indice de expiracion no disponible';
    END IF;

    -- 10. Generar clave ficticia de 64 caracteres.

    probe_key :=
        replace(gen_random_uuid()::text, '-', '')
        ||
        replace(gen_random_uuid()::text, '-', '');

    -- 11. Probar INSERT.

    INSERT INTO public."LoginRateLimit" (
        "key",
        "attempts",
        "expiresAt"
    )
    VALUES (
        probe_key,
        1,
        CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    );

    GET DIAGNOSTICS affected_rows = ROW_COUNT;

    IF affected_rows <> 1 THEN
        RAISE EXCEPTION 'INSERT no confirmado';
    END IF;

    -- 12. Probar UPDATE.

    UPDATE public."LoginRateLimit"
    SET "attempts" = "attempts" + 1
    WHERE "key" = probe_key;

    GET DIAGNOSTICS affected_rows = ROW_COUNT;

    IF affected_rows <> 1 THEN
        RAISE EXCEPTION 'UPDATE no confirmado';
    END IF;

    -- 13. Probar SELECT.

    SELECT "attempts"
    INTO current_attempts
    FROM public."LoginRateLimit"
    WHERE "key" = probe_key;

    IF current_attempts IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'SELECT no confirmado';
    END IF;

    -- 14. Probar DELETE.

    DELETE FROM public."LoginRateLimit"
    WHERE "key" = probe_key;

    GET DIAGNOSTICS affected_rows = ROW_COUNT;

    IF affected_rows <> 1 THEN
        RAISE EXCEPTION 'DELETE no confirmado';
    END IF;

    RAISE NOTICE
        'OK: Identidad PostgreSQL autorizada';

    RAISE NOTICE
        'OK: Permisos DML efectivos';

    RAISE NOTICE
        'OK: Propietario e indice verificados';

    RAISE NOTICE
        'OK: Esquema e historial Prisma protegidos';

END
$$;

ROLLBACK;

\echo RESULTADO PERMISSIONS CHECK: PASS
