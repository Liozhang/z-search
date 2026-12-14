/**
 * HubLiteratureHandler — literature.* + journal.* + domain.* RPC handlers
 * （z-search 精简版）。
 *
 * 从上游复制时移除 translate（依赖整体翻译 API）与 chat.open
 * （聊天窗不属于本插件）。
 *
 * domain.* 方法族走 DomainSearchEngine 总线（见 core/search/），统一承载
 * 专利 / 数据集等学术子域搜索；与 literature.search 的逐源并行 RPC 模式
 * 并存，互不影响。
 */

import { Semaphore } from "../../utils/Semaphore";
import { SOURCE_CALL_CONCURRENCY } from "../../utils/constants";
import type { HubWindowBridge } from "./HubWindowBridge";
import { toErrorMessage } from "../../utils/error";
import { getPrefDynamic } from "../../utils/prefs";
import { truncate } from "../../utils/truncate";
import type { ImportResult } from "../../types/literatureSearch";
import academicSearch from "../../core/tool/builtin/handlers/academic-search/index";
import { mergeExtraLines } from "../../core/metadata/importExtras";
import { safeDebug } from "../../utils/logger";
import {
  normalizeDoi,
  enrichJournalMetrics,
} from "../../core/search/literatureSearchHelpers";
import {
  detectIdentifierQuery,
  lookupArticleByIdentifier,
} from "../../core/search/identifierQuery";
import {
  classifySourceError,
  isSourceAvailable,
} from "../../core/sources/academic-search/utils";
import type { DomainResult } from "../../core/search/domainTypes";
/** V2：Hub 多源循环的全局并发闸（与 SearchPipeline 同参数）。 */
const hubSourceGate = new Semaphore(SOURCE_CALL_CONCURRENCY);

// 注册所有学术子域（patent / dataset / researcher）——副作用模块，import 即完成注册
import "../../core/search/DomainRegistry";
import {
  getDomainDef,
  getDomainDefForResult,
  searchDomain,
  getDomainProfile,
} from "../../core/search/DomainSearchEngine";

const {
  callSearchAPI,
  deduplicateArticles,
  importArticle: doImportArticle,
} = academicSearch;

/**
 * 题录 → literature.search 回执的文章形状。
 * 关键词扇出路径与标识符精确反查路径共用同一映射，保证两条路径落到
 * 前端的字段口径逐字一致。
 */
function toArticleResponse(a: any): any {
  return {
    title: a.title || "",
    authors: a.authors || "",
    // 源侧字段名不统一：Europe PMC/PubMed 回 journalName 或
    // containerTitle，只有旧 arch 源带 journal——三者取齐，否则
    // 卡片期刊位恒空。
    journal: a.journal || a.journalName || a.containerTitle || "",
    // 多数适配器的 year 是 number（crossref date-parts / openalex /
    // arxiv getFullYear）——字符串化：前端排序的 localeCompare 只在
    // string 原型上存在（审计 P0-4）
    year: a.year != null ? String(a.year) : "",
    // DOI 归一化：源站会回填 https://doi.org/ 全 URL——不剥前缀则
    // 展示冗余、href 二次拼接、导入标识带壳。
    doi: normalizeDoi(a.doi),
    issn: a.issn || undefined,
    citationCount: a.citationCount ?? a.citations ?? 0,
    pdfUrl: a.pdfUrl || a.pdf_url || "",
    isOpenAccess: a.isOpenAccess || a.openAccess || false,
    abstract: a.abstract || "",
    source: a.source || "",
    // 多源归属（按源筛选）：后端 mergeArticleInfo 已聚合同文跨源
    // 命中的 sources 数组，转发给前端做「任一来源命中」筛选口径；
    // 单源命中时缺省，前端以 source 兜底。
    sources:
      Array.isArray(a.sources) && a.sources.length ? a.sources : undefined,
    // 全文解析标识（PMC 标签与「全文」按钮的可用性依据）。
    pmid: a.pmid || undefined,
    pmcid: a.pmcid || undefined,
    oaUrl: a.oaUrl || undefined,
    // 期刊指标/风险徽章数据（富集未命中则全 undefined，卡片静默不显示）
    jif: a.jif,
    jcrQuartile: a.jcrQuartile,
    cassQuartile: a.cassQuartile,
    cassCategory: a.cassCategory,
    cassIsTop: a.cassIsTop,
    xrQuartile: a.xrQuartile,
    xrUnderReview: a.xrUnderReview,
    warningLevel: a.warningLevel,
    beallsHit: a.beallsHit,
    stars: a.stars,
    chineseCore: a.chineseCore,
    // 已在库（P0-3）：卡片据此显示「已在库」徽章并停用导入钮
    inLibrary: a.inLibrary === true,
  };
}

/**
 * Extra 字段载荷宽松校验：只收 string→string 形状的键值对象（上限 16 键，
 * 单值 300 字符截断——Extra 是给人工阅读的备注位，不是数据同步通道）。
 */
function sanitizeExtraFields(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== "string" || !k.trim()) continue;
    if (typeof v !== "string" && typeof v !== "number") continue;
    if (Object.keys(out).length >= 16) break;
    out[k.trim().slice(0, 64)] = String(v).slice(0, 300);
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * 把聚合字段合并写入条目 Extra：同键旧行替换、用户手写内容保留
 * （mergeExtraLines 语义）。fire-and-forget——导入回执不等这次落盘。
 */
async function applyExtraFields(
  itemId: number,
  fields: Record<string, string> | undefined,
): Promise<void> {
  if (!itemId || !fields || Object.keys(fields).length === 0) return;
  try {
    const item = Zotero.Items.get(itemId);
    if (!item) return;
    const existing = item.getField("extra");
    const merged = mergeExtraLines(existing, fields);
    if (merged === existing) return;
    item.setField("extra", merged);
    await item.saveTx();
  } catch (e) {
    safeDebug("[z-search] import extra fields failed: " + e);
  }
}

/**
 * OA PDF 附件（P0-1）：导入建项成功后后台拉开放获取 PDF 挂为附件。
 *
 * 候选链：卡片透传的 pdfUrl 直链（零成本）→ OpenAlex works/doi 反查
 * best_oa_location.pdf_url。任何失败静默降级为纯元数据条目；pref
 * search.importAttachPdf=false 整段跳过。不 await——导入回执不等 PDF。
 */
async function attachOaPdf(
  itemId: number,
  doi: string,
  pdfUrlHint?: string,
): Promise<void> {
  try {
    const { getPrefDynamic } = await import("../../utils/prefs");
    if (getPrefDynamic("search.importAttachPdf") === false) return;
    const urls: string[] = [];
    if (pdfUrlHint && /^https?:\/\//.test(pdfUrlHint)) urls.push(pdfUrlHint);
    try {
      const resp = await Zotero.HTTP.request(
        "GET",
        `https://api.openalex.org/works/doi:${doi}`,
        { headers: { Accept: "application/json" }, timeout: 15000 },
      );
      const best = JSON.parse(resp.responseText ?? "")?.best_oa_location;
      const u = best?.pdf_url || best?.oa_page_url;
      if (typeof u === "string" && /^https?:\/\//.test(u)) urls.push(u);
    } catch {
      /* OpenAlex 不可达：只有直链候选 */
    }
    for (const url of [...new Set(urls)]) {
      try {
        // zotero-types 版本未收录 importFromURL（运行时自 Zotero 5 存在）——as any 过桥
        await (Zotero.Attachments as any).importFromURL({
          url,
          parentItemID: itemId,
          contentType: "application/pdf",
        });
        safeDebug(`[z-search] OA PDF attached: ${url}`);
        return;
      } catch (e) {
        safeDebug("[z-search] OA PDF attach failed: " + e);
      }
    }
  } catch (e) {
    safeDebug("[z-search] attachOaPdf skipped: " + e);
  }
}

/**
 * 已在库标记（P0-3）：对上屏页的条目按归一化 DOI 批量做本地检索比对。
 *
 * Zotero.Search 的 doi 条件走字段索引（毫秒级），并发 8 折中批量时延；
 * best-effort——任何异常整段跳过，检索主流程不受影响。
 */
async function markInLibrary(articles: any[]): Promise<void> {
  try {
    const dois = [
      ...new Set(
        articles
          .map((a) => normalizeDoi(a?.doi).toLowerCase())
          .filter(Boolean) as string[],
      ),
    ];
    if (dois.length === 0) return;
    const found = new Set<string>();
    const CONCURRENCY = 8;
    for (let i = 0; i < dois.length; i += CONCURRENCY) {
      const chunk = dois.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (doi) => {
          try {
            const s = new Zotero.Search();
            // 条件名必须是字段别名 'DOI'（fieldsCombined 的 fieldName）——
            // 小写 'doi' 不是合法条件，Zotero 10 直接抛错并让标记整体失效。
            s.addCondition("DOI", "is", doi);
            const ids = await s.search();
            if (ids?.length) found.add(doi);
          } catch {
            /* 单条失败不影响其余 */
          }
        }),
      );
    }
    for (const a of articles) {
      if (
        normalizeDoi(a?.doi) &&
        found.has(normalizeDoi(a.doi)!.toLowerCase())
      ) {
        a.inLibrary = true;
      }
    }
  } catch (e) {
    safeDebug("[z-search] in-library check failed: " + e);
  }
}

export async function handleLiteratureRequest(
  bridge: HubWindowBridge,
  method: string,
  payload: any,
  id: string | number,
  source: Window,
): Promise<void> {
  let result: any = null;
  let error: string | null = null;

  try {
    switch (method) {
      case "literature.search": {
        if (!payload?.query) {
          error = "literature.search: missing query";
          break;
        }

        // 标识符分流（2026-11-13）：整串是 DOI/arXiv 编号/PMID 时走精确
        // 反查，不再把标识符当关键词扇出——实测 DOI 走 Crossref query=
        // 检索返回的是数字碎片匹配的无关文章（详见 core/search/
        // identifierQuery 模块头）。精确路径绕过年份/排序/高级筛选等
        // 关键词语义的收口：用户要的就是这一篇，不是"关于它的话题"；
        // 用户勾选的源也不参与——精确反查的端点由标识符种类决定。
        const identifier = detectIdentifierQuery(payload.query);
        if (identifier) {
          const lookup = await lookupArticleByIdentifier(identifier);
          const found = lookup.article ? [lookup.article] : [];
          // 与关键词路径同套富化：期刊指标徽章 + 已在库标记
          await enrichJournalMetrics(found);
          await markInLibrary(found);
          result = {
            articles: found.map(toArticleResponse),
            // 前端据此区分"未找到该标识符对应的文章"与"接口故障"——
            // 两者都表现为零结果，但归因不同（F-31：失败不得谎报为空）
            identifierLookup: {
              kind: identifier.kind,
              value: identifier.value,
              found: !!lookup.article,
              source: lookup.source,
              attempted: lookup.attempted,
              error: lookup.error,
            },
            skippedNoKey: [],
            failedSources: [],
            failedReasons: {},
          };
          break;
        }

        const maxResults = payload.maxResults ?? 20;
        // 默认源表 = UI 可选全集。「全不选」走这里。
        const sources = payload.sources || [
          "openalex",
          "semantic-scholar",
          "crossref",
          "arxiv",
          "biorxiv",
          "medrxiv",
          "doaj",
          "zenodo",
          "hal",
          "openaire",
          "core",
          "europe-pmc",
          "pubmed",
          "github",
        ];

        bridge._searchAbortSignal ??= new Map();
        const searchId = ++bridge._searchIdCounter;
        const signal: { aborted: boolean } = { aborted: false };
        bridge._searchAbortSignal.set(searchId, signal);

        const allArticles: any[] = [];
        // 未真正产出结果的源，分开记账（2026-09-23 可观测性修复：此前两者
        // 都只进 safeDebug，前端看到「正在检索 8 个来源」却不知哪几个没跑，
        // 静默降级）：
        //   skippedNoKey  = 缺 API Key，本配置下不发起请求（与 SearchPipeline
        //                   的 isSourceAvailable 语义对齐）
        //   failedSources = 发起了请求但抛错（网络/限流/解析）
        const skippedNoKey: string[] = [];
        const failedSources: string[] = [];
        // 源 → 失败原因码（classifySourceError）：前端在失败源名单后括注
        // 「响应超时/网络连接失败/接口限流/接口错误」，不再只报一个名字。
        const failedReasons: Record<string, string> = {};
        try {
          // 并发扇出（2026-09-23）：Hub 搜索页前端已改为逐源并行 RPC
          // （每次单源调用，本循环体只跑一轮）；这里的并发化服务于仍传
          // 多源 sources 的调用方——总耗时从「各源之和」降到「最慢单源」。
          // 取消语义不变：signal.aborted 的源直接跳过，结算后统一上报。
          // V2（2026-12-14）：多源并发上限——全选 14 源时同时在线请求
          // 不超过 SOURCE_CALL_CONCURRENCY；单源逐个 RPC 的前端路径不受影响
          //（每次只有 1 个请求）。
          const responses = await Promise.all(
            sources.map(async (src: string) => {
              if (signal.aborted) return null;
              if (!isSourceAvailable(src)) {
                skippedNoKey.push(src);
                return null;
              }
              const release = await hubSourceGate.acquire();
              try {
                return await callSearchAPI(
                  src,
                  payload.query,
                  payload.year,
                  maxResults,
                  {
                    author: payload.author,
                    journal: payload.journal,
                    sort: payload.sort || "relevance",
                    // 高级检索（fieldQuery 逐源编译）：标题/摘要限定 +
                    // 仅综述 + 仅有摘要 + 服务端 OA（仅 OpenAlex）。
                    title:
                      typeof payload.title === "string"
                        ? payload.title
                        : undefined,
                    abstract:
                      typeof payload.abstract === "string"
                        ? payload.abstract
                        : undefined,
                    reviewOnly: payload.reviewOnly === true,
                    hasAbstract: payload.hasAbstract === true,
                    openAccessOnly: payload.openAccessOnly === true,
                  },
                );
              } catch (e) {
                safeDebug("[z-search] " + e);
                failedSources.push(src);
                failedReasons[src] = classifySourceError(toErrorMessage(e));
                /* skip failed source */
                return null;
              } finally {
                release();
              }
            }),
          );
          for (const resp of responses) {
            if (resp?.articles?.length) {
              allArticles.push(...resp.articles);
            } else if (resp && resp.success === false) {
              // 适配器失败不抛错（httpJsonGet 一律 return {ok:false}）——
              // success:false 必须点名进 failedSources，否则「源全挂」被
              // 谎报成「0 条结果」（2026-09-25 审计 P1-1）
              const srcName = resp.source || "unknown";
              failedSources.push(srcName);
              failedReasons[srcName] = classifySourceError(resp.error);
            }
          }

          if (signal.aborted) {
            result = { aborted: true };
            break;
          }

          const deduped = deduplicateArticles(allArticles);
          // OA 过滤（P0-3）：过滤先于截断，保证 cap 作用在过滤后的集合上。
          const oaFiltered =
            payload.openAccessOnly === true
              ? deduped.filter((a: any) => a.isOpenAccess || a.openAccess)
              : deduped;
          // 期刊指标/风险富集（JCR/CASS/预警/Beall's）——本地查表、原地写回，
          // 内部吞错，绝不拖垮主检索。
          await enrichJournalMetrics(oaFiltered);
          const page = oaFiltered.slice(0, maxResults);
          // 已在库标记（P0-3）：对上屏页做 DOI 本地比对（Zotero.Search 走
          // 索引），best-effort——失败绝不拖垮检索。
          await markInLibrary(page);
          result = {
            articles: page.map(toArticleResponse),
            skippedNoKey,
            failedSources,
            failedReasons,
          };
        } finally {
          bridge._searchAbortSignal.delete(searchId);
        }
        break;
      }

      case "literature.citations": {
        // 引文钻取（P0-2）：cited-by = filter=cites:W...；references =
        // 种子作品的 referenced_works 批取。复用 openalex 映射保证字段口径
        // 与主检索一致，随后走同一富集管线（徽章齐平）。
        const doi = normalizeDoi(payload?.doi);
        const direction: "cited-by" | "references" =
          payload?.direction === "references" ? "references" : "cited-by";
        const limit = Math.min(Number(payload?.limit) || 25, 50);
        if (!doi) {
          error = "literature.citations: missing doi";
          break;
        }
        try {
          const { openalexRequest, mapOpenAlexWork } =
            await import("../../core/sources/academic-search/openalex");
          // DOI → OpenAlex work（拿 W-id 与 referenced_works）
          const seedResp = await openalexRequest(
            `https://api.openalex.org/works/doi:${doi}`,
          );
          if (!seedResp.ok || !seedResp.body) {
            result = {
              direction,
              articles: [],
              total: 0,
              error: "OpenAlex seed lookup failed (unreachable or DOI unknown)",
            };
            break;
          }
          const seed = JSON.parse(seedResp.body);
          const workId = String(seed?.id || "").replace(
            "https://openalex.org/",
            "",
          );
          let works: any[] = [];
          let total = 0;
          if (direction === "cited-by") {
            const url = `https://api.openalex.org/works?filter=cites:${workId}&per_page=${limit}&sort=cited_by_count:desc`;
            const r = await openalexRequest(url);
            if (r.ok && r.body) {
              const d = JSON.parse(r.body);
              works = d.results || [];
              total = d.meta?.count ?? works.length;
            }
          } else {
            const refs: string[] = (seed.referenced_works || [])
              .slice(0, limit)
              .map((w: string) =>
                String(w).replace("https://openalex.org/", ""),
              );
            if (refs.length > 0) {
              const url = `https://api.openalex.org/works?filter=openalex:${refs.join("|")}&per_page=${refs.length}`;
              const r = await openalexRequest(url);
              if (r.ok && r.body) {
                works = JSON.parse(r.body).results || [];
              }
            }
            total = (seed.referenced_works || []).length;
          }
          const articles = works.map(mapOpenAlexWork);
          await enrichJournalMetrics(articles);
          await markInLibrary(articles);
          result = {
            direction,
            total,
            articles: articles.map((a: any) => ({
              title: a.title || "",
              authors: a.authors || "",
              journal: a.journalName || a.containerTitle || "",
              year: a.year != null ? String(a.year) : "",
              doi: normalizeDoi(a.doi) || "",
              issn: a.issn || undefined,
              citationCount: a.citationCount ?? 0,
              pdfUrl: a.pdfUrl || "",
              isOpenAccess: a.isOpenAccess === true,
              abstract: a.abstract || "",
              source: "openalex",
              oaUrl: a.oaUrl || undefined,
              jif: a.jif,
              jcrQuartile: a.jcrQuartile,
              cassQuartile: a.cassQuartile,
              cassCategory: a.cassCategory,
              cassIsTop: a.cassIsTop,
              xrQuartile: a.xrQuartile,
              xrUnderReview: a.xrUnderReview,
              warningLevel: a.warningLevel,
              beallsHit: a.beallsHit,
              chineseCore: a.chineseCore,
              inLibrary: a.inLibrary === true,
            })),
          };
        } catch (e) {
          error = toErrorMessage(e);
        }
        break;
      }

      case "literature.collections": {
        // 导入目标选择器的数据源（P2 批）：全部可导入文库（用户库 + 群组库，
        // 饲料库跳过）及其分类树。平铺带 depth 便于前端缩进渲染；顺序：
        // 用户库在前，群组库按名称。best-effort——任何一库读取失败跳过
        // 该库，不影响其余。
        try {
          const libs = (await Zotero.Libraries.getAll()).filter(
            (l: any) => l.libraryType !== "feed",
          );
          const sorted = [
            ...libs.filter((l: any) => l.libraryType === "user"),
            ...libs.filter((l: any) => l.libraryType !== "user"),
          ].sort((a: any, b: any) =>
            a.libraryType === "user"
              ? -1
              : b.libraryType === "user"
                ? 1
                : String(a.name).localeCompare(String(b.name)),
          );
          const out = [];
          for (const lib of sorted) {
            try {
              const cols = await Zotero.Collections.getByLibrary(lib.libraryID);
              const byId = new Map<number, any>();
              for (const c of cols) {
                byId.set(c.id, {
                  id: c.id,
                  name: c.name,
                  parentID: c.parentID ?? null,
                  children: [],
                });
              }
              const roots: any[] = [];
              for (const node of byId.values()) {
                const parent = node.parentID ? byId.get(node.parentID) : null;
                if (parent) parent.children.push(node);
                else roots.push(node);
              }
              const flat: Array<{
                id: number;
                name: string;
                depth: number;
              }> = [];
              const walk = (n: any, depth: number) => {
                flat.push({ id: n.id, name: n.name, depth });
                n.children
                  .sort((a: any, b: any) =>
                    String(a.name).localeCompare(String(b.name)),
                  )
                  .forEach((c: any) => walk(c, depth + 1));
              };
              roots
                .sort((a, b) => String(a.name).localeCompare(String(b.name)))
                .forEach((r) => walk(r, 0));
              out.push({
                libraryID: lib.libraryID,
                name: lib.name,
                type: lib.libraryType,
                collections: flat,
              });
            } catch (e) {
              safeDebug(
                `[z-search] collections list skipped for library ${lib.libraryID}: ${e}`,
              );
            }
          }
          result = { libraries: out };
        } catch (e) {
          error = toErrorMessage(e);
        }
        break;
      }

      case "literature.searchCancel": {
        if (bridge._searchAbortSignal) {
          for (const s of bridge._searchAbortSignal.values()) {
            s.aborted = true;
          }
          bridge._searchAbortSignal.clear();
        }
        result = { cancelled: true };
        break;
      }

      case "literature.import": {
        // 两种入参：identifiers（DOI 等直采标识，旧契约）或 entries（支持
        // 无 DOI 条目——标题走 crossrefTitleToDoi→s2TitleToDoi 回退解析）。
        // 返回数组与入参逐位对齐，未解析条目位返回 success:false。
        const rawEntries: Array<{
          doi?: string;
          title?: string;
          year?: string;
          pdfUrl?: string;
          extra?: Record<string, string>;
        }> = [];
        if (Array.isArray(payload?.entries)) {
          for (const e of payload.entries) {
            if (e && typeof e === "object") {
              rawEntries.push({
                doi:
                  typeof e.doi === "string" && e.doi.trim()
                    ? // 归一化：消费方可能透传带前缀的 article.doi（幂等）。
                      normalizeDoi(e.doi) || undefined
                    : undefined,
                title: typeof e.title === "string" ? e.title : undefined,
                year: typeof e.year === "string" ? e.year : undefined,
                // OA PDF 零成本提示（P0-1）：卡片已持有的直链，命中免反查
                pdfUrl:
                  typeof e.pdfUrl === "string" && /^https?:\/\//.test(e.pdfUrl)
                    ? e.pdfUrl
                    : undefined,
                // 多源聚合信息（被引/命中源/期刊指标）→ 条目 Extra 字段。
                // 宽松校验：只收 string→string 形状的键值。
                extra: sanitizeExtraFields(e.extra),
              });
            }
          }
        } else if (
          Array.isArray(payload?.identifiers) &&
          payload.identifiers.length > 0
        ) {
          for (const id2 of payload.identifiers) {
            rawEntries.push({ doi: String(id2) });
          }
        }
        if (rawEntries.length === 0) {
          error = "literature.import: missing identifiers/entries array";
          break;
        }

        let collectionId: number | undefined;
        // 显式目标（P2 批·导入目标选择器）：target.collectionID 优先，其所属
        // 文库由分类对象权威解析（跨库 ID 不可能错配）；仅给 libraryID = 落
        // 该文库根。目标失效（分类被删/文库不存在）静默回落主窗选择。
        let targetLibraryId: number | undefined;
        try {
          const t = payload?.target;
          if (t && typeof t === "object") {
            const colId = Number(t.collectionID);
            if (Number.isInteger(colId) && colId > 0) {
              const col = Zotero.Collections.get(colId);
              if (col && !col.deleted) {
                collectionId = colId;
                targetLibraryId = col.libraryID;
              }
            } else {
              const libId = Number(t.libraryID);
              if (
                Number.isInteger(libId) &&
                libId > 0 &&
                Zotero.Libraries.get(libId)
              ) {
                targetLibraryId = libId;
              }
            }
          }
        } catch (e) {
          safeDebug("[z-search] import target invalid: " + e);
        }
        // 主窗分类回退只在「无显式目标」时适用：显式 library-only 目标
        // （落文库根）若也回退，条目会同时落目标库 + 主窗当前选中的
        // （多半属于另一个库的）分类——与「仅给 libraryID = 落该文库根」
        // 的注释承诺相悖。
        if (collectionId == null && targetLibraryId == null) {
          try {
            const pane = Zotero.getActiveZoteroPane?.();
            const selected = pane?.getSelectedCollectionID?.();
            if (typeof selected === "number" && selected > 0) {
              // 校验确为分类对象并解析其所属文库：分类 ID 与保存搜索等
              // 对象共用 ID 空间，不校验可能命中不相干对象；只带分类不
              // 带文库时 translate 会默认落 My Library，而该分类可能属
              // 于群组库——跨库错配。
              const col = Zotero.Collections.get(selected);
              if (col && !col.deleted) {
                collectionId = selected;
                targetLibraryId = col.libraryID;
              }
            }
          } catch (e) {
            safeDebug("[z-search] " + e);
            /* pane not ready — fall back to My Library root */
          }
        }

        const importResults: ImportResult[] = new Array(rawEntries.length);
        const doiJobs: Array<{
          idx: number;
          doi: string;
          title: string;
          pdfUrl?: string;
          extra?: Record<string, string>;
        }> = [];
        // 标题→DOI 解析并行化（审计 P2-7）：串行最坏 63s/条，批量 120s RPC
        // 超时下后段条目必超时（前端 toast 失败、后端继续建条目 → 重复导入）。
        // 并发 5 兼顾 Crossref 礼貌池；解析带年份优先吻合候选。
        const RESOLVE_CONCURRENCY = 5;
        for (let i = 0; i < rawEntries.length; i += RESOLVE_CONCURRENCY) {
          const chunk = rawEntries
            .slice(i, i + RESOLVE_CONCURRENCY)
            .map((e, j) => ({ e, idx: i + j }));
          await Promise.all(
            chunk.map(async ({ e, idx }) => {
              let doi = e.doi;
              if (!doi && e.title) {
                try {
                  const lookup =
                    await import("../../core/tool/builtin/handlers/items/citations/doiLookup");
                  doi =
                    (await lookup.crossrefTitleToDoi(e.title, e.year)) ??
                    (await lookup.s2TitleToDoi(e.title, e.year)) ??
                    undefined;
                } catch (lookupErr) {
                  safeDebug("[z-search] title→doi lookup failed: " + lookupErr);
                }
              }
              if (doi) {
                doiJobs.push({
                  idx,
                  doi,
                  title: e.title || doi,
                  pdfUrl: e.pdfUrl,
                  extra: e.extra,
                });
              } else {
                importResults[idx] = {
                  success: false,
                  title: e.title || "",
                  error: "DOI not found",
                  imported: false,
                };
              }
            }),
          );
        }

        if (doiJobs.length > 0) {
          // 批内去重：同批搜索结果可能混入同一 DOI（大小写变体/前缀差异）。
          // DOI 不分大小写，比较键统一小写——否则同文两条都过预检、各建
          // 一条重复条目。保留首次出现位次。
          const doiKey = (d: string) => normalizeDoi(d).toLowerCase();
          const seenInBatch = new Set<string>();
          const dedupedJobs: typeof doiJobs = [];
          for (const j of doiJobs) {
            const key = doiKey(j.doi);
            if (!key) continue;
            if (seenInBatch.has(key)) {
              importResults[j.idx] = {
                success: false,
                title: j.title,
                error: "Duplicate entry in batch",
                imported: false,
              };
              continue;
            }
            seenInBatch.add(key);
            dedupedJobs.push(j);
          }

          // DOI 幂等防重：core 侧 createItemFromMetadata 无存在性检查，
          // 前端超时重试/引文弹窗重复点击/批量混入已在库条目都会重复建条
          // 目。此处按归一化 DOI 预检（Zotero.Search 的 doi 条件走字段索引，
          // 与 markInLibrary 同机制），命中即回执既有条目、不再新建。
          const existingByDoi = new Map<string, number>();
          const IDMP_CONCURRENCY = 8;
          for (let i = 0; i < dedupedJobs.length; i += IDMP_CONCURRENCY) {
            const chunk = dedupedJobs.slice(i, i + IDMP_CONCURRENCY);
            await Promise.all(
              chunk.map(async (j) => {
                const doi = doiKey(j.doi);
                if (!doi) return;
                try {
                  const s = new Zotero.Search();
                  // 同上：字段别名 'DOI'，小写 'doi' 在 Zotero 10 抛错
                  s.addCondition("DOI", "is", doi);
                  const ids = await s.search();
                  if (ids?.length) existingByDoi.set(doi, ids[0]);
                } catch {
                  /* 预检失败不阻断导入，退回原行为 */
                }
              }),
            );
          }
          const freshJobs = dedupedJobs.filter(
            (j) => !existingByDoi.has(doiKey(j.doi)),
          );
          for (const j of dedupedJobs) {
            const existingId = existingByDoi.get(doiKey(j.doi));
            if (existingId == null) continue;
            const item = Zotero.Items.get(existingId);
            // 幂等命中同样补写聚合信息——已在库的条目也能获得被引/来源/
            // 指标的 Extra 行（异步，不阻塞回执）。
            if (j.extra) void applyExtraFields(existingId, j.extra);
            importResults[j.idx] = {
              success: true,
              itemId: existingId,
              title: item?.getField("title") || j.title,
              imported: true,
            };
          }
          if (freshJobs.length > 0) {
            try {
              const r = await doImportArticle({
                identifiers: freshJobs.map((j) => j.doi),
                // freshJobs 的标识符全部是 DOI，类型在此定死。不透传
                // payload.type——未来若有调用方传 "title"，DOI 串会被
                // 当标题再做一次文献检索，全部失败。
                type: "doi",
                collectionId,
                libraryId: targetLibraryId,
              });
              const itemResults = r.results ?? [];
              for (const [j, itemResult] of itemResults.entries()) {
                const job = freshJobs[j];
                if (!job) continue;
                importResults[job.idx] = {
                  success: itemResult?.success || false,
                  itemId: itemResult?.itemId,
                  title: itemResult?.title || job.title,
                  error: itemResult?.error,
                  imported: itemResult?.imported || false,
                };
                // OA PDF 附件（P0-1）：pref 开启时后台执行，不阻塞导入回执；
                // 候选 = 卡片直链提示 → OpenAlex best_oa_location 反查。
                // 幂等命中的既有条目不重复挂附件。
                if (itemResult?.success && itemResult?.itemId) {
                  void attachOaPdf(itemResult.itemId, job.doi, job.pdfUrl);
                  // 多源聚合信息 → 条目 Extra（后台写，不阻塞回执）。
                  void applyExtraFields(itemResult.itemId, job.extra);
                }
              }
            } catch (e: any) {
              for (const job of freshJobs) {
                importResults[job.idx] = {
                  success: false,
                  title: job.title,
                  error: toErrorMessage(e),
                  imported: false,
                };
              }
            }
          }
          result = importResults;
          break;
        }
        result = importResults;
        break;
      }

      case "literature.fetchFulltext": {
        // 单篇全文按需拉取（结果卡片「全文」按钮）：PMC 开放获取 JATS XML
        // （NCBI E-utilities，DOI/PMID/PMCID 三入口 + OA 网页兜底，见
        // FullTextResolver）优先结构化路径——拿到的是无导航噪声的章节化正文。
        if (
          !payload?.doi &&
          !payload?.pmid &&
          !payload?.pmcid &&
          !payload?.oaUrl
        ) {
          error = "literature.fetchFulltext: missing identifier";
          break;
        }

        try {
          const { resolveArticleFullText } =
            await import("../../core/search/FullTextResolver");
          const resolved = await resolveArticleFullText(
            {
              doi: payload.doi,
              pmid: payload.pmid,
              pmcid: payload.pmcid,
              url: payload.url,
              oaUrl: payload.oaUrl,
            },
            {
              strategy: "structured-first",
              maxChars: Math.min(payload.maxChars ?? 20_000, 60_000),
            },
          );
          if (!resolved) {
            // 不可得（非开放获取 / 无 PMCID / 网页也不可抓）——回执
            // success:false 由 UI 用 lit-fulltext-empty 说实话，不抛错。
            result = { success: false, reason: "unavailable" };
          } else {
            result = { success: true, ...resolved };
          }
        } catch (e: any) {
          result = {
            success: false,
            reason: "error",
            error: toErrorMessage(e),
          };
        }
        break;
      }

      case "literature.translate": {
        // 摘要翻译：走统一翻译引擎（默认 Google 免费端点，无需配 key；
        // 可在 translate.engineType 切 Bing web/Bing/DeepL/AI/custom）。
        if (!payload?.text || typeof payload.text !== "string") {
          error = "literature.translate: missing text";
          break;
        }
        try {
          const { createTranslator, engineCacheIdentity } =
            await import("../../core/translation/translationEngines");
          const translationCache =
            await import("../../core/translation/translationCache");
          // 目标语言缺省跟随 Zotero 界面语言，兜底 en-US——不再硬编码
          // zh-CN（那对非中文用户会把英文摘要译成中文）。引擎可达性由
          // translate.engineType / utils/region 管。
          const targetLanguage =
            payload.targetLanguage || (Zotero as any).locale || "en-US";

          // 长度截断保护（自 leadero 搬入，见
          // docs/optimization-from-siblings-2026-09-30.md 第 4 项）：
          // 超长摘要按原文全量发送既浪费有额度引擎的配额，也可能被网关
          // 直接拒包。translate.maxChars ≤ 0 视为不限长。
          const maxChars =
            (getPrefDynamic("translate.maxChars") as number) ?? 10000;
          let truncated = false;
          let processingText = payload.text;
          if (maxChars > 0 && payload.text.length > maxChars) {
            processingText = truncate(payload.text, maxChars);
            truncated = true;
          }

          // 持久翻译缓存（自 z-transplit 搬入，见同文档第 5 项）：键含
          // 引擎身份与语言对，重复检索同一批文献时直接命中，不再消耗
          // 有额度限制引擎（AI、DeepL）的调用。读失败按未命中处理。
          let cacheIdentity = "";
          if (translationCache.cacheAvailable()) {
            try {
              cacheIdentity = await engineCacheIdentity();
              const key = await translationCache.cacheKey(
                cacheIdentity,
                payload.sourceLanguage || "auto",
                targetLanguage,
                processingText,
              );
              const hits = await translationCache.getCachedTranslations([key]);
              const hit = key ? hits.get(key) : undefined;
              if (hit !== undefined) {
                result = { success: true, translatedText: hit, truncated };
                break;
              }
            } catch (e) {
              safeDebug(
                `[z-search] literature.translate cache lookup failed (non-fatal): ${e}`,
              );
            }
          }

          const translate = createTranslator(
            targetLanguage,
            payload.sourceLanguage,
          );
          const translatedText = await translate(
            processingText,
            targetLanguage,
            payload.sourceLanguage,
          );
          if (translatedText) {
            result = { success: true, translatedText, truncated };
            // 写缓存 fire-and-forget：不阻塞回执，失败不影响本次结果。
            if (cacheIdentity) {
              void translationCache
                .putCachedTranslation(
                  cacheIdentity,
                  payload.sourceLanguage || "auto",
                  targetLanguage,
                  processingText,
                  translatedText,
                )
                .catch(() => {});
            }
          } else {
            result = { success: false, error: "Translation returned empty" };
          }
        } catch (e: any) {
          const msg = toErrorMessage(e);
          // 错误分类（自 leadero 搬入）：MT 引擎失败自带引擎名开头，
          // 原样透传——别让 Google/Bing 的「quota」响应体被误判成 AI
          // 配额问题；其余配额/限流/计费类归类为可操作错误码。
          if (/^(Google|Bing|DeepL|Custom API|自定义 API)/.test(msg)) {
            result = { success: false, error: msg };
          } else if (
            msg.includes("quota") ||
            msg.includes("rate limit") ||
            msg.includes("billing")
          ) {
            result = { success: false, error: "ai-quota-exceeded" };
          } else if (
            msg.includes("not configured") ||
            msg.includes("api key")
          ) {
            result = { success: false, error: "ai-not-configured" };
          } else {
            result = { success: false, error: msg };
          }
        }
        break;
      }

      case "journal.search": {
        if (
          !payload?.mode ||
          !["metric", "discover", "library"].includes(payload.mode)
        ) {
          error = "journal.search: invalid mode";
          break;
        }
        const { default: JournalSearchService } =
          await import("../../core/search/JournalSearchService");
        try {
          result = await JournalSearchService.search({
            mode: payload.mode,
            query: payload.query,
            limit: payload.limit,
            sortBy: payload.sortBy,
          });
        } catch (e: any) {
          error = toErrorMessage(e);
        }
        break;
      }

      case "journal.reimportData": {
        // 期刊页横幅「立即导入」：手动重跑内置数据集导入（与启动导入同一
        // 实现、同一门控——缺哪组补哪组；在飞时共享同一次运行）。结果带
        // 逐 stage 结算，横幅按 ok 清除自身或展示失败详情。
        const { runJournalDataImport } =
          await import("../../core/data/journalDataImport");
        try {
          result = await runJournalDataImport();
        } catch (e: any) {
          error = toErrorMessage(e);
        }
        break;
      }

      case "domain.search": {
        // 学术子域搜索（patent / dataset / ...）——走 DomainSearchEngine 总线。
        // 与 literature.search 的区别：结果按 DomainDef.dedupKey 去重（专利号 /
        // DOI / 源 ID），域 enricher 补全（同族 / DataCite），库内标记按域
        // 专属键（patentNumber / DOI）。失败名单沿用 failedSources + failedReasons
        // 口径，绝不谎报空结果。
        const domainId = payload?.domainId;
        if (!domainId || typeof domainId !== "string") {
          error = "domain.search: missing domainId";
          break;
        }
        const def = getDomainDef(domainId);
        if (!def) {
          error = `domain.search: unknown domain "${domainId}"`;
          break;
        }
        if (!payload?.query || typeof payload.query !== "string") {
          error = "domain.search: missing query";
          break;
        }

        try {
          const { results, metadata } = await searchDomain(domainId, {
            query: payload.query,
            maxResults: payload.maxResults ?? 20,
            filters: payload.filters || undefined,
          });
          result = {
            articles: results,
            ...metadata,
          };
        } catch (e: any) {
          error = toErrorMessage(e);
        }
        break;
      }

      case "domain.import": {
        // 学术子域导入：把 DomainResult[] 按 DomainDef.importItemType 映射
        // 到 Zotero itemType 建条目，Extra 字段按域写入聚合信息。
        // 幂等：按去重键预检库内已有条目（专利号 / DOI），命中不重复建条目。
        const domainId = payload?.domainId;
        if (!domainId || typeof domainId !== "string") {
          error = "domain.import: missing domainId";
          break;
        }
        const def = getDomainDef(domainId);
        if (!def) {
          error = `domain.import: unknown domain "${domainId}"`;
          break;
        }
        const entries: DomainResult[] = Array.isArray(payload?.entries)
          ? payload.entries
          : [];
        if (entries.length === 0) {
          error = "domain.import: missing entries array";
          break;
        }

        // 解析导入目标（复用 literature.import 的同款逻辑）
        let collectionId: number | undefined;
        let targetLibraryId: number | undefined;
        try {
          const t = payload?.target;
          if (t && typeof t === "object") {
            const colId = Number(t.collectionID);
            if (Number.isInteger(colId) && colId > 0) {
              const col = Zotero.Collections.get(colId);
              if (col && !col.deleted) {
                collectionId = colId;
                targetLibraryId = col.libraryID;
              }
            } else {
              const libId = Number(t.libraryID);
              if (
                Number.isInteger(libId) &&
                libId > 0 &&
                Zotero.Libraries.get(libId)
              ) {
                targetLibraryId = libId;
              }
            }
          }
        } catch (e) {
          safeDebug("[z-search] domain.import target invalid: " + e);
        }

        const importResults: ImportResult[] = new Array(entries.length);
        const RESOLVE_CONCURRENCY = 5;
        for (let i = 0; i < entries.length; i += RESOLVE_CONCURRENCY) {
          const chunk = entries.slice(i, i + RESOLVE_CONCURRENCY);
          await Promise.all(
            chunk.map(async (entry, j) => {
              const idx = i + j;
              // 归属域优先：跨域源（数据集标签页里的 geo/pubchem/pangaea/
              // icpsr）的 itemType 与 Extra 字段映射以其归属域为准——
              // GEO 的 Accession/Platform/Organism 写在 bio 域定义里，
              // 用标签页域（dataset）的 buildExtraFields 会丢掉这些字段。
              const ownerDef = getDomainDefForResult(entry) ?? def;
              try {
                // 幂等预检：按去重键查库内已有条目
                const dedupKey = def.dedupKey(entry);
                let existingId: number | null = null;
                if (dedupKey) {
                  if (domainId === "patent" && entry.patentNumber) {
                    const s = new Zotero.Search();
                    s.addCondition(
                      "patentNumber",
                      "is",
                      entry.patentNumber.toLowerCase(),
                    );
                    const ids = await s.search();
                    if (ids?.length) existingId = ids[0];
                  } else if (entry.doi) {
                    const s = new Zotero.Search();
                    s.addCondition("DOI", "is", entry.doi.toLowerCase());
                    const ids = await s.search();
                    if (ids?.length) existingId = ids[0];
                  }
                }

                if (existingId != null) {
                  // 幂等命中：补写 Extra（异步，不阻塞回执）
                  const extra = ownerDef.buildExtraFields?.(entry);
                  if (extra) {
                    void applyDomainExtra(existingId, extra);
                  }
                  const item = Zotero.Items.get(existingId);
                  importResults[idx] = {
                    success: true,
                    itemId: existingId,
                    title: item?.getField("title") || entry.title,
                    imported: true,
                  };
                  return;
                }

                // 新建条目：直接用 MetadataExtractor.createItemFromMetadata，
                // 构造 metadata 对象传入（绕过翻译器提取路线）
                const { default: MetadataExtractor } =
                  await import("../../core/metadata/MetadataExtractor");
                const creators = buildDomainCreators(entry, domainId);
                const metadata = {
                  success: true,
                  title: entry.title || "",
                  itemType: ownerDef.importItemType,
                  url: entry.url || undefined,
                  abstract: entry.snippet || entry.extra?.abstract || undefined,
                  date: entry.year || undefined,
                  creators,
                  ...(entry.doi ? { doi: entry.doi } : {}),
                  ...(entry.patentNumber
                    ? { patentNumber: entry.patentNumber }
                    : {}),
                };
                const itemId = await MetadataExtractor.createItemFromMetadata(
                  metadata,
                  collectionId,
                  targetLibraryId,
                );
                if (!itemId) {
                  importResults[idx] = {
                    success: false,
                    title: entry.title,
                    error: "Failed to create item",
                    imported: false,
                  };
                  return;
                }

                // 写入域 Extra 字段（异步，不阻塞回执）
                const extra = ownerDef.buildExtraFields?.(entry);
                if (extra) {
                  void applyDomainExtra(itemId, extra);
                }

                importResults[idx] = {
                  success: true,
                  itemId,
                  title: entry.title,
                  imported: true,
                };
              } catch (e: any) {
                importResults[idx] = {
                  success: false,
                  title: entry.title,
                  error: toErrorMessage(e),
                  imported: false,
                };
              }
            }),
          );
        }
        result = importResults;
        break;
      }

      case "domain.profile": {
        // 学术子域详情查询（researcher.profile / grant.profile）。
        // source 定位适配器，sourceId 是源站记录 ID，交由适配器下钻。
        const domainId = payload?.domainId;
        if (!domainId || typeof domainId !== "string") {
          error = "domain.profile: missing domainId";
          break;
        }
        const def = getDomainDef(domainId);
        if (!def) {
          error = `domain.profile: unknown domain "${domainId}"`;
          break;
        }
        const source = payload?.source;
        if (!source || typeof source !== "string") {
          error = "domain.profile: missing source";
          break;
        }
        const sourceId = payload?.sourceId;
        if (!sourceId || typeof sourceId !== "string") {
          error = "domain.profile: missing sourceId";
          break;
        }

        try {
          const profile = await getDomainProfile(domainId, source, sourceId);
          result = profile;
        } catch (e: any) {
          error = toErrorMessage(e);
        }
        break;
      }
    }
  } catch (e: any) {
    error = toErrorMessage(e);
  }

  bridge.respond(id, result, error, source);
}

/**
 * 从 DomainResult 构造 Zotero creators 数组。
 * 专利：inventors 作 inventor；数据集：creators 作 author。
 */
function buildDomainCreators(
  entry: DomainResult,
  domainId: string,
): Array<{ firstName: string; lastName: string; creatorType: string }> {
  const names: string[] = [];
  if (domainId === "patent") {
    if (Array.isArray(entry.extra?.inventors)) {
      names.push(...entry.extra.inventors.filter(Boolean));
    }
  } else {
    if (Array.isArray(entry.extra?.creators)) {
      names.push(...entry.extra.creators.filter(Boolean));
    }
  }
  return names.map((name) => {
    const parts = name.trim().split(/\s+/);
    const lastName = parts.length > 1 ? parts.pop()! : "";
    const firstName = parts.join(" ");
    return {
      firstName,
      lastName: lastName || name,
      creatorType: domainId === "patent" ? "inventor" : "author",
    };
  });
}

/** 把域 Extra 字段写入条目（fire-and-forget，不阻塞导入回执）。 */
async function applyDomainExtra(
  itemId: number,
  fields: Record<string, string>,
): Promise<void> {
  try {
    const item = Zotero.Items.get(itemId);
    if (!item) return;
    const existing = item.getField("extra");
    const merged = mergeExtraLines(existing, fields);
    if (merged === existing) return;
    item.setField("extra", merged);
    await item.saveTx();
  } catch (e) {
    safeDebug("[z-search] domain.import extra write failed: " + e);
  }
}
