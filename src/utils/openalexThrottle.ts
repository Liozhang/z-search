/**
 * OpenAlex API 全局节流（单一模块级时钟）。
 *
 * OpenAlex 硬限 100 req/s，但搜索端点（/works?search=）在匿名/低额度模式下
 * 有更严格的临时限速；保守取 500 ms/req（2 req/s），确保
 * 所有 OpenAlex 调用方共享同一速率预算，不论并发来源。
 *
 * 该节流只控制"发出请求的间隔"，不处理 429 重试——429 由调用方
 * 通过 retryAfter 单独处理。
 *
 * 用法：在每次 httpJsonGet 之前 await openalexThrottle()。
 *
 * 并发语义（2026-12-14 审计 B1 修复，与 ncbiThrottle 同法）：同步占位时隙
 * 后再等待——并发调用各得一个独立时隙，不会读同一时间戳后齐射。
 */

/** 间隔 ≥ 500 ms（保守取 100 req/s 的 1/200，避免触发临时限速）。导出仅供测试。 */
export const OPENALEX_THROTTLE_MS = 500;

/** 下一个可用时隙的绝对时刻（模块级单一时钟）。 */
let _nextSlotAt = 0;

/**
 * 领取一个不重叠的发送时隙，必要时挂起至该时隙。
 * 首次调用不等待（_nextSlotAt === 0 时 slot 即 now）。
 */
export async function openalexThrottle(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, _nextSlotAt);
  _nextSlotAt = slot + OPENALEX_THROTTLE_MS;
  const wait = slot - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
