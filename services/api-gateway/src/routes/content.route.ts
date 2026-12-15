import { Router } from "express";
import type { GatewayConfig } from "../configs/environment";

const UUID =
    "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
// ID tài nguyên: UUID (chuẩn mới) hoặc ObjectId 24-hex (dữ liệu cũ)
const ID = `(?:${UUID}|[0-9a-fA-F]{24})`;

interface ContentRoute {
    methods: readonly string[];
    pattern: RegExp;
}

const route = (methods: readonly string[], path: string): ContentRoute => ({
    methods,
    pattern: new RegExp(`^${path}/?$`),
});

/**
 * Bảng route công khai của Content Service (khớp contracts/content/openapi.json).
 * Chỉ cặp (method, path) có trong bảng mới được chuyển tiếp; còn lại rơi xuống 404.
 */
export const CONTENT_ROUTES: readonly ContentRoute[] = [
    route(["GET", "POST"], "/news"),
    route(["GET", "PATCH", "DELETE"], `/news/${ID}`),
    route(["PUT"], `/news/${ID}/publication`),
    route(["GET", "POST"], `/centers/${UUID}/reviews`),
    route(["GET"], "/reviews"),
    route(["GET"], "/reviews/reports"),
    route(["POST"], `/reviews/${ID}/report`),
    route(["PUT"], `/reviews/${ID}/reply`),
    route(["PUT"], `/reviews/${ID}/moderation`),
];

const BODY_METHODS = ["POST", "PATCH", "PUT"];
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;

export function isContentRoute(method: string, path: string): boolean {
    return CONTENT_ROUTES.some(
        (item) => item.methods.includes(method) && item.pattern.test(path),
    );
}

export function contentRoutes(
    config: GatewayConfig,
    transport: typeof fetch = fetch,
) {
    const router = Router();

    router.use("/content", async (req, res, next) => {
        if (!isContentRoute(req.method, req.path)) {
            return next();
        }

        const baseUrl =
            config.contentUrl || "http://localhost:3001";

        // Express đã bỏ prefix /api/content khi vào router này.
        // req.url vẫn chứa query string nếu có.
        const target = new URL(
            "/content" + req.url,
            baseUrl,
        );

        const headers: Record<string, string> = {
            Accept: "application/json",
        };

        // Chuyển tiếp JWT tới Content Service
        const authorization = req.get("authorization");

        if (authorization) {
            headers.Authorization = authorization;
        }

        const requestId = req.get("x-request-id");

        if (requestId) {
            headers["X-Request-Id"] = requestId;
        }

        // Khóa khử trùng lặp (bắt buộc ở review/report/publication/moderation)
        const idempotencyKey = req.get("idempotency-key");

        if (idempotencyKey && IDEMPOTENCY_KEY.test(idempotencyKey)) {
            headers["Idempotency-Key"] = idempotencyKey;
        }

        const hasBody = BODY_METHODS.includes(req.method);

        if (hasBody) {
            headers["Content-Type"] = "application/json";
        }

        try {
            const upstream = await transport(target, {
                method: req.method,
                headers,
                body: hasBody
                    ? JSON.stringify(req.body ?? {})
                    : undefined,
                signal: AbortSignal.timeout(
                    config.contentTimeout || 5000,
                ),
                redirect: "manual",
            });

            // Không cho Gateway tự chuyển hướng sang URL lạ
            if (
                upstream.status >= 300 &&
                upstream.status < 400
            ) {
                return res.status(502).json({
                    message: "Content Service trả về redirect",
                });
            }

            const responseBody = await upstream.text();

            if (upstream.status === 204) {
                return res.status(204).end();
            }

            const contentType =
                upstream.headers.get("content-type") ||
                "application/json";

            return res
                .status(upstream.status)
                .type(contentType)
                .send(responseBody);
        } catch (error) {
            const isTimeout =
                error instanceof Error &&
                (error.name === "TimeoutError" ||
                    error.name === "AbortError");

            return res.status(isTimeout ? 504 : 502).json({
                message: isTimeout
                    ? "Content Service phản hồi quá thời gian"
                    : "Content Service không sẵn sàng",
            });
        }
    });

    return router;
}
