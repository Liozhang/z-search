/**
 * Crossref select 白名单守护（2026-12-14 审计 V1）。
 *
 * crossref.ts 的 SELECT_FIELDS 是硬约束：白名单含未知字段 Crossref 整单
 * 400；映射新增消费字段而白名单忘了加，则该字段恒为空且无人察觉。
 * 本测试静态解析 crossref.ts 源码：
 *   1. SELECT_FIELDS 数组字面量
 *   2. mapCrossRefWork 内对 item 的字段访问（item.X / item["X-Y"]）
 * 断言每个消费字段都在白名单里。
 *
 * @module tests/unit/core/sources/academic-search/crossref-select
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "..",
);
const SOURCE = readFileSync(
  path.join(REPO, "src", "core", "sources", "academic-search", "crossref.ts"),
  "utf8",
);

function extractSelectFields(): string[] {
  const m = SOURCE.match(/const SELECT_FIELDS = \[([\s\S]*?)\];/);
  expect(m, "SELECT_FIELDS array must exist").toBeTruthy();
  return [...m![1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

function extractConsumedFields(): string[] {
  const fn = SOURCE.match(/export function mapCrossRefWork[\s\S]*?\n\}/);
  expect(fn, "mapCrossRefWork must exist").toBeTruthy();
  const body = fn![0];
  const fields = new Set<string>();
  for (const m of body.matchAll(
    /item(?:\.|\[)(?:"([^"]+)"|([A-Za-z_$][\w$]*))/g,
  )) {
    fields.add(m[1] ?? m[2]);
  }
  return [...fields].sort();
}

describe("Crossref SELECT_FIELDS 白名单守护", () => {
  it("mapCrossRefWork 消费的每个字段都在 SELECT_FIELDS 里", () => {
    const selected = new Set(extractSelectFields());
    const consumed = extractConsumedFields();
    expect(consumed.length).toBeGreaterThan(0);
    const missing = consumed.filter((f) => !selected.has(f));
    expect(
      missing,
      `映射消费的字段不在 SELECT_FIELDS 白名单里（缺失时该字段恒为空且无人察觉；新增 select 字段须与映射同步）：${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("白名单含 required 字段 DOI（去重身份判定依赖它）", () => {
    expect(extractSelectFields()).toContain("DOI");
  });
});
