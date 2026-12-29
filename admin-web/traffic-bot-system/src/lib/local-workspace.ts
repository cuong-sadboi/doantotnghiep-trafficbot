// Only the current browser tab is affected. No transport or server credentials.
const key = "log-curator:local-workspace";

interface Entry {
  ip: string;
  method: string;
  path: string;
  status: number;
  size: number;
  userAgent: string;
  loggedAt: string;
}

interface Rule {
  id: string;
  ip: string;
  action: "BLOCK" | "RATE_LIMIT";
  reason: string;
  requestsPerMinute: number | null;
  expiresAt: string | null;
  createdAt: string;
}

interface LocalData {
  entries: Entry[] | null;
  bytes: number;
  updatedAt: string;
  rules: Rule[];
  config: {
    sourceKey: string;
    ddosEnabled: boolean;
    ddosThreshold: number;
    ddosLimitRpm: number;
    ddosLimitDuration: number;
  };
}

function load(): LocalData {
  const value = window.sessionStorage.getItem(key);
  if (value) {
    const data: LocalData = JSON.parse(value);
    data.rules = data.rules.filter(r => !r.expiresAt || Date.parse(r.expiresAt) > Date.now());
    return data;
  }
  return {
    entries: null, bytes: 0, updatedAt: new Date().toISOString(), rules: [],
    config: { sourceKey: "local", ddosEnabled: false, ddosThreshold: 100, ddosLimitRpm: 60, ddosLimitDuration: 24 },
  };
}

function save(data: LocalData) {
  data.updatedAt = new Date().toISOString();
  window.sessionStorage.setItem(key, JSON.stringify(data));
}

export function resetLocalWorkspace(): void {
  window.sessionStorage.removeItem(key);
}

export function getLocalSource(): "file" | "sample" {
  try {
    return typeof window !== "undefined" && load().entries ? "file" : "sample";
  } catch {
    return "sample";
  }
}

function sample(): Entry[] {
  const now = Date.now();
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const pages = ["/", "/news", "/products", "/offers", "/cart", "/login"];
  return Array.from({ length: 360 }, (_, i) => {
    const burst = i < 120;
    const bot = i % 7 === 0;
    const age = burst ? i * 450 : 60000 + (i - 120) * 75000;
    return {
      ip: burst ? "192.0.2.14" : bot ? "198.51.100.27" : "203.0.113." + (i % 18 + 1),
      method: burst || i % 6 === 5 ? "POST" : "GET",
      path: burst ? "/login" : pages[i % pages.length],
      status: burst ? (i % 4 === 0 ? 429 : 401) : i % 19 === 0 ? 503 : i % 13 === 0 ? 404 : 200,
      size: 210 + (i * 107) % 14300,
      userAgent: burst ? "ExampleBot/1.0" : bot ? "ExampleCrawler" : i % 2 ? "Firefox/134" : "Chrome/133",
      loggedAt: new Date(Math.max(midnight, now - age)).toISOString(),
    };
  });
}

function isIp(ip: string) {
  if (!ip.includes(":")) {
    const parts = ip.split(".");
    return parts.length === 4 && parts.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) < 256);
  }
  if (!/^[\da-f:.]{2,45}$/i.test(ip)) return false;
  return URL.canParse("http://[" + ip + "]/");
}

// Mirror the API's Nginx Combined fields. Discard raw lines, referrers, query strings and fragments.
const combined = /^(\S+) \S+ \S+ \[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}:\d{2}:\d{2}) ([+-]\d{4})\] "([A-Z]{1,12}) (\S+) HTTP\/[\d.]+" ([1-5]\d\d) (\d+|-) "[^"]*" "([^"]*)"/;
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

export function importLocalLogs(text: string): number {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > 1024 * 1024) throw new Error("Max 1 MiB");
  const entries: Entry[] = [];
  for (const line of text.split("\n")) {
    const match = combined.exec(line.trim());
    if (!match) continue;
    const [, ip, day, mon, year, time, zone, method, target, code, length, agent] = match;
    const month = String(months.indexOf(mon) + 1).padStart(2, "0");
    const date = new Date(year + "-" + month + "-" + day + "T" + time + zone);
    const path = target.split(/[?#]/, 1)[0];
    const size = length === "-" ? 0 : Number(length);
    if (!isIp(ip) || !path.startsWith("/") || path.length > 2048 || size > 2147483647 || !Number.isFinite(date.getTime())) continue;
    entries.push({ ip, method, path, status: Number(code), size, userAgent: agent.slice(0, 512), loggedAt: date.toISOString() });
    if (entries.length > 10000) throw new Error("Max 10,000 entries");
  }
  if (!entries.length) return 0;
  entries.sort((a, b) => b.loggedAt.localeCompare(a.loggedAt));
  const data = { ...load(), entries, bytes };
  autoLimit(data);
  save(data);
  return entries.length;
}

function makeRule(ip: string, action: Rule["action"], reason: string, hours: number, rpm: number): Rule {
  return {
    id: ip, ip, action, reason, createdAt: new Date().toISOString(),
    requestsPerMinute: action === "BLOCK" ? null : rpm,
    expiresAt: hours ? new Date(Date.now() + hours * 3600000).toISOString() : null,
  };
}

// A local replay uses the final minute in the file, including for historical logs.
function autoLimit(data: LocalData) {
  const c = data.config;
  if (!c.ddosEnabled) return;
  const entries = data.entries ?? sample();
  const since = Date.parse(entries[0].loggedAt) - 60000;
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (Date.parse(entry.loggedAt) < since) break;
    counts.set(entry.ip, (counts.get(entry.ip) ?? 0) + 1);
  }
  const existing = new Set(data.rules.map(rule => rule.ip));
  for (const [ip, count] of counts) {
    if (count > c.ddosThreshold && !existing.has(ip)) {
      data.rules.push(makeRule(ip, "RATE_LIMIT", "Auto DDoS · " + count + " req/min", c.ddosLimitDuration, c.ddosLimitRpm));
    }
  }
}

function error(message: string, status = 400) {
  return Response.json({ message }, { status });
}

export async function localFetch(path: string, options: RequestInit = {}): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//")) return error("Invalid local path");
  const [route, query] = path.split("?", 2);
  const method = (options.method ?? "GET").toUpperCase();
  const data = load();
  if (method === "GET" && route === "/streams/status") {
    return Response.json({
      ...data.config, sourceUrl: "", tokenConfigured: false, ml: null,
      updatedAt: data.updatedAt, lastByteOffset: data.bytes,
    });
  }
  if (method === "GET" && route === "/streams/entries") {
    const params = new URLSearchParams(query);
    const start = params.get("startDate");
    const end = params.get("endDate");
    const from = start ? Date.parse(start) : -Infinity;
    const to = end ? Date.parse(end) : Infinity;
    const limit = Math.min(10000, Math.max(0, Number(params.get("limit") ?? 10000)));
    const skip = Math.max(0, Number(params.get("offset") ?? 0));
    const entries = (data.entries ?? sample()).filter(e => {
      const at = Date.parse(e.loggedAt);
      return at >= from && at <= to;
    });
    return Response.json(entries.slice(skip, skip + limit).map((entry, i) => ({
      ...entry, id: String(skip + i), sourceKey: data.config.sourceKey, rawLine: "",
    })));
  }
  if (method === "GET" && route === "/firewall/rules") return Response.json(data.rules);
  if (method === "DELETE" && route.startsWith("/firewall/rules/")) {
    const ip = decodeURIComponent(route.slice("/firewall/rules/".length));
    if (!isIp(ip)) return error("Invalid IP address");
    data.rules = data.rules.filter(rule => rule.ip !== ip);
    save(data);
    return Response.json({ success: true });
  }
  if (method !== "POST") return error("Unknown local endpoint", 404);
  let body;
  try {
    body = JSON.parse(String(options.body ?? "{}"));
  } catch {
    return error("Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return error("Invalid JSON body");
  if (body.sourceUrl || body.apiToken) return error("Remote sources require administrator access", 403);
  if (route === "/streams/config" || route === "/streams/sync") {
    if (route === "/streams/config") {
      const { sourceKey, ddosEnabled, ddosThreshold, ddosLimitRpm, ddosLimitDuration } = { ...data.config, ...body };
      if (typeof sourceKey !== "string" || !/^[\w.-]{1,64}$/.test(sourceKey) || typeof ddosEnabled !== "boolean") {
        return error("Invalid stream configuration");
      }
      if ([ddosThreshold, ddosLimitRpm, ddosLimitDuration].some(n => !Number.isSafeInteger(n) || n < 1 || n > 1000000)) {
        return error("Invalid rate limit");
      }
      data.config = { sourceKey, ddosEnabled, ddosThreshold, ddosLimitRpm, ddosLimitDuration };
    }
    autoLimit(data);
    save(data);
    return Response.json({ success: true }, { status: 201 });
  }
  if (route === "/firewall/rules") {
    const { ip, action, reason = "", durationHours = 0, requestsPerMinute = 60 } = body;
    if (typeof ip !== "string" || !isIp(ip)) return error("Invalid IP address");
    if ((action !== "BLOCK" && action !== "RATE_LIMIT") || typeof reason !== "string" || reason.length > 255 ||
        !Number.isFinite(durationHours) || durationHours < 0 || durationHours > 87600 ||
        !Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1 || requestsPerMinute > 2147483647) {
      return error("Invalid firewall rule");
    }
    const rule = makeRule(ip, action, reason, durationHours, requestsPerMinute);
    data.rules = [rule, ...data.rules.filter(r => r.ip !== ip)];
    save(data);
    return Response.json(rule, { status: 201 });
  }
  return error("Unknown local endpoint", 404);
}
