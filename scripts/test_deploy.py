import base64
import hashlib
import http.server
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import unittest

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "deploy")
loader = importlib.machinery.SourceFileLoader("deploy", path)
d = importlib.util.module_from_spec(importlib.util.spec_from_loader("deploy", loader))
loader.exec_module(d)

BUILT = ("abc123", "/build/reader", "f00d")
HTTP = {"endpoint": {"port": 8080}, "public_url": "https://http--r.sprites.app", "exposure": "authenticated"}


class Fake(d.Sprite):
    """Answers like flyctl 0.5.41, and records what it was asked."""

    def __init__(self, services=None, automations=(), before="", unhealthy=0, mute=False, backed_up_to="", data=d.DATA):
        super().__init__("r")
        self.mute, self.backed_up_to, self.data = mute, backed_up_to, data
        self.services = services if services is not None else {"http": HTTP}
        self.automations, self.before, self.unhealthy, self.log = automations, before, unhealthy, []

    def fly(self, *args, name=""):
        self.log.append("exec" if args[0] == "exec" else " ".join(args))
        if args[0] == "exec":
            script, rest = args[5], args[7:]
            for name in ("PREPARE", "WALL", "INSTALL", "KEEP", "SWITCH", "STOP", "UNDO", "COPY", "DROP", "HEALTHY", "TIDY", "SPEAK", "OFFER",
                         "FIND", "BACK_UP", "FIRST_BACKUP", "STOP_BACKUPS", "BRING", "PUT_BACK"):
                if script == getattr(d, name):
                    self.log[-1] = " ".join((name, *(x for x in rest if x not in (d.BACKUP, d.RULES, d.AT_BOOT))))
            if script == d.BACKED_UP_TO:
                return self.backed_up_to + "\n"
            if script == d.WHERE:
                return self.data + "\n"
            if script == d.BRING:
                return "reader-20270131T114700Z.db.gz\n"
            if script == d.SPEAK and self.mute:
                raise d.Failed("no voice")
            if script == d.HEALTHY and self.unhealthy:
                self.unhealthy -= 1
                raise d.Failed("unhealthy")
            return self.before + "\n"
        return json.dumps({
            "info": {"name": "r", "url": "https://r.sprites.app/"},
            "services": {"services": self.services},
            "automations": {"automations": [{"name": n} for n in self.automations]},
        }.get(args[0], {}))


class Deploy(unittest.TestCase):
    def setUp(self):
        self.asked = []
        self.addCleanup(setattr, d, "repo", d.repo)
        d.repo = lambda: "o/r"
        d.signed_out = lambda u: self.asked.append(u) or True

    def go(self, s):
        d.deploy(s, BUILT, False, d.DAILY, lambda m: None)

    def test_order(self):
        s = Fake(before="old")
        self.go(s)
        steps = [line for line in s.log if not line.endswith("--json") and line != "exec"]
        self.assertEqual([" ".join(line.split()[:2]) for line in steps], [
            "file push", "PREPARE", "WALL", "INSTALL abc123", "KEEP abc123", "SWITCH abc123", "services register",
            "services restart", "HEALTHY 1", "TIDY", "SPEAK engine.whl", "automations create", "DROP /var/lib/yarrmatey", "OFFER exec"])
        self.assertIn("sudo -n -u reader -- /opt/yarrmatey/current/reader serve --port 8080 --origin https://r.sprites.app --data", steps[6])
        self.assertIn("--cron 17 11 * * *", steps[11])
        self.assertTrue(steps[13].endswith("https://github.com/o/r"))
        self.assertEqual(self.asked, [
            "https://http--r.sprites.app/", "https://http--r.sprites.app/api/sync",
            "https://r.sprites.app/", "https://r.sprites.app/api/sync"])

    def test_refuses_before_changing_anything(self):
        public = {"http": {**HTTP, "exposure": "public"}}
        for s in (Fake(services={"http": HTTP, "other": {}}), Fake(automations=["theirs"]), Fake(services=public)):
            with self.assertRaises(d.Failed):
                self.go(s)
            self.assertFalse([line for line in s.log if not line.endswith("--json")])

    def test_goes_back_when_the_new_version_is_unhealthy(self):
        s = Fake(before="old", unhealthy=1)
        with self.assertRaisesRegex(d.Failed, "old is running again"):
            self.go(s)
        self.assertLess(s.log.index("STOP"), s.log.index("UNDO abc123"))  # with nothing using the data
        self.assertLess(s.log.index("UNDO abc123"), s.log.index("SWITCH old"))
        self.assertFalse([line for line in s.log if line.startswith(("automations create", "TIDY"))])

    def test_a_branch_gets_a_copy_and_main_the_real_data_again(self):
        uses = lambda s: [line.split("--data ")[1] for line in s.log if " --data " in line]
        s = Fake(before="old")
        d.deploy(s, BUILT, False, d.DAILY, lambda m: None, branch=True)
        copy = next(line for line in s.log if line.startswith("COPY")).split()[1]
        self.assertRegex(copy, r"^/var/lib/yarrmatey/branch-\d+$")
        self.assertLess(s.log.index(f"COPY {copy}"), s.log.index("SWITCH abc123"))  # the version that runs makes it
        self.assertEqual(uses(s), [copy, copy])  # the app and the timer
        self.assertIn(f"HEALTHY 1 {copy}", s.log)
        self.assertIn(f"DROP {copy}", s.log)  # an earlier one goes
        self.assertNotIn("KEEP abc123", s.log)
        s = Fake(before="abc123", data=copy)  # main may be the same commit by now
        self.go(s)
        self.assertEqual(uses(s), [d.DATA, d.DATA])
        self.assertIn(f"DROP {d.DATA}", s.log)

    def test_goes_back_to_the_data_it_came_from(self):
        mine = f"{d.DATA}/branch-5"
        for branch, was, undone in ((True, d.DATA, False), (True, mine, False), (False, mine, True)):
            s = Fake(before="old", unhealthy=1, data=was)
            with self.assertRaisesRegex(d.Failed, "old is running again"):
                d.deploy(s, BUILT, False, d.DAILY, lambda m: None, branch=branch)
            self.assertEqual("UNDO abc123" in s.log, undone)
            self.assertEqual([line for line in s.log if line.startswith(("HEALTHY", "DROP"))][-2:], [f"HEALTHY 1 {was}", f"DROP {was}"])

    def test_restores_nothing_while_a_branch_runs(self):
        for go in (lambda s: d.restore(s, "v3", print), lambda s: d.restore_backup(s, "latest", None, print)):
            s = Fake(backed_up_to="b2", data=f"{d.DATA}/branch-5")
            with self.assertRaisesRegex(d.Failed, "Deploy main first"):
                go(s)
            self.assertEqual(s.log, ["exec"])

    def test_the_app_goes_on_without_a_voice(self):
        s, said = Fake(before="old", mute=True), []
        d.deploy(s, BUILT, False, d.DAILY, said.append)
        self.assertIn("isn't there", " ".join(said))
        self.assertTrue(said[-1].startswith("Done:"))

    def test_backups_go_on_to_where_they_went(self):
        jobs = ("FIND", "BACK_UP", "FIRST_BACKUP", "STOP_BACKUPS")
        for was, asked, want in (("", None, []), ("b2", None, ["BACK_UP b2"]), ("b2", "none", ["STOP_BACKUPS"]),
                                 ("b2", "s3", ["FIND s3", "FIND s3", "BACK_UP s3", "FIRST_BACKUP s3"])):
            s = Fake(before="old", backed_up_to=was, automations=["fetch", "update", "backup"])
            d.deploy(s, BUILT, False, d.DAILY, lambda m: None, backup_to=asked)
            self.assertEqual([line for line in s.log if line.split()[0] in jobs], want)

    def test_puts_a_backup_back(self):
        s = Fake(backed_up_to="b2")
        d.restore_backup(s, "latest", None, lambda m: None)
        self.assertEqual([line.split()[0] for line in s.log if line.split()[0].isupper()], ["BRING", "STOP", "PUT_BACK", "HEALTHY"])
        self.assertIn("BRING b2 latest", s.log)
        s = Fake(backed_up_to="b2", unhealthy=1)
        with self.assertRaisesRegex(d.Failed, "is back"):
            d.restore_backup(s, "latest", None, lambda m: None)
        self.assertEqual([line for line in s.log if line.startswith("PUT_BACK")], ["PUT_BACK coming-in", "PUT_BACK before-restore"])
        for s, which, why in ((Fake(), "latest", "--backup-to"), (Fake(backed_up_to="b2"), "../x", "looks like")):
            with self.assertRaisesRegex(d.Failed, why):
                d.restore_backup(s, which, None, lambda m: None)
            self.assertFalse([line for line in s.log if line.split()[0].isupper()])

    def test_a_public_address_fails(self):
        d.signed_out = lambda u: False
        with self.assertRaisesRegex(d.Failed, "login page"):
            self.go(Fake())

    def test_restore_sets_a_new_epoch(self):
        s = Fake()
        d.restore(s, "v3", lambda m: None)
        self.assertEqual(s.log[1:], ["restore v3 --yes", "exec", "services restart http", "HEALTHY 1 /var/lib/yarrmatey"])

    def test_says_what_is_missing(self):
        with self.assertRaisesRegex(d.Failed, "`no-such-tool` isn't installed here"):
            d.run(["no-such-tool", "x"])

    def test_versions_match(self):
        with open(os.path.join(d.ROOT, "internal/api/api.go")) as f:
            self.assertIn(f"const Version = {d.app_version()}\n", f.read())


class OnTheSprite(unittest.TestCase):
    """`--here` runs the same steps on the Sprite itself, through sprite-env."""

    def setUp(self):
        self.log, self.automations = [], [{"name": "fetch"}]
        serve = ["sudo", "reader", "serve", "--origin", "https://r.sprites.app", "--data", "x"]
        self.services = {"http": {**HTTP, "process": {"argv": serve}}}
        self.addCleanup(setattr, d, "run", d.run)
        self.addCleanup(setattr, d, "repo", d.repo)
        d.repo = lambda: "o/r"
        d.run = self.run_
        d.signed_out = lambda u: True

    def run_(self, cmd, name="", **kw):
        self.log.append(cmd)
        return json.dumps({
            "info": {"name": "r"}, "services": {"services": self.services}, "automation": {"data": self.automations},
        }.get(cmd[1], {})) if cmd[0] == "sprite-env" else ""

    def did(self):
        return [" ".join(c[:4]) for c in self.log if c[0] != "bash" and "list" not in c and "info" not in c]

    def test_same_steps_without_a_login(self):
        d.deploy(d.Here(), BUILT, False, d.DAILY, lambda m: None)
        self.assertNotIn("fly", [c[0] for c in self.log])
        self.assertEqual(self.did(), [
            "cp /build/reader /tmp/yarrmatey-abc123",
            "sprite-env services create http", "sprite-env services restart http", "sprite-env automation update fetch"])
        scripts = [c[2] for c in self.log if c[0] == "bash"]
        self.assertEqual([x for x in scripts if x in (d.PREPARE, d.WALL, d.INSTALL, d.SWITCH, d.HEALTHY, d.TIDY, d.SPEAK, d.OFFER, d.BACKED_UP_TO)],
                         [d.PREPARE, d.WALL, d.INSTALL, d.SWITCH, d.HEALTHY, d.TIDY, d.SPEAK, d.OFFER, d.BACKED_UP_TO])
        service, timer = (next(c for c in self.log if c[:3] == ["sprite-env", *x]) for x in (["services", "create"], ["automation", "update"]))
        self.assertIn("https://r.sprites.app", service)
        self.assertEqual(timer[timer.index("--timeout") + 1], "1800")  # sprite-env counts in seconds

    def test_adds_the_timer_when_there_is_none(self):
        self.automations = []
        d.deploy(d.Here(), BUILT, False, d.DAILY, lambda m: None)
        self.assertEqual(self.did()[-1], "sprite-env automation create fetch")

    def test_the_first_deploy_is_not_made_here(self):
        self.services = {}
        with self.assertRaisesRegex(d.Failed, "from your computer"):
            d.deploy(d.Here(), BUILT, False, d.DAILY, lambda m: None)
        self.assertEqual(self.did(), [])

    def test_an_update_keeps_how_often_feeds_are_checked(self):
        self.automations = [{"name": "update"}, {"name": "fetch", "when": {"expression": d.HOURLY}}]
        self.assertEqual(d.checked(d.Here()), d.HOURLY)


class Newer(unittest.TestCase):
    """Whether to update, in a real history: a and b on main, x beside it."""

    def test_only_to_the_newest_on_main(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        git = lambda *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *a], cwd=t.name, env=env, check=True, capture_output=True, text=True).stdout.strip()
        add = lambda name: git("commit", "-q", "--allow-empty", "-m", name) or git("rev-parse", "HEAD")
        git("init", "-q", "-b", "main")
        a, b = add("a"), add("b")
        git("update-ref", "refs/remotes/origin/main", b)
        git("checkout", "-q", "-b", "side", a)
        x, real = add("x"), d.run
        for name, fake in (("ROOT", t.name), ("run", lambda cmd, name="", **kw: real(cmd, name, env=env, **kw))):
            self.addCleanup(setattr, d, name, getattr(d, name))
            setattr(d, name, fake)
        for running in (a, x, "0" * 12):  # the last was never pushed
            d.newer(Fake(before=running[:12]), b)
        d.newer(Fake(before=b[:12], data=f"{d.DATA}/branch-5"), b)  # main takes over, even from itself
        for running, commit, code in ((b, b, 10), (b, a, 10), (a, a, 11), (a, x, 11)):
            with self.assertRaises(d.Failed) as e:
                d.newer(Fake(before=running[:12]), commit)
            self.assertEqual(e.exception.code, code)


class Handed(unittest.TestCase):
    def test_reads_what_github_left_once(self):
        with tempfile.TemporaryDirectory() as t:
            self.addCleanup(os.environ.__setitem__, "HOME", os.environ["HOME"])
            os.environ["HOME"] = t
            for left, want in (("main abc https://x/?a=b", (False, "abc", "https://x/?a=b")), ("branch abc ", (True, "abc", ""))):
                with open(f"{t}/yarrmatey-build", "w") as f:
                    f.write(left)
                self.assertEqual(d.handed(), want)
            with self.assertRaises(d.Failed):
                d.handed()


class Fetch(unittest.TestCase):
    """Takes CI's build from wherever the link leads, if it's the right one."""

    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.link = f"file://{t.name}/secret"
        with open(f"{t.name}/secret", "w") as f:
            f.write("the build")
        for name, fake in (("ask", lambda url: {"artifacts": self.there}), ("repo", lambda: "o/r")):
            self.addCleanup(setattr, d, name, getattr(d, name))
            setattr(d, name, fake)
        self.there = [self.built("a" * 40, "an older build"), self.built("b" * 40, "the build")]

    def built(self, commit, what):
        return {"digest": "sha256:" + hashlib.sha256(what.encode()).hexdigest(), "workflow_run": {"head_sha": commit}}

    def test_only_what_ci_built_from_that_commit(self):
        commit, binary, digest = d.fetch("b" * 40, self.link)
        with open(binary) as f:
            self.assertEqual((commit, f.read(), digest), ("b" * 12, "the build", hashlib.sha256(b"the build").hexdigest()))
        for commit, link, why in (("a" * 40, self.link, "isn't what CI built"), ("c" * 40, self.link, "isn't what CI built"),
                                  ("b" * 40, "", "gone"), ("b" * 40, self.link + "-old", "couldn't be downloaded")):
            with self.assertRaisesRegex(d.Failed, why) as e:
                d.fetch(commit, link)
            self.assertNotIn("secret", str(e.exception))


class Fits(unittest.TestCase):
    def test_a_branch_keeps_what_devices_have(self):
        real = {}
        for path, _ in d.KEPT:
            with open(os.path.join(d.ROOT, path)) as f:
                real[path] = f.read()
        self.addCleanup(setattr, d, "run", d.run)
        for path in (None, *real):
            def run(cmd, name="", **kw):
                commit, at = cmd[2].split(":")
                return d.re.sub(r"\d+\)|= \d+", lambda m: m[0].replace("1", "9"), real[at]) if (commit, at) == ("side", path) else real[at]
            d.run = run
            if not path:
                d.fits("side")
                continue
            with self.assertRaises(d.Unfit):
                d.fits("side")


class Update(unittest.TestCase):
    """Runs the job for real, on a stand-in for the repository."""

    def test_the_exit_code_says_how_it_went(self):
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(f"{t}/repo/scripts")
            with open(f"{t}/repo/scripts/deploy", "w") as f:
                f.write('#!/bin/sh\necho "$@"\nexit 11\n')
            os.chmod(f"{t}/repo/scripts/deploy", 0o755)
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")} | {"HOME": t, "TMPDIR": t}
            for c in (["init", "-q"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x"]):
                subprocess.run(["git", "-C", f"{t}/repo", *c], check=True, env=env)
            go = lambda where: subprocess.run(["bash", "-c", d.UPDATE, "update", where], env=env).returncode
            self.assertEqual(go(f"{t}/repo"), 11)
            with open(f"{t}/yarrmatey-update.log") as f:
                self.assertEqual(f.read(), "--here --update\n")
            self.assertNotIn(go(f"{t}/none"), (0, 10, 11, 12))
            self.assertEqual(sorted(os.listdir(t)), ["repo", "yarrmatey-update.log"])  # nothing left behind


class Healthy(unittest.TestCase):
    """Runs the real script, with stand-ins for what it finds on the Sprite."""

    def answer(self, running, data="/data"):
        with tempfile.TemporaryDirectory() as t:
            for v in ("old", "new"):
                os.makedirs(f"{t}/releases/{v}")
                shutil.copy(shutil.which("bash"), f"{t}/releases/{v}/reader")
            os.symlink(f"{t}/releases/new", f"{t}/current")
            p = subprocess.Popen([f"{t}/releases/{running}/reader", "-c", "read"], stdin=subprocess.PIPE)  # just waits
            os.mkdir(f"{t}/bin")
            for name, body in (("curl", "printf 200"), ("pgrep", f'[[ "/opt/yarrmatey/current/reader serve --port 8080 --data /data" =~ ${{@: -1}} ]] && echo {p.pid}'), ("sudo", 'shift; exec "$@"')):
                with open(f"{t}/bin/{name}", "w") as f:
                    f.write("#!/bin/bash\n" + body)
                os.chmod(f"{t}/bin/{name}", 0o755)
            try:
                script = d.HEALTHY.replace(d.APP + "/current/reader)", t + "/current/reader)").replace("seq 40", "seq 2")
                return subprocess.run(["bash", "-euc", script, "deploy", "1", data], capture_output=True, text=True,
                                      env={**os.environ, "PATH": f"{t}/bin:{os.environ['PATH']}"})
            finally:
                p.communicate()  # ends its wait

    def test_the_new_version_must_be_the_one_answering(self):
        self.assertEqual(self.answer("new").returncode, 0)
        old = self.answer("old")
        self.assertEqual(old.returncode, 1)
        self.assertIn("version before", old.stderr)
        self.assertEqual(self.answer("new", "/data/branch-5").returncode, 1)  # the same version, on other data


class Tidy(unittest.TestCase):
    """Runs the real script on a stand-in for the app's folder."""

    def tidy(self, current):
        with tempfile.TemporaryDirectory() as t:
            for v in ("older", "old", "new"):
                os.makedirs(f"{t}/releases/{v}")
            if current:
                os.symlink(f"{t}/releases/{current}", f"{t}/current")
            script = d.TIDY.replace(d.APP, t).replace("sudo ", "")
            r = subprocess.run(["bash", "-euc", script], capture_output=True, text=True)
            return r.returncode, sorted(os.listdir(f"{t}/releases"))

    def test_keeps_only_the_version_that_runs(self):
        self.assertEqual(self.tidy("new"), (0, ["new"]))

    def test_removes_nothing_when_it_cannot_tell_which_runs(self):
        for current in (None, "gone"):
            code, left = self.tidy(current)
            self.assertNotEqual(code, 0)
            self.assertEqual(left, ["new", "old", "older"])


class Bucket(http.server.BaseHTTPRequestHandler):
    """A bucket that locks what's in it, as B2 answers through Fly's connector."""

    protocol_version = "HTTP/1.1"
    files, spoil = {}, False

    def do_PUT(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        ok = self.headers["Content-MD5"] == base64.b64encode(hashlib.md5(body).digest()).decode()
        if ok:
            self.files[self.path.split("/")[-1]] = body[:-1] if self.spoil else body
        self.answer(200 if ok else 400)

    def do_GET(self):
        if "?" in self.path:
            keys = "".join(f"<Contents><Key>{k}</Key></Contents>" for k in self.files)
            return self.answer(200, f"<ListBucketResult>{keys}</ListBucketResult>".encode())
        body = self.files.get(self.path.split("/")[-1])
        self.answer(404 if body is None else 200, body or b"")

    def answer(self, code, body=b""):
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


class Backup(unittest.TestCase):
    """Runs the real scripts, with stand-ins for the Sprite, the reader and the bucket."""

    def setUp(self):
        self.t = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.t)
        for folder in ("bin", "current", "data"):
            os.mkdir(f"{self.t}/{folder}")
        Bucket.files, Bucket.spoil = {}, False
        self.bucket = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Bucket)
        threading.Thread(target=self.bucket.serve_forever, daemon=True).start()
        self.addCleanup(self.bucket.server_close)
        self.addCleanup(self.bucket.shutdown)
        self.can_use("mine", "other")
        self.script("bin/sudo", 'while [[ $1 == -* ]]; do case $1 in -u) shift 2;; *) shift;; esac; done; exec "$@"')
        # The database is a file whose first line is how many sources it has.
        self.script("current/reader", 'case $1 in backup) cp "$3/reader.db" "$4" && head -1 "$4";; restore) cp "$4" "$3/reader.db";; esac')
        self.write("data/reader.db", "2\nposts")
        self.write("backup", "5 0")

    def write(self, name, text):
        with open(f"{self.t}/{name}", "w") as f:
            f.write(text)

    def read(self, name):
        with open(f"{self.t}/{name}") as f:
            return f.read()

    def script(self, name, body):
        self.write(name, "#!/bin/bash\n" + body)
        os.chmod(f"{self.t}/{name}", 0o755)

    def can_use(self, *names):
        at = lambda n: f"http://127.0.0.1:{self.bucket.server_port}/{n}"
        found = [{"provider": "s3_object_store", "display_name": n, "gateway_base_url": at(n)} for n in names]
        self.write("connectors", json.dumps({"connections": [{"provider": "github", "display_name": "mine"}, *found], "restricted": [{"display_name": "theirs"}]}))
        self.script("bin/sprite-env", f"cat {self.t}/connectors")

    def go(self, script, *args):
        script = script.replace(d.APP, self.t).replace(d.DATA, f"{self.t}/data").replace("/.sprite/bin/", "")
        env = {**os.environ, "PATH": f"{self.t}/bin:{os.environ['PATH']}", "HOME": self.t, "TMPDIR": f"{self.t}/bin", "no_proxy": "*"}
        return subprocess.run(["bash", "-euc", script, "deploy", *args], env=env, capture_output=True, text=True)

    def test_what_was_sent_can_be_put_back(self):
        self.assertEqual(self.go(d.BACKUP, "mine").returncode, 0, self.read("yarrmatey-backup.log"))
        [name] = Bucket.files
        self.assertRegex(name, r"^reader-\d{8}T\d{6}Z\.db\.gz$")
        since, at = self.read("backup").split()
        self.assertEqual(since, "5")
        self.assertLess(abs(int(at) - time.time()), 60)
        self.assertEqual(os.listdir(f"{self.t}/data/backups"), [])
        self.assertEqual(sorted(os.listdir(f"{self.t}/bin")), ["sprite-env", "sudo"])  # nor anything in TMPDIR
        Bucket.files["reader-20200101T000000Z.db.gz"] = b"an old one"
        self.write("data/reader.db", "1\nother")
        r = self.go(d.BRING, "mine", "latest")
        self.assertEqual((r.returncode, r.stdout), (0, name + "\n"), r.stderr)
        self.assertEqual(self.go(d.PUT_BACK, "coming-in").returncode, 0)
        self.assertEqual(self.read("data/reader.db"), "2\nposts")
        self.assertEqual(self.read("data/backups/before-restore.db"), "1\nother")

    def test_a_branch_works_on_a_copy(self):
        copies = [f"{self.t}/data/branch-{n}" for n in (1, 2)]
        for c in copies:
            self.assertEqual(self.go(d.COPY, c).returncode, 0)
        self.assertEqual(os.listdir(copies[1]), ["reader.db"])
        self.write("data/branch-2/reader.db", "3\nmine")
        self.assertEqual(self.read("data/reader.db"), "2\nposts")
        for used, left in ((copies[1], ["branch-2", "reader.db"]), (f"{self.t}/data", ["reader.db"])):
            self.assertEqual(self.go(d.DROP, used).returncode, 0)
            self.assertEqual(sorted(os.listdir(f"{self.t}/data")), left)

    def test_it_counts_only_if_it_came_back_the_same(self):
        Bucket.spoil = True
        self.assertNotEqual(self.go(d.BACKUP, "mine").returncode, 0)
        self.assertEqual(self.read("backup"), "5 0")

    def test_a_new_app_sends_nothing(self):  # it would be the newest one, just when an older one is wanted
        self.write("data/reader.db", "0\n")
        self.assertEqual(self.go(d.BACKUP, "mine").returncode, 0)
        self.assertEqual(Bucket.files, {})

    def test_only_the_connector_that_was_named(self):
        for names in (("other",), ("mine", "mine"), ()):
            self.can_use(*names)
            self.assertNotEqual(self.go(d.BACKUP, "mine").returncode, 0)
            self.assertIn("named mine", self.go(d.FIND, "mine").stderr)
        self.assertEqual(Bucket.files, {})

    def test_brings_nothing_that_is_damaged_or_missing(self):
        self.assertIn("no backup", self.go(d.BRING, "mine", "latest").stderr)
        Bucket.files["reader-20200101T000000Z.db.gz"] = b"cut off"
        self.assertNotEqual(self.go(d.BRING, "mine", "latest").returncode, 0)
        self.assertFalse(os.path.exists(f"{self.t}/data/backups"))

    def test_the_job_knows_where_it_goes(self):
        self.script("bin/sprite-env", """echo '{"data":{"action":{"argv":["bash","-c","x","backup","mine"]}}}'""")
        self.assertEqual(self.go(d.BACKED_UP_TO).stdout, "mine\n")
        self.script("bin/sprite-env", "exit 1")
        r = self.go(d.BACKED_UP_TO)
        self.assertEqual((r.returncode, r.stdout), (0, ""))


class Stop(unittest.TestCase):
    """The Sprite says it has stopped the app before it did."""

    def stop(self, runs):
        with tempfile.TemporaryDirectory() as t:
            for name, body in (("sprite-env", ""), ("sleep", ""), ("pgrep", f'echo >>{t}/asked; {runs.replace("N", f"$(wc -l <{t}/asked)")}')):
                with open(f"{t}/{name}", "w") as f:
                    f.write("#!/bin/bash\n" + body)
                os.chmod(f"{t}/{name}", 0o755)
            r = subprocess.run(["bash", "-euc", d.STOP.replace("/.sprite/bin/", "")], capture_output=True, env={**os.environ, "PATH": f"{t}:{os.environ['PATH']}"})
            with open(f"{t}/asked") as f:
                return r.returncode, len(f.readlines())

    def test_waits_until_it_is_gone_for_good(self):
        self.assertEqual(self.stop("[ N -lt 5 ]"), (0, 10))
        self.assertEqual(self.stop("[ N != 1 ] && [ N -lt 5 ]"), (0, 10))  # it was between two starts
        self.assertEqual(self.stop("true")[0], 1)


class Undo(unittest.TestCase):
    """What an update keeps, in case it goes back."""

    def test_an_older_copy_is_never_put_back(self):
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(f"{t}/data/backups")
            os.makedirs(f"{t}/releases/new")
            with open(f"{t}/releases/new/reader", "w") as f:
                f.write(f"#!/bin/sh\necho $1 >>{t}/did\n")
            os.chmod(f"{t}/releases/new/reader", 0o755)
            open(f"{t}/data/backups/before-update.db", "w").close()
            for script in (d.KEEP, d.UNDO):  # there's no database to keep yet
                script = script.replace(d.APP, t).replace(d.DATA, f"{t}/data").replace("sudo -n -u reader -- ", "")
                self.assertEqual(subprocess.run(["bash", "-euc", script, "deploy", "new"]).returncode, 0)
            self.assertFalse(os.path.exists(f"{t}/did"))


def can_make_a_network():
    try:
        return subprocess.run(["sudo", "-n", "unshare", "-n", "ip", "rule"], capture_output=True).returncode == 0
    except FileNotFoundError:
        return False


@unittest.skipUnless(can_make_a_network(), "needs Linux, root and ip")
class Wall(unittest.TestCase):
    """In a network of its own, where every address leads somewhere."""

    def test_only_the_reader_is_kept_out_and_only_from_what_is_inside(self):
        script = """
ip link set lo up
ip route add default dev lo
try() { for u in 65534 0; do ip route get "$1" uid $u >/dev/null 2>&1 && echo "$1 $u"; done; true; }
bash -c "$1"
bash -c "$1"  # each deploy does it again
for a in 198.18.0.1 172.16.118.117 10.0.0.1 127.0.0.1 1.1.1.1; do try $a; done
"""
        r = subprocess.run(["sudo", "-n", "unshare", "-n", "bash", "-euc", script, "test", d.RULES.replace("reader", "nobody")],
                           capture_output=True, text=True)
        self.assertEqual((r.returncode, r.stdout.splitlines()), (0, [
            "198.18.0.1 0", "172.16.118.117 0", "10.0.0.1 0",
            "127.0.0.1 65534", "127.0.0.1 0", "1.1.1.1 65534", "1.1.1.1 0"]), r.stderr)


class Speak(unittest.TestCase):
    """Runs the real script, with a stand-in for the reader and small files."""

    def setUp(self):
        self.t = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.t)
        for folder in ("bin", "current", "from/a.data/data/bin", "from/sherpa_onnx/lib", "from/v/espeak-ng-data"):
            os.makedirs(f"{self.t}/{folder}")
        for f in ("a.data/data/bin/sherpa-onnx-offline-tts", "sherpa_onnx/lib/libonnxruntime.so", "sherpa_onnx/lib/libsherpa-onnx-c-api.so",
                  "v/en.onnx", "v/tokens.txt", "v/MODEL_CARD", "v/espeak-ng-data/x"):
            with open(f"{self.t}/from/{f}", "w") as out:
                out.write(f)
        self.script("bin/sudo", 'while [[ $1 == -* ]]; do case $1 in -u) shift 2;; *) shift;; esac; done; [ "$1" != chown ] || exit 0; exec "$@"')
        self.script("current/reader", "echo OpusHead")
        self.files = []
        for name, what in (("engine.whl", "a.data"), ("lib.whl", "sherpa_onnx"), ("voice.tar.bz2", "v")):
            subprocess.run(["tar", "-cjf", f"{self.t}/{name}", "-C", f"{self.t}/from", what] if name.endswith("bz2") else
                           ["python3", "-m", "zipfile", "-c", f"{self.t}/{name}", f"{self.t}/from/{what}"], check=True)
            with open(f"{self.t}/{name}", "rb") as f:
                self.files += [name, hashlib.sha256(f.read()).hexdigest(), f"file://{self.t}/{name}"]

    def script(self, name, body):
        with open(f"{self.t}/{name}", "w") as f:
            f.write("#!/bin/bash\n" + body)
        os.chmod(f"{self.t}/{name}", 0o755)

    def go(self, files):
        env = {**os.environ, "PATH": f"{self.t}/bin:{os.environ['PATH']}"}
        return subprocess.run(["bash", "-euo", "pipefail", "-c", d.SPEAK.replace(d.APP, self.t), "deploy", *files], env=env, capture_output=True, text=True)

    def test_puts_it_there_once(self):
        r = self.go(self.files)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(os.listdir(f"{self.t}/voice")), ["MODEL_CARD", "engine", "espeak-ng-data", "id", "lib", "tokens.txt", "voice.onnx"])
        self.assertTrue(os.access(f"{self.t}/voice/engine", os.X_OK))
        os.remove(f"{self.t}/voice.tar.bz2")
        self.assertEqual(self.go(self.files).returncode, 0)  # nothing to fetch

    def test_keeps_the_old_one_unless_the_new_one_is_right(self):
        os.makedirs(f"{self.t}/voice")
        with open(f"{self.t}/voice/id", "w") as f:
            f.write("old")
        wrong = [*self.files]
        wrong[4] = "0" * 64
        self.assertNotEqual(self.go(wrong).returncode, 0)
        self.assertEqual(os.listdir(f"{self.t}/voice"), ["id"])
        self.script("current/reader", "exit 1")
        self.assertNotEqual(self.go(self.files).returncode, 0)
        self.assertEqual(os.listdir(f"{self.t}/voice"), ["id"])


if __name__ == "__main__":
    unittest.main()
