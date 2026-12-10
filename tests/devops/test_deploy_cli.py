"""Pruebas de argumentos del orquestador SJ."""

import subprocess
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

SCRIPT = (
    ROOT
    / "scripts"
    / "deployment"
    / "deploy-vps.sh"
)


class DeployCliTests(unittest.TestCase):

    def assert_rejected(self, arguments, expected):

        result = subprocess.run(
            ["bash", str(SCRIPT), *arguments],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

        self.assertNotEqual(result.returncode, 0)

        self.assertIn(
            expected,
            result.stdout + result.stderr,
        )

    def test_01_reject_missing_supervised_sha(self):

        self.assert_rejected(
            ["--supervised-check"],
            "Se requiere --supervised-check SHA_COMPLETO",
        )

    def test_02_reject_short_sha(self):

        self.assert_rejected(
            ["--supervised-check", "d80f96a"],
            "SHA supervisado invalido",
        )

    def test_03_reject_invalid_sha(self):

        self.assert_rejected(
            ["--supervised-check", "z" * 40],
            "SHA supervisado invalido",
        )

    def test_04_reject_extra_supervised_argument(self):

        self.assert_rejected(
            [
                "--supervised-check",
                "a" * 40,
                "--force",
            ],
            "Se requiere --supervised-check SHA_COMPLETO",
        )

    def test_05_reject_extra_ordinary_argument(self):

        self.assert_rejected(
            ["--auto", "--force"],
            "Argumentos adicionales no autorizados",
        )

    def test_06_reject_unknown_mode(self):

        self.assert_rejected(
            ["--force"],
            "Modalidad de despliegue no autorizada",
        )

    def test_07_reject_missing_deployment_sha(self):

        self.assert_rejected(
            ["--supervised"],
            "Se requiere --supervised SHA_COMPLETO",
        )

    def test_08_reject_short_deployment_sha(self):

        self.assert_rejected(
            ["--supervised", "d80f96a"],
            "SHA supervisado invalido",
        )

    def test_09_reject_extra_deployment_argument(self):

        self.assert_rejected(
            ["--supervised", "a" * 40, "--force"],
            "Se requiere --supervised SHA_COMPLETO",
        )



    def test_10_reject_missing_recovery_sha(self):

        self.assert_rejected(
            ["--supervised-recover"],
            "Se requiere --supervised-recover SHA_COMPLETO",
        )

    def test_11_reject_invalid_recovery_sha(self):

        self.assert_rejected(
            ["--supervised-recover", "d80f96a"],
            "SHA supervisado invalido",
        )

    def test_12_reject_extra_recovery_argument(self):

        self.assert_rejected(
            ["--supervised-recover", "a" * 40, "--force"],
            "Se requiere --supervised-recover SHA_COMPLETO",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
