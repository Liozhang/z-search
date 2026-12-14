/** Per-source academic search handlers. */

import { getPrefDynamic } from "../../../utils/prefs";
import { ZSEARCH_HTTP_HEADERS } from "../../../utils/httpHeaders";
import {
  parseRetryAfterSec,
  rateLimitDelayMs,
  rateLimitErrorText,
  backoffDelayMs,
} from "../../../utils/rateLimit";

export async function searchCORE(args: {
  query: string;
  maxResults?: number;
}): Promise<any> {
  const maxResults = Math.min(args.maxResults ?? 10, 20);
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...ZSEARCH_HTTP_HEADERS,
  };
  const coreApiKey = getPrefDynamic("apis.core.apiKey") as string;
  if (!coreApiKey) {
    return {
      success: false,
      error: "CORE requires an API key. Set it in preferences.",
      total: 0,
      articles: [],
      source: "core",
    };
  }
  headers["Authorization"] = `Bearer ${coreApiKey}`;

  const url = `https://api.core.ac.uk/v3/search/works?q=${encodeURIComponent(args.query)}&limit=${maxResults}`;

  // 重试策略（2026-12-14 审计 B4）：5xx/网络错误走指数退避（backoffDelayMs，
  // 5s×2^(n-1) ±20% jitter）；429 走 rateLimit 原语——优先尊重 Retry-After，
  // 对方要求等待超过上限（300s）时直接放弃，不再对限流盲重试；其余 4xx
  // 不重试。Zotero.HTTP.request 对非 2xx 抛异常，status 从异常上取。
  const MAX_RETRIES = 2;
  let lastError = "";
  let last429RetryAfter: number | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    try {
      // request() rejects on non-2xx — read status from the exception
      const response = await Zotero.HTTP.request("GET", url, {
        headers,
        timeout: 30000,
        errorDelayMax: 0,
      } as any);

      const data = JSON.parse(response.responseText ?? "");
      const results = data.results || [];

      const articles = results.map((item: any) => {
        const authors = (item.authors || [])
          .map(
            (a: any) => a.name || `${a.given || ""} ${a.family || ""}`.trim(),
          )
          .filter(Boolean)
          .join(", ");

        const journalName = item.journals?.[0]?.title || undefined;
        return {
          title: item.title || "",
          authors,
          year: item.yearPublished || item.publishedDate?.substring(0, 4) || "",
          abstract: item.description || item.abstract || "",
          doi: item.doi || "",
          url:
            item.sourceFulltextUrls?.[0] || item.downloadUrl || item.url || "",
          pdfUrl: item.downloadUrl || "",
          oaUrl: item.downloadUrl || item.sourceFulltextUrls?.[0] || "",
          citationCount: 0,
          source: "core" as const,
          containerTitle: journalName || undefined,
          journalName,
          publisher: item.publisher || undefined,
        };
      });

      return {
        total: data.totalCount || data.totalHits || results.length,
        returned: articles.length,
        source: "core",
        articles,
      };
    } catch (e: any) {
      lastError = e.message;
      const status: number = e?.status ?? 0;
      const isLastAttempt = attempt > MAX_RETRIES;

      if (status === 429) {
        last429RetryAfter = parseRetryAfterSec({
          headers: e?.response?.responseHeaders,
          body: e?.response?.responseText,
        });
        const delay = rateLimitDelayMs(last429RetryAfter, attempt - 1);
        // null = 对方要求等待超过上限，把 429 作为终态返回
        if (delay == null || isLastAttempt) break;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      // 5xx 与网络层失败（status 0）可重试；其余 4xx 立即放弃
      if ((status >= 500 || status === 0) && !isLastAttempt) {
        await new Promise((r) => setTimeout(r, backoffDelayMs(attempt)));
        continue;
      }
      break;
    }
  }

  // 终态：区分「限流退避后仍失败」与普通失败（调用方据此给不同文案）
  return {
    success: false,
    error:
      last429RetryAfter != null && /429/.test(lastError)
        ? rateLimitErrorText("CORE", MAX_RETRIES + 1, last429RetryAfter)
        : `CORE search failed after retries: ${lastError}`,
    total: 0,
    articles: [],
    source: "core",
  };
}
