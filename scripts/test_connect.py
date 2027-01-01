import contextlib
import http.server
import importlib.machinery
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
from urllib.parse import parse_qs

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "connect-github")
loader = importlib.machinery.SourceFileLoader("connect", path)
c = importlib.util.module_from_spec(importlib.util.spec_from_loader("connect", loader))
loader.exec_module(c)

stamp = lambda ago=0: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))


class Fly(http.server.BaseHTTPRequestHandler):
    """Fly's API, as flyctl's own tests have it. `looks` are its next answers: a job, or an error's code."""
    looks, asked, tokens, home = [], [], (), ""

    def do_GET(self):
        Fly.asked.append(f"{self.command} {self.path}")
        now = 401 if self.headers["Authorization"] not in ["Bearer " + t for t in Fly.tokens] else 200
        body = {}
        if now == 200 and self.command == "GET":
            it = Fly.looks.pop(0) if len(Fly.looks) > 1 else Fly.looks[0]
            now, body = (it, {}) if isinstance(it, int) else (200, it)
        self.send_response(now)
        self.end_headers()
        if "/exec?" in self.path:  # runs it, as the Sprite would
            it = parse_qs(self.path.split("?")[1])["cmd"]
            r = subprocess.run(it, input=self.rfile.read(int(self.headers["Content-Length"])), env={**os.environ, "HOME": Fly.home})
            return self.wfile.write(b"\3\0\0\0\1" + bytes([r.returncode]))
        self.wfile.write(json.dumps({"data": body}).encode())

    do_POST = do_GET
    log_message = lambda *a: None


class WithFly(unittest.TestCase):
    def setUp(self):
        s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fly)
        threading.Thread(target=s.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)
        for name, v in (("API", f"http://127.0.0.1:{s.server_port}"), ("LOOK", 0), ("run", c.run)):
            self.addCleanup(setattr, c, name, getattr(c, name))
            setattr(c, name, v)
        Fly.looks, Fly.asked, Fly.tokens = [{}], [], ("good",)


OLD = {"last_triggered_at": stamp(7200), "last_finished_at": stamp(7000), "last_exit_code": 0}
NEW = "b" * 40
BUSY = {**OLD, "last_triggered_at": stamp(60)}
ended = lambda code: {"last_triggered_at": stamp(60), "last_finished_at": stamp(), "last_exit_code": code}


class GitHub(http.server.BaseHTTPRequestHandler):
    """Lists builds to who's signed in, and sends them elsewhere for one."""
    there, runs = [], []

    def do_GET(self):
        ok = self.headers["Authorization"] == "Bearer github"
        self.send_response(401 if not ok else 302 if self.path == "/7/zip" else 200)
        if self.path == "/7/zip":
            self.send_header("Location", "http://127.0.0.1:1/signed")  # nothing answers there
        self.end_headers()
        if self.path.startswith("/repos/o/r/actions/artifacts?name=reader&"):
            self.wfile.write(json.dumps({"artifacts": GitHub.there}).encode())
        if self.path.startswith("/repos/o/r/git/matching-refs/heads/claude/x"):  # all that begin with it
            self.wfile.write(json.dumps([{"ref": f"refs/heads/claude/x{n}", "object": {"sha": sha}} for n, sha in (("-old", "a" * 40), ("", NEW))]).encode())
        if self.path.startswith(f"/repos/o/r/actions/workflows/check.yml/runs?head_sha={NEW}&"):
            self.wfile.write(json.dumps({"workflow_runs": GitHub.runs.pop(0)}).encode())

    log_message = lambda *a: None


class Deploy(WithFly):
    def setUp(self):
        super().setUp()
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        Fly.home = t.name
        s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), GitHub)
        threading.Thread(target=s.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)
        self.addCleanup(setattr, c, "GITHUB", c.GITHUB)
        c.GITHUB = f"http://127.0.0.1:{s.server_port}"
        c.run = lambda cmd: NEW
        build = lambda commit, at, expired=False: {"workflow_run": {"head_sha": commit}, "expired": expired, "archive_download_url": f"{c.GITHUB}/{at}/zip"}
        GitHub.there = [build("a" * 40, 6), build(NEW, 5, expired=True), build(NEW, 7)]

    def left(self):
        with open(f"{Fly.home}/yarrmatey-build") as f:
            return f.read()

    def go(self, looks, token="good", commit=""):
        Fly.looks, Fly.asked = looks, []
        keep = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(keep)))
        os.environ.update(SPRITE_NAME="my reader", SPRITE_TOKEN=token, GITHUB_TOKEN="github", GITHUB_REPOSITORY="o/r", COMMIT=commit)
        return c.deploy()

    def test_starts_the_job_and_waits_for_it(self):
        at = "/v1/sprites/my%20reader/automations/update"
        self.assertEqual(self.go([OLD, OLD, BUSY, 502, ended(0)]), c.FINE[0])
        self.assertEqual([a.split("?")[0] for a in Fly.asked],
                         [f"GET {at}", "POST /v1/sprites/my%20reader/exec", f"POST {at}/run", *[f"GET {at}"] * 4])
        self.assertEqual(self.left(), f"main {NEW} http://127.0.0.1:1/signed")
        self.assertFalse([a for a in Fly.asked if "signed" in a])  # addresses end up in logs
        self.assertEqual(self.go([{}, ended(10)]), c.FINE[10])  # the first ever

    def test_one_that_is_going_ends_first(self):
        first = {**BUSY, "last_finished_at": stamp(30), "last_exit_code": 1}
        self.assertEqual(self.go([BUSY, first, first, ended(0)]), c.FINE[0])
        self.assertEqual([a.split()[0] for a in Fly.asked], ["GET", "GET", "POST", "POST", "GET", "GET"])
        cut = {**OLD, "last_finished_at": stamp(90000)}  # it never ended
        self.assertEqual(self.go([cut, ended(0)]), c.FINE[0])

    def test_a_build_that_is_gone_matters_only_if_it_is_needed(self):
        GitHub.there = GitHub.there[:2]
        self.assertEqual(self.go([OLD, ended(10)]), c.FINE[10])
        self.assertEqual(self.left(), f"main {NEW} ")
        with self.assertRaises(c.Failed) as e:
            self.go([OLD, ended(1)])
        self.assertIn("`check`", e.exception.do)

    def test_a_branch_waits_for_its_tests(self):
        c.run = lambda cmd: "a" * 40  # main
        self.assertIn("copy", self.go([OLD, ended(0)], commit=NEW))
        self.assertEqual(self.left(), f"branch {NEW} http://127.0.0.1:1/signed")
        with self.assertRaisesRegex(c.Failed, "devices"):
            self.go([OLD, ended(12)], commit=NEW)
        run = lambda status, how=None: [{"status": status, "conclusion": how}]
        GitHub.runs = [[], run("in_progress"), run("completed", "success")]
        self.assertEqual(c.tested("claude/x"), NEW)
        GitHub.runs = [run("completed", "failure")]
        with self.assertRaisesRegex(c.Failed, "didn't pass"):
            c.tested("claude/x")
        with self.assertRaisesRegex(c.Failed, "no such branch"):
            c.tested("claude/x-")

    def test_says_what_to_do(self):
        for looks, token, do in (([OLD], "expired", c.AGAIN), ([OLD], "", c.AGAIN), ([404], "good", c.AGAIN), ([OLD, ended(1)], "good", "yarrmatey-update.log"),
                                 ([OLD, ended(None)], "good", "yarrmatey-update.log")):
            with self.assertRaises(c.Failed) as e:
                self.go(looks, token)
            self.assertIn(do, e.exception.do)
        Fly.home += "/gone"
        with self.assertRaisesRegex(c.Failed, "didn't take the link"):
            self.go([OLD])
        self.addCleanup(setattr, c, "LIMIT", c.LIMIT)
        c.LIMIT = 0
        with self.assertRaises(c.Failed) as e:
            self.go([500])
        self.assertEqual(e.exception.do, c.RETRY)

    def test_the_page_says_it_too(self):
        with tempfile.TemporaryDirectory() as t, contextlib.redirect_stdout(io.StringIO()) as out:
            os.environ["GITHUB_STEP_SUMMARY"] = f"{t}/page"
            self.addCleanup(os.environ.pop, "GITHUB_STEP_SUMMARY")
            c.tell("It broke.", c.AGAIN)
            with open(f"{t}/page") as f:
                self.assertIn(c.AGAIN, f.read())
        self.assertIn(f"::error title=It broke.::{c.AGAIN}", out.getvalue())

    def test_the_workflow_uses_the_same_names(self):
        with open(os.path.join(c.ROOT, ".github/workflows", c.FLOW)) as f:
            flow = f.read()
        for part in (f"environment: {c.PLACE} ", "secrets.SPRITE_NAME", "secrets.SPRITE_TOKEN", "GITHUB_TOKEN:", "BRANCH:", "COMMIT:", "scripts/connect-github --tested", "scripts/connect-github --deploy", "workflow_dispatch:"):
            self.assertIn(part, flow)


class Land(unittest.TestCase):
    """On real repositories, where CI passes everything."""

    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        for name in ("ROOT", "github", "tested", "run"):
            self.addCleanup(setattr, c, name, getattr(c, name))
        self.started, self.tests, real = [], 0, c.run
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")} | {"GIT_CONFIG_GLOBAL": "/dev/null"}
        c.run = lambda cmd, *a, **kw: real(cmd, *a, env=env, stderr=subprocess.DEVNULL, **kw)
        self.git = lambda at, *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *a], cwd=f"{t.name}/{at}", env=env, check=True, capture_output=True, text=True).stdout.strip()
        self.git("", "init", "-q", "--bare", "-b", "main", "origin")
        self.git("", "clone", "-q", "origin", "mine")
        self.at = f"{t.name}/mine"
        self.commit("main", "a", "1")
        self.git("", "clone", "-q", "origin", "runner")
        c.ROOT = f"{t.name}/runner"
        self.ends = {}
        c.github = self.asked
        c.tested = self.passes
        self.meanwhile = lambda: None

    def asked(self, path, body=None):
        flow = path.split("/")[3]
        if body:
            return self.started.append((flow, body["ref"], *body["inputs"]))
        # Another is started right after each.
        return {"workflow_runs": [{"id": 2 * n + more, "head_branch": it[1], "status": "completed", "html_url": "https://page",
                                   "conclusion": "failure" if more else self.ends.get(flow, "success")}
                                  for n, it in reversed([*enumerate(self.started, 1)]) if it[0] == flow for more in (1, 0)]}

    def commit(self, branch, name, text):
        self.git("mine", "fetch", "-q")
        self.git("mine", "checkout", "-q", "-B", branch, *(["origin/main"] if self.git("mine", "branch", "-r") else []))
        with open(f"{self.at}/{name}", "w") as f:
            f.write(text)
        self.git("mine", "add", ".")
        self.git("mine", "commit", "-qm", name)
        self.git("mine", "push", "-q", "origin", branch)
        return self.git("mine", "rev-parse", "HEAD")

    def passes(self, branch):
        commit, self.tests = self.git("origin", "rev-parse", branch), self.tests + 1
        self.meanwhile()
        return commit

    def test_what_passed_is_what_lands(self):
        x = self.commit("x", "b", "2")
        c.land("x")
        self.assertEqual(self.git("origin", "rev-parse", "main"), x)
        self.assertEqual(self.started, [("deploy.yml", "main"), ("tidy.yml", "main")])

    def test_main_that_moved_on_is_tested_with_it(self):
        x = self.commit("x", "b", "2")
        self.meanwhile = lambda: self.tests == 1 and self.commit("main", "c", "3")
        c.land("x")
        main = self.git("origin", "rev-parse", "main")
        self.assertEqual((main, self.tests), (self.git("origin", "rev-parse", "x"), 2))
        self.assertEqual(self.git("origin", "ls-tree", "--name-only", main).split(), ["a", "b", "c"])
        self.assertEqual(self.git("origin", "merge-base", x, main), x)
        # All tests come after: the merge only waits for the quick ones.
        self.assertEqual(self.started, [("check.yml", "x", "quick"), ("deploy.yml", "main"), ("tidy.yml", "main"), ("check.yml", "main")])

    def test_says_what_went_wrong_after_it_landed(self):
        x = self.commit("x", "b", "2")
        self.ends = {"deploy.yml": "failure"}
        with self.assertRaisesRegex(c.Failed, "wasn't deployed"):
            c.land("x")
        self.assertEqual(self.git("origin", "rev-parse", "main"), x)
        self.commit("y", "c", "3")
        self.commit("main", "d", "4")
        self.ends = {"deploy.yml": "cancelled", "check.yml": "failure"}
        self.git("mine", "push", "-q", "-f", "origin", "y")
        with self.assertRaisesRegex(c.Failed, "not all tests pass"):
            c.land("y")

    def test_a_conflict_changes_nothing(self):
        x = self.commit("x", "a", "2")
        main = self.commit("main", "a", "3")
        with self.assertRaisesRegex(c.Failed, "same lines"):
            c.land("x")
        self.assertEqual([self.git("origin", "rev-parse", b) for b in ("x", "main")], [x, main])
        self.assertEqual(self.started, [])


class Connect(WithFly):
    """Setting it up, with stand-ins for fly and gh."""

    def setUp(self):
        super().setUp()
        self.log, self.secrets, self.runs, self.minted = [], {}, [7], ["good"]
        self.place, self.rules, self.admin, self.ends = None, [], True, "success"
        c.run = self.run_
        Fly.looks = [OLD]

    def run_(self, cmd, why="", do="", input=None):
        if cmd[0] == "git":
            return "https://github.com/o/r.git"
        if cmd[:3] == ["gh", "secret", "set"]:
            self.assertEqual(cmd[4:], ["--env", "sprite", "--repo", "o/r"])
            self.assertNotIn(input, cmd)
            self.secrets[cmd[3]] = input
        if cmd[:3] == ["gh", "workflow", "run"]:
            self.runs.insert(0, 8)
        if cmd[:3] == ["fly", "tokens", "create"]:
            self.log.append(cmd[cmd.index("--sprite") + 1])
            return self.minted.pop(0)
        if cmd[:2] != ["gh", "api"]:
            return ""
        path, how = cmd[2].split("?")[0].removeprefix("repos/o/r"), cmd[cmd.index("-X") + 1] if "-X" in cmd else "GET"
        if how != "GET":
            self.log.append(f"{how} {path} {input or ''}".strip())
        if how == "PUT":
            self.place = json.loads(input)
        return json.dumps({
            "": {"permissions": {"admin": self.admin}},
            "/environments": {"environments": [{"name": "other"}] + ([{"name": "sprite", **self.place}] if self.place else [])},
            "/environments/sprite/deployment-branch-policies": {"branch_policies": self.rules},
            "/actions/workflows/deploy.yml/runs": {"workflow_runs": [{"id": self.runs[0]}]},
            "/actions/runs/8": {"status": "completed", "conclusion": self.ends},
        }.get(path, {}))

    def go(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            try:
                c.connect("mine", "org")
            finally:
                self.assertNotIn("good", out.getvalue())
        return out.getvalue()

    def test_sets_everything_up(self):
        self.assertIn("Done", self.go())
        self.assertEqual(self.log, [
            'PUT /environments/sprite {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}',
            'POST /environments/sprite/deployment-branch-policies {"name": "main", "type": "branch"}',
            "mine=automations,start,stop,exec"])
        self.assertEqual(self.secrets, {"SPRITE_NAME": "mine", "SPRITE_TOKEN": "good"})

    def test_again_only_replaces_the_token(self):
        self.place = {"deployment_branch_policy": {"custom_branch_policies": True}}
        self.rules = [{"id": 1, "name": "main", "type": "branch"}]
        self.go()
        self.assertEqual(self.log, ["mine=automations,start,stop,exec"])

    def test_closes_what_was_open_to_other_branches(self):
        self.place = {"deployment_branch_policy": None}  # as the workflow makes it
        self.rules = [{"id": 1, "name": "main", "type": "branch"}, {"id": 2, "name": "claude/*", "type": "branch"}]
        self.go()
        self.assertEqual([line.split(" {")[0] for line in self.log[:2]], ["PUT /environments/sprite", "DELETE /environments/sprite/deployment-branch-policies/2"])

    def test_a_token_that_does_not_work_replaces_nothing(self):
        for looks, minted in (([404], ["good"]), ([OLD], ["bad"])):
            Fly.looks, self.minted = looks, minted
            with self.assertRaisesRegex(c.Failed, "keeps what it had"):
                self.go()
        self.admin = False
        with self.assertRaisesRegex(c.Failed, "admin"):
            self.go()
        self.assertEqual(self.secrets, {})

    def test_says_when_the_first_deploy_fails(self):
        self.ends = "failure"
        with self.assertRaises(c.Failed) as e:
            self.go()
        self.assertIn("/actions/runs/8", e.exception.do)


if __name__ == "__main__":
    unittest.main()
