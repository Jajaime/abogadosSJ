"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    MigrationError,
    loadExpectedHistory,
    validateHistory,
    buildDatabaseUrl,
} = require(
    "../../scripts/deployment/migrate-rate-limit.cjs"
);

const expected = loadExpectedHistory();

function history(count = 23) {
    return expected.slice(0, count).map((item) => ({
        migration_name: item.name,
        checksum: item.checksum,
        finished: true,
        rolled_back: false,
    }));
}

test("MIG-01: reconoce las 24 migraciones versionadas", () => {
    assert.equal(expected.length, 24);

    assert.equal(
        expected[23].name,
        "20261204184259_add_login_rate_limit"
    );
});

test("MIG-02: acepta 23 migraciones y tabla pendiente", () => {
    assert.equal(
        validateHistory(history(), expected, false),
        "PENDING"
    );
});

test("MIG-03: reconoce migracion previamente aplicada", () => {
    assert.equal(
        validateHistory(history(24), expected, true),
        "APPLIED"
    );
});

test("MIG-04: rechaza historial incompleto", () => {
    assert.throws(
        () => validateHistory(history(22), expected, false),
        MigrationError
    );
});

test("MIG-05: rechaza checksum modificado", () => {
    const rows = history();

    rows[0].checksum = "0".repeat(64);

    assert.throws(
        () => validateHistory(rows, expected, false),
        MigrationError
    );
});

test("MIG-06: rechaza migracion fallida", () => {
    const rows = history();

    rows[0].finished = false;

    assert.throws(
        () => validateHistory(rows, expected, false),
        MigrationError
    );
});

test("MIG-07: rechaza migracion revertida", () => {
    const rows = history();

    rows[0].rolled_back = true;

    assert.throws(
        () => validateHistory(rows, expected, false),
        MigrationError
    );
});

test("MIG-08: rechaza migracion desconocida", () => {
    const rows = history();

    rows[0].migration_name = "unknown_migration";

    assert.throws(
        () => validateHistory(rows, expected, false),
        MigrationError
    );
});

test("MIG-09: rechaza migracion duplicada", () => {
    const rows = history();

    rows[1] = { ...rows[0] };

    assert.throws(
        () => validateHistory(rows, expected, false),
        MigrationError
    );
});

test("MIG-10: rechaza tabla creada sin historial", () => {
    assert.throws(
        () => validateHistory(history(), expected, true),
        MigrationError
    );
});

test("MIG-11: rechaza historial aplicado sin tabla", () => {
    assert.throws(
        () => validateHistory(history(24), expected, false),
        MigrationError
    );
});

test("MIG-12: construye URL con destino fijo", () => {
    const password = "qa@password:%#";

    const url = new URL(
        buildDatabaseUrl(password)
    );

    assert.equal(url.hostname, "db");
    assert.equal(url.port, "5432");
    assert.equal(url.pathname, "/sj_abogados");
    assert.equal(url.username, "sj_abogados_admin");

    assert.equal(
        decodeURIComponent(url.password),
        password
    );
});

test("MIG-13: rechaza credenciales invalidas", () => {
    for (const password of ["", "abc\n", "abc\0"]) {
        assert.throws(
            () => buildDatabaseUrl(password),
            MigrationError
        );
    }
});
