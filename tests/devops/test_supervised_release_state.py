"""Pruebas del registro persistente de despliegue SJ."""

import importlib.util
import os
import stat
import tempfile
import unittest

from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]

MODULE_PATH = (
    ROOT
    / "scripts"
    / "deployment"
    / "supervised-release-state.py"
)

SPEC = importlib.util.spec_from_file_location(
    "supervised_release_state",
    MODULE_PATH,
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError(
        "No se pudo cargar el gestor de estado"
    )

module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class ReleaseStateTests(unittest.TestCase):

    def setUp(self):

        self.tmp = tempfile.TemporaryDirectory(
            prefix="sj-state-qa-"
        )

        self.addCleanup(self.tmp.cleanup)

        self.directory = Path(self.tmp.name)

        self.directory.chmod(0o700)

        self.recovery = (
            self.directory / "build-Ab123456"
        )

        self.recovery.mkdir(mode=0o700)

        self.state = module.ReleaseState(
            self.directory
        )

        self.metadata = {
            "previous": "a" * 40,
            "target": "b" * 40,
            "previous_image_id": (
                "sha256:" + "c" * 64
            ),
            "target_image_id": (
                "sha256:" + "d" * 64
            ),
            "db_container_id": "e" * 64,
            "backup": (
                "sj-daily-20261209T180506Z-Ab123456"
            ),
            "recovery_dir": str(self.recovery),
        }

    def initialize(self):

        return self.state.initialize(
            **self.metadata
        )

    def advance(self, *phases):

        for previous, target in zip(
            phases,
            phases[1:],
        ):
            self.state.advance(previous, target)

    def test_01_initial_state(self):

        data = self.initialize()

        self.assertEqual(
            data["phase"],
            "PREPARED"
        )

        self.assertEqual(
            data,
            self.state.read()
        )

        permissions = stat.S_IMODE(
            self.state.path.stat().st_mode
        )

        self.assertEqual(permissions, 0o600)

    def test_02_reject_existing_release(self):

        self.initialize()

        before = self.state.path.read_bytes()

        with self.assertRaises(FileExistsError):
            self.initialize()

        self.assertEqual(
            before,
            self.state.path.read_bytes()
        )

    def test_03_complete_release_path(self):

        self.initialize()

        self.advance(
            "PREPARED",
            "MIGRATION_STARTED",
            "MIGRATION_VERIFIED",
            "CUTOVER_STARTED",
            "WEB_VERIFIED",
            "COMMIT_STARTED",
            "COMMIT_VERIFIED",
        )

        self.assertEqual(
            self.state.read()["phase"],
            "COMMIT_VERIFIED"
        )

        self.assertTrue(self.state.path.exists())

    def test_04_reject_skipped_phase(self):

        self.initialize()

        with self.assertRaises(module.StateError):
            self.state.advance(
                "PREPARED",
                "CUTOVER_STARTED",
            )

        self.assertEqual(
            self.state.read()["phase"],
            "PREPARED"
        )

    def test_05_reject_incorrect_current_phase(self):

        self.initialize()

        with self.assertRaises(module.StateError):
            self.state.advance(
                "MIGRATION_STARTED",
                "MIGRATION_VERIFIED",
            )

    def test_06_rollback_path(self):

        self.initialize()

        self.advance(
            "PREPARED",
            "MIGRATION_STARTED",
            "MIGRATION_VERIFIED",
            "CUTOVER_STARTED",
            "ROLLBACK_STARTED",
            "ROLLBACK_VERIFIED",
        )

        self.assertEqual(
            self.state.read()["phase"],
            "ROLLBACK_VERIFIED"
        )

        self.assertTrue(self.state.path.exists())

    def test_07_recover_after_process_restart(self):

        self.initialize()

        self.state.advance(
            "PREPARED",
            "MIGRATION_STARTED",
        )

        restarted = module.ReleaseState(
            self.directory
        )

        self.assertEqual(
            restarted.read()["phase"],
            "MIGRATION_STARTED"
        )

    def test_08_failed_atomic_update(self):

        self.initialize()

        before = self.state.path.read_bytes()

        with patch.object(
            module.os,
            "replace",
            side_effect=OSError(
                "Simulated write failure"
            ),
        ):
            with self.assertRaises(OSError):
                self.state.advance(
                    "PREPARED",
                    "MIGRATION_STARTED",
                )

        self.assertEqual(
            before,
            self.state.path.read_bytes()
        )

        self.assertEqual(
            list(
                self.directory.glob(
                    ".release-state-*"
                )
            ),
            []
        )

    def test_09_reject_legacy_pending_release(self):

        content = "previous=legacy\n"

        self.state.path.write_text(
            content,
            encoding="utf-8",
        )

        self.state.path.chmod(0o600)

        with self.assertRaises(module.StateError):
            self.state.read()

        with self.assertRaises(FileExistsError):
            self.initialize()

        self.assertEqual(
            self.state.path.read_text(),
            content
        )

    def test_10_reject_invalid_sha(self):

        self.metadata["target"] = "invalid"

        with self.assertRaises(module.StateError):
            self.initialize()

        self.assertFalse(self.state.path.exists())

    def test_11_reject_invalid_recovery_path(self):

        self.metadata["recovery_dir"] = "/tmp"

        with self.assertRaises(module.StateError):
            self.initialize()

    def test_12_reject_insecure_permissions(self):

        self.initialize()

        os.chmod(self.state.path, 0o644)

        with self.assertRaises(module.StateError):
            self.state.read()

    def test_13_reject_symlink(self):

        destination = self.directory / "other"

        destination.write_text(
            "protected",
            encoding="utf-8",
        )

        self.state.path.symlink_to(destination)

        with self.assertRaises(OSError):
            self.state.read()

        with self.assertRaises(FileExistsError):
            self.initialize()

        self.assertEqual(
            destination.read_text(),
            "protected"
        )

    def test_14_reject_transition_after_completion(self):

        self.initialize()

        self.advance(
            "PREPARED",
            "MIGRATION_STARTED",
            "MIGRATION_VERIFIED",
            "CUTOVER_STARTED",
            "WEB_VERIFIED",
            "COMMIT_STARTED",
            "COMMIT_VERIFIED",
        )

        with self.assertRaises(module.StateError):
            self.state.advance(
                "COMMIT_VERIFIED",
                "ROLLBACK_STARTED",
            )

    def test_15_migration_failure_requires_review(self):

        self.initialize()

        self.state.advance(
            "PREPARED",
            "MIGRATION_STARTED",
        )

        with self.assertRaises(module.StateError):
            self.state.advance(
                "MIGRATION_STARTED",
                "ROLLBACK_STARTED",
            )

        self.assertEqual(
            self.state.read()["phase"],
            "MIGRATION_STARTED"
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
