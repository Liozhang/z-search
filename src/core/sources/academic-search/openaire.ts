/**
 * OpenAIRE 学术源适配器（欧盟开放获取聚合，OpenAIRE Graph Search API）。
 *
 * 端点：https://api.openaire.eu/search/publications
 * 免 key；keywords 参数语义为 AND（多词全部命中）。
 *
 * 响应形状（format=json，实测）：
 *   response.header.total.$
 *   response.results.result[]  —— 单条命中时是对象而非数组，必须归一化
 *     .metadata["oaf:entity"]["oaf:result"]
 *       title.$ / creator[] / description[] / dateofacceptance.$
 *       pid[]  —— {"@classid":"doi","$":"10.xxxx/..."}（可能缺失）
 *       journal.$（刊名）/ journal["@issn"]
 *       children.instance[]  —— url.$ / webresource.url.$（实例直链）
 *       openaccesscolor.$    —— gold/bronze/hybrid
 *
 * 无 DOI 的条目（机构库灰色文献）照常返回——按去重纪律，无 DOI 一律保留、
 * 不做标题级合并。
 *
 * @module core/sources/academic-search/openaire
 */

import { httpJsonGet } from "../../../utils/http";

/** OpenAIRE 的 JSON 用 {"$": value} 包标量，且单元素时不返回数组。 */
function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

/** 取 {"$": x} 的标量值；已是裸值时原样返回。 */
function val(node: any): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  return node.$ != null ? String(node.$) : "";
}

/** 从 pid[] 里按 classid 取值（doi / pmid）。 */
function pickPid(pids: any, classid: string): string {
  for (const p of asArray(pids)) {
    if (String(p?.["@classid"] || "").toLowerCase() === classid) {
      const v = val(p);
      if (v) return v;
    }
  }
  return "";
}

export function mapOpenAIREWork(item: any): any {
  const res = item?.metadata?.["oaf:entity"]?.["oaf:result"] || {};

  const title = val(res.title);
  const authors = asArray(res.creator)
    .map((c: any) => val(c) || val(c?.["@name"]))
    .filter(Boolean)
    .join(", ");

  // description 常有多语言重复，取第一条即可。
  const abstract = val(asArray(res.description)[0]);

  const doi = pickPid(res.pid, "doi");
  const pmid = pickPid(res.pid, "pmid");

  // 日期：dateofacceptance 优先，退到 relevantdate（issued）。
  const dateStr = val(res.dateofacceptance) || val(res.relevantdate);
  const year = dateStr ? dateStr.slice(0, 4) : "";

  // 实例直链：优先 OA 全文，退到落地页。
  const instances = asArray(res.children?.instance);
  let landing = "";
  let fulltext = "";
  for (const inst of instances) {
    const u = val(inst?.url) || val(inst?.webresource?.url);
    if (!u) continue;
    const isOpen = String(inst?.accessright?.["@classid"] || "") === "OPEN";
    if (isOpen && !fulltext) fulltext = u;
    if (!landing) landing = u;
  }
  // 顶层 fulltext 是聚合器给的直链（若有）。
  const topFulltext = val(res.fulltext);
  if (topFulltext && !fulltext) fulltext = topFulltext;

  const journal = res.journal || {};
  const journalName = val(journal) || undefined;
  const issn = val(journal["@issn"]) || val(journal["@eissn"]) || undefined;

  const url = doi ? `https://doi.org/${doi}` : landing || fulltext;

  return {
    title,
    authors,
    year,
    abstract,
    doi,
    pmid: pmid || undefined,
    url,
    pdfUrl: fulltext || "",
    oaUrl: fulltext || "",
    citationCount: 0,
    source: "openaire" as const,
    containerTitle: journalName,
    journalName,
    issn,
    publisher: val(res.publisher) || undefined,
    publicationType: val(res.resourcetype?.["@classid"]) || undefined,
  };
}

export async function searchOpenAIRE(args: {
  query: string;
  maxResults?: number;
  year?: string;
  title?: string;
}): Promise<any> {
  const maxResults = Math.min(args.maxResults ?? 10, 25);
  try {
    // keywords 为 AND 语义；标题限定走 title 参数（同样 AND）。
    const params = new URLSearchParams({
      keywords: args.query,
      size: String(maxResults),
      format: "json",
    });
    if (args.title) params.set("title", args.title);
    if (args.year) {
      // fromDateAccepted/toDateAccepted 只认 YYYY-MM-DD，区间串须拆分。
      const range = args.year.match(/^(\d{4})\s*-\s*(\d{4})$/);
      if (range) {
        params.set("fromDateAccepted", `${range[1]}-01-01`);
        params.set("toDateAccepted", `${range[2]}-12-31`);
      } else if (/^\d{4}$/.test(args.year)) {
        params.set("fromDateAccepted", `${args.year}-01-01`);
        params.set("toDateAccepted", `${args.year}-12-31`);
      }
    }

    const url = `https://api.openaire.eu/search/publications?${params.toString()}`;
    const result = await httpJsonGet(url);

    if (!result.ok) {
      return {
        success: false,
        error: `OpenAIRE API error: ${result.status || result.error}`,
        total: 0,
        articles: [],
        source: "openaire",
      };
    }

    const data = JSON.parse(result.body);
    // 单条命中时 result 是对象而非数组 —— asArray 归一化。
    const raw = asArray(data?.response?.results?.result);
    const articles = raw.map(mapOpenAIREWork);

    return {
      total:
        parseInt(val(data?.response?.header?.total) || "0", 10) ||
        articles.length,
      returned: articles.length,
      source: "openaire",
      articles,
    };
  } catch (e: any) {
    return {
      success: false,
      error: `OpenAIRE search failed: ${e?.message || e}`,
      total: 0,
      articles: [],
      source: "openaire",
    };
  }
}
