"""Pruebas aisladas del ejecutor PostgreSQL SJ."""

import importlib.util
import unittest

from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]

SPEC = importlib.util.spec_from_file_location(
    "supervised_db",
    ROOT / "scripts/deployment/run-supervised-db.py",
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError(
        "No se pudo cargar ejecutor PostgreSQL"
    )

module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class SupervisedDatabaseTests(unittest.TestCase):

    def setUp(self):
        self.db_id = "a" * 64
        self.web_id = "b" * 64
        self.old_id = "sha256:" + "c" * 64
        self.target_id = "sha256:" + "d" * 64

        self.db = {
            "Id": self.db_id,
            "Name": "/sj-db",
            "Image": "sha256:" + "e" * 64,
            "State": {
                "Running": True,
                "Health": {"Status": "healthy"},
            },
            "HostConfig": {
                "PortBindings": {},
            },
            "Config": {
                "Env": [
                    "POSTGRES_USER=sj_abogados_admin",
                    "POSTGRES_DB=sj_abogados",
                    "POSTGRES_PASSWORD=qa-only-admin",
                ],
            },
            "NetworkSettings": {
                "Networks": {
                    "sj-private": {
                        "Aliases": ["db"],
                    },
                },
            },
        }

        self.web = {
            "Id": self.web_id,
            "Name": "/sj-web",
            "Image": self.old_id,
            "State": {
                "Running": True,
                "Health": {"Status": "healthy"},
            },
            "HostConfig": {
                "PortBindings": {},
            },
            "Config": {
                "Env": [
                    "DATABASE_URL="
                    "postgresql://sj_abogados_user:"
                    "qa%40password@db:5432/"
                    "sj_abogados?schema=public",
                ],
            },
            "NetworkSettings": {
                "Networks": {
                    "sj-private": {},
                    "sj-proxy": {},
                },
            },
        }

        self.network = {
            "Name": "sj-private",
            "Internal": True,
            "Driver": "bridge",
            "Containers": {
                self.db_id: {},
                self.web_id: {},
            },
        }

        self.pending = {
            "mode": "supervised",
            "phase": "MIGRATION_STARTED",
            "db_container_id": self.db_id,
            "previous_image_id": self.old_id,
            "target_image_id": self.target_id,
        }

    def topology(self):
        module.validate_topology(
            self.db,
            self.web,
            self.network,
            self.db_id,
            self.old_id,
        )

    def pending(self):
        module.validate_pending(
            self.pending,
            self.db_id,
            self.old_id,
            self.target_id,
        )

    def test_01_admin_credentials(self):
        self.assertEqual(
            module.admin_password(self.db),
            "qa-only-admin",
        )

    def test_02_runtime_credentials_decoded(self):
        self.assertEqual(
            module.runtime_password(self.web),
            "qa@password",
        )

    def test_03_reject_duplicate_password(self):
        self.db["Config"]["Env"].append(
            "POSTGRES_PASSWORD=another"
        )

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            module.admin_password(self.db)

    def test_04_reject_wrong_database_host(self):
        self.web["Config"]["Env"][0] = (
            "DATABASE_URL="
            "postgresql://sj_abogados_user:"
            "test@other:5432/sj_abogados?schema=public"
        )

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            module.runtime_password(self.web)

    def test_05_reject_invalid_passwords(self):
        for password in ("", "abc\n", "abc\0"):
            with self.assertRaises(
                module.DatabaseOperationError
            ):
                module.validate_password(password)

    def test_06_accept_valid_topology(self):
        self.topology()

    def test_07_reject_replaced_database(self):
        self.db["Id"] = "f" * 64

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            self.topology()

    def test_08_reject_public_network(self):
        self.network["Internal"] = False

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            self.topology()

    def test_09_reject_extra_network_member(self):
        self.network["Containers"]["f" * 64] = {}

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            self.topology()

    def test_10_reject_published_ports(self):
        self.web["HostConfig"]["PortBindings"] = {
            "3000/tcp": [
                {"HostPort": "3000"}
            ]
        }

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            self.topology()

    def test_11_accept_authorized_phase(self):
        module.validate_pending(
            self.pending,
            self.db_id,
            self.old_id,
            self.target_id,
        )

    def test_12_reject_unauthorized_phase(self):
        self.pending["phase"] = "PREPARED"

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            module.validate_pending(
                self.pending,
                self.db_id,
                self.old_id,
                self.target_id,
            )

    def test_13_reject_inconsistent_target(self):
        self.pending["target_image_id"] = (
            "sha256:" + "f" * 64
        )

        with self.assertRaises(
            module.DatabaseOperationError
        ):
            module.validate_pending(
                self.pending,
                self.db_id,
                self.old_id,
                self.target_id,
            )

    def test_14_credentials_only_in_stdin(self):
        temporary_id = "f" * 64
        secret = b"qa-only-secret"

        with patch.object(
            module,
            "docker",
            side_effect=[
                temporary_id.encode(),
                b"PASS\n",
                b"",
            ],
        ) as mocked:

            with patch.object(
                module,
                "inspect_object",
                return_value={
                    "State": {
                        "Running": False,
                        "ExitCode": 0,
                    }
                },
            ):
                module.run_temporary(
                    self.target_id,
                    "node",
                    ["test.cjs"],
                    secret,
                    "1000:1000",
                    "1024m",
                )

        calls = mocked.call_args_list

        self.assertEqual(
            calls[1].kwargs["payload"],
            secret,
        )

        for call in calls:
            self.assertNotIn(
                secret.decode(),
                str(call.args),
            )

        self.assertEqual(
            calls[2].args,
            (
                "rm",
                "--force",
                "--volumes",
                temporary_id,
            ),
        )

    def test_15_cleanup_after_failure(self):
        temporary_id = "f" * 64

        with patch.object(
            module,
            "docker",
            side_effect=[
                temporary_id.encode(),
                module.DatabaseOperationError(
                    "Simulated execution failure"
                ),
                b"",
            ],
        ) as mocked:

            with self.assertRaises(
                module.DatabaseOperationError
            ):
                module.run_temporary(
                    self.target_id,
                    "node",
                    ["test.cjs"],
                    b"qa-only-secret",
                    "1000:1000",
                    "1024m",
                )

        self.assertEqual(
            mocked.call_args_list[-1].args,
            (
                "rm",
                "--force",
                "--volumes",
                temporary_id,
            ),
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
