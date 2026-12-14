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

[English](README.md) | **中文**

[![Release](https://img.shields.io/github/v/release/Liozhang/z-search?color=blue&logo=github)](https://github.com/Liozhang/z-search/releases)
[![CI](https://github.com/Liozhang/z-search/actions/workflows/ci.yml/badge.svg)](https://github.com/Liozhang/z-search/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/Liozhang/z-search/total?color=orange)](https://github.com/Liozhang/z-search/releases)
[![Zotero 10](https://img.shields.io/badge/Zotero-10-CC6633.svg)](https://www.zotero.org/)

**学术搜索 · 网络搜索 · 仓库搜索 · 向量搜索 · 专利 · 数据集 · 研究者 · 基金项目 — 一站式 Zotero 搜索插件。**

z-search 是一个独立的 Zotero 插件，把图书馆内外的全部检索能力收进一个窗口：
外部学术数据库检索并一键导入文献库、网页搜索源管理、GitHub 仓库搜索、
基于本地/云端嵌入模型的库内向量与全文检索，以及专利、数据集、研究者、
基金项目四个专属域标签页——合计再覆盖 34 个开放数据源。结果卡直接内置期刊质量信息——
引用数、影响因子、JCR/中科院/新锐分区、顶刊、国际预警、掠夺性期刊标记，
全部来自随包分发的离线数据库，检索时零额外网络开销。

## 安装

1. 从 [Releases](https://github.com/Liozhang/z-search/releases) 下载最新
   `z-search.xpi`；
2. Zotero ▸ 工具 ▸ 插件 ▸ 右上角齿轮 ▸ Install Plugin From File，选择
   下载的 xpi；
3. 工具栏出现放大镜按钮即安装成功。已装用户经 update.json 自动升级。

## 检索结果卡

每条结果直接标注引用数、影响因子（黄徽章）、JCR 分区、中科院大类分区与
顶刊标记，命中国际预警名单或 Beall's 掠夺性期刊名单时以警示徽章标出；
检索词高亮、全文按需拉取、单条/批量导入都在同一张卡上完成。

![学术检索结果卡：引用数、影响因子、JCR/中科院分区、OA 标记](docs/screenshots/search-results-zh.png)

## 功能

### 1. 学术检索（多源并联 + 期刊质量徽章）

- 并联检索 14 个学术源：OpenAlex、Semantic Scholar、Crossref、OpenAIRE、
  arXiv、bioRxiv、medRxiv、DOAJ、Zenodo、HAL、CORE、Europe PMC、PubMed、
  GitHub（除 OpenAIRE/medRxiv/DOAJ/Zenodo/HAL/GitHub 免 key 外，其余
  每源独立 API key 可选配置）
- 渐进式检索：逐源并行发起，先到先上屏，慢源不拖累快源；状态条实时
  显示「X/N 源」进度，部分源失败显式提示，不谎报空结果
- 结果合并去重（DOI 归一化），支持按年份区间、作者、期刊、排序、上限
  等维度筛选
- 期刊质量徽章（离线内置库，随包分发、零网络开销）：
  - 引用数（各源口径不一，合并时取较大值）
  - 影响因子（黄徽章强调）与 JCR 分区——JCR 2024 与 JCR 2025
  - 中科院大类分区、学科类别与顶刊标记——中科院分区表 2025（官方终版）
  - 新锐大类分区与 Under Review 标记——新锐期刊分区表 2026（官方分区表
    停更后的接续体系，与中科院分区并存分列）
  - 国际预警名单、Beall's 掠夺性期刊名单（后者仅精确刊名命中才标记，
    徽章附名单截止时间，避免误伤）
- 单条导入 / 批量导入到 Zotero 文献库（无 DOI 条目走标题→DOI 回退解析），
  导入落到当前选中的分类（无则 My Library 根）；开放获取 PDF 自动挂附件
  （设置可关）
- 「已在库」标记（DOI 与本地文库比对）防重复导入；「只看开放获取」筛选项
- 每张卡的引文钻取：点引用数看施引文献、点「参考文献」进 OpenAlex 引文
  列表，可直接导入
- 结果卡「全文」按钮：按需拉取单篇全文——PMC 开放获取 JATS XML 优先
  （DOI/PMID/PMCID 解析 + 正负缓存），开放获取网页兜底，内联展示
- 摘要翻译（默认 Google 免费端点，可切 AI / Bing / DeepL / 自定义引擎）
- 结果列表复制 / CSV 导出

### 2. 期刊指标卡（按刊名 / ISSN 查证）

同一套离线徽章也可以出现在你文库的条目列表里（条目树新增「期刊指标」
列：IF、JCR/中科院/新锐分区、顶刊星标、预警/掠夺性标记）——免 key、零网络。

输入刊名或 ISSN 即查单刊画像：JCR 影响因子与分区、中科院大类分区、
h 指数 / i10 指数 / 2 年篇均被引 / 发文量、收稿领域与创刊信息；
风险标记区直接给出国际预警与掠夺性名单命中——投稿前查刊、引用前排雷
都在同一处完成。另有「按领域发现」模式按研究方向检索期刊。

![期刊指标卡：本地命中 Beall's 名单的掠夺性标记](docs/screenshots/journal-metrics-zh.png)

可选的中文核心期刊徽章（北大核心 / CSCD / CSSCI / 科技核心）在填入免费的
easyScholar API key 后点亮。

「按领域发现」模式以紧凑行列表呈现命中的期刊——刊名、ISSN、影响因子、
发文量与内联的 JCR/中科院/新锐分区徽章、顶刊星标——可按相关度、JIF、发文量、
h5 指数排序；点击任意行即钻取到该刊的完整指标卡。

![期刊发现模式：按领域关键字的行式列表，带分区徽章与排序 chips](docs/screenshots/journal-discover-zh.png)

### 3. 网络搜索

- 13 个网页搜索源：DuckDuckGo、Bing(web)、Wikipedia、Archive.org（免 key），
  SearXNG、Tavily、Brave、Exa、Serper、SerpAPI、Google、Perplexity、Bing API
- 「启用并测试」管理面：单源真实搜索一次，失败分类（key 被拒 auth /
  网络不可达 unreachable / error），默认源设置，健康状态缓存
- 由 `WebSearchProvider` 统一调度，学术检索的综述扫描（review search）
  复用同栈

### 网络区域（按全球用户设计）

- **设置 → 网络区域**声明你身处哪片互联网（自动 / 国际 / 中国大陆）。声明
  区域只改**仍是出厂默认**的四项（默认网页搜索源、翻译引擎、Azure
  Translator 订阅区、中科院分区显隐）——你自己选过的设置永不被推翻，随时
  可用「套用推荐默认值」按钮重套。
- **中国区数据随区域显隐，且永远可覆盖**：中科院分区（中国科研评价体系，
  离线内置）默认展示；声明「中国大陆」保持展示，声明「国际」则从期刊画像、
  文献徽章、学术评分（退化为纯 JCR 口径）与主窗条目树徽章列中整体退场。
  同组内独立的自动/显示/隐藏下拉可覆盖默认——全球用户同样可能在研究中国
  期刊，绝不硬性剥夺。
- **区域限定端点可自指**：easyScholar、MinerU 云、Adoptium JRE 下载、
  维基百科域名都只在各自所属区域（或语言分站）运营，每一项都有覆盖字段
  （留空 = 内置值），可填镜像或自建代理。
- **翻译引擎可自选**，含免 key 的「Bing 网页版」（中国大陆唯一可达的免 key
  引擎）；Azure Translator 订阅区也终于在设置面板里可改。

### 4. 仓库搜索

- GitHub 仓库检索（`api.github.com/search/repositories`，按 star 排序，
  可选 `created:` 年份窗），命中映射为统一文章结构进入学术检索流
- 支持个人 access token 提升速率限额

### 5. 域搜索（专利 · 数据集 · 研究者 · 基金项目）

2.0.0 起，搜索窗共七个标签页。学术、本地、期刊三路之外，新增四个域标签页
共用同一条检索总线（`DomainSearchEngine`）——每个域各自注册源、去重键、
富集钩子与 Zotero itemType 映射，命中结果按正确的条目类型直接导入文献库：

- **专利**——EPO 开放专利服务、Google Patents、USPTO PatentsView、
  WIPO PATENTSCOPE。导入为 Zotero `patent` 条目，专利号、发明人、受让人、
  IPC/CPC 分类、法律状态、申请日写入结构化字段；EPO consumer key/secret
  为可选配置（设置项），用于提升 EPO 配额
- **数据集**——标签页打开先选学科（通用仓储 / 机器学习 / 生命科学 / 化学 /
  地球科学 / 社会科学 / 经济学 / 公共卫生 / 注册目录 / 全部），每个学科
  只渲染其各源真正支持的高级查询字段（年份区间、许可、开放获取类型、
  任务标签、国家），选定学科后只在该学科的源中扇出检索。合计 23 个源：
  通用仓储含 Zenodo、Figshare、Harvard Dataverse、OSF、Dryad；机器学习含
  HuggingFace、Kaggle、UCI、OpenML；生命科学含 GEO、GBIF；化学含
  PubChem；地球科学含 PANGAEA、NASA Open Data；社会科学含 ICPSR、
  UK Data Service；经济学含世界银行指标、OECD、IMF、Eurostat；公共卫生含
  WHO 全球卫生观察站；注册目录含 DataCite Search、re3data。导入为
  `dataset` 条目，创建者、许可、出版方与各源特有指标写入 Extra；结果卡
  按源展示特色字段——HuggingFace 下载量/点赞/任务标签/许可、GBIF 分类阶元
  路径（界 › 门 › 纲 › 目 › 科 › 属）、GEO 物种/样本数/平台、PubChem 分子式
  与分子量、Eurostat 数据来源与更新日期——大数字缩写显示（1.5M / 25.0k）
- **研究者**——OpenAlex Authors、OpenAlex Institutions、ORCID、
  Semantic Scholar Authors。导入为 `person` 条目，含 ORCID、h 指数、
  i10 指数、引用数、所属机构与研究领域
- **基金项目**——NSF Award Search、EU CORDIS、NIH RePORTER。导入为笔记，
  含项目编号、主持人、机构、资助机构、金额、执行期与状态

四个域各自按专属键去重（专利号 / DOI / ORCID / 项目编号），入库前做幂等
预检；总线对失败源显式归因（`failedSources` + `failedReasons`），失败绝不
谎报为空结果。

### 6. 向量搜索（库内检索）

- 库内语义检索：标题/摘要元数据向量 + PDF 全文分块向量两路（笔记与
  PDF 注释一并索引），RRF 融合排序
- 全文关键词通道（BM25 + FTS）在向量不可用时自动降级，降级态在 UI 显式可见
- 找相似（find similar）、查重（duplicate scan）锚点工具，作用于 Zotero 主窗
  选中条目
- 嵌入后端双模：本地 ONNX（默认，Xenova/multilingual-e5-small）或 API 模式
  （接入 AI provider 的 embedding 模型）；本地模型首次使用自动下载（约
  120 MB，走 huggingface.co——声明中国大陆区域时默认走 hf-mirror.com 镜像，
  设置里可覆盖）；模型切换自动标记 stale 分块并可一键重建
- 索引构建带进度通知、跳过原因聚合、取消与看门狗
- 可选本地深度解析后端（opendataloader）：jar 不随包分发，手动放入插件
  安装目录 `core/pdf/lib/` 即启用（jar 在场而机器缺 Java 时自动下载便携
  JRE，免管理员权限）；未配置 jar 时自动回落 Zotero 内建文本抽取或已配置
  的 MinerU 远程 API，全文索引总能产出文本

### 统一搜索页

一个输入框并联两路（库内语义 + 外部学术），DOI 去重后单一列表，
逐路引擎状态条（就绪/检索中/降级/出错各自结算，失败不谎报空结果），
窗口化结果列表 + 期刊搜索（JCR/CASS 指标、预警名单、掠夺性期刊名单、
发现模式）。

## 入口

- 工具栏放大镜按钮（设置可隐藏）、Ctrl/Cmd+Shift+K 快捷键，或工具菜单 ▸
  「打开搜索中心」打开搜索窗
- 条目右键菜单 ▸ 「查找相似文献」（选中恰好一个普通条目时可用）直达找相似

## 许可

AGPL-3.0
