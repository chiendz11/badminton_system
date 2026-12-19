import { randomBytes } from "node:crypto";

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceparent: string;
  sampled: boolean;
}

export interface OtlpSpanInput {
  serviceName: string;
  name: string;
  traceContext: TraceContext;
  startTimeNs: bigint;
  endTimeNs: bigint;
  httpMethod: string;
  httpRoute: string;
  httpStatusCode: number;
  requestId?: string;
}

const TRACEPARENT_RE =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

export function parseTraceparent(
  header?: string | string[] | null,
): { traceId: string; parentSpanId: string; sampled: boolean } | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || typeof raw !== "string") return null;
  const match = TRACEPARENT_RE.exec(raw.trim());
  if (!match) return null;
  const [, version, traceId, parentSpanId, flags] = match;
  if (version === "ff") return null;
  if (/^0+$/.test(traceId) || /^0+$/.test(parentSpanId)) return null;
  const sampled = (Number.parseInt(flags, 16) & 1) === 1;
  return {
    traceId: traceId.toLowerCase(),
    parentSpanId: parentSpanId.toLowerCase(),
    sampled,
  };
}

export function startTraceContext(
  incomingTraceparent?: string | string[] | null,
): TraceContext {
  const parsed = parseTraceparent(incomingTraceparent);
  const traceId = parsed ? parsed.traceId : randomHex(16);
  const parentSpanId = parsed ? parsed.parentSpanId : undefined;
  const spanId = randomHex(8);
  const sampled = parsed ? parsed.sampled : true;
  const flag = sampled ? "01" : "00";
  return {
    traceId,
    spanId,
    parentSpanId,
    sampled,
    traceparent: `00-${traceId}-${spanId}-${flag}`,
  };
}

export function exportOtlpSpan(span: OtlpSpanInput): void {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint || !span.traceContext.sampled) return;

  const url = endpoint.endsWith("/v1/traces")
    ? endpoint
    : `${endpoint.replace(/\/+$/, "")}/v1/traces`;

  const attributes: Array<{
    key: string;
    value: { stringValue?: string; intValue?: string };
  }> = [
    { key: "http.method", value: { stringValue: span.httpMethod } },
    { key: "http.route", value: { stringValue: span.httpRoute } },
    {
      key: "http.status_code",
      value: { intValue: String(span.httpStatusCode) },
    },
  ];
  if (span.requestId) {
    attributes.push({
      key: "app.request_id",
      value: { stringValue: span.requestId },
    });
  }

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            {
              key: "service.name",
              value: { stringValue: span.serviceName },
            },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "@badminton/observability" },
            spans: [
              {
                traceId: span.traceContext.traceId,
                spanId: span.traceContext.spanId,
                ...(span.traceContext.parentSpanId
                  ? { parentSpanId: span.traceContext.parentSpanId }
                  : {}),
                name: span.name,
                kind: 2,
                startTimeUnixNano: span.startTimeNs.toString(),
                endTimeUnixNano: span.endTimeNs.toString(),
                attributes,
                status: {
                  code: span.httpStatusCode >= 500 ? 2 : 1,
                },
              },
            ],
          },
        ],
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  timer.unref?.();

  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch(() => {
      // Best-effort telemetry export must never impact request execution.
    })
    .finally(() => {
      clearTimeout(timer);
    });
}
