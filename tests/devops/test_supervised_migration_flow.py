"""Pruebas de coordinacion del flujo de migracion SJ."""

import subprocess
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"

START = "# BEGIN SUPERVISED MIGRATION PHASE\n"
END = "# END SUPERVISED MIGRATION PHASE"

STEPS = [
    "verify",
    "check",
    "init",
    "MIGRATION_STARTED",
    "apply",
    "permissions",
    "MIGRATION_VERIFIED",
]


class SupervisedMigrationFlowTests(unittest.TestCase):

    def run_flow(self, fail_at=""):

        source = SCRIPT.read_text(
            encoding="utf-8"
        )

        self.assertEqual(source.count(START), 1)
        self.assertEqual(source.count(END), 1)

        # Extraer exclusivamente la funcion coordinadora.
        # No ejecutar el orquestador productivo completo.
        function = (
            source.split(START, 1)[1]
            .split(END, 1)[0]
        )

        mocks = r'''
set -Eeuo pipefail

FAIL_AT="$1"

OLD_SHA=qa-old
TARGET_SHA=qa-target
OLD_ID=qa-old-image
TARGET_ID=qa-target-image
DB_CONTAINER_ID=qa-db
AFTER=qa-backup
BUILD_DIR=/qa/recovery

record() {
    printf '%s\n' "$1" >&2

    [[ "$1" != "$FAIL_AT" ]]
}

log() {
    printf '%s\n' "$*"
}

verify_supervised_inputs() {
    record verify
}

run_supervised_db() {
    record "$1"
}

supervised_state() {
    case "$1" in

        init)
            record init
            ;;

        advance)
            record "$5"
            ;;

        *)
            return 1
            ;;
    esac
}
'''

        command = (
            mocks
            + "\n"
            + function
            + "\nrun_supervised_migration_phase\n"
        )

        result = subprocess.run(
            [
                "bash",
                "-c",
                command,
                "qa-migration",
                fail_at,
            ],
            cwd=ROOT,
            env={
                "PATH": "/usr/bin:/bin",
            },
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

        return result

    def assert_stops_at(self, step):

        result = self.run_flow(
            fail_at=step
        )

        position = STEPS.index(step)

        self.assertNotEqual(
            result.returncode,
            0,
        )

        self.assertEqual(
            result.stderr.splitlines(),
            STEPS[:position + 1],
        )

        self.assertNotIn(
            "SUPERVISED MIGRATION: PASS",
            result.stdout,
        )

    def test_01_successful_migration_flow(self):

        result = self.run_flow()

        self.assertEqual(
            result.returncode,
            0,
        )

        self.assertEqual(
            result.stderr.splitlines(),
            STEPS,
        )

        self.assertIn(
            "SUPERVISED MIGRATION: PASS",
            result.stdout,
        )

    def test_02_stop_when_preparation_fails(self):

        self.assert_stops_at("verify")

    def test_03_stop_when_precheck_fails(self):

        self.assert_stops_at("check")

    def test_04_stop_when_state_creation_fails(self):

        self.assert_stops_at("init")

    def test_05_stop_when_start_record_fails(self):

        self.assert_stops_at(
            "MIGRATION_STARTED"
        )

    def test_06_stop_when_migration_fails(self):

        self.assert_stops_at("apply")

    def test_07_stop_when_permissions_fail(self):

        self.assert_stops_at("permissions")

    def test_08_stop_when_confirmation_fails(self):

        self.assert_stops_at(
            "MIGRATION_VERIFIED"
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
