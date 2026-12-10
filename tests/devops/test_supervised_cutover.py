"""Pruebas aisladas de cutover y rollback SJ."""

import subprocess
import tempfile
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"


class SupervisedCutoverTests(unittest.TestCase):

    def run_flow(
        self,
        mode="cutover",
        phase="MIGRATION_VERIFIED",
        fail_at="",
    ):

        source = SCRIPT.read_text(encoding="utf-8")

        def extract(name):
            start = f"# BEGIN SUPERVISED {name} PHASE"
            end = f"# END SUPERVISED {name} PHASE"

            self.assertEqual(source.count(start), 1)
            self.assertEqual(source.count(end), 1)

            return source.split(
                start, 1
            )[1].split(end, 1)[0]

        mocks = r'''
set -Eeuo pipefail

MODE="$1"
PHASE="$2"
FAIL_AT="$3"

OLD_ID=qa-old-image
TARGET_ID=qa-new-image

OLD_TAG=qa-old
TARGET_TAG=qa-new
TARGET_SHA=qa-target

BUILD_DIR="$4"
STATE="$BUILD_DIR/state"

record() {
    printf '%s\n' "$1" >&2
    [[ "$1" != "$FAIL_AT" ]]
}

log() {
    printf '%s\n' "$*"
}

supervised_phase() {
    printf '%s\n' "$PHASE"
}

verify_supervised_release_files() {
    record verify
}

active_image_id() {
    printf '%s\n' "$OLD_ID"
}

supervised_state() {

    [[ "$1" == "advance" ]] || return 1
    [[ "$3" == "$PHASE" ]] || return 1

    record "$5" || return 1

    PHASE="$5"
}

install_supervised_compose() {
    record "compose-$1"
}

switch_supervised_web() {
    record "web-$1"
}

verify_rate_limit_ready() {
    record rate-limit
}

write_state() {
    record "$1"
}
'''

        command = (
            mocks
            + extract("CUTOVER")
            + extract("ROLLBACK")
            + r'''
if [[ "$MODE" == "cutover" ]]; then
    run_supervised_cutover
else
    rollback_supervised_app
fi
'''
        )

        with tempfile.TemporaryDirectory(
            prefix="sj-cutover-qa-"
        ) as tmp:

            directory = Path(tmp)

            (directory / "state").mkdir()

            (
                directory / "compose.old.yaml"
            ).write_text("qa-compose")

            (
                directory
                / "state"
                / "compose.vps-app.yaml"
            ).write_text("qa-compose")

            return subprocess.run(
                [
                    "bash",
                    "-c",
                    command,
                    "qa-cutover",
                    mode,
                    phase,
                    fail_at,
                    tmp,
                ],
                cwd=ROOT,
                env={"PATH": "/usr/bin:/bin"},
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )

    def assert_cutover_failure(
        self,
        failure,
        steps,
    ):
        result = self.run_flow(fail_at=failure)

        self.assertNotEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            steps,
        )

        self.assertNotIn(
            "SUPERVISED CUTOVER: PASS",
            result.stdout,
        )

    def test_01_successful_cutover(self):

        result = self.run_flow()

        self.assertEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            [
                "verify",
                "CUTOVER_STARTED",
                "compose-new",
                "web-qa-new",
                "rate-limit",
                "WEB_VERIFIED",
            ],
        )

        self.assertIn(
            "SUPERVISED CUTOVER: PASS",
            result.stdout,
        )

    def test_02_reject_wrong_phase(self):

        result = self.run_flow(
            phase="MIGRATION_STARTED"
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr, "")

    def test_03_stop_on_invalid_artifacts(self):

        self.assert_cutover_failure(
            "verify",
            ["verify"],
        )

    def test_04_stop_on_state_failure(self):

        self.assert_cutover_failure(
            "CUTOVER_STARTED",
            ["verify", "CUTOVER_STARTED"],
        )

    def test_05_stop_on_compose_failure(self):

        self.assert_cutover_failure(
            "compose-new",
            [
                "verify",
                "CUTOVER_STARTED",
                "compose-new",
            ],
        )

    def test_06_stop_on_web_failure(self):

        self.assert_cutover_failure(
            "web-qa-new",
            [
                "verify",
                "CUTOVER_STARTED",
                "compose-new",
                "web-qa-new",
            ],
        )

    def test_07_stop_on_rate_limit_failure(self):

        self.assert_cutover_failure(
            "rate-limit",
            [
                "verify",
                "CUTOVER_STARTED",
                "compose-new",
                "web-qa-new",
                "rate-limit",
            ],
        )

    def test_08_successful_rollback(self):

        result = self.run_flow(
            mode="rollback",
            phase="CUTOVER_STARTED",
        )

        self.assertEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            [
                "verify",
                "ROLLBACK_STARTED",
                "hold-auto",
                "compose-old",
                "web-qa-old",
                "verify",
                "ROLLBACK_VERIFIED",
            ],
        )

        self.assertIn(
            "SUPERVISED ROLLBACK: PASS",
            result.stdout,
        )

    def test_09_rollback_failure(self):

        result = self.run_flow(
            mode="rollback",
            phase="CUTOVER_STARTED",
            fail_at="web-qa-old",
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertNotIn(
            "ROLLBACK_VERIFIED",
            result.stderr.splitlines(),
        )

        self.assertNotIn(
            "SUPERVISED ROLLBACK: PASS",
            result.stdout,
        )

    def test_10_reject_rollback_during_migration(self):

        result = self.run_flow(
            mode="rollback",
            phase="MIGRATION_STARTED",
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr, "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
