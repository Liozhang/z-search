/**
 * LiteratureSearchPage — the 文献 half of the Hub merged search page.
 *
 * 2026-09-23 双 tab 化（用户裁决）：一个输入框全域并联、库内+外部混出一个
 * 列表的形态退役，改为两个 tab——
 *
 *   - 网络搜索（默认）：纯外部学术数据库（literature.search）。零配置可用，
 *     首访不被索引问题拦住；工具行 = 筛选/清除；结果 = 外部文献卡 + 导入。
 *   - 本地搜索：纯文库语义/全文（semantic.search）。索引生命周期全部收进
 *     这个 tab——状态条只读库内腿，构建/重建/进度住状态区，而「构建全文
 *     索引」的主按钮住空态（无索引或向量缺口时，空态即引导，不再平铺横幅）。
 *
 * 2026-09-28 域 tab 三段化（用户裁决）：页内 tab 行上移为 pane 级三段
 * （网络/本地/期刊，见 SearchPane），scope 随之改为受控 props——本组件
 * 不再持有 tab 状态，程序化写回（深链切本地/navigateHome 回网络）经
 * onScopeChange 上抛。tab 即范围：筛选弹窗按 scope 分流分区（web=来源/
 * 查询，local=库内全文范围），includeLibrary 开关与混列表随之退役。
 *
 * 三段稳定骨架（任何状态高度恒定零跳动）：
 *   工具行（唯一）：查询输入 + 搜索/取消 ‖ 锚点工具（按 tab 分流）；
 *   状态区（条件渲染）：当前 tab 的单腿读数 +（本地）索引生命周期；
 *   结果区：唯一滚动容器，结果头 + 窗口化列表；锚点工具输出以整块替换
 *   body（✕ 返回横幅，仅本地 tab）。
 *
 * 排序/去重/开窗仍走 mergeResults（纯函数、单测覆盖）——web 传空库内腿、
 * local 传空外部腿，同一套工具服务两个 tab。
 *
 * @module react/components/Hub/search/LiteratureSearchPage
 */

import React, { useState, useMemo, useEffect, useRef } from "react";
import { getString } from "../../../utils/locale";
import { useErrorToast } from "../../../hooks/useErrorToast";
import {
  SearchIconSvg,
  FunnelIcon,
  SparklesIconSvg,
  SparklesIcon,
  CopyIcon,
  BroomIcon,
  DatabaseIconSvg,
} from "../../../utils/icons";
import Button from "@/components/ui/button";
import { SearchInput } from "@/components/ui/SearchInput";
import EmptyState from "@/components/ui/EmptyState";
import { LoadingState } from "@/components/ui/LoadingState";
import { ConfirmButton } from "@/components/ui/ConfirmButton";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Spinner } from "@/components/ui/Spinner";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ICON } from "../../../utils/iconSizes";
import { useSemanticSearchState } from "./Semantic/useSemanticSearchState";
import ResultItem from "./Semantic/ResultItem";
import DuplicateGroupItem from "./Semantic/DuplicateGroupItem";
import {
  useLiteratureSearch,
  getArticleKey,
  VISIBLE_STEP,
} from "./LiteratureSearch/useLiteratureSearch";
import { LiteratureResultCard } from "./LiteratureSearch/LiteratureResultCard";
import { Select } from "@/components/ui/select";
import CitationExplorerDialog, {
  type CitationDirection,
} from "./LiteratureSearch/CitationExplorerDialog";
import type { ArticleResult } from "./LiteratureSearch/types";
import { AVAILABLE_SOURCES } from "./LiteratureSearch/types";
import {
  mergeResults,
  sortMixedResults,
  articleSourcesOf,
  DISPLAY_SORT_OPTIONS,
  type MixedSortBy,
} from "./mergeResults";
import { matchKeywordFilter } from "../../../../core/sources/academic-search/fieldQuery";
import { SubPageHeader } from "../SubPageHeader";
import { SourceLogo } from "./SourceLogo";
import { isIMEComposing } from "../../../../utils/ime";
import { useSearchHistory } from "../../../hooks/useSearchHistory";
import {
  LiteratureFilterDialog,
  countActiveLiteratureFilters,
  type LiteratureFilterValues,
} from "./LiteratureFilterDialog";

/** Results-area view: query-mixed list (default) or an anchor tool's output. */
type ResultsView = "search" | "similar" | "duplicates";

/** 页面 tab：网络=外部数据库，本地=文库（tab 即范围）。
 *  受控自 SearchPane 的三段域 tab（web/local 两段落本页）。 */
export type SearchScope = "web" | "local";

/** 源值 → 本地化展示名（来源标签单源在 AVAILABLE_SOURCES；未知值回落原值）。 */
const sourceNames = (values: string[]): string =>
  values
    .map((v) => {
      const found = AVAILABLE_SOURCES.find((s) => s.value === v);
      return found ? getString(found.labelKey) : v;
    })
    .join(" · ");

/** 失败原因码 → 本地化标签（hub-search-src-err-*；未知码不括注）。 */
const FAILURE_KIND_LABEL_KEYS: Record<string, string> = {
  timeout: "hub-search-src-err-timeout",
  network: "hub-search-src-err-network",
  "rate-limited": "hub-search-src-err-rate-limited",
  http: "hub-search-src-err-http",
};

/** 失败源 → 展示名 + 原因括注（如「Crossref (响应超时)」）。原因码由宿主侧
 *  classifySourceError 分类、随 literature.search 回执透传。 */
const sourceFailureLabels = (
  values: string[],
  reasons: Record<string, string>,
): string =>
  values
    .map((v) => {
      const found = AVAILABLE_SOURCES.find((s) => s.value === v);
      const name = found ? getString(found.labelKey) : v;
      const labelKey = FAILURE_KIND_LABEL_KEYS[reasons?.[v]];
      return labelKey ? `${name} (${getString(labelKey)})` : name;
    })
    .join(" · ");

/**
 * 引擎状态标记（v2 §4.5 批6）：两腿引擎共用一个标记位——
 *   ok   → 信号绿 ✓ 字符（「通了」，不占视觉预算）
 *   busy → Spinner（构建中，有实时信息）
 *   其余 → 6px 色点（idle 灰 / warn 黄 / error 红，§23.4 色随语义）
 */
function EngineMark({ tone }: { tone: string }): React.ReactElement {
  if (tone === "busy") return <Spinner size={12} />;
  if (tone === "ok") {
    return (
      <span
        aria-hidden="true"
        className="[color:var(--signal-green-dark)] leading-none"
      >
        {"\u2713"}
      </span>
    );
  }
  return (
    <span
      className="hub-search-engine-dot"
      aria-hidden="true"
      style={{
        background:
          tone === "error"
            ? "var(--destructive)"
            : tone === "warn"
              ? "var(--warning)"
              : "var(--text-tertiary)",
      }}
    />
  );
}

export function LiteratureSearchPage({
  isActive = true,
  scope,
  onScopeChange,
}: {
  isActive?: boolean;
  /** 当前 tab（范围）——受控自 SearchPane 三段域 tab。 */
  scope: SearchScope;
  /** 程序化写回 tab（深链切本地/navigateHome 回网络）；pane 据此同步
   *  域 tab 行高亮。 */
  onScopeChange: (scope: SearchScope) => void;
}): React.ReactElement {
  const sem = useSemanticSearchState(isActive);
  const lit = useLiteratureSearch();

  // 筛选弹窗开关（页面唯一的配置入口）。
  const [showFilters, setShowFilters] = useState(false);
  // Which tool owns the results area (search results vs 找相似 / 查重 output).
  const [resultsView, setResultsView] = useState<ResultsView>("search");
  // 构建摘要折叠态（低频管理信息默认收起）。
  const [showBuildResult, setShowBuildResult] = useState(false);

  // 显示排序 + 分 tab 开窗（两 tab 各一份，切 tab 不丢对方的位置）。
  const [displaySort, setDisplaySort] = useState<MixedSortBy>("relevance");
  // U7（2026-12-14）：键盘焦点行——j/k/↑/↓ 移动、x/空格勾选、Enter 展开、
  // Esc 回搜索框；-1 = 未聚焦。仅作用于结果列表容器聚焦时。
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const listRootRef = useRef<HTMLDivElement | null>(null);
  const [webVisible, setWebVisible] = useState(VISIBLE_STEP);
  const [localVisible, setLocalVisible] = useState(VISIBLE_STEP);
  // 搜索后按来源筛选（2026-10-12）：空集 = 显示全部；多选取并集口径——
  // 合并卡（同文跨源命中）按「任一来源命中」保留，只按首到源单值会漏。
  const [sourceFilter, setSourceFilter] = useState<Set<string>>(new Set());
  // 结果内关键词过滤（纯前端，多词 AND，不打网络请求）——与来源筛选叠加。
  const [keywordFilter, setKeywordFilter] = useState("");

  // 错误 toast 只挂当前 tab——后台 tab 的失败不弹（切回去时错误仍在，
  // dedup ref 会被重置从而正常复弹）。
  useErrorToast(
    scope === "web" ? lit.searchError : null,
    () => void lit.handleSearch(),
  );
  useErrorToast(scope === "local" ? sem.error : null, sem.retryLastAction);

  // ── 索引态旗（本地 tab 显示与工具可用性） ─────────────────────────────────
  // BM25-only library (text-only indexing, no vectors) — keyword search is
  // fully usable, so it counts as "indexed"; the badge says which engine.
  const hasBm25Index = !!(
    sem.indexStatus && (sem.indexStatus.bm25ChunkCount ?? 0) > 0
  );
  // D-IA-1：BM25-only 向量缺口——文本索引在、向量未建（或全为 dimension=0
  // 哨兵行），语义排序缺席。
  const hasVectorGap = hasBm25Index && (sem.indexStatus?.chunkCount ?? 0) <= 0;
  const hasIndex = !!(
    sem.indexStatus &&
    (sem.indexStatus.metadataCount > 0 ||
      sem.indexStatus.chunkCount > 0 ||
      hasBm25Index)
  );
  // 本地 tab 空态 CTA 的出场条件：库内什么都没有，或只有 BM25 没有向量。
  const needsIndexBuild = !hasIndex || hasVectorGap;

  // ── 当前 tab 的查询/检索/清除 ────────────────────────────────────────────
  const query = scope === "web" ? lit.query : sem.searchQuery;
  const isSearching = scope === "web" ? lit.isSearching : sem.isSearching;
  // 本地 tab 无索引闸（2026-09-29 巡检 P2-a）：索引态已载入且库内什么索引
  // 都没有时，检索注定空手——按钮禁用 + 提示语，键盘回车由 runSearch 内
  // 同款守卫兜住。indexStatus 为 null（尚未载入）不拦，避免加载闪禁。
  const localSearchBlocked =
    scope === "local" && !!sem.indexStatus && !hasIndex;
  // 搜索历史（动态 pref 持久化，按域过滤）：检索成功发起即记录，空查询时
  // 在输入行下方以 chip 行展示，点击即复用该词重查。
  const history = useSearchHistory(scope);
  const historyChips = history.recent.slice(0, 8);
  const showHistory = historyChips.length > 0 && !query.trim() && !isSearching;
  const runHistoryTerm = (term: string) => {
    if (scope === "local" && localSearchBlocked) return;
    history.record(term);
    if (scope === "web") {
      lit.setQuery(term);
      void lit.handleSearch(term);
    } else {
      sem.setSearchQuery(term);
      void sem.handleSearch(term);
    }
  };
  const runSearch = () => {
    if (localSearchBlocked) return;
    const term = query.trim();
    if (term) history.record(term);
    if (scope === "web") void lit.handleSearch();
    else void sem.handleSearch(query);
  };
  const cancelSearch = () => {
    if (scope === "web") void lit.handleStopSearch();
    else sem.handleCancelSearch();
  };
  const clearAll = () => {
    if (scope === "web") {
      lit.handleClear();
      setSourceFilter(new Set());
      setKeywordFilter("");
    } else sem.handleClear();
    setResultsView("search");
  };
  // scope 受控后的视图复位：相似/查重输出是本地 tab 的整块替换视图，不跨
  // tab 逗留——scope 一变即回 search。深链时序（见下）：切 scope 与挂
  // similar 视图同批发生，复位 effect 晚于监听器落地；pendingToolView 让
  // 「随 scope 变更而来的 similar 意图」穿过复位，不被吞成 search。
  const pendingToolView = useRef<ResultsView | null>(null);
  useEffect(() => {
    setResultsView(pendingToolView.current ?? "search");
    pendingToolView.current = null;
  }, [scope]);

  // 各 tab 的「已检索过」：web 看外部腿 performed，local 看结果头/命中。

  // 右键菜单「查找相似文献」深链（2026-09-25 审计 P1-3）：宿主经
  // hub.setActiveTab(action=findSimilar) 送达，SearchShell 转 window 事件；
  // pane 级监听把域 tab 切到本地，本页监听挂 similar 结果视图并发起检索
  // （RPC 侧回退解析主窗选中条目）。视图必须落在 similar 子页（2026-09-26
  // 实机审计）：结果只在 resultsView==="similar" 分支渲染——此前写成
  // "search"，检索发了但用户永远看不到结果（应用内按钮 runFindSimilar 是
  // 切视图的）。scope 已在本地直接挂视图；否则经 onScopeChange 上抛并把
  // 意图记入 pendingToolView（子组件监听先于 pane 注册，本监听先跑、
  // pane 的 switchTab 后跑，scope 终值一致，幂等）。
  const deepLinkFindSimilar = sem.handleFindSimilar;
  // U7：「/」任意位置聚焦搜索框（输入框/内容可编辑元素内不劫持）。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable) return;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      document
        .getElementById("lit-search-anchor")
        ?.querySelector("input, textarea")
        ?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => {
    const onFindSimilar = () => {
      if (scope === "local") {
        setResultsView("similar");
      } else {
        pendingToolView.current = "similar";
        onScopeChange("local");
      }
      void deepLinkFindSimilar();
    };
    window.addEventListener("zsearch:find-similar", onFindSimilar);
    return () =>
      window.removeEventListener("zsearch:find-similar", onFindSimilar);
  }, [deepLinkFindSimilar, scope, onScopeChange]);
  const webHasSearched = lit.searchPerformed;
  const localHasSearched = !!sem.resultsHeader || sem.searchResults.length > 0;
  const hasSearched = scope === "web" ? webHasSearched : localHasSearched;
  const isClearable = !!query.trim() || hasSearched || resultsView !== "search";

  // ── 单腿状态读数（当前 tab 只显示自己那条腿） ─────────────────────────────
  const libStatus = sem.isSearching
    ? { tone: "busy", text: getString("hub-search-engine-searching") }
    : sem.error
      ? { tone: "error", text: getString("hub-search-engine-error") }
      : sem.searchResults.some((r) => r.degraded || r.rerankUnavailable)
        ? // R4-04：hybrid 的向量腿不可用 → 命中实为 BM25-only。此前这条
          // 事实只活在 RPC 原始 JSON 里，UI 与用户都以为结果是完整语义
          // 融合排序。降级必须可见（F-26 立法「UI 可据此提示」的兑现）。
          { tone: "warn", text: getString("hub-search-engine-degraded") }
        : sem.searchResults.length > 0
          ? {
              tone: "ok",
              text: getString("hub-search-engine-done", {
                args: { count: sem.searchResults.length },
              }),
            }
          : !sem.indexStatus?.chunkCount && hasBm25Index
            ? // vectors absent, BM25-only: honest engine label instead of
              // the misleading generic "indexed" state.
              { tone: "ok", text: getString("hub-search-engine-bm25") }
            : !hasIndex
              ? { tone: "warn", text: getString("hub-search-empty-index") }
              : { tone: "idle", text: getString("hub-search-engine-idle") };

  // 外部腿状态（渐进检索，2026-09-23）：检索中显示逐源进度；部分源失败
  // 显式 warn（F-31 同源——失败不得消化成「0」），全失败走 error。
  const extStatus = lit.isSearching
    ? {
        tone: "busy",
        text: getString("hub-search-engine-progress", {
          args: {
            done: lit.sourcesDone,
            total: lit.searchSourceCount,
            seconds: lit.searchElapsed,
          },
        }),
      }
    : lit.searchError
      ? { tone: "error", text: getString("hub-search-engine-error") }
      : // 标识符精确反查未命中（2026-11-13）：零结果时分两种归因——
        // error 为空是"该标识符无对应文章"，error 非空是接口故障。
        // 混为一句"0 条"会让用户以为插件坏了或 DOI 拼错了也搜不出。
        lit.identifierLookup && !lit.identifierLookup.found
        ? {
            tone: "error",
            text: getString(
              lit.identifierLookup.error
                ? "lit-identifier-lookup-failed"
                : "lit-identifier-not-found",
              { args: { value: lit.identifierLookup.value } },
            ),
          }
        : lit.failedSources.length > 0 && lit.results.length > 0
          ? {
              tone: "warn",
              text: getString("hub-search-engine-partial", {
                args: { count: lit.failedSources.length },
              }),
            }
          : lit.results.length > 0
            ? {
                tone: "ok",
                text: getString("hub-search-engine-done", {
                  args: { count: lit.results.length },
                }),
              }
            : { tone: "idle", text: getString("hub-search-engine-idle") };

  // 状态条恒定在位（两 tab 对称，各显示自己那条腿的读数）——「三段稳定
  // 骨架、任何状态高度恒定零跳动」：旧的按需显示会让 web tab 在首次检索
  // 时整页跳一行；本地 tab 的索引态本就是常驻读数，symmetry 收敛为都常驻。
  // 索引生命周期（进度/模型变更/构建摘要）只在本地 tab 露面，逐项自己的
  // 出现条件门控（见状态区 JSX）。

  // ── 分 tab 结果列表（mergeResults 单腿化） ────────────────────────────────
  // 「引用最多」是全局语义：仅 OpenAlex 一家服务端支持 cited 排序，逐源扇出
  // 后合并顺序=网络到达序——此处对合并集按 citationCount 全局降序，兑现
  // 排序选项的字面承诺（2026-09-25 审计 P2-4）。首层 displaySort（相关/日期/
  // 标题）在其后生效。
  const webList = useMemo(() => {
    // cited 全局排序只重排展示顺序：sourceIndex 必须仍指向 lit.results 的
    // 原位置——selection/import/expand 的 key 与 useLiteratureSearch 同源
    // （getArticleKey(article, i-in-lit.results)），先排序再合并会让「无 DOI
    // 且无标题」的位置回退条目（idx-N）在渲染与勾选间错位。
    const origIndex = new Map(lit.results.map((a, i) => [a, i]));
    const articles =
      lit.sortBy === "cited"
        ? [...lit.results].sort(
            (a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0),
          )
        : lit.results;
    // 按来源筛选 + 结果内关键词过滤（搜索后即时筛）：来源是多选并集口径
    // （合并卡的 sources 任一命中即保留）；关键词是多词 AND。过滤在 merge
    // 之后、排序之前，保留原对象引用，origIndex 原样随条目走，selection/
    // import key 不受影响。
    const merged = mergeResults([], articles).filter((e) => {
      if (e.kind !== "article") return true;
      if (
        sourceFilter.size > 0 &&
        !articleSourcesOf(e.article).some((s) => sourceFilter.has(s))
      ) {
        return false;
      }
      return matchKeywordFilter(e.article, keywordFilter);
    });
    return sortMixedResults(merged, displaySort, lit.query).map((e) =>
      e.kind === "article"
        ? { ...e, sourceIndex: origIndex.get(e.article) ?? e.sourceIndex }
        : e,
    );
  }, [
    lit.results,
    lit.sortBy,
    displaySort,
    lit.query,
    sourceFilter,
    keywordFilter,
  ]);

  // 来源 logo 片的命中计数（13 源常驻显示——命中的亮色、未命中的灰化，
  // 计数只对命中源展示）。固定按 AVAILABLE_SOURCES 顺序，不随命中数重排。
  const webSourceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of lit.results) {
      for (const s of articleSourcesOf(a)) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    }
    return counts;
  }, [lit.results]);
  const localList = useMemo(
    () =>
      sortMixedResults(
        mergeResults(sem.searchResults, []),
        displaySort,
        sem.searchQuery,
      ),
    [sem.searchResults, sem.searchQuery, displaySort],
  );
  const list = scope === "web" ? webList : localList;
  // 复制清单/导出 CSV 的取数序（2026-10-09）：跟随用户当前看到的排序（结果头
  // 排序 seg 决定 webList/localList 的顺序），不再回落网络到达序——粘贴出来
  // 的清单顺序与上屏一致。有勾选时仍只输出选中集（hook 侧按原文位置键过滤）。
  const displayArticles = useMemo(
    () =>
      list
        .filter(
          (e): e is Extract<(typeof list)[number], { kind: "article" }> =>
            e.kind === "article",
        )
        .map((e) => e.article),
    [list],
  );
  const visibleCount = scope === "web" ? webVisible : localVisible;
  const loadMore = () => {
    if (scope === "web") setWebVisible((v) => v + VISIBLE_STEP);
    else setLocalVisible((v) => v + VISIBLE_STEP);
  };

  // ── U7 键盘导航 ──
  const focusSearchBox = () => {
    document
      .getElementById("lit-search-anchor")
      ?.querySelector("input, textarea")
      ?.focus();
  };
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (isIMEComposing(e)) return;
    const total = list.length;
    if (total === 0) return;
    const clamp = (i: number) => Math.max(0, Math.min(total - 1, i));
    switch (e.key) {
      case "j":
      case "ArrowDown": {
        e.preventDefault();
        setFocusedIdx(clamp(focusedIdx < 0 ? 0 : focusedIdx + 1));
        return;
      }
      case "k":
      case "ArrowUp": {
        e.preventDefault();
        setFocusedIdx(clamp(focusedIdx < 0 ? 0 : focusedIdx - 1));
        return;
      }
      case "Home": {
        e.preventDefault();
        setFocusedIdx(0);
        return;
      }
      case "End": {
        e.preventDefault();
        setFocusedIdx(total - 1);
        return;
      }
      case "x":
      case "X":
      case " ": {
        const entry = list[focusedIdx];
        if (entry?.kind !== "article") return;
        e.preventDefault();
        lit.toggleSelect(getArticleKey(entry.article, entry.sourceIndex));
        return;
      }
      case "Enter": {
        const entry = list[focusedIdx];
        if (!entry) return;
        e.preventDefault();
        if (entry.kind === "article") {
          lit.toggleExpand(getArticleKey(entry.article, entry.sourceIndex));
        } else {
          sem.handleOpenItem(entry.result.itemID);
        }
        return;
      }
      case "Escape": {
        e.preventDefault();
        focusSearchBox();
        return;
      }
    }
  };
  // 焦点行滚动进可视区（nearest 不打断用户当前视野）
  useEffect(() => {
    if (focusedIdx < 0) return;
    listRootRef.current
      ?.querySelector(`[data-list-idx="${focusedIdx}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [focusedIdx]);
  const remaining = Math.max(0, list.length - visibleCount);
  // 新结果落地重置开窗——web 腿按搜索代数走（2026-09-23 渐进检索：外部腿
  // 逐源落地时 lit.results 每批都在变，按结果重置会把可视窗口每次弹回
  // 初始值；代数由 handleSearch 递增，一轮搜索内所有批次共享同一代数）。
  // 本地腿无此问题，维持按结果变化重置。
  const lastWebGenRef = useRef(-1);
  useEffect(() => {
    if (lit.searchGen !== lastWebGenRef.current) {
      lastWebGenRef.current = lit.searchGen;
      setWebVisible(VISIBLE_STEP);
      // 新一轮搜索重置来源筛选与结果内关键词——上一轮的筛选对新结果无意义。
      setSourceFilter(new Set());
      setKeywordFilter("");
    }
  }, [lit.searchGen]);
  // 筛选变化重置开窗：筛选后的子集变小，窗口计数按初始步长重新展开。
  useEffect(() => {
    setWebVisible(VISIBLE_STEP);
  }, [sourceFilter, keywordFilter]);
  useEffect(() => setLocalVisible(VISIBLE_STEP), [sem.searchResults]);

  // ── 筛选弹窗值（按 scope 组装/写回） ─────────────────────────────────────
  const filterValues: LiteratureFilterValues = {
    selectedSources: lit.selectedSources,
    yearRange: lit.yearRange,
    sortBy: lit.sortBy,
    // 结果数按域取用：web=外部腿上限，local=语义腿密度。
    maxResults: scope === "web" ? lit.maxResults : sem.limit,
    author: lit.authorFilter,
    journal: lit.journalFilter,
    openAccessOnly: lit.openAccessOnly,
    title: lit.titleFilter,
    abstract: lit.abstractFilter,
    reviewOnly: lit.reviewOnly,
    hasAbstract: lit.hasAbstractFilter,
    useFullText: sem.useFullText,
    sectionCategory: sem.sectionCategory,
  };
  const activeFilterCount = countActiveLiteratureFilters(filterValues, scope);
  const applyFilterValues = (v: LiteratureFilterValues) => {
    if (scope === "web") {
      lit.setSelectedSources(v.selectedSources);
      lit.setYearRange(v.yearRange);
      lit.setSortBy(v.sortBy);
      lit.setMaxResults(v.maxResults);
      lit.setAuthorFilter(v.author);
      lit.setJournalFilter(v.journal);
      lit.setOpenAccessOnly(v.openAccessOnly);
      lit.setTitleFilter(v.title);
      lit.setAbstractFilter(v.abstract);
      lit.setReviewOnly(v.reviewOnly);
      lit.setHasAbstractFilter(v.hasAbstract);
    } else {
      sem.setLimit(v.maxResults);
      sem.setUseFullText(v.useFullText);
      sem.setSectionCategory(v.sectionCategory);
    }
  };

  // ── 引文钻取（P0-2）：种子 + 初始方向即弹窗；行内导入复用 handleImport 链路。
  // 方向切换/层级钻取/行内导入 busy 态由弹窗自持（2026-10-09 重做）——页面只
  // 交出种子与导入通道，导入回执经 lit.importResults 映射回显「已导入」。
  const [citationSeed, setCitationSeed] = useState<ArticleResult | null>(null);
  const [citationDirection, setCitationDirection] =
    useState<CitationDirection>("cited-by");
  const openCitations = (article: ArticleResult, dir: CitationDirection) => {
    setCitationDirection(dir);
    setCitationSeed(article);
  };
  const importFromCitations = (article: ArticleResult) =>
    lit.handleImport(article, getArticleKey(article, -1));

  // ── anchor tools（仅本地 tab：作用于 Zotero 主窗口选中条目） ──────────────
  const runFindSimilar = () => {
    setResultsView("similar");
    void sem.handleFindSimilar();
  };
  const runScanDuplicates = () => {
    setResultsView("duplicates");
    void sem.handleScanDuplicates();
  };
  const backToSearch = () => setResultsView("search");
  // 面包屑「首页」= 直达本页默认落点（网络搜索 tab），与「返回」区分：
  // 返回只退出子页、保留当前 scope；首页回到默认 web（SubPageHeader 契约
  // 「根节点=首页永远可点（直达）」——此前两个回调传同一个函数，点「首页」
  // 实际只是返回）。
  const navigateHome = () => {
    setResultsView("search");
    onScopeChange("web");
  };

  const showToolResults =
    scope === "local" &&
    (resultsView === "similar" || resultsView === "duplicates");

  return (
    /* 水平轨道唯一归 pane 根 --page-inline-pad（R11-D5；2026-09-09 清双 pad
       回归：视图层再消费水平 padding 会与 seg 错位 40px），本层只管纵向。
       2026-09-22 节奏统一收口：上下律从原型 .pane（上 24/下 48 全页统一）。
       2026-09-28：tab 行上移 pane 级后顶距降为 --space-4——pane 级 tab 行
       与本页之间保持原 tab→内容 16px 节奏。
       2026-10-12：顶距 space-4→space-2、段距 space-4→space-3、底距
       space-12→space-6——固定配置区压缩，结果列表占比过半（用户反馈）。 */
    <div className="hub-lit-page flex flex-col h-full pt-[var(--space-2)] pb-[var(--space-6)] gap-[var(--space-3)] overflow-hidden">
      {/* ═══ 工具行：输入即页面（v2 §4.5 批6）═══
          搜索页 95% 的会话以输入框为起点，它是本页唯一「主动作」——查询输入
          升为一级控件（lg 档 40px，body 字号）。2026-10-09 压缩固定区（用户
          反馈「默认窗高下配置区与结果区几乎对半分」）：锚点工具（筛选/找相似/
          查重/清除）从独立工具行并入输入行右缘，省一整行 + 16px 节距——固定
          上区只剩 输入行(+历史行) 与状态条两层。 */}
      <div className="flex flex-col gap-[var(--space-2)]">
        <div className="flex flex-wrap gap-[var(--space-2)] items-center">
          <SearchInput
            size="lg"
            className="flex-1 min-w-[200px]"
            placeholder={getString(
              scope === "web"
                ? "hub-search-placeholder-web"
                : "hub-search-placeholder-local",
            )}
            value={query}
            onChange={(e) => {
              if (scope === "web") lit.setQuery(e.target.value);
              else sem.setSearchQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              // isComposing：中文输入法合成期的回车是「确认候选词」而非提交，
              // 放行会以合成中间串提前发起搜索（2026-09-09 审计 P2）。
              if (isIMEComposing(e)) return;
              if (e.key === "Enter" && !isSearching) runSearch();
            }}
          />
          {isSearching ? (
            <Button variant="ghost" onClick={cancelSearch}>
              {getString("btn-cancel")}
            </Button>
          ) : (
            /* 禁用原因用外层 span title 承载——禁用钮自身不冒悬停事件
               （与找相似/查重锚点钮同款做法） */
            <span
              title={
                localSearchBlocked
                  ? getString("hub-search-local-unavailable-tip")
                  : undefined
              }
            >
              <Button
                variant="default"
                disabled={!query.trim() || localSearchBlocked}
                onClick={runSearch}
              >
                {getString("common-search")}
              </Button>
            </span>
          )}
          {/* 锚点工具（2026-09-23 起 ghost 图标小钮；2026-10-09 并入输入行）。
              筛选弹窗是页面唯一的配置入口；找相似/查重均纯向量操作，仅本地
              tab 露面，无索引或向量缺口态禁用（原因由空态 CTA 承担）。 */}
          <Button
            variant="ghost"
            size="sm"
            className={`hub-graph-filter-btn${activeFilterCount > 0 ? " has-filter" : ""}`}
            aria-haspopup="dialog"
            onClick={() => setShowFilters(true)}
            icon={<FunnelIcon size={ICON.sm} />}
          >
            {getString("hub-search-filter-trigger")}
            {/* 生效维度计数：currentColor 描边，常态随文字色、黑 chip 态反白 */}
            {activeFilterCount > 0 ? (
              <span className="hub-tool-count">{activeFilterCount}</span>
            ) : null}
          </Button>
          {scope === "local" && (
            <>
              <span title={getString("hub-search-anchor-scope-hint")}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!hasIndex || hasVectorGap}
                  loading={sem.isFindingSimilar}
                  tooltip={getString("hub-search-anchor-scope-hint")}
                  onClick={runFindSimilar}
                  icon={<SparklesIcon size={ICON.sm} />}
                >
                  {getString("semantic-tab-similar")}
                </Button>
              </span>
              <span title={getString("hub-search-anchor-scope-hint")}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!hasIndex || hasVectorGap}
                  loading={sem.isScanning}
                  tooltip={getString("hub-search-anchor-scope-hint")}
                  onClick={runScanDuplicates}
                  icon={<CopyIcon size={ICON.sm} />}
                >
                  {getString("semantic-tab-duplicates")}
                </Button>
              </span>
            </>
          )}
          {isClearable && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearAll}
              icon={<BroomIcon size={ICON.sm} />}
            >
              {getString("btn-clear")}
            </Button>
          )}
        </div>

        {/* 搜索历史行（2026-10-09）：空查询时展示本域最近用词，点击即查。
            只在「无查询词 + 非搜索中」露面——出结果后查询词非空，行自动让位，
            不挤占结果区。 */}
        {showHistory && (
          <div className="flex flex-wrap items-center gap-[var(--space-1-5)]">
            <span className="[font:var(--ui-font-meta)] text-[color:var(--text-tertiary)]">
              {getString("hub-search-history-label")}
            </span>
            {historyChips.map((h) => (
              <button
                key={`${h.ts}-${h.q}`}
                type="button"
                title={getString("hub-search-history-reuse-tip")}
                className="inline-flex items-center max-w-[260px] h-6 px-[var(--space-2)] rounded-[var(--radius-full)] border border-[var(--border)] bg-transparent text-[length:var(--text-xs)] text-[color:var(--text-secondary)] cursor-pointer transition-colors duration-[var(--transition-fast)] hover:bg-[var(--hub-bg-hover)] hover:text-[color:var(--text-primary)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                onClick={() => runHistoryTerm(h.q)}
              >
                <span className="truncate">{h.q}</span>
              </button>
            ))}
            <button
              type="button"
              className="bg-transparent border-none p-0 text-[length:var(--text-xs)] text-[color:var(--text-tertiary)] cursor-pointer hover:text-[color:var(--text-primary)] hover:underline focus-visible:outline-none"
              onClick={history.clear}
            >
              {getString("hub-search-history-clear")}
            </button>
          </div>
        )}
      </div>

      {/* ═══ 状态区：当前 tab 的单腿读数（恒定）+（本地）索引生命周期 ═══
          2026-10-12 压缩固定区（用户反馈「检索配置天然占了窗口近一半高」）：
          缺 Key / 失败两路明细并入本条（窄宽自然折行），不再各占一行。 */}
      <div className="flex flex-col gap-[var(--space-2)]">
        <div className="hub-search-engine-strip flex flex-wrap items-center gap-x-[var(--space-2)] gap-y-[var(--space-0-5)] [font:var(--ui-font-meta)] text-[color:var(--text-secondary)]">
          <span className="hub-search-engine-status inline-flex items-center gap-[var(--space-1-5)]">
            <EngineMark
              tone={scope === "web" ? extStatus.tone : libStatus.tone}
            />
            <span className="font-[var(--font-weight-medium)]">
              {getString(
                scope === "web"
                  ? "hub-search-engine-external"
                  : "hub-search-source-library",
              )}
            </span>
            <span>·</span>
            <span>{scope === "web" ? extStatus.text : libStatus.text}</span>
          </span>
          {scope === "web" && lit.skippedNoKey.length > 0 && (
            <span className="inline-flex items-center gap-[var(--space-1-5)] [font:var(--ui-font-caption)] text-[color:var(--text-tertiary)]">
              <span aria-hidden="true">·</span>
              {getString("hub-search-sources-nokey", {
                args: {
                  count: lit.skippedNoKey.length,
                  sources: sourceNames(lit.skippedNoKey),
                },
              })}
            </span>
          )}
          {scope === "web" && lit.failedSources.length > 0 && (
            <span className="inline-flex items-center gap-[var(--space-1-5)] [font:var(--ui-font-caption)] text-[color:var(--warning)]">
              <span aria-hidden="true">·</span>
              {getString("hub-search-sources-failed", {
                args: {
                  count: lit.failedSources.length,
                  sources: sourceFailureLabels(
                    lit.failedSources,
                    lit.failedReasons,
                  ),
                },
              })}
            </span>
          )}
        </div>

        {/* 嵌入模型下载通道（2026-10-09）：模型不随包分发，此前状态不可见
              ——全新机器上模型没下载成，构建横幅只有「失败 N 篇」没有任何
              指引。状态行 + 下载/检测按钮把这件事搬出水面：未下载亮黄字，
              检测按钮并发探测两个模型源并选可达者。 */}
        {scope === "local" &&
          sem.modelInfo &&
          sem.modelInfo.mode === "local" &&
          !!sem.modelInfo.name && (
            <div className="flex flex-wrap items-center gap-[var(--space-2)] [font:var(--ui-font-caption)] text-[color:var(--text-secondary)]">
              <span>
                {getString("semantic-model-status-label", {
                  args: { name: sem.modelInfo.name },
                })}
              </span>
              {sem.modelInfo.downloaded === true ? (
                <span className="text-[color:var(--text-tertiary)]">
                  {getString("semantic-model-ready")}
                </span>
              ) : sem.modelInfo.downloaded === false ? (
                <span className="text-[color:var(--warning)]">
                  {getString("semantic-model-missing")}
                </span>
              ) : null}
              {sem.modelInfo.downloaded === false && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={sem.isDownloadingModel}
                  onClick={() => void sem.handleDownloadModel()}
                >
                  {getString("semantic-model-download")}
                </Button>
              )}
              <span title={getString("semantic-model-detect-tip")}>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={sem.isDetectingEndpoint}
                  onClick={() => void sem.handleDetectEndpoint()}
                >
                  {getString("semantic-model-detect-mirror")}
                </Button>
              </span>
              {sem.endpointDetected &&
                (sem.endpointProbe ? (
                  <span className="text-[color:var(--text-tertiary)]">
                    {getString("semantic-model-endpoint-active", {
                      args: {
                        endpoint: sem.endpointProbe.endpoint,
                        latency: sem.endpointProbe.latencyMs ?? 0,
                      },
                    })}
                  </span>
                ) : (
                  <span className="text-[color:var(--warning)]">
                    {getString("semantic-model-endpoint-unreachable")}
                  </span>
                ))}
            </div>
          )}

        {/* 未产出结果的源已并入上方引擎状态条（2026-10-12 压缩固定区），
            这里不再单独占行。 */}

        {/* 索引生命周期（本地 tab 专属——注释即契约：web tab 不显示库内索引
              读数）。CTA 横幅已退役——「构建全文索引」的主按钮住空态
              （2026-09-23 用户裁决：缺乏索引时空态提供按钮），状态区只留
              纯读数与低频管理操作。 */}
        {scope === "local" && sem.buildProgress && (
          <span className="flex items-center gap-[var(--space-2)] [font:var(--ui-font-caption)] text-[color:var(--text-secondary)]">
            {getString("semantic-building", { args: sem.buildProgress })}
            {/* README 承诺的构建「取消」入口：hook 侧 handleCancelBuild 一直
                存在但此前无任何 UI 消费点（唯一出路是关窗或 5 分钟看门狗）。 */}
            <Button
              variant="ghost"
              size="sm"
              disabled={!sem.isBuilding}
              onClick={() => void sem.handleCancelBuild()}
            >
              {getString("btn-cancel")}
            </Button>
          </span>
        )}

        {/* Model stale warning */}
        {scope === "local" && sem.modelInfo?.hasStaleChunks && (
          <div className="hub-status" data-tone="warn" role="status">
            <span>{getString("semantic-model-changed-warning")}</span>
            <ConfirmButton
              variant="ghost"
              size="md"
              disabled={sem.isBuilding}
              confirmMessage={getString("semantic-build-confirm")}
              confirmLabel={getString("semantic-rebuild-confirm-label")}
              cancelLabel={getString("btn-cancel")}
              onConfirm={sem.handleRebuildIndex}
            >
              {getString("semantic-rebuild")}
            </ConfirmButton>
          </div>
        )}

        {/* 上次构建摘要：折叠 meta 行替代裸 pre 块 */}
        {scope === "local" && sem.buildResult && (
          <div>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showBuildResult}
              className="bg-transparent border-none text-[color:var(--text-secondary)] [font:var(--ui-font-meta)] cursor-pointer py-[var(--space-0-5)] font-[var(--font-sans)] hover:underline hover:text-[color:var(--text-primary)]"
              onClick={() => setShowBuildResult((v) => !v)}
            >
              {showBuildResult ? "▾" : "▸"} {getString("hub-lit-build-summary")}
            </Button>
            {showBuildResult && (
              <div className="rounded-[var(--radius-md)] px-[var(--space-3)] py-[var(--space-2-5)] overflow-x-auto [&_pre]:m-0 [&_pre]:[font:var(--ui-font-meta)] [&_pre]:whitespace-pre-wrap [&_pre]:break-words">
                <pre>{sem.buildResult}</pre>
              </div>
            )}
          </div>
        )}
      </div>

      {showToolResults ? (
        <ToolResultsView
          view={resultsView}
          sem={sem}
          onBack={backToSearch}
          onNavigateHome={navigateHome}
        />
      ) : (
        <>
          {isSearching && list.length === 0 ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
              {/* 2026-09-02 收编 LoadingState（§21.2 加载占位唯一来源）。 */}
              <LoadingState
                inline
                className="p-0"
                title={
                  scope === "web" ? (
                    <>
                      {getString("hub-search-searching-title", {
                        args: { count: lit.searchSourceCount },
                      })}
                      {" · "}
                      {getString("progress-duration-seconds", {
                        args: { seconds: lit.searchElapsed },
                      })}
                    </>
                  ) : (
                    getString("hub-search-engine-searching")
                  )
                }
              />
            </div>
          ) : list.length === 0 ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
              {scope === "web" ? (
                hasSearched ? (
                  <EmptyState
                    icon={<SearchIconSvg size={ICON.xl} />}
                    /* SE-3：不用 semantic-no-results（指向旧版页的「相似度阈值」
                       控件，本页无此 UI）——用本页可执行的指引 */
                    desc={getString("ux3-lit-no-results-desc")}
                  />
                ) : (
                  /* 初始态用 Sparkles 与「无结果」拉开差异（前者讲能力：
                     外部数据库 + 可导入；后者讲空无）。 */
                  <EmptyState
                    icon={<SparklesIconSvg size={ICON.xl} />}
                    desc={getString("lit-initial-hint-web")}
                  />
                )
              ) : needsIndexBuild ? (
                /* 本地 tab 无索引/向量缺口：空态即引导——主按钮住这里
                   （2026-09-23 用户裁决），状态条只留「未建索引」读数。 */
                <EmptyState
                  icon={<DatabaseIconSvg size={ICON.xl} />}
                  desc={getString(
                    hasVectorGap
                      ? "semantic-vector-gap-desc"
                      : "semantic-onboarding-desc",
                  )}
                >
                  <div className="mt-[var(--space-3)] flex flex-col items-center gap-[var(--space-2)]">
                    <Button
                      variant="default"
                      size="sm"
                      loading={sem.isBuilding}
                      onClick={() => void sem.handleBuildIndex()}
                    >
                      {getString("semantic-build-index")}
                    </Button>
                    {/* BM25 在、向量未建：关键词通道当下可用，说清楚 */}
                    {hasVectorGap && (
                      <span className="[font:var(--ui-font-caption)] text-[color:var(--text-tertiary)]">
                        {getString("hub-search-local-gap-hint")}
                      </span>
                    )}
                  </div>
                </EmptyState>
              ) : hasSearched ? (
                <EmptyState
                  icon={<SearchIconSvg size={ICON.xl} />}
                  desc={getString("ux3-lit-no-results-desc")}
                />
              ) : (
                <EmptyState
                  icon={<SparklesIconSvg size={ICON.xl} />}
                  desc={getString("lit-initial-hint-local")}
                />
              )}
            </div>
          ) : (
            <div className="relative flex flex-col flex-1 min-h-0 gap-[var(--space-2)]">
              {/* UX-M25: refresh overlay — previous results stay visible, greyed
              and inert, until the new ones land.
              2026-08-31 C3 §23.6 两级线制：刷新条=行内分隔 → 浅档 --hub-row-divider
              （深档 --hub-hairline 退役，节间规则线专用）。 */}
              {isSearching && (
                <div className="flex items-center justify-center gap-[var(--space-1-5)] py-[var(--space-1)] px-[var(--space-2)] [font:var(--ui-font-meta)] text-[color:var(--text-secondary)] bg-transparent border-t border-[var(--hub-row-divider)]">
                  <Spinner size={12} />
                  {getString("ux3-lit-refreshing")}
                </div>
              )}
              {/* Results header（2026-10-12 一拆二，压缩固定区）：行 A = 检索
                  收敛（排序 + 来源徽标 + 结果内关键词）；行 B = 清单/导入动作
                  + 右缘总数。此前单行 flex-wrap 意外折行，节距不可控。 */}
              <div className="flex flex-wrap items-center gap-[var(--space-1-5)] py-[var(--space-0-5)]">
                <div className="flex flex-wrap gap-[var(--space-1-5)] items-center">
                  <ToggleGroup
                    variant="filter"
                    multiple={false}
                    value={[displaySort]}
                    onValueChange={(v) => {
                      if (!v.length) return;
                      const found = DISPLAY_SORT_OPTIONS.find(
                        (o) => o.value === v[0],
                      );
                      if (found) setDisplaySort(found.value);
                    }}
                    aria-label={getString("semantic-sort-label")}
                    className="[font:var(--ui-font-meta)] font-[var(--font-weight-medium)]"
                  >
                    {DISPLAY_SORT_OPTIONS.map((o) => (
                      <ToggleGroupItem key={o.value} value={o.value}>
                        {getString(o.labelKey)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  {/* 按来源筛选（搜索后即时筛）：13 源圆形徽标常驻——命中的
                      品牌色圆 + 深描边，未命中/未启用/失败灰化（悬停说明原因）；
                      多选并集口径，空选 = 全部。检索进行中随源落地逐个点亮。 */}
                  {scope === "web" &&
                    (lit.isSearching || lit.results.length > 0) && (
                      <>
                        <ToggleGroup
                          variant="filter"
                          multiple
                          value={[...sourceFilter]}
                          onValueChange={(v) => setSourceFilter(new Set(v))}
                          aria-label={getString("lit-source-filter-label")}
                          className="[font:var(--ui-font-meta)]"
                        >
                          {AVAILABLE_SOURCES.map(({ value: src }) => {
                            const count = webSourceCounts.get(src) ?? 0;
                            const name = sourceNames([src]);
                            // U4（2026-12-14）：限流与普通失败分开提示——
                            // 不加视觉档位（2026-10-12 用户裁决：miss 态统一
                            // 灰底，可行动信息走悬停文字），只在 title 区分
                            // 「接口限流」（可稍后重试）与「检索失败」。
                            const title =
                              count > 0
                                ? `${name} · ${getString("lit-source-logo-hit", { args: { count } })}`
                                : lit.skippedNoKey.includes(src)
                                  ? `${name} · ${getString("lit-source-logo-nokey")}`
                                  : lit.failedSources.includes(src)
                                    ? lit.failedReasons[src] === "rate-limited"
                                      ? `${name} · ${getString("lit-source-logo-ratelimited")}`
                                      : `${name} · ${getString("lit-source-logo-failed")}`
                                    : `${name} · ${getString("lit-source-logo-miss")}`;
                            return (
                              <ToggleGroupItem
                                key={src}
                                value={src}
                                title={title}
                              >
                                <span className="inline-flex items-center gap-[var(--space-1)]">
                                  <SourceLogo
                                    source={src}
                                    state={count > 0 ? "hit" : "miss"}
                                    size={16}
                                  />
                                  {count > 0 ? count : ""}
                                </span>
                              </ToggleGroupItem>
                            );
                          })}
                        </ToggleGroup>
                        {sourceFilter.size > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setSourceFilter(new Set())}
                          >
                            {getString("lit-source-filter-all")}
                          </Button>
                        )}
                      </>
                    )}
                  {/* 结果内关键词过滤（纯前端，多词 AND）：与来源筛选叠加，
                      即时收窄，不打网络请求。 */}
                  {scope === "web" && lit.results.length > 0 && (
                    <span id="lit-search-anchor" className="contents">
                      <SearchInput
                        size="sm"
                        className="max-w-[220px]"
                        value={keywordFilter}
                        onChange={(e) => setKeywordFilter(e.target.value)}
                        placeholder={getString(
                          "lit-keyword-filter-placeholder",
                        )}
                        aria-label={getString("lit-keyword-filter-aria")}
                      />
                    </span>
                  )}
                </div>
              </div>
              {/* 行 B：清单/导入类动作只属于外部结果（库内行本就在库里，无
                  选择/导入概念）。 */}
              <div className="flex flex-wrap items-center gap-[var(--space-1-5)] py-[var(--space-0-5)]">
                <div className="flex flex-wrap gap-[var(--space-1-5)] items-center">
                  {scope === "web" && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void lit.handleCopyList(displayArticles)}
                      >
                        {getString("ux3-lit-copy-list")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => lit.handleExportCsv(displayArticles)}
                      >
                        {getString("ux3-lit-export-csv")}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={lit.selectAll}>
                        {getString("lit-select-all")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={lit.clearSelection}
                      >
                        {getString("lit-clear-selection")}
                      </Button>
                      {/* 导入目标选择器（P2 批）：默认跟随主窗选择；显式选定后
                          单条/批量导入统一落目标（含群组库），pref 持久化。
                          值编码 t:<libraryID>:<collectionID|空>。 */}
                      <Select
                        className="min-w-0 max-w-[220px] [font:var(--ui-font-meta)]"
                        ariaLabel={getString("lit-import-target-label")}
                        value={
                          lit.importTarget
                            ? `t:${lit.importTarget.libraryID}:${lit.importTarget.collectionID ?? ""}`
                            : "follow"
                        }
                        onChange={(v: string) => {
                          if (v === "follow") {
                            lit.chooseImportTarget(null);
                            return;
                          }
                          const [, libStr, colStr] = v.split(":");
                          const libraryID = Number(libStr);
                          if (!Number.isInteger(libraryID)) return;
                          // 文库根选项值是 `t:<libID>:`（尾冒号）——空串
                          // Number("") === 0 会把 collectionID 解析成 0，
                          // Select 回显就变成裸编码值而非「📚 库名」。
                          const colNum = colStr === "" ? NaN : Number(colStr);
                          lit.chooseImportTarget({
                            libraryID,
                            collectionID:
                              Number.isInteger(colNum) && colNum > 0
                                ? colNum
                                : null,
                          });
                        }}
                        options={[
                          {
                            value: "follow",
                            label: getString("lit-import-target-follow"),
                          },
                          ...lit.collectionsTree.flatMap((lib) => [
                            {
                              value: `t:${lib.libraryID}:`,
                              label: `📚 ${lib.name}`,
                            },
                            ...lib.collections.map((c) => ({
                              value: `t:${lib.libraryID}:${c.id}`,
                              label: `${"　".repeat(c.depth)}${c.name}`,
                            })),
                          ]),
                        ]}
                      />
                      <Button
                        variant="default"
                        size="sm"
                        disabled={
                          lit.selectedCount === 0 || lit.importingIds.size > 0
                        }
                        onClick={lit.handleBatchImport}
                      >
                        {getString("lit-import-selected", {
                          args: { count: lit.selectedCount },
                        })}
                      </Button>
                    </>
                  )}
                </div>
                <span
                  className="flex items-center gap-[var(--space-2)] [font:var(--ui-font-meta)] text-[color:var(--text-secondary)] font-[var(--font-weight-medium)] [font-variant-numeric:tabular-nums] ml-auto"
                  role="status"
                  aria-live="polite"
                >
                  {/* 2026-09-23：旧的三段式计数（库内/知识库/外部）随混列表
                      退役——$knowledge 从来没有被传值。两 tab 统一走总数。 */}
                  {getString("hub-search-total-count", {
                    args: { count: list.length },
                  })}
                </span>
              </div>
              {/* Import status footer */}
              {scope === "web" && lit.importCount > 0 && (
                <div className="[font:var(--ui-font-meta)] text-[color:var(--signal-green-dark)] py-[var(--space-1)]">
                  {getString("lit-imported-count", {
                    args: { count: lit.importCount },
                  })}
                </div>
              )}
              {/* U7：列表容器可聚焦（tabIndex），j/k/x/Enter/Esc 在此生效；
                  U3：滚动容器本身不做 windowing，由条目级 content-visibility 跳过。 */}
              <div
                ref={listRootRef}
                tabIndex={0}
                onKeyDown={onListKeyDown}
                className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
              >
                <ScrollArea
                  reserveGutter
                  className={`zsearch-scroll flex flex-col gap-[var(--space-2)] flex-1 ${isSearching ? " opacity-50 pointer-events-none" : ""}`}
                >
                  {list.slice(0, visibleCount).map((entry, idx) => {
                    const focused = idx === focusedIdx;
                    const wrap = (node: React.ReactNode) => (
                      <div
                        data-list-idx={idx}
                        className={`rounded-[var(--radius)] ${focused ? "outline outline-1 -outline-offset-1 outline-[color:var(--hub-row-divider)] bg-[color:var(--bg-hover)]" : ""}`}
                        // U3：浏览器原生渲染跳过——不可见条目不参与布局计算，
                        // contain-intrinsic-size 以估计高度占位（auto 记忆实测高度）。
                        style={
                          entry.kind === "article"
                            ? {
                                contentVisibility: "auto",
                                containIntrinsicSize: "auto 120px",
                              }
                            : undefined
                        }
                      >
                        {node}
                      </div>
                    );
                    if (entry.kind === "library") {
                      return (
                        <React.Fragment key={`lib-${entry.result.itemID}`}>
                          {wrap(
                            <ResultItem
                              result={entry.result}
                              query={query}
                              onOpenItem={sem.handleOpenItem}
                            />,
                          )}
                        </React.Fragment>
                      );
                    }
                    const article = entry.article;
                    // Key must match useLiteratureSearch's own indexing
                    // (getArticleKey(article, i-in-lit.results)) — selection /
                    // import / expand maps are keyed that way.
                    const key = getArticleKey(article, entry.sourceIndex);
                    return (
                      <React.Fragment key={`art-${key}`}>
                        {wrap(
                          <LiteratureResultCard
                            article={article}
                            articleKey={key}
                            query={query}
                            isSelected={lit.selectedIds.has(key)}
                            isImporting={lit.importingIds.has(key)}
                            isImported={!!lit.importResults.get(key)?.imported}
                            importResult={lit.importResults.get(key)}
                            isExpanded={lit.expandedKeys.has(key)}
                            isTranslating={lit.translatingKeys.has(key)}
                            translation={lit.translationResults.get(key)}
                            onToggleSelect={lit.toggleSelect}
                            onToggleExpand={lit.toggleExpand}
                            onTranslate={lit.handleTranslate}
                            onImport={lit.handleImport}
                            onCitations={openCitations}
                            onFetchFulltext={lit.handleFetchFulltext}
                            isFetchingFulltext={lit.fulltextKeys.has(key)}
                            isFulltextOpen={lit.fulltextOpenKeys.has(key)}
                            fulltext={lit.fulltextResults.get(key)}
                            /* JA-7：导入成功行「打开」——itemId 即新建 Zotero 条目，
                           复用库内行同一打开通道（semantic.openItem + 失败通知） */
                            onOpen={sem.handleOpenItem}
                          />,
                        )}
                      </React.Fragment>
                    );
                  })}
                  {/* UX-M41: windowing — reveal the next slice on demand. */}
                  {remaining > 0 && (
                    /* SE-9：self-center 挂在 Button 上对 ScrollArea 根无效——
                     用 flex 容器承担居中 */
                    <div className="flex justify-center mt-[var(--space-1)]">
                      <Button variant="ghost" size="sm" onClick={loadMore}>
                        {getString("ux3-lit-load-more-remaining", {
                          args: { count: remaining },
                        })}
                      </Button>
                    </div>
                  )}
                  {/* 表格尾状态栏（砚法 §8.3 表格细则〔则〕）：结果型列表尾部挂
                    「共 N 条」计数，发丝线上缘分隔；与头部计数同源，
                    meta 档 + tabular-nums（§8.3 计数等宽）。 */}
                  <div className="flex items-center border-t border-[var(--hub-row-divider)] py-[var(--space-1)] [font:var(--ui-font-meta)] text-[color:var(--text-secondary)] [font-variant-numeric:tabular-nums]">
                    {getString("hub-search-total-count", {
                      args: { count: list.length },
                    })}
                  </div>
                </ScrollArea>
              </div>
            </div>
          )}
        </>
      )}

      {/* ═══ 引文钻取弹窗（P0-2）：OpenAlex cited-by / references ═══ */}
      <CitationExplorerDialog
        seed={citationSeed}
        initialDirection={citationDirection}
        onClose={() => setCitationSeed(null)}
        onImport={importFromCitations}
        importResults={lit.importResults}
      />

      {/* ═══ 筛选弹窗：按 tab 分流分区（改动即时上抛、下次搜索生效） ═══ */}
      <LiteratureFilterDialog
        open={showFilters}
        scope={scope}
        values={filterValues}
        onChange={applyFilterValues}
        onClose={() => setShowFilters(false)}
      />
    </div>
  );
}

/** Results view for the anchor tools (找相似 / 查重): tool output under the
 *  statutory sub-page header (附法 §0 层级规则 2/5，§8.10 定式 4 次级页面). */
function ToolResultsView({
  view,
  sem,
  onBack,
  onNavigateHome,
}: {
  view: "similar" | "duplicates";
  sem: ReturnType<typeof useSemanticSearchState>;
  onBack: () => void;
  /** 面包屑根节点「首页」：直达页面默认落点，与 onBack（仅退出子页）区分。 */
  onNavigateHome: () => void;
}): React.ReactElement {
  const titleKey =
    view === "similar"
      ? "semantic-results-header-similar"
      : "semantic-results-header-duplicates";

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-[var(--space-2)] overflow-y-auto [scrollbar-width:thin]">
      {/* 次级页法件页头（砚法附法 §0 层级规则 2/5）：返回钮居左缘第一位 +
          面包屑 首页›搜索›找相似/查重——根节点直达由 onBack 承担。 */}
      <SubPageHeader
        parentLabel={getString("hub-tab-search")}
        currentLabel={getString(titleKey)}
        onBack={onBack}
        onNavigateHome={onNavigateHome}
      />
      {view === "similar" ? (
        sem.isFindingSimilar ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
            {/* 2026-09-02 收编：手拼 Spinner 占位 → LoadingState inline（§21.2 唯一） */}
            <LoadingState inline className="p-0" />
          </div>
        ) : sem.similarResults.length === 0 ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
            <EmptyState
              icon={<SearchIconSvg size={ICON.xl} />}
              /* JA-4：空结果按结算旗归因（查重 hasScanned 同款两分支）——
                  RPC 失败（含已选中但扫描出错）→ 显示真实错误，不再误报
                  「请先选择一个条目」；未发起 →「请先选择一个条目」；
                  跑成但 0 相似 →「没有找到相似文献」。 */
              desc={
                sem.error ??
                getString(
                  sem.hasSimilarScan
                    ? "semantic-no-similar"
                    : "common-no-selection",
                )
              }
            />
          </div>
        ) : (
          <div className="flex flex-col gap-[var(--space-2)]">
            {sem.similarResults.map((r) => (
              <ResultItem
                key={r.itemID}
                result={r}
                onOpenItem={sem.handleOpenItem}
              />
            ))}
          </div>
        )
      ) : /* duplicates view */
      sem.isScanning && sem.scanProgress ? (
        /* v1.53：手拼 Spinner+span → LoadingState inline（UsageDashboard v1.52 同款收编） */
        <LoadingState
          inline
          title={getString("semantic-scanning", {
            args: {
              current: sem.scanProgress.current,
              total: sem.scanProgress.total,
              percent:
                sem.scanProgress.total > 0
                  ? (
                      (sem.scanProgress.current / sem.scanProgress.total) *
                      100
                    ).toFixed(0)
                  : "0",
            },
          })}
        />
      ) : sem.duplicateResults.length === 0 && !sem.hasScanned ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
          <EmptyState desc={getString("semantic-scan-desc")} />
        </div>
      ) : sem.duplicateResults.length === 0 && sem.hasScanned ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center">
          <EmptyState desc={getString("semantic-no-duplicates")} />
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--space-2)]">
          <div className="[font:var(--ui-font-meta)] [font-variant-numeric:tabular-nums] text-[color:var(--text-secondary)]">
            {getString("semantic-duplicate-groups", {
              args: { count: sem.duplicateResults.length },
            })}
          </div>
          {sem.duplicateResults.map((group) => (
            <DuplicateGroupItem
              key={group.itemID}
              group={group}
              onOpenItem={sem.handleOpenItem}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default LiteratureSearchPage;
