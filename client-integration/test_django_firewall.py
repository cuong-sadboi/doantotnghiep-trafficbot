"""Offline smoke tests for the Django integration, run from this directory."""
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import django
from django.conf import settings

TOKEN = "t" * 32
if not settings.configured:
    settings.configure(DEFAULT_CHARSET="utf-8", SECRET_KEY="test-only")
django.setup()

from django.core.cache import cache
from django.http import HttpResponse
from django.test import RequestFactory, override_settings
from django_firewall_middleware import DjangoFirewallMiddleware
from django_webhook_view import firewall_webhook


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "private.json"
        config = override_settings(
            FIREWALL_WEBHOOK_TOKEN=TOKEN,
            FIREWALL_BLOCKED_IPS_FILE=self.path,
            FIREWALL_TRUSTED_PROXIES=["192.0.2.0/24"],
        )
        config.enable()
        self.addCleanup(config.disable)
        self.factory = RequestFactory()
        self.middleware = DjangoFirewallMiddleware(lambda req: HttpResponse("OK"))
        self.block = dict(ip="198.51.100.1", action="BLOCK", reason="<b>sample</b>", expiresAt=None)

    def deliver(self, rules, token=TOKEN):
        req = self.factory.post("/firewall/webhook/", {"rules": rules},
                                content_type="application/json", HTTP_X_FIREWALL_TOKEN=token)
        return firewall_webhook(req)

    def visit(self, ip="198.51.100.1", forwarded=""):
        return self.middleware(self.factory.get("/", REMOTE_ADDR=ip, HTTP_X_FORWARDED_FOR=forwarded))

    def test_rejected_snapshots_preserve_previous_rules(self):
        self.assertEqual(self.deliver([self.block]).status_code, 200)
        self.assertEqual(self.deliver([], "").status_code, 403)
        self.assertEqual(self.deliver([], "w" * 32).status_code, 403)
        self.assertEqual(self.deliver([dict(self.block, expiresAt="invalid")]).status_code, 400)
        self.assertEqual(self.deliver([dict(self.block, action="RATE_LIMIT")]).status_code, 400)
        self.assertEqual(json.loads(self.path.read_text())[0]["ip"], self.block["ip"])
        denied = self.visit()
        self.assertEqual(denied.status_code, 403)
        self.assertIn(b"&lt;b&gt;sample", denied.content)
        self.assertNotIn(b"<b>sample", denied.content)
        self.assertEqual(self.deliver([]).status_code, 200)
        self.assertEqual(self.visit().status_code, 200)

    def test_only_configured_proxies_are_trusted(self):
        self.deliver([self.block])
        self.assertEqual(self.visit(forwarded="203.0.113.5").status_code, 403)
        self.assertEqual(self.visit("203.0.113.5", "198.51.100.1").status_code, 200)
        chain = "203.0.113.5, 198.51.100.1, 192.0.2.10"
        self.assertEqual(self.visit("192.0.2.2", chain).status_code, 403)

    def test_expiry_is_checked_without_another_webhook(self):
        rule = dict(self.block, expiresAt="2030-01-01T00:00:00.000Z")
        with patch("django_webhook_view.datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime(2029, 1, 1, tzinfo=timezone.utc)
            self.deliver([rule])
            self.assertEqual(self.visit().status_code, 403)
            clock.now.return_value = datetime(2030, 1, 1, tzinfo=timezone.utc)
            self.assertEqual(self.visit().status_code, 200)

    def test_rate_limit_and_rollover(self):
        rule = dict(self.block, action="RATE_LIMIT", requestsPerMinute=1)
        self.deliver([rule])
        with patch("django_firewall_middleware.time.time", return_value=6000) as clock:
            cache.delete("log-curator:rpm:198.51.100.1:100")
            cache.delete("log-curator:rpm:198.51.100.1:101")
            self.assertEqual(self.visit().status_code, 200)
            response = self.visit()
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response["Retry-After"], "60")
            clock.return_value = 6060
            self.assertEqual(self.visit().status_code, 200)


if __name__ == "__main__":
    unittest.main()
