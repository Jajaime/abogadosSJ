#!/usr/bin/env node

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");

const DB_NAME = "sj_abogados";
const DB_USER = "sj_abogados_admin";
const DB_HOST = "db";

const BEFORE_COUNT = 23;
const AFTER_COUNT = 24;

const MIGRATION =
    "20261204184259_add_login_rate_limit";

class MigrationError extends Error {}

function requireCondition(condition, message) {
    if (!condition) {
        throw new MigrationError(message);
    }
}

function loadExpectedHistory(
    directory = path.join(ROOT, "prisma", "migrations")
) {
    const names = fs
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

    requireCondition(
        names.length === AFTER_COUNT,
        "Cantidad de migraciones versionadas incorrecta"
    );

    requireCondition(
        names[names.length - 1] === MIGRATION,
        "Migracion final no autorizada"
    );

    return names.map((name) => {
        const content = fs.readFileSync(
            path.join(directory, name, "migration.sql")
        );

        return {
            name,
            checksum: crypto
                .createHash("sha256")
                .update(content)
                .digest("hex"),
        };
    });
}

function validateHistory(rows, expected, tableExists) {
    requireCondition(
        expected.length === AFTER_COUNT &&
        expected[AFTER_COUNT - 1].name === MIGRATION,
        "Historial esperado invalido"
    );

    requireCondition(
        rows.length === BEFORE_COUNT ||
        rows.length === AFTER_COUNT,
        "Cantidad de migraciones aplicadas inesperada"
    );

    const actual = new Map();

    for (const row of rows) {
        requireCondition(
            row.finished === true &&
            row.rolled_back === false,
            "Existen migraciones incompletas o revertidas"
        );

        requireCondition(
            !actual.has(row.migration_name),
            "Migracion duplicada en el historial"
        );

        actual.set(
            row.migration_name,
            row.checksum
        );
    }

    for (const migration of expected.slice(0, rows.length)) {
        requireCondition(
            actual.has(migration.name),
            "Migracion esperada no encontrada"
        );

        requireCondition(
            actual.get(migration.name) === migration.checksum,
            "Checksum de migracion no coincide"
        );
    }

    const applied = rows.length === AFTER_COUNT;

    requireCondition(
        tableExists === applied,
        "Tabla LoginRateLimit inconsistente con el historial"
    );

    return applied ? "APPLIED" : "PENDING";
}

async function verifyIdentity(prisma) {
    const rows = await prisma.$queryRaw`
        SELECT
            current_database()::text AS db,
            current_user::text AS db_user,
            session_user::text AS session_user,
            current_schema()::text AS db_schema,
            has_schema_privilege(
                current_user,
                'public',
                'CREATE'
            ) AS can_create
    `;

    const identity = rows[0];

    requireCondition(
        identity?.db === DB_NAME &&
        identity?.db_user === DB_USER &&
        identity?.session_user === DB_USER &&
        identity?.db_schema === "public" &&
        identity?.can_create === true,
        "Identidad PostgreSQL no autorizada"
    );
}

async function inspectHistory(prisma, expected) {
    const rows = await prisma.$queryRaw`
        SELECT
            migration_name,
            checksum,
            finished_at IS NOT NULL AS finished,
            rolled_back_at IS NOT NULL AS rolled_back
        FROM public."_prisma_migrations"
    `;

    const tables = await prisma.$queryRaw`
        SELECT
            to_regclass(
                'public."LoginRateLimit"'
            ) IS NOT NULL AS table_exists
    `;

    return validateHistory(
        rows,
        expected,
        tables[0]?.table_exists
    );
}

function buildDatabaseUrl(password) {
    requireCondition(
        typeof password === "string" &&
        password.length > 0 &&
        password.length <= 1024 &&
        !/[\r\n\0]/.test(password),
        "Credencial administrativa invalida"
    );

    return (
        `postgresql://${DB_USER}:` +
        `${encodeURIComponent(password)}` +
        `@${DB_HOST}:5432/${DB_NAME}?schema=public`
    );
}

function runPrisma(action, databaseUrl) {
    requireCondition(
        action === "deploy" || action === "status",
        "Operacion Prisma no autorizada"
    );

    const cli = path.join(
        ROOT,
        "node_modules",
        "prisma",
        "build",
        "index.js"
    );

    const result = spawnSync(
        process.execPath,
        [cli, "migrate", action],
        {
            cwd: ROOT,
            env: {
                ...process.env,
                DATABASE_URL: databaseUrl,
                CHECKPOINT_DISABLE: "1",
                PRISMA_HIDE_UPDATE_MESSAGE: "1",
            },
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 180_000,
            maxBuffer: 1024 * 1024,
        }
    );

    // No imprimir stdout ni stderr de Prisma:
    // pueden contener informacion de conexion.

    requireCondition(
        !result.error && result.status === 0,
        `Prisma migrate ${action} no confirmado`
    );
}

async function main() {
    const mode = process.argv[2];

    requireCondition(
        process.argv.length === 3 &&
        ["--check", "--apply"].includes(mode),
        "Uso: migrate-rate-limit.cjs --check|--apply"
    );

    requireCondition(
        !process.stdin.isTTY,
        "Credencial requerida mediante entrada estandar"
    );

    const expected = loadExpectedHistory();

    const password = fs.readFileSync(0, "utf8");
    const databaseUrl = buildDatabaseUrl(password);

    const { PrismaClient } = require("@prisma/client");

    const prisma = new PrismaClient({
        datasourceUrl: databaseUrl,
        log: [],
    });

    try {
        await verifyIdentity(prisma);

        console.log("OK: Identidad PostgreSQL autorizada");

        const before = await inspectHistory(
            prisma,
            expected
        );

        console.log(`Estado inicial: ${before}`);

        if (mode === "--check") {
            console.log("RESULTADO PRECHECK: PASS");
            return;
        }

        if (before === "PENDING") {
            console.log("Aplicando migracion autorizada");

            runPrisma("deploy", databaseUrl);
        } else {
            console.log("Migracion previamente aplicada");
        }

        const after = await inspectHistory(
            prisma,
            expected
        );

        requireCondition(
            after === "APPLIED",
            "Migracion final no confirmada"
        );

        runPrisma("status", databaseUrl);

        console.log("OK: 24 migraciones verificadas");
        console.log("OK: Historial Prisma actualizado");
        console.log("RESULTADO MIGRACION: PASS");

    } finally {
        await prisma.$disconnect();
    }
}

module.exports = {
    MigrationError,
    loadExpectedHistory,
    validateHistory,
    buildDatabaseUrl,
};

if (require.main === module) {
    main().catch((error) => {
        if (error instanceof MigrationError) {
            console.error(`ERROR: ${error.message}`);
        } else {
            console.error(
                "ERROR: Operacion PostgreSQL no confirmada"
            );
        }

        process.exitCode = 1;
    });
}
