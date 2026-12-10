"""Pruebas de preparacion del estado supervisado."""

import hashlib
import importlib.util
import tempfile
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

MODULE_PATH = (
    ROOT
    / "scripts"
    / "deployment"
    / "prepare-supervised-state.py"
)

SPEC = importlib.util.spec_from_file_location(
    "supervised_preparation",
    MODULE_PATH,
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError("No se pudo cargar el preparador")

module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class SupervisedPreparationTests(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(
            prefix="sj-preparation-qa-"
        )

        self.addCleanup(self.tmp.cleanup)

        self.state = Path(self.tmp.name)
        self.state.chmod(0o700)

        self.recovery = self.state / "build-Ab123456"
        self.recovery.mkdir(mode=0o700)

        self.before = self.recovery / "state-before"
        self.before.mkdir(mode=0o700)

        self.old_sha = "a" * 40
        self.old_id = "sha256:" + "c" * 64
        self.db_id = "e" * 64

        self.values = {
            "current.sha": self.old_sha,
            "previous.sha": "b" * 40,
            "current.image-id": self.old_id,
            "previous.image-id": "sha256:" + "d" * 64,
            "last-backup": (
                "sj-daily-20261209T180506Z-Ab123456"
            ),
            "compose.vps-app.yaml": "old compose",
        }

        for name, value in self.values.items():
            self.write(
                self.state / name,
                value,
            )

        self.write(
            self.recovery / "compose.old.yaml",
            "old compose",
        )

        self.write(
            self.recovery / "compose.new.yaml",
            "new compose",
        )

    @staticmethod
    def write(path, value):
        path.write_text(
            value + "\n",
            encoding="utf-8",
        )
        path.chmod(0o600)

    def prepare(self):
        return module.prepare(
            self.state,
            self.recovery,
            self.old_sha,
            self.old_id,
            self.db_id,
        )

    def test_01_prepare_valid_release(self):
        self.assertEqual(
            self.prepare(),
            8,
        )

        self.assertEqual(
            (
                self.recovery / "db.container-id"
            ).read_text().strip(),
            self.db_id,
        )

    def test_02_verify_manifest(self):
        self.prepare()

        manifest = (
            self.recovery / "SHA256SUMS"
        ).read_text().splitlines()

        self.assertEqual(len(manifest), 8)

        for line in manifest:
            expected, name = line.split("  ", 1)

            actual = hashlib.sha256(
                (self.recovery / name).read_bytes()
            ).hexdigest()

            self.assertEqual(actual, expected)

    def test_03_preserve_original_state(self):
        self.prepare()

        for name, value in self.values.items():
            self.assertEqual(
                (self.state / name).read_text(),
                value + "\n",
            )

    def test_04_reject_modified_compose(self):
        self.write(
            self.state / "compose.vps-app.yaml",
            "unexpected compose",
        )

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()

    def test_05_reject_inconsistent_image(self):
        self.old_id = "sha256:" + "f" * 64

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()

    def test_06_reject_invalid_db_identity(self):
        self.db_id = "invalid"

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()

    def test_07_reject_pending_release(self):
        self.write(
            self.state / "pending-release",
            "existing operation",
        )

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()

    def test_08_reject_insecure_permissions(self):
        (self.state / "current.sha").chmod(0o644)

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()

    def test_09_reject_symlink(self):
        target = self.state / "current.sha"
        target.unlink()

        target.symlink_to(
            self.state / "previous.sha"
        )

        with self.assertRaises(OSError):
            self.prepare()

    def test_10_reject_overwrite(self):
        self.prepare()

        with self.assertRaises(
            module.PreparationError
        ):
            self.prepare()


if __name__ == "__main__":
    unittest.main(verbosity=2)
