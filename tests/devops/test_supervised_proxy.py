"""Pruebas aisladas del validador Caddy SJ."""

import copy
import importlib.util
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

SPEC = importlib.util.spec_from_file_location(
    "supervised_proxy",
    ROOT / "scripts/deployment/check-supervised-proxy.py",
)

if SPEC is None or SPEC.loader is None:
    raise RuntimeError(
        "No se pudo cargar validador Caddy"
    )

module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class SupervisedProxyTests(unittest.TestCase):

    def setUp(self):

        self.proxy = {
            "handler": "reverse_proxy",
            "upstreams": [
                {"dial": "sj-web:3000"},
            ],
            "headers": {
                "request": {
                    "set": {
                        "X-Sj-Client-Ip": [
                            "{http.request.remote.host}"
                        ],
                    },
                },
            },
        }

        self.route = {
            "match": [
                {
                    "host": [
                        module.HOST,
                    ],
                },
            ],
            "handle": [
                {
                    "handler": "subroute",
                    "routes": [
                        {
                            "handle": [
                                self.proxy,
                            ],
                        },
                    ],
                },
            ],
            "terminal": True,
        }

        self.server = {
            "listen": [":443"],
            "routes": [self.route],
        }

        self.active = {
            "apps": {
                "http": {
                    "servers": {
                        "srv0": self.server,
                    },
                },
            },
        }

        self.expected = copy.deepcopy(
            self.active
        )

        self.caddy = {
            "Id": "a" * 64,
            "Name": "/" + module.CADDY,
            "State": {
                "Running": True,
            },
            "HostConfig": {
                "NetworkMode": "caddy-test_default",
                "PortBindings": {
                    "443/tcp": [
                        {"HostPort": "443"},
                    ],
                },
            },
            "NetworkSettings": {
                "Networks": {
                    "sj-proxy": {},
                    "tunupa-proxy": {},
                },
            },
        }

        self.web = {
            "Id": "b" * 64,
            "Name": "/sj-web",
            "State": {
                "Running": True,
                "Health": {
                    "Status": "healthy",
                },
            },
            "HostConfig": {
                "NetworkMode": "sj-private",
                "PortBindings": {},
            },
            "NetworkSettings": {
                "Networks": {
                    "sj-proxy": {},
                    "sj-private": {},
                },
            },
        }

        self.network = {
            "Name": "sj-proxy",
            "Driver": "bridge",
            "Containers": {
                self.caddy["Id"]: {},
                self.web["Id"]: {},
            },
        }

    def config(self):

        module.validate_config(
            self.active,
            copy.deepcopy(self.active),
            self.expected,
        )

    def topology(self):

        module.validate_topology(
            self.caddy,
            self.web,
            self.network,
        )

    def test_01_accept_authorized_configuration(self):

        self.config()
        self.topology()

    def test_02_reject_unloaded_configuration(self):

        stored = copy.deepcopy(self.active)

        stored["admin"] = {
            "listen": "localhost:2019",
        }

        with self.assertRaises(
            module.ProxyValidationError
        ):
            module.validate_config(
                self.active,
                stored,
                self.expected,
            )

    def test_03_reject_missing_client_ip_header(self):

        self.proxy.pop("headers")

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_04_reject_user_controlled_ip(self):

        self.proxy["headers"]["request"]["set"][
            "X-Sj-Client-Ip"
        ] = ["{http.request.header.X-Forwarded-For}"]

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_05_reject_header_append(self):

        request = self.proxy["headers"]["request"]

        request["add"] = request.pop("set")

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_06_reject_wrong_upstream(self):

        self.proxy["upstreams"][0]["dial"] = (
            "other-web:3000"
        )

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_07_reject_duplicate_site(self):

        self.server["routes"].append(
            copy.deepcopy(self.route)
        )

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_08_reject_nonterminal_route(self):

        self.route["terminal"] = False

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_09_reject_conflicting_earlier_route(self):

        self.server["routes"].insert(
            0,
            {
                "match": [
                    {"host": ["*.tunupadata.cl"]},
                ],
            },
        )

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_10_allow_separate_host_route(self):

        self.server["routes"].insert(
            0,
            {
                "match": [
                    {"host": ["tunupadata.cl"]},
                ],
            },
        )

        self.config()

    def test_11_reject_public_admin_listener(self):

        self.active["admin"] = {
            "listen": "0.0.0.0:2019",
        }

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.config()

    def test_12_reject_published_web_port(self):

        self.web["HostConfig"]["PortBindings"] = {
            "3000/tcp": [
                {"HostPort": "3000"},
            ],
        }

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.topology()

    def test_13_reject_published_admin_port(self):

        self.caddy["HostConfig"]["PortBindings"][
            "2019/tcp"
        ] = [{"HostPort": "2019"}]

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.topology()

    def test_14_reject_extra_network_member(self):

        self.network["Containers"]["c" * 64] = {}

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.topology()

    def test_15_reject_unhealthy_web(self):

        self.web["State"]["Health"]["Status"] = (
            "unhealthy"
        )

        with self.assertRaises(
            module.ProxyValidationError
        ):
            self.topology()


if __name__ == "__main__":
    unittest.main(verbosity=2)
