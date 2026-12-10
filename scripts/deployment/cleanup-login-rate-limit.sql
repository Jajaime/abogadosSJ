
-- SJ Abogados
-- Limpieza controlada de contadores de autenticacion.
-- Conserva ventanas activas y expiradas hace menos de 24 horas.
-- Procesa un maximo de 10000 registros por ejecucion.

WITH expired AS (
    SELECT "key"
    FROM "LoginRateLimit"
    WHERE "expiresAt" <
        statement_timestamp() - INTERVAL '24 hours'
    ORDER BY "expiresAt", "key"
    LIMIT 10000
    FOR UPDATE SKIP LOCKED
),
removed AS (
    DELETE FROM "LoginRateLimit" AS rl
    USING expired
    WHERE rl."key" = expired."key"
      AND rl."expiresAt" <
          statement_timestamp() - INTERVAL '24 hours'
    RETURNING 1
)
SELECT COUNT(*)::integer AS deleted
FROM removed;
