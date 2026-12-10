"""Pruebas reales de concurrencia del orquestador SJ.

Utiliza flock y archivos temporales.
No ejecuta Docker, systemd ni operaciones productivas.
"""

import fcntl
import subprocess
import tempfile
import unittest

from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

SCRIPT = ROOT / "scripts/deployment/deploy-vps.sh"


class SupervisedLockingTests(unittest.TestCase):

    def setUp(self):

        self.tmp = tempfile.TemporaryDirectory(
            prefix="sj-locking-qa-"
        )

        self.addCleanup(self.tmp.cleanup)

        self.directory = Path(self.tmp.name)

        self.state = self.directory / "deployment"
        self.state.mkdir(mode=0o700)

        self.lock_paths = {
            "sj": self.directory / "sj.lock",
            "shared": self.directory / "shared.lock",
            "db": self.directory / "db.lock",
        }

        for path in self.lock_paths.values():

            path.touch(mode=0o600)

        (
            self.state / "pending-release"
        ).write_text("qa-only")

        self.source = SCRIPT.read_text(
            encoding="utf-8"
        )

    def extract_recovery(self):

        marker = "recover_supervised_release() {\n"

        self.assertEqual(
            self.source.count(marker),
            1,
        )

        function = (
            marker
            + self.source.split(marker, 1)[1]
            .split("\n}\n", 1)[0]
            + "\n}\n"
        )

        # Reducir exclusivamente en la copia QA
        # la espera PostgreSQL de 120 a 1 segundo.

        self.assertEqual(
            function.count("flock -w 120 7"),
            1,
        )

        return function.replace(
            "flock -w 120 7",
            "flock -w 1 7",
            1,
        )

    def extract_entrypoint(self):

        start = (
            "# No permitir dos despliegues "
            "SJ simultaneos.\n"
        )

        end = (
            "# Si existe una operacion "
            "interrumpida, detenerse.\n"
        )

        self.assertEqual(
            self.source.count(start),
            1,
        )

        self.assertEqual(
            self.source.count(end),
            1,
        )

        return (
            self.source.split(start, 1)[1]
            .split(end, 1)[0]
        )

    def run_recovery(self, fail_at=""):

        mocks = r'''
set -Eeuo pipefail

umask 077

MODE="--supervised-recover"

STATE="$1"
SJ_LOCK="$2"
SHARED_LOCK="$3"
DB_LOCK="$4"

FAIL_AT="$5"

unset DOCKER_HOST
unset DOCKER_CONTEXT

log() {
    printf '%s\n' "$*"
}

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

systemctl() {

    case "$1" in

        is-active)
            printf '%s\n' inactive
            ;;

        is-enabled)
            printf '%s\n' disabled
            ;;

        show)
            printf '%s\n' inactive
            ;;

        *)
            return 1
            ;;

    esac
}

docker() {

    case "$*" in

        "context show")
            printf '%s\n' default
            ;;

        "context inspect default --format {{.Endpoints.docker.Host}}")
            printf '%s\n' unix:///qa/docker.sock
            ;;

        *)
            return 1
            ;;

    esac
}

load_supervised_recovery() {

    local lock rc

    # Abrir nuevamente cada archivo.
    # flock debe rechazar una segunda adquisicion.

    for lock in "$SJ_LOCK" "$SHARED_LOCK" "$DB_LOCK"
    do

        if flock -n "$lock" true; then

            log "ERROR: Bloqueo no adquirido"

            return 1

        else

            rc=$?

            [[ "$rc" == 1 ]] || return 1

        fi

    done

    BUILD_DIR="$STATE/build-qa"

    log "LOCKS: ALL HELD"
}

verify_recovery_artifacts() {

    [[ "$FAIL_AT" != "artifacts" ]] || return 1

    log "ARTIFACTS: PASS"
}

run_supervised_recovery_phase() {

    [[ "$FAIL_AT" != "recovery" ]] || return 1

    log "RECOVERY: PASS"
}
'''

        command = (
            mocks
            + "\n"
            + self.extract_recovery()
            + "\n"
            + self.extract_entrypoint()
            + "\nexit 99\n"
        )

        return subprocess.run(
            [
                "bash",
                "-c",
                command,
                "qa-locking",
                str(self.state),
                str(self.lock_paths["sj"]),
                str(self.lock_paths["shared"]),
                str(self.lock_paths["db"]),
                fail_at,
            ],
            cwd=ROOT,
            env={
                "PATH": "/usr/bin:/bin",
            },
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

    def run_with_busy_lock(self, name):

        path = self.lock_paths[name]

        with path.open("r+") as descriptor:

            fcntl.flock(
                descriptor,
                fcntl.LOCK_EX
                | fcntl.LOCK_NB,
            )

            try:
                return self.run_recovery()

            finally:
                fcntl.flock(
                    descriptor,
                    fcntl.LOCK_UN,
                )

    def assert_all_locks_released(self):

        for name, path in self.lock_paths.items():

            with self.subTest(lock=name):

                with path.open("r+") as descriptor:

                    fcntl.flock(
                        descriptor,
                        fcntl.LOCK_EX
                        | fcntl.LOCK_NB,
                    )

                    fcntl.flock(
                        descriptor,
                        fcntl.LOCK_UN,
                    )

    def assert_busy_rejected(self, name):

        result = self.run_with_busy_lock(name)

        self.assertNotEqual(
            result.returncode,
            0,
        )

        self.assertNotIn(
            "LOCKS: ALL HELD",
            result.stdout,
        )

        self.assertNotIn(
            "ARTIFACTS: PASS",
            result.stdout,
        )

        self.assertNotIn(
            "RECOVERY: PASS",
            result.stdout,
        )

        self.assert_all_locks_released()

    def test_01_acquire_all_real_locks(self):

        result = self.run_recovery()

        self.assertEqual(
            result.returncode,
            0,
            result.stdout + result.stderr,
        )

        self.assertIn(
            "LOCKS: ALL HELD",
            result.stdout,
        )

        self.assertIn(
            "RECOVERY: PASS",
            result.stdout,
        )

    def test_02_reject_busy_sj_lock(self):

        self.assert_busy_rejected("sj")

    def test_03_reject_busy_shared_lock(self):

        self.assert_busy_rejected("shared")

    def test_04_reject_busy_database_lock(self):

        self.assert_busy_rejected("db")

    def test_05_release_locks_after_success(self):

        result = self.run_recovery()

        self.assertEqual(
            result.returncode,
            0,
        )

        self.assert_all_locks_released()

    def test_06_release_locks_after_failure(self):

        for failure in (
            "artifacts",
            "recovery",
        ):

            with self.subTest(failure=failure):

                result = self.run_recovery(
                    fail_at=failure
                )

                self.assertNotEqual(
                    result.returncode,
                    0,
                )

                self.assertIn(
                    "LOCKS: ALL HELD",
                    result.stdout,
                )

                self.assertNotIn(
                    "RECOVERY: PASS",
                    result.stdout,
                )

                self.assert_all_locks_released()


if __name__ == "__main__":
    unittest.main(verbosity=2)
