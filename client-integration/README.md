# Firewall integrations

NestJS saves rules. An integrated application enforces them. Use separate random secrets of at least 32 printable ASCII characters without spaces. Keep them out of public code and frontend settings.

## Django webhook

Copy `django_webhook_view.py` and `django_firewall_middleware.py` into the same Python package in your application, for example `myapp`. Add these settings after defining `MIDDLEWARE`.

```python
import os

FIREWALL_WEBHOOK_TOKEN = os.environ["FIREWALL_WEBHOOK_TOKEN"]
FIREWALL_BLOCKED_IPS_FILE = os.environ["FIREWALL_BLOCKED_IPS_FILE"]
FIREWALL_TRUSTED_PROXIES = []
MIDDLEWARE.insert(0, "myapp.django_firewall_middleware.DjangoFirewallMiddleware")
```

Use an absolute path in a private writable directory outside static and media folders. All application workers must share the file. Configure a shared Django cache with atomic add and increment operations for cross-worker limits. The default local memory cache counts per process. Each IP has a counter per clock minute. The middleware returns 403 for blocks and 429 with a Retry-After header for requests past the limit.

Set the proxy list only when the trusted reverse proxy appends or overwrites the client address. List only the actual proxy IPs or CIDRs. The middleware reads X-Forwarded-For from right to left starting at REMOTE_ADDR and stops at the first untrusted address.

Register the view in the project URL configuration.

```python
from django.urls import path
from myapp.django_webhook_view import firewall_webhook

urlpatterns += [path("firewall/webhook/", firewall_webhook)]
```

Set `FIREWALL_WEBHOOK_URL` on NestJS to the exact HTTPS endpoint including its trailing slash. If the path differs, also set `FIREWALL_WEBHOOK_PATH` in Django to match. Set the same fresh `FIREWALL_WEBHOOK_TOKEN` on both servers. NestJS sends the active snapshot at startup, after edits and on a manual retry. Delivery status tracks the last acknowledgement in the current backend process. It cannot verify that middleware handles application traffic.

A rejected update leaves the last saved snapshot intact. Each request checks expiry independently. The middleware permits traffic before the first snapshot and when the local file cannot be read. The current format requires an explicit expiresAt for every rule, including null for permanent rules. When upgrading, send a fresh snapshot before relying on protection. Verify on staging with a temporary test rule and confirm that it expires.

Run the integration tests offline in this directory with Django installed using `python -m unittest -v test_django_firewall`.

## Flask polling

Set the same unique `FIREWALL_SERVICE_KEY` on Flask and NestJS. Install Flask and requests, then register `FirewallMiddleware` from `firewall_middleware.py` using `app.before_request(middleware.intercept)`. Pass the HTTPS backend URL to the constructor. Plain HTTP is accepted for loopback development only.

Flask uses the server's resolved remote address. Configure any trusted reverse proxy upstream. Decisions are cached for up to 60 seconds by default and expire at the earlier rule deadline. The middleware permits requests during an outage after the cache expires. Counters apply per process. Flask polling is independent of Django webhook delivery.
