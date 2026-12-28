# Log Curator API

See the [root guide](../README.md) for local startup and [deployment checklist](../DEPLOYMENT.md) for environment variables. Run npm ci and npm run start:dev to work on the API with an existing MySQL instance.

| Identity | Routes |
| --- | --- |
| Public | GET /health and POST /auth/register, /auth/login, /auth/google |
| Active account | /auth/me, /auth/dashboard and /ai/* |
| Administrator | /users, stream controls and firewall rules |
| Collector key | POST /streams/ingest with the internal service credential |
| Firewall client key | GET /firewall/check |

Run npm test -- --runInBand for unit tests and npm run test:e2e -- --runInBand for HTTP tests using service doubles.
