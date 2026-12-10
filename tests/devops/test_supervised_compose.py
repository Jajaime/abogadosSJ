"""Pruebas de validacion estructural Docker Compose."""

import copy
import importlib.util
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

MODULE_PATH = (
    ROOT
    / "scripts"
    / "deployment"
    / "check-supervised-compose.py"
)

SPEC = importlib.util.spec_from_file_location(
    "supervised_compose",
    MODULE_PATH,
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError(
        "No se pudo cargar el validador Compose"
    )

policy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(policy)


class SupervisedComposeTests(unittest.TestCase):

    def setUp(self):

        self.old_tag = "a" * 12
        self.target_tag = "b" * 12

        self.old = {
            "name": "sj-app",
            "services": {
                "db": {
                    "image": "postgres:16-alpine",
                    "environment": {
                        "POSTGRES_DB": "sj_abogados",
                    },
                    "volumes": [
                        {
                            "source": "postgres_data",
                            "target": "/var/lib/postgresql/data",
                        }
                    ],
                },
                "web": {
                    "image": f"sj-web:{self.old_tag}",
                    "environment": {
                        "NODE_ENV": "production",
                        "JWT_ISSUER": "sj-abogados",
                    },
                    "mem_limit": "1073741824",
                },
            },
            "networks": {
                "private": {
                    "internal": True,
                },
                "proxy": {
                    "external": True,
                },
            },
            "volumes": {
                "postgres_data": {
                    "name": "sj-postgres",
                }
            },
        }

        self.new = copy.deepcopy(self.old)

        web = self.new["services"]["web"]

        web["image"] = f"sj-web:{self.target_tag}"

        web["environment"][
            "LOGIN_RATE_LIMIT_SECRET"
        ] = "c" * 64

    def validate(self):
        policy.validate_transition(
            self.old,
            self.new,
            self.old_tag,
            self.target_tag,
        )

    def assert_rejected(self):
        with self.assertRaises(
            policy.ComposeValidationError
        ):
            self.validate()

    def test_01_accepts_authorized_transition(self):
        self.validate()

    def test_02_rejects_published_ports(self):
        self.new["services"]["web"]["ports"] = [
            {"target": 3000, "published": "3000"}
        ]

        self.assert_rejected()

    def test_03_rejects_database_image_change(self):
        self.new["services"]["db"]["image"] = (
            "postgres:17-alpine"
        )

        self.assert_rejected()

    def test_04_rejects_network_change(self):
        self.new["networks"]["private"]["internal"] = False

        self.assert_rejected()

    def test_05_rejects_volume_change(self):
        self.new["volumes"]["postgres_data"]["name"] = (
            "other-volume"
        )

        self.assert_rejected()

    def test_06_rejects_extra_environment_change(self):
        self.new["services"]["web"]["environment"][
            "JWT_ISSUER"
        ] = "different-issuer"

        self.assert_rejected()

    def test_07_rejects_invalid_hmac(self):
        self.new["services"]["web"]["environment"][
            "LOGIN_RATE_LIMIT_SECRET"
        ] = "INVALID"

        self.assert_rejected()

    def test_08_rejects_unexpected_image(self):
        self.new["services"]["web"]["image"] = (
            "sj-web:latest"
        )

        self.assert_rejected()

    def test_09_rejects_resource_change(self):
        self.new["services"]["web"]["mem_limit"] = (
            "2147483648"
        )

        self.assert_rejected()

    def test_10_rejects_additional_service(self):
        self.new["services"]["extra"] = {
            "image": "alpine"
        }

        self.assert_rejected()

    def test_11_rejects_missing_hmac(self):
        del self.new["services"]["web"]["environment"][
            "LOGIN_RATE_LIMIT_SECRET"
        ]

        self.assert_rejected()

    def test_12_preserves_original_configurations(self):
        old_before = copy.deepcopy(self.old)
        new_before = copy.deepcopy(self.new)

        self.validate()

        self.assertEqual(self.old, old_before)
        self.assertEqual(self.new, new_before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
