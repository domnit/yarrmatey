import importlib.machinery
import importlib.util
import json
import os
import unittest

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "deploy")
loader = importlib.machinery.SourceFileLoader("deploy", path)
d = importlib.util.module_from_spec(importlib.util.spec_from_loader("deploy", loader))
loader.exec_module(d)

HTTP = {"endpoint": {"port": 8080}, "public_url": "https://http--r.sprites.app", "exposure": "authenticated"}


class Fake(d.Sprite):
    """Answers like flyctl 0.5.41, and records what it was asked."""

    def __init__(self, services=None, automations=(), before="", unhealthy=0):
        super().__init__("r")
        self.services = services if services is not None else {"http": HTTP}
        self.automations, self.before, self.unhealthy, self.log = automations, before, unhealthy, []

    def fly(self, *args, name=""):
        self.log.append("exec" if args[0] == "exec" else " ".join(args))
        if args[0] == "exec":
            script, rest = args[5], args[7:]
            for name in ("PREPARE", "INSTALL", "SWITCH", "HEALTHY"):
                if script == getattr(d, name):
                    self.log[-1] = " ".join((name, *rest))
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
        d.build = lambda: ("abc123", "/build/reader", "f00d")
        d.signed_out = lambda u: self.asked.append(u) or True

    def go(self, s):
        d.deploy(s, False, d.DAILY, lambda m: None)

    def test_order(self):
        s = Fake(before="old")
        self.go(s)
        steps = [line for line in s.log if not line.endswith("--json") and line != "exec"]
        self.assertEqual([" ".join(line.split()[:2]) for line in steps], [
            "checkpoint create", "file push", "PREPARE", "INSTALL abc123", "SWITCH abc123", "services register",
            "services restart", "HEALTHY 1", "automations create"])
        self.assertIn("sudo -n -u reader -- /opt/yarrmatey/current/reader serve --port 8080 --origin https://r.sprites.app --data", steps[5])
        self.assertIn("--cron 17 11 * * *", steps[8])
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
        self.assertIn("SWITCH old", s.log)
        self.assertFalse([line for line in s.log if line.startswith("automations create")])

    def test_a_public_address_fails(self):
        d.signed_out = lambda u: False
        with self.assertRaisesRegex(d.Failed, "login page"):
            self.go(Fake())

    def test_restore_sets_a_new_epoch(self):
        s = Fake()
        d.restore(s, "v3", lambda m: None)
        self.assertEqual(s.log, ["restore v3 --yes", "exec", "services restart http", "HEALTHY 1"])

    def test_versions_match(self):
        with open(os.path.join(d.ROOT, "internal/api/api.go")) as f:
            self.assertIn(f"const Version = {d.app_version()}\n", f.read())


if __name__ == "__main__":
    unittest.main()
