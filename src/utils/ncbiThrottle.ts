/**
 * NCBI E-utilities 全局节流（单一模块级时钟）。
 *
 * NCBI 无 API key 硬限 3 req/s；本守卫保守取 334 ms/req，确保
 * 所有 NCBI 调用方共享同一速率预算，不论并发来源。
 *
 * 用法：在每次 Zotero.HTTP.request / httpJsonGet 之前 await ncbiThrottle()。
 *
 * 并发语义（2026-12-14 审计 B1 修复）：同步占位时隙后再等待——每个调用方
 * 各得一个不重叠的时隙，而非读同一时间戳、睡同一时长后齐射。此前
 * 「先 await 再写时间戳」在并发扇出（SearchPipeline 的 Promise.allSettled）
 * 下节流完全失效，瞬时并发直达 3 req/s 限额以上。
 */

/** 间隔 ≥ 334 ms（3 req/s 上限的保守折半 + 少量余量）。导出仅供测试。 */
export const NCBI_THROTTLE_MS = 334;

/** 下一个可用时隙的绝对时刻（模块级单一时钟）。 */
let _nextSlotAt = 0;

/**
 * 领取一个不重叠的发送时隙，必要时挂起至该时隙。
 * 首次调用不等待（_nextSlotAt === 0 时 slot 即 now）。
 */
export async function ncbiThrottle(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, _nextSlotAt);
  _nextSlotAt = slot + NCBI_THROTTLE_MS;
  const wait = slot - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
