"""Apply the latest local snapshot on each incoming Django request."""
import json
import logging
import time
from html import escape
from ipaddress import ip_address, ip_network

from django.conf import settings
from django.core.cache import cache
from django.http import HttpResponse

if __package__:
    from .django_webhook_view import clean_rules, snapshot_path
else:
    from django_webhook_view import clean_rules, snapshot_path

logger = logging.getLogger(__name__)


class DjangoFirewallMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response
        self.trusted = tuple(ip_network(cidr) for cidr in
                             getattr(settings, "FIREWALL_TRUSTED_PROXIES", ()))

    def get_client_ip(self, request):
        try:
            peer = ip_address(request.META.get("REMOTE_ADDR"))
        except ValueError:
            return None
        # Walk from the transport peer backwards. Never trust values prepended
        # by the first untrusted client or proxy.
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded and self.trusted:
            for item in reversed(forwarded.split(",")):
                if not any(peer in network for network in self.trusted):
                    break
                try:
                    peer = ip_address(item.strip())
                except ValueError:
                    break
        return str(peer)

    def get_ip_rule(self, ip):
        try:
            with snapshot_path().open(encoding="utf-8") as stream:
                rules = clean_rules(json.load(stream))
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            logger.error("Cannot read the firewall snapshot")
            return None
        return next((rule for rule in rules if rule["ip"] == ip), None)

    def check_rate_limit(self, ip, max_rpm):
        bucket = int(time.time() // 60)
        key = f"log-curator:rpm:{ip}:{bucket}"
        if cache.add(key, 1, timeout=120):
            return True
        try:
            return cache.incr(key) <= max_rpm
        except ValueError:
            # Counter was evicted between add and incr.
            cache.add(key, 1, timeout=120)
            return True

    def __call__(self, request):
        webhook = getattr(settings, "FIREWALL_WEBHOOK_PATH", "/firewall/webhook/")
        if request.path_info == webhook:
            return self.get_response(request)
        ip = self.get_client_ip(request)
        rule = self.get_ip_rule(ip)
        if rule:
            if rule["action"] == "BLOCK":
                reason = escape(rule.get("reason") or "Không có lý do cụ thể")
                html_content = f"""
                <!DOCTYPE html>
                <html>
                <head>
                    <title>Access Denied - Firewall Protection</title>
                    <meta charset="utf-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <style>
                        body {{ background: #0f172a; color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }}
                        .container {{ max-width: 500px; padding: 2rem; border: 1px solid #ef4444; border-radius: 1rem; background: #1e293b; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.3); }}
                        h1 {{ color: #ef4444; font-size: 2.2rem; margin-top: 0; }}
                        p {{ font-size: 1.1rem; line-height: 1.6; color: #94a3b8; }}
                        .meta {{ font-family: monospace; background: #0f172a; padding: 0.8rem; border-radius: 0.5rem; color: #f87171; text-align: left; font-size: 0.9rem; margin-top: 1.5rem; }}
                    </style>
                </head>
                <body>
                    <div class="container">
                        <h1>Mất Quyền Truy Cập</h1>
                        <p>Địa chỉ IP của bạn đã tạm thời bị chặn khỏi hệ thống của chúng tôi bởi lớp bảo vệ an ninh Firewall.</p>
                        <div class="meta">
                            <strong>IP của bạn:</strong> {escape(ip)}<br>
                            <strong>Nguyên nhân:</strong> {reason}
                        </div>
                    </div>
                </body>
                </html>
                """
                return HttpResponse(html_content, status=403, headers={"Cache-Control": "no-store"})

            # 2. Trường hợp giới hạn tần suất (RATE_LIMIT)
            if rule["action"] == "RATE_LIMIT":
                max_rpm = rule.get("requestsPerMinute")
                if not self.check_rate_limit(ip, max_rpm):
                    html_content = f"""
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <title>Too Many Requests</title>
                        <meta charset="utf-8">
                        <style>
                            body {{ background: #0f172a; color: #f1f5f9; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }}
                            .container {{ text-align: center; max-width: 500px; padding: 2rem; border: 1px solid #f59e0b; border-radius: 1rem; background: #1e293b; }}
                            h1 {{ color: #f59e0b; }}
                            p {{ color: #94a3b8; line-height: 1.5; }}
                        </style>
                    </head>
                    <body>
                        <div class="container">
                            <h1>Truy Cập Quá Nhanh</h1>
                            <p>Bạn đã gửi quá nhiều yêu cầu truy cập trong thời gian ngắn. Vui lòng làm chậm lại và thử lại sau ít phút.</p>
                            <p style="font-size: 0.8rem; color: #64748b;">Giới hạn tần suất: {max_rpm} RPM | IP: {escape(ip)}</p>
                        </div>
                    </body>
                    </html>
                    """
                    return HttpResponse(html_content, status=429, headers={
                        "Cache-Control": "no-store",
                        "Retry-After": str(60 - int(time.time()) % 60),
                    })

        return self.get_response(request)
