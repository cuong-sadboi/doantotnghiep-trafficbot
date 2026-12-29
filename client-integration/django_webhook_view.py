"""Django endpoint for authenticated Log Curator snapshots."""
import hmac
import json
import logging
import os
import tempfile
from datetime import datetime, timezone
from ipaddress import ip_address
from pathlib import Path

from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt

logger = logging.getLogger(__name__)


def snapshot_path():
    configured = getattr(settings, "FIREWALL_BLOCKED_IPS_FILE", None)
    return Path(configured) if configured else Path(settings.BASE_DIR) / "blocked_ips.json"


def clean_rules(rules):
    if not isinstance(rules, list):
        raise ValueError("Expected rules array")
    now = datetime.now(timezone.utc)
    active = []
    for rule in rules:
        if not isinstance(rule, dict) or not isinstance(rule.get("ip"), str):
            raise ValueError("Invalid rule")
        ip = str(ip_address(rule["ip"]))
        action = rule["action"]
        if action not in ("BLOCK", "RATE_LIMIT"):
            raise ValueError("Invalid action")
        rpm = rule.get("requestsPerMinute")
        if action == "RATE_LIMIT" and (type(rpm) is not int or rpm <= 0):
            raise ValueError("Invalid rate")
        reason = rule.get("reason")
        if reason is not None and not isinstance(reason, str):
            raise ValueError("Invalid reason")
        # Require explicit null for permanent rules. A missing expiry from an
        # outdated sender must not turn a temporary decision into a permanent one.
        expires = rule["expiresAt"]
        if expires is not None:
            if not isinstance(expires, str):
                raise ValueError("Invalid expiry")
            deadline = datetime.fromisoformat(expires.replace("Z", "+00:00"))
            if deadline.tzinfo is None:
                raise ValueError("Expected timezone")
            if deadline <= now:
                continue
        active.append({"ip": ip, "action": action, "requestsPerMinute": rpm,
                       "reason": reason, "expiresAt": expires})
    return active


@csrf_exempt
def firewall_webhook(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST required"}, status=405)
    expected = getattr(settings, "FIREWALL_WEBHOOK_TOKEN", "")
    token = request.headers.get("X-Firewall-Token", "")
    if (not isinstance(expected, str) or len(expected) < 32
            or not all(33 <= ord(c) <= 126 for c in expected)
            or not hmac.compare_digest(token.encode(), expected.encode())):
        return JsonResponse({"error": "Unauthorized"}, status=403)
    try:
        rules = clean_rules(json.loads(request.body)["rules"])
    except (ValueError, KeyError, TypeError, OverflowError):
        return JsonResponse({"error": "Invalid firewall snapshot"}, status=400)

    target = snapshot_path()
    pending = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8",
                                         dir=target.parent, delete=False) as stream:
            pending = Path(stream.name)
            json.dump(rules, stream)
        os.replace(pending, target)
    except OSError:
        logger.exception("Firewall snapshot write failed")
        if pending:
            pending.unlink(missing_ok=True)
        return JsonResponse({"error": "Unable to save firewall snapshot"}, status=503)
    return JsonResponse({"success": True, "count": len(rules)})
