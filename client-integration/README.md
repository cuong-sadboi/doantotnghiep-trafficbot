# Firewall integrations

The NestJS service stores decisions. Your application applies them.

- Flask uses firewall_middleware.py. Set the same unique FIREWALL_SERVICE_KEY in both the client and NestJS before registering the middleware. It queries the private backend and caches decisions for 60 seconds. It permits requests during a backend outage. Configure a trusted reverse proxy for the correct client address.
- Django uses django_webhook_view.py to receive the rule list and django_firewall_middleware.py to read the local file. Set FIREWALL_WEBHOOK_TOKEN in Django settings and NestJS. Configure FIREWALL_WEBHOOK_URL on NestJS to point to the HTTPS webhook. Keep the file out of public static directories.

Use separate randomly generated keys of 32 characters or more. Test on a staging site first.
