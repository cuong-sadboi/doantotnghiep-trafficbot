# Log Curator

Analyze combined HTTP access logs, group requests into sessions, and review suspected bot traffic. The public demo at `/demo` uses synthetic examples and visible User-Agent rules. Signed-in users can run Random Forest predictions on their own log files. Administrators can monitor a shared stream and manage firewall rules.

## Try the hosted demo

[Explore sample traffic](https://traffic-bot-frontend.onrender.com/demo) without an account. Select an IP to filter the chart. To try the model, [register as a viewer](https://traffic-bot-frontend.onrender.com/register), open [Analytics](https://traffic-bot-frontend.onrender.com/analytics) and upload [the sample log](examples/sample.log.txt). Expect two sessions from six requests. Use synthetic logs to avoid sharing personal data.

[Open Streams](https://traffic-bot-frontend.onrender.com/streams) to inspect simulated requests or import an Nginx Combined log (up to 1 MiB and 10,000 entries). Guests and viewers can investigate incidents, block an IP, or change rate limits in this tab. Local rules never change a server firewall. Reset the workspace to remove local entries and rules.

Administrators use the same pages with the shared API. To enable server access for the project owner, verify their account ID in the profile panel and configure ADMIN_USER_IDS on the backend. Connect an authorized source under Settings. Enforcement requires middleware at the monitored site.

The hosted API connects to TiDB Cloud over TLS. On Render, schema synchronization is disabled even if a bootstrap setting is left enabled. Provision tables before deploying against a new database. Check the deployed revision at [API health](https://traffic-bot-backend-m2x1.onrender.com/health).

## Run locally

Install Docker Compose and Node.js 22 or newer. Run these commands from the repository root.

~~~sh
node scripts/init-env.mjs
docker compose --profile collector up --build
~~~

1. Visit [localhost:3000/demo](http://localhost:3000/demo) and filter the sample traffic by IP.
2. Register a viewer account and open Analytics. Upload [sample.log.txt](examples/sample.log.txt). The six example requests form two sessions.
3. To grant admin access on your own instance, verify the account UUID in the authenticated profile or the users table. Add it to ADMIN_USER_IDS in the root .env and recreate the backend with `docker compose up -d --force-recreate backend`. Multiple IDs are comma-separated. New registrations always start as viewers.
4. For a stream, send combined logs through the optional collector or set STREAM_SOURCE_URL and STREAM_API_TOKEN for a PythonAnywhere access log. Use a new source key for each site. An empty stream before the first ingest is expected.

The init script never overwrites an existing .env. Run `docker compose up --build` to omit the Go collector. Local Compose creates a dedicated MySQL volume and enables schema synchronization only for development. Keep existing databases separate.

## Data flow

~~~mermaid
flowchart LR
  Server[Web server] -->|Combined logs| Go[Go collector]
  Go -->|Authenticated batch| Nest[NestJS API]
  Source[PythonAnywhere] -->|Polling| Nest
  UI[Next.js dashboard] <-->|JWT| Nest
  Nest <-->|Events and rules| DB[(MySQL)]
  Nest <-->|Seven numeric features per session| AI[Flask and Random Forest]
~~~

The API groups by IP and User-Agent, splitting sessions after 30 minutes of inactivity. An IP can be shared and a User-Agent can change. Uploaded logs are processed in memory. The stream stores parsed requests with IPs for admin review. It removes query strings and skips raw request lines. New batches trigger inference over the latest 500 requests for the active source. The in-memory ML summary resets on restart. A failed inference leaves the log entries available. ML predictions are advisory. Only explicitly enabled rate rules can automatically limit traffic.

## Collector

A trusted log shipper posts up to 500 combined lines and 40 KiB as text/plain to POST /v1/logs on port 8080. Supply a Bearer token using GO_COLLECTOR_KEY. The collector forwards batches to NestJS with a separate INGEST_SERVICE_KEY. Never put either key into browser JavaScript. Use HTTPS between hosts and a private network for backend services.

~~~sh
# In a trusted shell with GO_COLLECTOR_KEY exported
curl -H "Authorization: Bearer $GO_COLLECTOR_KEY" -H "Content-Type: text/plain" --data-binary @examples/sample.log.txt http://localhost:8080/v1/logs
~~~

## What the model can show

[Training and evaluation](AI-service/README.md) · [Generated metrics](AI-service/metrics.json)

The classifier trains on 8,000 simulated sessions and evaluates on 2,000 separate simulated sessions. The 86 log-derived samples have labels assigned by heuristics. Agreement with those labels was 48/86. Production accuracy remains unknown. Independent human labels are needed to estimate false positives on new sites.

## Verification

| Component | Commands in its directory |
| --- | --- |
| system-management | npm ci, npm run build, npm test -- --runInBand, npm run test:e2e -- --runInBand, npx eslint src test |
| admin-web/traffic-bot-system | npm ci, npm test, npm run lint, npm run build |
| system-management/go-api | go test ./... |
| AI-service | pip install -r requirements.txt, python train.py, python -m unittest discover -s tests |

See [deployment checklist](DEPLOYMENT.md) for environment variables and credential rotation.
