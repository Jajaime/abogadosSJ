#!/usr/bin/env python3

"""Integracion HTTPS y rate limiting mediante Caddy real.

Se ejecuta desde qa_supervised_db.py.
Utiliza exclusivamente infraestructura temporal QA.
"""

import hashlib
import hmac
import importlib.util
import ipaddress
import json
import os
import secrets
import time

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

HOST = "sj-demo.tunupadata.cl"


HTTP_CLIENT = r'''
const fs = require("node:fs");
const https = require("node:https");

const input = JSON.parse(
    fs.readFileSync(0, "utf8")
);

const body = input.body === null
    ? null
    : JSON.stringify(input.body);

const headers = {
    ...input.headers,
    "Connection": "close"
};

if (body !== null) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = Buffer.byteLength(body);
}

const request = https.request(
    {
        hostname: input.host,
        port: 443,
        path: input.path,
        method: input.method,
        ca: input.ca,
        rejectUnauthorized: true,
        headers,
        agent: false,
        timeout: 10000
    },
    response => {
        response.resume();

        response.on("end", () => {
            console.log(JSON.stringify({
                status: response.statusCode,
                retryAfter:
                    response.headers["retry-after"] || null,
                cacheControl:
                    response.headers["cache-control"] || null
            }));
        });
    }
);

request.on("timeout", () => {
    request.destroy();
});

request.on("error", () => {
    process.exitCode = 1;
});

if (body !== null) {
    request.write(body);
}

request.end();
'''


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def load_validator():

    path = (
        ROOT
        / "scripts/deployment"
        / "check-supervised-proxy.py"
    )

    spec = importlib.util.spec_from_file_location(
        "qa_proxy_validator",
        path,
    )

    require(
        spec is not None and spec.loader is not None,
        "Validador no disponible",
    )

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    return module


def rate_key(secret, scope, identifier):

    return hmac.new(
        bytes.fromhex(secret),
        f"{scope}:{identifier}".encode(),
        hashlib.sha256,
    ).hexdigest()


def run_proxy_qa(
    *,
    docker,
    sql,
    wait_healthy,
    directory,
    label,
    suffix,
    db,
    web,
    private,
    proxy,
    target_id,
    web_env,
    db_id,
    web_id,
):

    require(
        label == (
            f"sj-abogados.purpose=wrapper-qa-{suffix}"
        )
        and web == f"sj-qa-web-{suffix}"
        and db == f"sj-qa-db-{suffix}"
        and private == f"sj-qa-private-{suffix}"
        and proxy == f"sj-qa-proxy-{suffix}",
        "Infraestructura QA no autorizada",
    )

    caddy = f"sj-qa-caddy-{suffix}"
    ingress = f"sj-qa-ingress-{suffix}"

    client_a = f"sj-qa-client-a-{suffix}"
    client_b = f"sj-qa-client-b-{suffix}"

    secret = secrets.token_hex(32)

    validator = load_validator()

    # No descargar una nueva imagen Caddy.
    # Utilizar la imagen local existente.

    caddy_image = docker(
        "inspect",
        "--format", "{{.Image}}",
        "gestor-motores-caddy",
    ).decode().strip()

    version = docker(
        "run", "--rm",
        "--network", "none",
        "--pull", "never",
        "--entrypoint", "caddy",
        caddy_image,
        "version",
    ).decode().strip()

    print(f"Caddy QA: {version}")

    # Confirmar que el contenedor anterior es
    # exactamente el que creo este laboratorio.

    previous = json.loads(
        docker("inspect", web_id)
    )[0]

    label_name, label_value = label.split("=", 1)

    require(
        previous["Name"] == "/" + web
        and previous["Config"]["Labels"].get(
            label_name
        ) == label_value,
        "Contenedor anterior no pertenece a QA",
    )

    docker("rm", "-f", "-v", web_id)

    print("=== Iniciando aplicacion nueva ===")

    candidate_env = {
        **web_env,
        "LOGIN_RATE_LIMIT_SECRET": secret,
    }

    docker(
        "run", "-d",
        "--name", web,
        "--network", private,
        "--label", label,
        "--restart", "no",
        "--pull", "never",
        "--memory", "1024m",
        "--cpus", "1.0",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges:true",
        "--health-cmd",
        """node -e "fetch('http://127.0.0.1:3000/auth/login').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))" """,
        "--health-interval", "3s",
        "--health-retries", "30",
        "-e", "NODE_ENV=production",
        "-e", "DATABASE_URL",
        "-e", "JWT_SECRETS",
        "-e", "LOGIN_RATE_LIMIT_SECRET",
        "-e", "JWT_CURRENT_KID=qa",
        "-e", "JWT_ISSUER=sj-abogados-qa",
        "-e", "JWT_AUDIENCE=sj-abogados-qa",
        "-e", "JWT_ACCESS_TOKEN_TTL=15m",
        "-e", "JWT_REFRESH_TOKEN_TTL=7d",
        "-e", "JWT_SESSION_REFRESH_TOKEN_TTL=1d",
        "-e", "JWT_CLOCK_TOLERANCE=60s",
        target_id,
        env=candidate_env,
    )

    docker(
        "network", "connect",
        "--alias", "sj-web",
        proxy, web,
    )

    wait_healthy(web)

    require(
        docker(
            "inspect",
            "--format", "{{.Image}}",
            web,
        ).decode().strip() == target_id,
        "Imagen candidata incorrecta",
    )

    # Red de clientes separada del backend.

    docker(
        "network", "create",
        "--internal",
        "--label", label,
        ingress,
    )

    # Misma configuracion autorizada para SJ,
    # pero usando una CA interna de QA.

    marker = b"sj-demo.tunupadata.cl {"

    require(
        validator.EXPECTED_SITE.count(marker) == 1,
        "Configuracion esperada inesperada",
    )

    configuration = validator.EXPECTED_SITE.replace(
        marker,
        marker + b"\n    tls internal",
        1,
    )

    caddyfile = directory / "Caddyfile.qa"
    caddyfile.write_bytes(configuration)
    caddyfile.chmod(0o644)

    docker(
        "run", "-d",
        "--name", caddy,
        "--network", ingress,
        "--network-alias", HOST,
        "--label", label,
        "--restart", "no",
        "--pull", "never",
        "--memory", "256m",
        "--cpus", "0.5",
        "--tmpfs", "/data:rw,size=64m",
        "--tmpfs", "/config:rw,size=16m",
        "--mount",
        f"type=bind,src={caddyfile},"
        "dst=/etc/caddy/Caddyfile,readonly",
        "--entrypoint", "caddy",
        caddy_image,
        "run",
        "--config", "/etc/caddy/Caddyfile",
        "--adapter", "caddyfile",
    )

    docker(
        "network", "connect",
        proxy, caddy,
    )

    for client in (client_a, client_b):

        docker(
            "run", "-d",
            "--name", client,
            "--network", ingress,
            "--label", label,
            "--restart", "no",
            "--pull", "never",
            "--memory", "128m",
            "--cpus", "0.25",
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges:true",
            "--entrypoint", "node",
            target_id,
            "-e",
            "setInterval(() => {}, 60000)",
        )

    def client_ip(container):

        info = json.loads(
            docker("inspect", container)
        )[0]

        networks = info[
            "NetworkSettings"
        ]["Networks"]

        require(
            set(networks) == {ingress},
            "Cliente con acceso a redes backend",
        )

        return str(
            ipaddress.IPv4Address(
                networks[ingress]["IPAddress"]
            )
        )

    ip_a = client_ip(client_a)
    ip_b = client_ip(client_b)

    require(
        ip_a != ip_b,
        "Los clientes tienen la misma IP",
    )

    # Obtener exclusivamente el certificado publico
    # de la CA temporal. No obtener su clave privada.

    ca = None

    for _ in range(30):
        try:
            ca = docker(
                "exec", caddy,
                "cat",
                "/data/caddy/pki/authorities/local/root.crt",
            ).decode()

            if "BEGIN CERTIFICATE" in ca:
                break

        except RuntimeError:
            pass

        time.sleep(1)

    require(
        ca is not None
        and "BEGIN CERTIFICATE" in ca,
        "Certificado QA no disponible",
    )

    def request(
        client,
        path,
        method="GET",
        body=None,
        headers=None,
    ):

        payload = json.dumps({
            "host": HOST,
            "path": path,
            "method": method,
            "body": body,
            "headers": headers or {},
            "ca": ca,
        }).encode()

        output = docker(
            "exec", "-i",
            client,
            "node", "-e", HTTP_CLIENT,
            payload=payload,
            timeout=20,
        )

        return json.loads(output)

    # Esperar a que HTTPS y el upstream esten listos.

    for _ in range(30):

        try:
            if request(
                client_a, "/auth/login"
            )["status"] == 200:
                break

        except RuntimeError:
            pass

        time.sleep(1)

    else:
        raise RuntimeError(
            "Caddy HTTPS QA no disponible"
        )

    print("=== PROXY-QA-01: Validador real ===")

    validator.CADDY = caddy
    validator.WEB = web
    validator.NETWORK = proxy
    validator.PRIVATE_NETWORK = private

    validator.ENVIRONMENT = {
        "PATH": os.environ["PATH"],
        "HOME": str(Path.home()),
    }

    validator.execute()

    print("PASS: Configuracion activa Caddy autorizada")

    print("=== PROXY-QA-02: Acceso HTTPS ===")

    require(
        request(
            client_a, "/auth/login"
        )["status"] == 200,
        "Login HTTPS no disponible",
    )

    require(
        request(
            client_a, "/api/demandas"
        )["status"] == 401,
        "API protegida inesperadamente accesible",
    )

    print("PASS: Login 200 y API protegida 401")

    require(
        sql(
            'SELECT COUNT(*) '
            'FROM public."LoginRateLimit";'
        ) == "0",
        "Contadores iniciales no vacios",
    )

    forged_ips = []

    def login(client, email, fake_ip=None):

        headers = {}

        if fake_ip is not None:

            forged_ips.append(fake_ip)

            headers = {
                "X-SJ-Client-IP": fake_ip,
                "X-Forwarded-For": fake_ip,
            }

        return request(
            client,
            "/api/login",
            method="POST",
            body={
                "email": email,
                "password": "qa-only-invalid-password",
                "remember": False,
            },
            headers=headers,
        )

    def expect_status(result, status):

        require(
            result["status"] == status,
            f"HTTP esperado {status}, "
            f"recibido {result['status']}",
        )

        require(
            "no-store" in (
                result["cacheControl"] or ""
            ).lower(),
            "Cache-Control incorrecto",
        )

        if status == 429:

            retry = result["retryAfter"]

            require(
                retry is not None
                and retry.isdigit()
                and 1 <= int(retry) <= 900,
                "Retry-After invalido",
            )

    print("=== PROXY-QA-03: Limite de cuenta ===")

    account = "qa-blocked@example.invalid"

    for attempt in range(1, 6):

        result = login(
            client_a,
            account,
            f"198.51.100.{attempt}",
        )

        expect_status(result, 401)

        print(f"Intento {attempt}: HTTP 401")

    print("PASS: Cinco intentos admitidos")

    print("=== PROXY-QA-04: Cuenta bloqueada ===")

    result = login(
        client_a,
        account,
        "198.51.100.6",
    )

    expect_status(result, 429)

    print(
        "PASS: Sexto intento HTTP 429; "
        f"Retry-After={result['retryAfter']}"
    )

    print("=== PROXY-QA-05: Limite por IP ===")

    # Ya se consumieron seis intentos por IP.
    # Usar cuentas distintas para aislar el limite IP.

    for attempt in range(7, 21):

        result = login(
            client_a,
            f"qa-ip-{attempt}@example.invalid",
            f"198.51.100.{attempt}",
        )

        expect_status(result, 401)

    result = login(
        client_a,
        "qa-ip-21@example.invalid",
        "198.51.100.21",
    )

    expect_status(result, 429)

    print("PASS: Intento 21 bloqueado por IP")

    print("=== PROXY-QA-06: Segundo cliente ===")

    expect_status(
        login(
            client_b,
            "qa-independent@example.invalid",
            "198.51.100.22",
        ),
        401,
    )

    # La cuenta bloqueada sigue bloqueada
    # aunque cambie la direccion IP.

    expect_status(
        login(
            client_b,
            account,
            "198.51.100.23",
        ),
        429,
    )

    print("PASS: IP independiente")
    print("PASS: Limite de cuenta compartido")

    print("=== PROXY-QA-07: Claves HMAC ===")

    def attempts(key):

        result = sql(
            'SELECT attempts '
            'FROM public."LoginRateLimit" '
            f"WHERE key = '{key}';"
        )

        return int(result) if result else 0

    require(
        attempts(
            rate_key(secret, "ip", ip_a)
        ) == 20,
        "Contador IP A incorrecto",
    )

    require(
        attempts(
            rate_key(secret, "ip", ip_b)
        ) == 2,
        "Contador IP B incorrecto",
    )

    require(
        attempts(
            rate_key(secret, "account", account)
        ) == 5,
        "Contador de cuenta incorrecto",
    )

    for fake_ip in forged_ips:

        require(
            attempts(
                rate_key(secret, "ip", fake_ip)
            ) == 0,
            "Se utilizo una IP manipulada",
        )

    require(
        attempts(
            rate_key(
                secret,
                "account",
                "qa-ip-21@example.invalid",
            )
        ) == 0,
        "IP bloqueada alcanzo contador de cuenta",
    )

    print("PASS: Contador cliente A = 20")
    print("PASS: Contador cliente B = 2")
    print("PASS: Contador cuenta = 5")
    print("PASS: Ninguna IP manipulada registrada")

    print("=== PROXY-QA-08: Fail closed ===")

    before = sql(
        'SELECT COUNT(*) '
        'FROM public."LoginRateLimit";'
    )

    status = docker(
        "exec", web,
        "node", "-e",
        '''
fetch("http://127.0.0.1:3000/api/login", {
    method: "POST",
    headers: {
        "Content-Type": "application/json"
    },
    body: JSON.stringify({
        email: "qa-direct@example.invalid",
        password: "qa-only-invalid-password"
    })
})
.then(r => console.log(r.status))
.catch(() => { process.exitCode = 1; });
''',
    ).decode().strip()

    require(
        status == "503",
        "Login directo sin cabecera aceptado",
    )

    require(
        sql(
            'SELECT COUNT(*) '
            'FROM public."LoginRateLimit";'
        ) == before,
        "Solicitud sin cabecera modifico contadores",
    )

    require(
        docker(
            "inspect",
            "--format", "{{.Id}}",
            db,
        ).decode().strip() == db_id,
        "PostgreSQL reemplazado durante QA",
    )

    print("PASS: Solicitud directa rechazada con HTTP 503")
    print("PASS: Identidad PostgreSQL conservada")

    print("RESULTADO SUPERVISED PROXY INTEGRATION: PASS")
