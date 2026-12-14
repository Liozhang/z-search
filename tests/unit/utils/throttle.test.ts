/**
 * 节流器并发守卫（2026-12-14 审计 B1）。
 *
 * 旧实现「先 await 后写时间戳」在并发下所有调用方读到同一时间戳、睡同一
 * 时长后齐射——节流完全失效。新实现同步占位时隙：并发 N 次各得一个不重叠
 * 的时隙，实测发令时刻的相邻间隔不得小于节流间隔。
 *
 * @module tests/unit/utils/throttle
 */
import { describe, it, expect } from "vitest";
import {
  ncbiThrottle,
  NCBI_THROTTLE_MS,
} from "../../../src/utils/ncbiThrottle";
import {
  openalexThrottle,
  OPENALEX_THROTTLE_MS,
} from "../../../src/utils/openalexThrottle";

/** 时钟抖动容差（setTimeout 实际精度）。 */
const JITTER_MS = 40;

async function collectLaunchTimes(
  throttle: () => Promise<void>,
  concurrency: number,
): Promise<number[]> {
  const times = await Promise.all(
    Array.from({ length: concurrency }, async () => {
      await throttle();
      return Date.now();
    }),
  );
  return times.sort((a, b) => a - b);
}

function expectGapsAtLeast(times: number[], minGap: number) {
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    expect(gap).toBeGreaterThanOrEqual(minGap - JITTER_MS);
  }
}

describe("ncbiThrottle 并发占位", () => {
  it("并发 4 次各得独立时隙，相邻发令间隔 ≥ NCBI_THROTTLE_MS", async () => {
    const times = await collectLaunchTimes(ncbiThrottle, 4);
    expectGapsAtLeast(times, NCBI_THROTTLE_MS);
  }, 15000);

  it("串行调用被节流到间隔 ≥ NCBI_THROTTLE_MS", async () => {
    await ncbiThrottle();
    const t1 = Date.now();
    await ncbiThrottle();
    const t2 = Date.now();
    expect(t2 - t1).toBeGreaterThanOrEqual(NCBI_THROTTLE_MS - JITTER_MS);
  }, 15000);
});

describe("openalexThrottle 并发占位", () => {
  it("并发 3 次各得独立时隙，相邻发令间隔 ≥ OPENALEX_THROTTLE_MS", async () => {
    const times = await collectLaunchTimes(openalexThrottle, 3);
    expectGapsAtLeast(times, OPENALEX_THROTTLE_MS);
  }, 15000);
});
