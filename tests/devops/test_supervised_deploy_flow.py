"""Pruebas de coordinacion del despliegue supervisado."""

import subprocess
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"

STEPS = [
    "proxy-before",
    "migration",
    "cutover",
    "proxy-after",
    "commit",
]


class SupervisedDeployFlowTests(unittest.TestCase):

    def run_flow(self, fail_at=""):

        source = SCRIPT.read_text(
            encoding="utf-8"
        )

        start = "# BEGIN SUPERVISED DEPLOY FLOW"
        end = "# END SUPERVISED DEPLOY FLOW"

        self.assertEqual(source.count(start), 1)
        self.assertEqual(source.count(end), 1)

        function = source.split(
            start, 1
        )[1].split(end, 1)[0]

        mocks = r'''
set -Eeuo pipefail

FAIL_AT="$1"
PROXY_CHECKS=0

record() {
    printf '%s\n' "$1" >&2
    [[ "$1" != "$FAIL_AT" ]]
}

log() {
    printf '%s\n' "$*"
}

verify_supervised_proxy() {

    PROXY_CHECKS=$((PROXY_CHECKS + 1))

    if [[ "$PROXY_CHECKS" == 1 ]]; then
        record proxy-before
    else
        record proxy-after
    fi
}

run_supervised_migration_phase() {
    record migration
}

run_supervised_cutover() {
    record cutover
}

commit_supervised_release() {
    record commit
}
'''

        command = (
            mocks
            + function
            + "\nrun_supervised_release\n"
        )

        return subprocess.run(
            [
                "bash",
                "-c",
                command,
                "qa-deploy",
                fail_at,
            ],
            cwd=ROOT,
            env={"PATH": "/usr/bin:/bin"},
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

    def assert_stops_at(self, step):

        result = self.run_flow(
            fail_at=step
        )

        self.assertNotEqual(
            result.returncode,
            0,
        )

        index = STEPS.index(step)

        self.assertEqual(
            result.stderr.splitlines(),
            STEPS[:index + 1],
        )

        self.assertNotIn(
            "SUPERVISED DEPLOY: PASS",
            result.stdout,
        )

    def test_01_successful_deploy(self):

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
            "SUPERVISED DEPLOY: PASS",
            result.stdout,
        )

    def test_02_stop_on_initial_proxy_failure(self):

        self.assert_stops_at("proxy-before")

    def test_03_stop_on_migration_failure(self):

        self.assert_stops_at("migration")

    def test_04_stop_on_cutover_failure(self):

        self.assert_stops_at("cutover")

    def test_05_stop_on_final_proxy_failure(self):

        self.assert_stops_at("proxy-after")

    def test_06_stop_on_commit_failure(self):

        self.assert_stops_at("commit")


if __name__ == "__main__":
    unittest.main(verbosity=2)
