import { type SearchFilters } from "./utils";
/** Per-source academic search handlers. */

import { httpJsonGet } from "../../../utils/http";
import { stripJatsXml } from "./utils";
import { getPrefDynamic } from "../../../utils/prefs";

/**
 * 单条 Crossref work → 统一题录字段。
 *
 * 列表检索（searchCrossRef）与标识符精确反查（core/search/
 * identifierQuery 的 DOI 分流）共用同一映射，保证两条路径落到前端的
 * 字段口径逐字一致。
 */
export function mapCrossRefWork(item: any): any {
  return {
    title: (item.title || [""])[0] || "",
    authors: (item.author || [])
      .map((a: any) => `${a.given || ""} ${a.family || ""}`.trim())
      .join(", "),
    year: item.published?.["date-parts"]?.[0]?.[0] || "",
    abstract: stripJatsXml(item.abstract || ""),
    doi: item.DOI || "",
    containerTitle: (item["container-title"] || [""])[0] || "",
    journalName: (item["container-title"] || [""])[0] || undefined,
    issn: (item.ISSN || [])[0] || undefined,
    volume: item.volume || undefined,
    issue: item.issue || undefined,
    pages: item.page || undefined,
    publicationType: item.type || undefined,
    publisher: item.publisher || undefined,
    citationCount: item["is-referenced-by-count"] ?? 0,
    url: item.URL || "",
    source: "crossref" as const,
  };
}

export async function searchCrossRef(
  query: string,
  year?: string,
  limit?: number,
  filters?: SearchFilters,
): Promise<any> {
  const maxResults = limit ?? 10;

  const filterParts: string[] = [];
  if (year) {
    // 区间优先匹配：parseInt("2017-2026")=2017 会让区间分支永不可达，
    // 默认「近10年」被压成单下限年（2026-09-25 审计 P0-1）。
    const range = year.match(/^(\d{4})\s*-\s*(\d{4})$/);
    if (range) {
      filterParts.push(
        `from-pub-date:${range[1]}`,
        `until-pub-date:${range[2]}`,
      );
    } else {
      const yearNum = parseInt(year, 10);
      if (!isNaN(yearNum)) {
        filterParts.push(
          `from-pub-date:${yearNum}`,
          `until-pub-date:${yearNum}`,
        );
      }
    }
  }
  if (filters?.journal) {
    // filter 值必须编码：刊名含空格/逗号会拆坏逗号连接的 filter 串
    filterParts.push(`container-title:${encodeURIComponent(filters.journal)}`);
  }
  // Crossref 只认 relevance/published/is-referenced-by-count 等——UI 的
  // "cited" 直传会 HTTP 400，Crossref 源静默归零（2026-09-25 审计 P0-2）
  const SORT_MAP: Record<string, string> = {
    relevance: "relevance",
    published: "published",
    cited: "is-referenced-by-count",
  };
  const sort = SORT_MAP[filters?.sort || "relevance"] || "relevance";
  // review-article covers literature/systematic reviews.
  if (filters?.reviewOnly) {
    filterParts.push(`type:review-article`);
  }
  // 仅有摘要（Crossref 原生 filter）——高级检索「仅有摘要」开关。
  if (filters?.hasAbstract) {
    filterParts.push(`has-abstract:true`);
  }

  let url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${maxResults}&sort=${sort}`;

  // select 白名单：只取下方映射消费的 14 个字段。全字段响应 rows=100 达
  // 1.7~2.7 MB（引用列表/reference-count 等映射不用的字段占九成），是
  // 跨境链路 30s 超时的主因；白名单后缩到 ~120 KB，字段一条不少。select
  // 含未知字段 Crossref 整单 400——映射新增取值字段时必须同步这里。
  const SELECT_FIELDS = [
    "DOI",
    "title",
    "author",
    "abstract",
    "container-title",
    "ISSN",
    "volume",
    "issue",
    "page",
    "type",
    "publisher",
    "is-referenced-by-count",
    "published",
    "URL",
  ];
  url += `&select=${SELECT_FIELDS.join(",")}`;

  if (filterParts.length > 0) {
    url += `&filter=${filterParts.join(",")}`;
  }
  if (filters?.author) {
    url += `&query.author=${encodeURIComponent(filters.author)}`;
  }
  // 标题限定（高级检索）：Crossref 原生 query.title——与 query= 全字段检索
  // 是 AND 语义，标题词只参与题名匹配。摘要无搜索语法，仅有摘要走 filter。
  if (filters?.title) {
    url += `&query.title=${encodeURIComponent(filters.title)}`;
  }

  // Crossref 礼貌池（polite pool）：带 mailto 的流量走更高优先级池，
  // 高峰期显著更稳（2026-12-14 审计 B2）。用户可在设置页填写邮箱；
  // 未配置时不追加参数，行为与历史一致。
  const mailto = (
    (getPrefDynamic("apis.crossref.mailto") as string | undefined) ?? ""
  ).trim();
  if (mailto) url += `&mailto=${encodeURIComponent(mailto)}`;

  const result = await httpJsonGet(url);

  if (!result.ok) {
    return {
      success: false,
      // status=0 是网络层失败（超时/连接重置），httpJsonGet 的 error 带
      // 真实措辞——裸打 "error: 0" 无法归类也无法排查。
      error: `CrossRef API error: ${result.status || result.error}`,
      total: 0,
      articles: [],
    };
  }

  const data = JSON.parse(result.body);
  const items = data.message?.items || [];

  const articles = items.map(mapCrossRefWork);

  return {
    total: data.message?.["total-results"] || articles.length,
    returned: articles.length,
    source: "crossref",
    articles,
  };
}

function _mapOpenAlexWork(work: any): any {
  const authors = (work.authorships || [])
    .map((a: any) => a.author?.display_name || a.author?.name || "")
    .filter(Boolean)
    .join(", ");

  let abstract = "";
  if (work.abstract_inverted_index) {
    const words: { word: string; pos: number }[] = [];
    for (const [word, positions] of Object.entries(
      work.abstract_inverted_index,
    ) as [string, number[]][]) {
      for (const pos of positions) words.push({ word, pos });
    }
    words.sort((a, b) => a.pos - b.pos);
    abstract = words.map((w) => w.word).join(" ");
  }

  return {
    title: work.title || "",
    authors,
    year: work.publication_year || "",
    abstract,
    doi: work.doi || "",
    url: work.id
      ? `https://openalex.org/works/${work.id.replace("https://openalex.org/", "")}`
      : "",
    oaUrl: work.open_access?.oa_url || "",
    pdfUrl: work.open_access?.oa_url || "",
    citationCount: work.cited_by_count ?? 0,
    source: "openalex" as const,
    containerTitle: work.primary_location?.source?.display_name || undefined,
    journalName: work.primary_location?.source?.display_name || undefined,
    issn: (work.primary_location?.source?.issn || [])[0] || undefined,
    volume: work.biblio?.volume || undefined,
    issue: work.biblio?.issue || undefined,
    pages: work.biblio?.first_page
      ? work.biblio?.last_page
        ? `${work.biblio.first_page}-${work.biblio.last_page}`
        : work.biblio.first_page
      : undefined,
    publicationType: work.type || undefined,
  };
}
