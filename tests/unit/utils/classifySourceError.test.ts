/**
 * classifySourceError 归类守卫（2026-12-14 审计 V3）。
 *
 * 状态码必须在「HTTP 5xx / status 5xx / error: 5xx」形态才归 http——
 * 裸三位数会把恰含数字的网络/解析报错误判成接口错误。限流文案必须
 * 抢在 http 之前命中（"error: 429" 两条正则都见过，429 优先）。
 *
 * @module tests/unit/utils/classifySourceError
 */
import { describe, it, expect } from "vitest";
import { classifySourceError } from "../../../src/core/sources/academic-search/utils";

describe("classifySourceError", () => {
  it("超时文案 → timeout", () => {
    expect(classifySourceError("A request to the server timed out")).toBe(
      "timeout",
    );
    expect(classifySourceError("request timeout after 30000ms")).toBe(
      "timeout",
    );
    expect(classifySourceError("socket timed-out")).toBe("timeout");
  });

  it("限流文案 → rate-limited（优先于 http）", () => {
    expect(classifySourceError("Semantic Scholar API error: 429")).toBe(
      "rate-limited",
    );
    expect(classifySourceError("GitHub rate limit reached")).toBe(
      "rate-limited",
    );
    expect(classifySourceError("OpenAlex API rate limited (HTTP 429)")).toBe(
      "rate-limited",
    );
    expect(
      classifySourceError(
        "[rate-limited] CORE: 429 after 3 attempt(s) with backoff (server asks retry after 60s); try again later",
      ),
    ).toBe("rate-limited");
  });

  it("显式状态码形态 → http", () => {
    expect(classifySourceError("Europe PMC API error: 500")).toBe("http");
    expect(classifySourceError("arXiv API error: 503")).toBe("http");
    expect(classifySourceError("PubMed ESearch error: 403")).toBe("http");
    expect(classifySourceError("GitHub API error: 422")).toBe("http");
    expect(classifySourceError("OpenAIRE API error: HTTP 502")).toBe("http");
    expect(classifySourceError("Unpaywall API error: HTTP 403")).toBe("http");
    expect(classifySourceError("bad status 502 from gateway")).toBe("http");
  });

  it("裸三位数不再误判 → network", () => {
    // 审计 V3 的触发样例：报错文本恰好含 4xx/5xx 数字但不指状态码
    expect(classifySourceError("error on line 404 of parser.c")).toBe(
      "network",
    );
    expect(classifySourceError("failed after 500 attempts")).toBe("network");
    expect(classifySourceError("invalid JSON near position 500")).toBe(
      "network",
    );
  });

  it("其余网络层文案 → network", () => {
    expect(classifySourceError("")).toBe("network");
    expect(classifySourceError(null)).toBe("network");
    expect(classifySourceError("getaddrinfo EAI_AGAIN api.example.com")).toBe(
      "network",
    );
    expect(classifySourceError("Network request failed")).toBe("network");
    expect(classifySourceError("socket hang up")).toBe("network");
  });
});
