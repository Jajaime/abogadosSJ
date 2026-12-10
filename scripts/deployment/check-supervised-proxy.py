#!/usr/bin/env python3

"""Validacion de proxy confiable para SJ Abogados."""

import json
import os
import re
import subprocess


CADDY = "caddy-test-caddy-1"
WEB = "sj-web"
NETWORK = "sj-proxy"
PRIVATE_NETWORK = "sj-private"
HOST = "sj-demo.tunupadata.cl"

CADDYFILE = "/etc/caddy/Caddyfile"

ENVIRONMENT = {
    "PATH": "/usr/local/sbin:/usr/local/bin:"
            "/usr/sbin:/usr/bin:/sbin:/bin",
    "HOME": "/root",
}

# Configuracion autorizada exclusivamente para SJ.
# No modificar los sitios de Tunupa Data.

EXPECTED_SITE = b"""
sj-demo.tunupadata.cl {
    encode gzip

    header {
        X-Content-Type-Options nosniff
        Referrer-Policy strict-origin-when-cross-origin
        X-Frame-Options DENY
        Strict-Transport-Security "max-age=31536000"
        X-Robots-Tag "noindex, nofollow, noarchive"
        -Server
        -X-Powered-By
    }

    reverse_proxy sj-web:3000 {
        header_up X-SJ-Client-IP {http.request.remote.host}
    }
}
"""


class ProxyValidationError(Exception):
    """Configuracion de proxy no autorizada."""


def require(condition, message):

    if not condition:
        raise ProxyValidationError(message)


def docker_json(*arguments, payload=None):

    try:
        result = subprocess.run(
            [
                "docker",
                "--context",
                "default",
                *arguments,
            ],
            input=payload,
            capture_output=True,
            env=ENVIRONMENT,
            timeout=30,
            check=False,
        )

    except (OSError, subprocess.TimeoutExpired):
        raise ProxyValidationError(
            "Operacion Docker no confirmada"
        ) from None

    require(
        result.returncode == 0,
        "Consulta Docker rechazada",
    )

    require(
        len(result.stdout) <= 4 * 1024 * 1024,
        "Respuesta Docker demasiado grande",
    )

    try:
        return json.loads(result.stdout)

    except (ValueError, UnicodeError):
        raise ProxyValidationError(
            "Respuesta JSON invalida"
        ) from None


def inspect_one(*arguments):

    result = docker_json(*arguments)

    require(
        isinstance(result, list)
        and len(result) == 1
        and isinstance(result[0], dict),
        "Respuesta inspect inesperada",
    )

    return result[0]


def validate_topology(caddy, web, network):

    require(
        caddy["Name"] == "/" + CADDY
        and web["Name"] == "/" + WEB,
        "Identidad de contenedores incorrecta",
    )

    require(
        caddy["State"]["Running"] is True,
        "Caddy no operativo",
    )

    require(
        web["State"]["Running"] is True
        and web["State"]["Health"]["Status"]
            == "healthy",
        "Aplicacion web no saludable",
    )

    require(
        caddy["HostConfig"]["NetworkMode"] != "host"
        and web["HostConfig"]["NetworkMode"] != "host",
        "Modo de red host no autorizado",
    )

    require(
        not web["HostConfig"].get("PortBindings")
        and not web["HostConfig"].get("PublishAllPorts"),
        "Aplicacion web expuesta directamente",
    )

    caddy_ports = (
        caddy["HostConfig"].get("PortBindings") or {}
    )

    require(
        not caddy_ports.get("2019/tcp"),
        "API administrativa Caddy publicada",
    )

    require(
        network["Name"] == NETWORK
        and network["Driver"] == "bridge",
        "Red proxy no autorizada",
    )

    require(
        set(network["Containers"])
        == {caddy["Id"], web["Id"]},
        "Miembros de red proxy inesperados",
    )

    require(
        NETWORK in caddy["NetworkSettings"]["Networks"],
        "Caddy fuera de red proxy",
    )

    require(
        set(web["NetworkSettings"]["Networks"])
        == {NETWORK, PRIVATE_NETWORK},
        "Redes de aplicacion inesperadas",
    )


def validate_admin(config):

    admin = config.get("admin") or {}

    require(
        not admin.get("disabled"),
        "API administrativa deshabilitada",
    )

    require(
        admin.get("listen", "localhost:2019")
        in (
            "localhost:2019",
            "127.0.0.1:2019",
            "[::1]:2019",
        ),
        "API administrativa fuera de loopback",
    )


def find_site_route(config):

    servers = config["apps"]["http"]["servers"]

    matches = []

    for server in servers.values():

        routes = server.get("routes", [])

        for position, route in enumerate(routes):

            for matcher in route.get("match", []):

                hosts = matcher.get("host", [])

                if HOST in hosts:

                    matches.append(
                        (
                            server,
                            routes,
                            position,
                            route,
                        )
                    )

    require(
        len(matches) == 1,
        "Ruta SJ ausente o duplicada",
    )

    server, routes, position, route = matches[0]

    require(
        server.get("listen") == [":443"],
        "Listener HTTPS inesperado",
    )

    require(
        route.get("match") == [{"host": [HOST]}],
        "Matcher SJ no autorizado",
    )

    require(
        route.get("terminal") is True,
        "Ruta SJ no terminal",
    )

    # Rechazar rutas anteriores que pudieran capturar
    # solicitudes destinadas a SJ Abogados.

    for earlier in routes[:position]:

        matchers = earlier.get("match", [])

        require(
            bool(matchers),
            "Ruta anterior sin restricciones",
        )

        for matcher in matchers:

            hosts = matcher.get("host", [])

            require(
                bool(hosts)
                and all(
                    re.fullmatch(
                        r"[a-zA-Z0-9.-]+", host
                    )
                    and host.lower() != HOST
                    for host in hosts
                ),
                "Ruta anterior potencialmente conflictiva",
            )

    return route


def validate_config(active, stored, expected):

    require(
        isinstance(active, dict)
        and isinstance(stored, dict)
        and isinstance(expected, dict),
        "Configuracion JSON invalida",
    )

    require(
        active == stored,
        "Configuracion activa distinta del Caddyfile",
    )

    validate_admin(active)

    active_route = find_site_route(active)

    expected_route = find_site_route(expected)

    require(
        active_route == expected_route,
        "Ruta SJ distinta de configuracion autorizada",
    )


def execute():

    caddy = inspect_one(
        "inspect",
        "--type",
        "container",
        CADDY,
    )

    web = inspect_one(
        "inspect",
        "--type",
        "container",
        WEB,
    )

    network = inspect_one(
        "network",
        "inspect",
        NETWORK,
    )

    validate_topology(caddy, web, network)

    # Leer configuracion realmente cargada.
    # No imprimir su contenido.

    active = docker_json(
        "exec",
        CADDY,
        "wget",
        "-q",
        "-O",
        "-",
        "http://127.0.0.1:2019/config/",
    )

    # Adaptar configuracion almacenada.
    # No ejecutar reload.

    stored = docker_json(
        "exec",
        CADDY,
        "caddy",
        "adapt",
        "--config",
        CADDYFILE,
        "--adapter",
        "caddyfile",
    )

    # Adaptar referencia autorizada utilizando
    # exactamente la misma version de Caddy.

    expected = docker_json(
        "exec",
        "-i",
        CADDY,
        "caddy",
        "adapt",
        "--config",
        "-",
        "--adapter",
        "caddyfile",
        payload=EXPECTED_SITE,
    )

    validate_config(
        active,
        stored,
        expected,
    )

    # Confirmar que la configuracion activa no cambio
    # durante las comprobaciones.

    final = docker_json(
        "exec",
        CADDY,
        "wget",
        "-q",
        "-O",
        "-",
        "http://127.0.0.1:2019/config/",
    )

    require(
        final == active,
        "Configuracion Caddy cambio durante validacion",
    )

    print("OK: Red proxy exclusiva")
    print("OK: Aplicacion sin puertos publicados")
    print("OK: API administrativa restringida")
    print("OK: Configuracion activa y almacenada coinciden")
    print("OK: Ruta HTTPS SJ autorizada")
    print("OK: Cabecera IP configurada para reemplazo")
    print("RESULTADO SUPERVISED PROXY: PASS")


def main():

    try:
        require(
            os.geteuid() == 0,
            "Ejecutar mediante orquestador autorizado",
        )

        execute()

    except ProxyValidationError as error:

        print(f"ERROR: {error}")

        return 1

    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
    ):

        print("ERROR: Validacion Caddy no confirmada")

        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
