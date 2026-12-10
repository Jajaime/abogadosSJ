"""Pruebas aisladas de recuperacion supervisada SJ."""

import json
import subprocess
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"


def extract(name):

    source = SCRIPT.read_text(encoding="utf-8")

    start = f"# BEGIN SUPERVISED RECOVERY {name}"
    end = f"# END SUPERVISED RECOVERY {name}"

    if source.count(start) != 1:
        raise RuntimeError("Inicio de bloque inesperado")

    if source.count(end) != 1:
        raise RuntimeError("Fin de bloque inesperado")

    return source.split(
        start, 1
    )[1].split(end, 1)[0]


def execute(command, *arguments):

    return subprocess.run(
        [
            "bash",
            "-c",
            command,
            "qa-recovery",
            *arguments,
        ],
        cwd=ROOT,
        env={"PATH": "/usr/bin:/bin"},
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )


class SupervisedRecoveryTests(unittest.TestCase):

    def setUp(self):

        self.metadata = {
            "mode": "supervised",
            "phase": "COMMIT_STARTED",
            "previous": "a" * 40,
            "target": "b" * 40,
            "previous_image_id": "sha256:" + "c" * 64,
            "target_image_id": "sha256:" + "d" * 64,
            "db_container_id": "e" * 64,
            "backup": (
                "sj-daily-20261209T180506Z-Ab123456"
            ),
            "recovery_dir": "/qa/build-Ab123456",
        }

    def run_flow(self, phase, fail_at=""):

        mocks = r'''
set -Eeuo pipefail

PHASE="$1"
FAIL_AT="$2"

record() {
    printf '%s\n' "$1" >&2
    [[ "$1" != "$FAIL_AT" ]]
}

log() {
    printf '%s\n' "$*"
}

supervised_phase() {
    if [[ "$FAIL_AT" == "phase" ]]; then
        return 1
    fi

    printf '%s\n' "$PHASE"
}

verify_supervised_proxy() {
    record proxy
}

commit_supervised_release() {
    record commit
}

rollback_supervised_app() {
    record rollback
}
'''

        return execute(
            mocks
            + extract("FLOW")
            + "\nrun_supervised_recovery_phase\n",
            phase,
            fail_at,
        )

    def run_metadata(self, requested_sha, payload):

        mocks = r'''
set -Eeuo pipefail

SUPERVISED_SHA="$1"
QA_METADATA="$2"
STATE=/qa/state

supervised_state() {
    [[ "$1" == "status" ]] || return 1
    printf '%s\n' "$QA_METADATA"
}
'''

        validation = r'''
load_supervised_recovery

printf '%s\n' \
    "$OLD_SHA" \
    "$TARGET_SHA" \
    "$OLD_TAG" \
    "$TARGET_TAG" \
    "$OLD_ID" \
    "$TARGET_ID" \
    "$DB_CONTAINER_ID" \
    "$AFTER" \
    "$BUILD_DIR"
'''

        return execute(
            mocks
            + extract("METADATA")
            + validation,
            requested_sha,
            payload,
        )

    def test_01_resume_commit_phases(self):

        for phase in (
            "WEB_VERIFIED",
            "COMMIT_STARTED",
            "COMMIT_VERIFIED",
        ):

            with self.subTest(phase=phase):

                result = self.run_flow(phase)

                self.assertEqual(
                    result.returncode, 0
                )

                self.assertEqual(
                    result.stderr.splitlines(),
                    ["proxy", "commit"],
                )

                self.assertIn(
                    "SUPERVISED RECOVERY COMMIT: PASS",
                    result.stdout,
                )

    def test_02_resume_rollback_phases(self):

        for phase in (
            "CUTOVER_STARTED",
            "ROLLBACK_STARTED",
        ):

            with self.subTest(phase=phase):

                result = self.run_flow(phase)

                self.assertEqual(
                    result.returncode, 0
                )

                self.assertEqual(
                    result.stderr.splitlines(),
                    ["rollback"],
                )

                self.assertIn(
                    "SUPERVISED RECOVERY ROLLBACK: PASS",
                    result.stdout,
                )

    def test_03_reject_manual_review_phases(self):

        for phase in (
            "PREPARED",
            "MIGRATION_STARTED",
            "MIGRATION_VERIFIED",
            "ROLLBACK_VERIFIED",
            "UNKNOWN",
        ):

            with self.subTest(phase=phase):

                result = self.run_flow(phase)

                self.assertNotEqual(
                    result.returncode, 0
                )

                self.assertEqual(result.stderr, "")

                self.assertNotIn(
                    "PASS",
                    result.stdout,
                )

    def test_04_stop_on_proxy_failure(self):

        result = self.run_flow(
            "COMMIT_STARTED",
            "proxy",
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            ["proxy"],
        )

    def test_05_stop_on_commit_failure(self):

        result = self.run_flow(
            "COMMIT_STARTED",
            "commit",
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertNotIn(
            "SUPERVISED RECOVERY COMMIT: PASS",
            result.stdout,
        )

    def test_06_stop_on_rollback_failure(self):

        result = self.run_flow(
            "ROLLBACK_STARTED",
            "rollback",
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertNotIn(
            "SUPERVISED RECOVERY ROLLBACK: PASS",
            result.stdout,
        )

    def test_07_stop_on_unreadable_phase(self):

        result = self.run_flow(
            "COMMIT_STARTED",
            "phase",
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr, "")

    def test_08_load_authorized_metadata(self):

        result = self.run_metadata(
            self.metadata["target"],
            json.dumps(self.metadata),
        )

        self.assertEqual(result.returncode, 0)

        self.assertEqual(
            result.stdout.splitlines(),
            [
                self.metadata["previous"],
                self.metadata["target"],
                "a" * 12,
                "b" * 12,
                self.metadata["previous_image_id"],
                self.metadata["target_image_id"],
                self.metadata["db_container_id"],
                self.metadata["backup"],
                self.metadata["recovery_dir"],
            ],
        )

    def test_09_reject_different_target_sha(self):

        result = self.run_metadata(
            "f" * 40,
            json.dumps(self.metadata),
        )

        self.assertNotEqual(result.returncode, 0)

    def test_10_reject_invalid_metadata(self):

        incomplete = dict(self.metadata)
        incomplete.pop("backup")

        multiline = dict(self.metadata)
        multiline["recovery_dir"] = "/qa\n/other"

        wrong_mode = dict(self.metadata)
        wrong_mode["mode"] = "ordinary"

        for payload in (
            "invalid-json",
            json.dumps(incomplete),
            json.dumps(multiline),
            json.dumps(wrong_mode),
        ):

            with self.subTest(payload=payload):

                result = self.run_metadata(
                    self.metadata["target"],
                    payload,
                )

                self.assertNotEqual(
                    result.returncode, 0
                )


if __name__ == "__main__":
    unittest.main(verbosity=2)
