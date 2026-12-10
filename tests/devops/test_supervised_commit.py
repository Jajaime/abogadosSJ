"""Pruebas de confirmacion y reconciliacion SJ."""

import subprocess
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"


def extract(name):

    source = SCRIPT.read_text(encoding="utf-8")

    start = f"# BEGIN SUPERVISED {name}"
    end = f"# END SUPERVISED {name}"

    if source.count(start) != 1:
        raise RuntimeError("Inicio de bloque inesperado")

    if source.count(end) != 1:
        raise RuntimeError("Fin de bloque inesperado")

    return source.split(
        start, 1
    )[1].split(end, 1)[0]


class SupervisedCommitTests(unittest.TestCase):

    def run_flow(
        self,
        phase="WEB_VERIFIED",
        fail_at="",
    ):

        mocks = r'''
set -Eeuo pipefail

PHASE="$1"
FAIL_AT="$2"

OLD_SHA=qa-old-sha
TARGET_SHA=qa-target-sha

OLD_ID=qa-old-image
TARGET_ID=qa-target-image

TARGET_TAG=qa-target-tag

AFTER=qa-backup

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

verify_supervised_commit_context() {
    record "verify-$1"
}

supervised_state() {

    [[ "$1" == "advance" ]] || return 1
    [[ "$3" == "$PHASE" ]] || return 1

    record "$5" || return 1

    PHASE="$5"
}

git_user() {

    case "$1" in

        merge)
            record merge
            ;;

        rev-parse)
            printf '%s\n' "$TARGET_SHA"
            ;;

        *)
            return 1
            ;;

    esac
}

persist_tag() {
    record persist-tag
}

write_state() {
    record "$1"
}

finalize_supervised_commit() {

    [[ "$PHASE" == "COMMIT_VERIFIED" ]] \
        || return 1

    record archive
}
'''

        command = (
            mocks
            + extract("COMMIT PHASE")
            + "\ncommit_supervised_release\n"
        )

        return subprocess.run(
            [
                "bash",
                "-c",
                command,
                "qa-commit",
                phase,
                fail_at,
            ],
            cwd=ROOT,
            env={"PATH": "/usr/bin:/bin"},
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

    def assert_failure(self, failure):

        result = self.run_flow(
            fail_at=failure
        )

        self.assertNotEqual(
            result.returncode,
            0,
        )

        self.assertNotIn(
            "SUPERVISED COMMIT: PASS",
            result.stdout,
        )

        steps = result.stderr.splitlines()

        self.assertTrue(steps)

        self.assertEqual(
            steps[-1],
            failure,
        )

        return steps

    def test_01_complete_commit(self):

        result = self.run_flow()

        self.assertEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            [
                "verify-WEB_VERIFIED",
                "hold-auto",
                "COMMIT_STARTED",
                "merge",
                "persist-tag",
                "previous.sha",
                "previous.image-id",
                "current.sha",
                "current.image-id",
                "last-backup",
                "verify-COMMIT_VERIFIED",
                "COMMIT_VERIFIED",
                "archive",
            ],
        )

        self.assertIn(
            "SUPERVISED COMMIT: PASS",
            result.stdout,
        )

    def test_02_resume_interrupted_commit(self):

        result = self.run_flow(
            phase="COMMIT_STARTED"
        )

        self.assertEqual(result.returncode, 0)

        steps = result.stderr.splitlines()

        self.assertEqual(
            steps[0],
            "verify-COMMIT_STARTED",
        )

        self.assertNotIn("COMMIT_STARTED", steps)
        self.assertNotIn("hold-auto", steps)
        self.assertIn("merge", steps)
        self.assertIn("archive", steps)

    def test_03_finalize_completed_commit(self):

        result = self.run_flow(
            phase="COMMIT_VERIFIED"
        )

        self.assertEqual(result.returncode, 0)

        self.assertEqual(
            result.stderr.splitlines(),
            [
                "verify-COMMIT_VERIFIED",
                "archive",
            ],
        )

    def test_04_reject_wrong_phase(self):

        result = self.run_flow(
            phase="MIGRATION_STARTED"
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertEqual(result.stderr, "")

    def test_05_stop_on_inconsistent_state(self):

        self.assert_failure(
            "verify-WEB_VERIFIED"
        )

    def test_06_stop_on_hold_failure(self):

        self.assert_failure("hold-auto")

    def test_07_stop_on_commit_record_failure(self):

        self.assert_failure("COMMIT_STARTED")

    def test_08_stop_on_metadata_failures(self):

        for failure in (
            "merge",
            "persist-tag",
            "previous.sha",
            "previous.image-id",
            "current.sha",
            "current.image-id",
            "last-backup",
        ):

            with self.subTest(failure=failure):

                steps = self.assert_failure(
                    failure
                )

                self.assertNotIn(
                    "COMMIT_VERIFIED",
                    steps,
                )

                self.assertNotIn(
                    "archive",
                    steps,
                )

    def test_09_stop_on_final_verification_failure(self):

        self.assert_failure(
            "verify-COMMIT_VERIFIED"
        )

    def test_10_stop_on_final_record_failure(self):

        self.assert_failure("COMMIT_VERIFIED")

    def test_11_stop_on_archive_failure(self):

        self.assert_failure("archive")

    def test_12_commit_value_policy(self):

        policy = extract(
            "COMMIT VALUE POLICY"
        )

        cases = [
            ("WEB_VERIFIED", "old", True),
            ("WEB_VERIFIED", "new", False),
            ("COMMIT_STARTED", "old", True),
            ("COMMIT_STARTED", "new", True),
            ("COMMIT_STARTED", "unknown", False),
            ("COMMIT_VERIFIED", "new", True),
            ("COMMIT_VERIFIED", "old", False),
            ("MIGRATION_STARTED", "old", False),
        ]

        for phase, actual, accepted in cases:

            with self.subTest(
                phase=phase,
                actual=actual,
            ):

                result = subprocess.run(
                    [
                        "bash",
                        "-c",
                        policy
                        + '\nsupervised_commit_value "$@"\n',
                        "qa-policy",
                        phase,
                        actual,
                        "old",
                        "new",
                    ],
                    cwd=ROOT,
                    env={"PATH": "/usr/bin:/bin"},
                    capture_output=True,
                    text=True,
                    timeout=10,
                    check=False,
                )

                self.assertEqual(
                    result.returncode == 0,
                    accepted,
                )


if __name__ == "__main__":
    unittest.main(verbosity=2)
