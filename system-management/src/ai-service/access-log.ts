import { isIP } from 'node:net';

export interface LogEvent {
  ip: string;
  loggedAt: Date;
  path: string;
  method: string;
  status: number;
  size: number;
  userAgent: string;
}

const combined =
  /^(\S+) \S+ \S+ \[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}:\d{2}:\d{2}) ([+-]\d{4})\] "([A-Z]{1,12}) (\S+) HTTP\/[\d.]+" ([1-5]\d\d) (\d+|-) "[^"]*" "([^"]*)"/;
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

// Never persist query strings, referer URLs or the raw request line.
export function parseAccessLine(line: string): LogEvent | null {
  const match = combined.exec(line.trim());
  if (!match) return null;
  const [
    ,
    ip,
    day,
    month,
    year,
    time,
    zone,
    method,
    target,
    status,
    bytes,
    agent,
  ] = match;
  const monthId = months.indexOf(month) + 1;
  const path = target.split(/[?#]/, 1)[0];
  const size = bytes === '-' ? 0 : Number(bytes);
  if (
    !isIP(ip) ||
    !monthId ||
    !path.startsWith('/') ||
    path.length > 2048 ||
    size > 2147483647
  )
    return null;
  const loggedAt = new Date(
    year +
      '-' +
      String(monthId).padStart(2, '0') +
      '-' +
      day +
      'T' +
      time +
      zone,
  );
  if (!Number.isFinite(loggedAt.getTime())) return null;
  return {
    ip,
    loggedAt,
    path,
    method,
    status: Number(status),
    size,
    userAgent: agent.slice(0, 512),
  };
}

export function buildSessions(entries: LogEvent[]) {
  const current = new Map<string, LogEvent[]>();
  const sessions: LogEvent[][] = [];
  for (const event of [...entries].sort(
    (a, b) => a.loggedAt.getTime() - b.loggedAt.getTime(),
  )) {
    const key = event.ip + ' ' + event.userAgent;
    let group = current.get(key);
    if (
      !group ||
      event.loggedAt.getTime() - group[group.length - 1].loggedAt.getTime() >=
        30 * 60 * 1000
    ) {
      group = [];
      current.set(key, group);
      sessions.push(group);
    }
    group.push(event);
  }
  return sessions.map((group) => {
    const first = group[0],
      last = group[group.length - 1];
    const duration =
      (last.loggedAt.getTime() - first.loggedAt.getTime()) / 1000;
    const count = group.length;
    return {
      ip: first.ip,
      features: {
        requests_per_minute: duration
          ? +((count * 60) / duration).toFixed(4)
          : count * 60,
        session_duration: duration,
        unique_pages: new Set(group.map((r) => r.path)).size,
        avg_click_interval:
          count > 1 ? +(duration / (count - 1)).toFixed(4) : 0,
        is_headless: /bot|crawl|spider|headless/i.test(first.userAgent) ? 1 : 0,
        user_agent_length: first.userAgent.length,
        visit_count: count,
      },
    };
  });
}

export function summarize(entries: LogEvent[]) {
  const statusCodes: Record<string, number> = {};
  const hours = new Map<
    string,
    {
      time: string;
      ok: number;
      warning: number;
      error: number;
      bandwidth: number;
    }
  >();
  let bytes = 0;
  for (const event of entries) {
    statusCodes[event.status] = (statusCodes[event.status] ?? 0) + 1;
    bytes += event.size;
    const time =
      event.loggedAt.toISOString().slice(0, 13).replace('T', ' ') + ':00 UTC';
    const hour = hours.get(time) ?? {
      time,
      ok: 0,
      warning: 0,
      error: 0,
      bandwidth: 0,
    };
    if (event.status >= 500) hour.error++;
    else if (event.status >= 400) hour.warning++;
    else hour.ok++;
    hour.bandwidth += event.size / (1024 * 1024);
    hours.set(time, hour);
  }
  return {
    statusCodes,
    totalBandwidth: +(bytes / (1024 * 1024)).toFixed(2),
    avgResponseSize: +(bytes / entries.length / 1024).toFixed(2),
    timeline: Array.from(hours.values())
      .sort((a, b) => a.time.localeCompare(b.time))
      .map((h) => ({ ...h, bandwidth: +h.bandwidth.toFixed(4) })),
  };
}
