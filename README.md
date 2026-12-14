<h1>
  <picture>
    <source
      media="(prefers-color-scheme: dark)"
      srcset="addon/content/icons/icon-dark.svg"
    />
    <img
      src="addon/content/icons/icon.svg"
      width="42"
      height="42"
      alt="z-search logo"
      align="top"
    />
  </picture>
  z-search
</h1>

**English** | [中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/Liozhang/z-search?color=blue&logo=github)](https://github.com/Liozhang/z-search/releases)
[![CI](https://github.com/Liozhang/z-search/actions/workflows/ci.yml/badge.svg)](https://github.com/Liozhang/z-search/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/Liozhang/z-search/total?color=orange)](https://github.com/Liozhang/z-search/releases)
[![Zotero 10](https://img.shields.io/badge/Zotero-10-CC6633.svg)](https://www.zotero.org/)

**Academic Search · Web Search · Repository Search · Vector Search · Patents · Datasets · Researchers · Grants — an all-in-one Zotero search plugin.**

z-search is a standalone Zotero plugin that brings every search capability inside
and outside your library into one window: parallel search across academic
databases with one-click import into your library, web-search source management,
GitHub repository search, in-library vector & full-text search powered by
local or cloud embedding models, and four dedicated domain tabs — patents,
datasets, researchers, and grants — covering 34 further open sources.
Result cards carry built-in journal quality
information — citation count, impact factor, JCR/CASS/XR quartiles,
top-journal flag, international warning list, and predatory-journal markers —
all served
from offline databases bundled with the plugin, adding zero network overhead at
query time.

## Installation

1. Download the latest `z-search.xpi` from
   [Releases](https://github.com/Liozhang/z-search/releases);
2. In Zotero: Tools ▸ Plugins ▸ gear menu ▸ Install Plugin From File, and pick
   the downloaded xpi;
3. A magnifier button appears in the toolbar — done. Installed users receive
   upgrades automatically via update.json.

## Result Cards

Every result card is annotated with citation count, impact factor (in yellow),
JCR quartile, CASS major-category quartile, and a top-journal flag; hits on the
international warning list or Beall's predatory-journal list are marked with a
warning badge. Query-term highlighting, on-demand full-text fetching, and
single/batch import all happen on the same card.

![Academic result card: citations, impact factor, JCR/CASS quartiles, OA badge](docs/screenshots/search-results-en.png)

## Features

### 1. Academic Search (multi-source parallel + journal quality badges)

- Parallel search across 14 academic sources: OpenAlex, Semantic Scholar,
  Crossref, OpenAIRE, arXiv, bioRxiv, medRxiv, DOAJ, Zenodo, HAL, CORE,
  Europe PMC, PubMed, and GitHub (all except
  OpenAIRE/medRxiv/DOAJ/Zenodo/HAL/GitHub support an optional per-source
  API key)
- Progressive retrieval: requests fan out per source in parallel and results
  render first-come-first-served, so slow sources never hold up fast ones; the
  status bar shows live "X/N sources" progress, partial failures are reported
  explicitly, and empty results are never faked
- Merged, deduplicated results (DOI-normalized), filterable by year range,
  author, journal, sort order, and cap
- Journal quality badges (offline bundled databases, zero network cost):
  - Citation count (per-source figures differ; the larger value wins on merge)
  - Impact factor (yellow badge) and JCR quartile — JCR 2024 and
    JCR 2025
  - CASS major-category quartile, subject category, and top-journal flag —
    CASS partition table 2025 (the final official edition)
  - XR major-category quartile and Under Review flag — XinRui partition table
    2026 (the successor to the discontinued CAS table, kept as a separate
    system alongside CASS)
  - International warning list and Beall's predatory-journal list (the latter
    only flags exact journal-name matches, with the list's cutoff date shown on
    the badge, to avoid false accusations)
- Single or batch import into your Zotero library (entries without a DOI fall
  back to title→DOI resolution); imports land in the currently selected
  collection, or the My Library root if none — and open-access PDFs are
  auto-attached when available (disable in settings)
- Already-in-library marking (DOI compared against your library) prevents
  duplicate imports; an "open access only" filter narrows results
- Citation traversal on every card: click the citation count for "cited by",
  or the References button, to drill into OpenAlex citation lists and import
  from there
- A "Full Text" button on each card fetches the article on demand —
  PMC open-access JATS XML first (DOI/PMID/PMCID resolution with positive and
  negative caching), open-access web page as fallback, rendered inline
- Abstract translation (Google free endpoint by default; switchable to AI /
  Bing / DeepL / custom engines)
- Copy the result list or export it as CSV

### 2. Journal Metrics Card (verify by name / ISSN)

The same offline badges are available as a column in your library's item
list (title, authors, … gets a "Journal Metrics" column showing IF, JCR/CAS
quartiles, XR quartile, top-journal star, and warning/predatory flags) — no API key, no
network.

Type a journal name or ISSN to get a full profile: JCR impact factor and
quartile, CASS major-category quartile, h-index / i10-index / 2-year citation
average / publication volume, subject scope, and founding information. A risk
section surfaces international warning list and predatory-list hits directly —
check a journal before submitting, and screen it before citing, all in one
place. A "discover by field" mode searches journals by research direction.

![Journal metrics card: predatory marker from a local Beall's list hit](docs/screenshots/journal-metrics-en.png)

Optional Chinese core-journal badges (PKU Core / CSCD / CSSCI / Tech Core)
light up when you set a free easyScholar API key.

The discover mode lists journals matching a research field as compact rows —
name, ISSN, JIF, works count, and inline JCR/CAS/XR quartile badges with
top-journal stars — sortable by relevance, JIF, works count, or h5-index;
clicking a row drills into that journal's full metrics card.

![Journal discover mode: field-keyword row list with quartile badges and sort chips](docs/screenshots/journal-discover-en.png)

### 3. Web Search

- 13 web search sources: DuckDuckGo, Bing(web), Wikipedia, Archive.org
  (no key needed), plus SearXNG, Tavily, Brave, Exa, Serper, SerpAPI, Google,
  Perplexity, and Bing API
- An "enable and test" management panel: runs one real search per source and
  classifies failures (key rejected = auth / network unreachable /
  error), with default-source settings and health-status caching
- Scheduled uniformly by `WebSearchProvider`; the academic review-scan channel
  reuses the same stack

### Network Region (global by design)

- **Settings → Network region** declares which part of the internet you are on
  (auto / global / mainland China). Declaring a region only retunes the
  defaults that are still factory-fresh (default web source, translation
  engine, Azure Translator region, CAS journal-ranking visibility) — anything
  you chose yourself is never overwritten, and the "Apply recommended
  defaults" button re-applies on demand.
- **China-only data follows the region, and stays yours to override**: the CAS
  journal partition (China's research-evaluation system, built in offline)
  shows by default; declaring mainland China keeps it, while declaring global
  hides it from journal metrics, literature badges and academic scoring
  (scoring falls back to pure JCR) and the item-tree metrics column. An
  independent auto/show/hide dropdown in the same group overrides that default
  — global users study Chinese journals too, so it is never hard-removed.
- **Region-locked endpoints are yours to point elsewhere**: easyScholar, the
  MinerU cloud API, the Adoptium JRE download and the Wikipedia host are only
  reachable from their own region (or language edition), so each has an override
  field (blank = built-in) for mirrors and self-hosted proxies.
- **Translation engines are selectable**, including a keyless Bing web engine
  (the only keyless engine reachable in mainland China), and the Azure
  Translator subscription region is finally editable in the pane.

### 4. Repository Search

- GitHub repository search (`api.github.com/search/repositories`, sorted by
  stars, optional `created:` year window); hits map into the unified article
  structure and flow into the academic pipeline
- Personal access token supported to raise rate limits

### 5. Domain Search (Patents · Datasets · Researchers · Grants)

Since 2.0.0 the search window carries seven tabs. Beyond the academic, local,
and journal lanes, four new domain tabs share one search bus
(`DomainSearchEngine`) — each domain registers its own sources, dedup key,
enricher, and Zotero itemType mapping, so hits import straight into the library
with the right entry type:

- **Patents** — EPO Open Patent Services, Google Patents, USPTO PatentsView,
  and WIPO PATENTSCOPE. Imports as Zotero `patent` items with patent number,
  inventors, assignees, IPC/CPC classes, legal status, and application date
  written to structured fields; an optional EPO consumer key/secret pair
  (settings) lifts the EPO quota
- **Datasets** — the tab opens with a discipline selector (General
  Repositories / ML·AI / Life Sciences / Chemistry / Geosciences / Social
  Sciences / Economics / Health / Registries / All), and each discipline
  renders the advanced query fields its sources actually support (year range,
  license, OA type, task tags, country); picking one narrows the fan-out to
  that discipline's sources only. 23 sources in all: Zenodo, Figshare, Harvard
  Dataverse, OSF, and Dryad (General); HuggingFace, Kaggle, UCI, and OpenML
  (ML/AI); GEO and GBIF (Life Sciences); PubChem (Chemistry); PANGAEA and NASA
  Open Data (Geosciences); ICPSR and UK Data Service (Social Sciences); World
  Bank Indicators, OECD, IMF, and Eurostat (Economics); WHO Global Health
  Observatory (Health); DataCite Search and re3data (Registries). Imports as
  `dataset` items with creators, license, publisher, and source-specific
  metrics in Extra; each card shows its source's signature fields —
  HuggingFace downloads/likes/task tags/license, GBIF's taxonomy path
  (kingdom › phylum › order › family › genus), GEO organism/sample
  count/platform, PubChem molecular formula and weight, Eurostat data source
  and last update — with large counts abbreviated (1.5M / 25.0k)
- **Researchers** — OpenAlex Authors, OpenAlex Institutions, ORCID, and
  Semantic Scholar Authors. Imports as `person` items with ORCID, h-index,
  i10-index, citation count, institutions, and research areas
- **Grants** — NSF Award Search, EU CORDIS, and NIH RePORTER. Imports as notes
  with grant ID, principal investigator, institution, agency, amount, period,
  and status

All four domains dedup by their own key (patent number / DOI / ORCID / grant
ID) with in-library idempotency checks, and the bus attributes failures
explicitly (`failedSources` + `failedReasons`) — failures never masquerade as
empty results.

### 6. Vector Search (in-library)

- In-library semantic search over two vectors lanes — title/abstract metadata
  and PDF full-text chunks (notes and PDF annotations included) — fused and
  ranked with RRF
- A full-text keyword channel (BM25 + FTS) degrades automatically when vectors
  are unavailable, and the degraded state is visible in the UI
- Find-similar and duplicate-scan anchor tools operate on the items selected in
  the main Zotero window
- Dual embedding backends: local ONNX by default
  (Xenova/multilingual-e5-small) or API mode (embedding
  models from your AI provider); the local model auto-downloads on first use
  (~120 MB, via huggingface.co — mainland-China deployments default to the
  hf-mirror.com mirror, overridable in settings); switching models auto-marks
  stale chunks with one-click rebuild
- Index building ships with progress notifications, aggregated skip reasons,
  cancellation, and a watchdog
- Optional local deep-parsing backend (opendataloader): the jar is not
  bundled — drop it into `core/pdf/lib/` under the plugin's install directory
  to enable (a portable JRE auto-installs when the jar is present but Java is
  missing); until then, extraction falls back to Zotero's built-in full-text
  layer or the MinerU remote API, so indexing always yields text

### Unified Search Page

One input box fans out to both lanes (in-library semantic + external academic),
deduplicates by DOI into a single list, and settles each engine's status bar
independently (ready / searching / degraded / error — failures never masquerade
as empty results), with a windowed result list plus journal search (JCR/CASS
metrics, warning lists, predatory lists, and a discover mode).

## Entry Points

- The magnifier toolbar button (hideable in settings), the Ctrl/Cmd+Shift+K
  shortcut, or Tools menu ▸ "Open Search Center" opens the search window
- Item context menu ▸ "Find Similar Items" (enabled when exactly one regular
  item is selected) jumps straight to find-similar

## License

AGPL-3.0
