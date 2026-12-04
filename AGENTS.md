# AGENTS instructions

## Repository Layout

- `theme/zen/` is the installable WordPress theme.
- `tests/` contains development and acceptance tests and never enters the theme ZIP.
- Project metadata and release workflow remain at the repository root.

本文件为在 Zen 仓库中工作的代码代理提供约束。这个仓库是 WordPress 主题，不是独立应用，也不是插件。所有改动都应服务于主题的核心目标：安静、克制、以阅读为中心的个人博客和技术文章 UI。

## Naming

- 主题显示名使用 `Zen`；目录、Text Domain 和 ZIP 文件名保持 `zen`、`zen` 和 `zen.zip`。
- PHP 函数使用 `zen_` 前缀。
- CSS 自定义组件类使用 `zen-` 前缀。
- WordPress 模板文件名保持 WordPress 约定，例如 `single.php`、`archive.php`、`page-archives.php`。
- 页面模板名称保持稳定，例如 `Archives Template`、`Links Template`，因为用户可能已经在后台选择了这些模板。
- 文案默认使用简洁中文。代码 token、路径、命令、类名和函数名保持原样。

## Environment Setup

- 本主题运行在 WordPress 中。不要为主题引入独立服务端框架。
- 无生产构建依赖。`theme/zen/assets/css/style.css` 为可读兼容基础，`reading.css` 共享前台/编辑器正文排版，`layout.css` 管理前台布局，`admin.css` 管理设置页。
- 如果需要本地预览，优先使用已有 WordPress 开发环境，而不是另起一个非 WordPress 应用。

## Commands

检查 PHP 语法，如果本机有 PHP：

```bash
php -l path/to/file.php
```

## Repository Structure

- `theme/zen/functions.php`：主题入口，只负责加载 `theme/zen/inc/` 模块。
- `theme/zen/inc/setup.php`：主题能力、菜单、链接管理器、资源提示和全局过滤器。
- `theme/zen/inc/enqueue.php`：前端 CSS、JavaScript、字体、图标和代码高亮资源。
- `theme/zen/inc/template-tags.php`：模板复用函数，例如分类、日期、分页、搜索高亮和归档缓存。
- `theme/zen/inc/schema.php`：文章页 JSON-LD 结构化数据。
- `theme/zen/inc/comments.php`：评论列表自定义渲染。
- `theme/zen/header.php`：全局头部、导航、主题初始化、SEO 描述和搜索弹窗。
- `theme/zen/footer.php`：页脚、图片灯箱和返回顶部按钮。
- `theme/zen/index.php`、`archive.php`、`search.php`、`single.php`、`page.php`、`404.php`：WordPress 模板。
- `theme/zen/page-archives.php`：文章归档页面模板。
- `theme/zen/page-links.php`：友情链接页面模板，读取 WordPress 链接管理器数据。
- `theme/zen/template-parts/content-excerpt.php`：文章列表摘要组件。
- `theme/zen/js/main.js`：前端交互。
- `theme/zen/assets/css/style.css`：格式化的兼容基础；新设计修改优先维护 `reading.css`、`layout.css`、`admin.css`。
- `theme/zen/assets/js/`：第三方浏览器资源，不要随意重写压缩库。

## Architecture Boundaries

这个仓库必须保持主题边界：

1. WordPress 负责内容、路由、后台和数据模型。
2. PHP 模板负责输出 WordPress 页面结构。
3. `theme/zen/inc/` 中的辅助函数负责复用逻辑，不承担大型业务模块。
4. `theme/zen/js/main.js` 负责轻量前端交互，不承担应用状态管理框架职责。
5. 样式维护在可读原生 CSS 中；不新增未经编译的 Tailwind 工具类，不让生产依赖构建工具。
6. 不添加自定义数据库表。
7. 不把 SEO 插件、统计插件、表单系统、会员系统等插件职责塞进主题。
8. 不能让生产运行依赖构建工具。

如果需求明显属于插件能力，说明边界并给出插件化建议，不要直接内嵌到主题。

## UI Design Standards

UI 是本主题最重要的维护面。所有视觉改动必须符合以下方向：

- 内容优先，阅读优先。
- 优先打磨字体、行高、间距、对比度、留白和滚动体验。
- 正文阅读宽度独立于 `max-w-zen` 全站版面宽度，前台与编辑器共享排版。
- 避免营销落地页式布局、夸张 hero、大面积装饰、过度卡片化和视觉噪音。
- 不使用单一色相堆叠出的廉价主题感。
- 不滥用渐变、发光、装饰圆点、背景图案或复杂阴影。
- 卡片和浮层要克制，不能出现卡片套卡片。
- 图标按钮应优先使用已有 Phosphor Icons，并提供可访问名称。
- 页面元信息、导航、标签和操作按钮必须低调，不能抢正文注意力。
- 动效要短、轻、稳定，不制造布局跳动。
- 所有文本都必须在移动端和桌面端完整可读，不得重叠、裁切或溢出。

文章详情页的 UI 重点是沉浸阅读。文章列表页的 UI 重点是快速扫描。搜索、评论、归档和友链页面应保持安静、清晰、实用。

## Responsive Layout

所有 UI 改动至少考虑移动端和桌面端：

- 顶部导航和工具按钮在窄屏下不能挤压站点标题。
- 文章列表在手机上必须保持可扫描。
- 正文行长不能过宽。
- 大屏目录保留侧栏，小屏由文章开篇和页头入口打开抽屉，禁止目录入口悬浮遮挡正文。
- 搜索弹窗、评论表单、友链卡片、归档列表、媒体块不能造成横向滚动。
- 固定定位控件不能遮挡正文、评论输入框或系统手势区域。
- 按钮、工具栏、媒体容器和重复列表项应有稳定尺寸，避免 hover/focus 改变布局。

## Accessibility Model

可访问性是 UI 质量的一部分：

- 保留语义化结构、landmark、跳转链接和屏幕阅读器文本。
- 弹窗类 UI，包括搜索、图片灯箱、目录抽屉，必须支持 Escape 关闭、焦点进入、焦点返回。
- 交互控件必须可键盘操作。
- `aria-expanded`、`aria-controls`、`aria-modal`、`aria-current` 等状态要与实际 UI 同步。
- 不删除可见 focus 样式。
- 浅色和深色模式都要保持足够对比度。
- 只用图标表达操作时，必须提供 `aria-label`、`title` 或 `.screen-reader-text`。

## Dark Mode

深色模式由 `<html>` 上的 `dark` class 和 `zen-theme-mode` localStorage key 控制。

- 修改颜色时优先复用 `theme/zen/assets/css/style.css` 中已有的 `--zen-*` 变量。
- 避免只在浅色或深色模式可读的硬编码颜色。
- 保持 `theme/zen/header.php` 中的首屏主题初始化脚本和 `theme/zen/js/main.js` 中的切换逻辑一致。
- 修改任何背景、边框、文本、阴影后，都要检查 light、dark、auto 三种模式。

## JavaScript Standards

`theme/zen/js/main.js` 当前负责：

- 主题模式切换。
- Highlight.js 初始化。
- 图片灯箱。
- 文章目录生成和滚动高亮。
- 阅读进度和返回顶部。
- 自定义音频播放器。
- 搜索弹窗和快捷键。

编辑 JavaScript 时：

- 优先使用原生浏览器 API。
- 页面应在 JavaScript 失败时仍能呈现基本内容。
- DOM 查询后先判空，再绑定事件。
- 滚动监听使用 passive listener；滚动 UI 更新优先放进 `requestAnimationFrame`。
- 维护所有交互控件的 ARIA 状态。
- 不引入前端框架。
- 不把一次性页面逻辑扩展成复杂状态系统。

## PHP and WordPress Standards

- 所有输出按上下文使用 `esc_html()`、`esc_attr()`、`esc_url()` 或 `wp_kses()`。
- 不直接输出不可信 HTML，除非有明确 allowlist。
- URL、资源、菜单、评论、查询和模板加载使用 WordPress API。
- 自定义查询后调用 `wp_reset_postdata()`。
- 避免直接 SQL。
- 辅助函数放在 `theme/zen/inc/template-tags.php` 或更合适的 `theme/zen/inc/` 文件中。
- 模板保持可读；重复或难读的渲染逻辑抽成 `zen_` helper。
- 不破坏 WordPress 模板层级和用户后台设置。

## CSS and Tailwind Standards

- `theme/zen/style.css` 保留兼容主题元数据，`theme/zen/assets/css/style.css` 保留兼容工具类，新的 `.zen-*` 组件维护在可读设计层，不用 PHP 内联 CSS 累积静态规则。
- PHP 内联 CSS 仅承载保存的字体/宽度变量及相应目录断点。
- 局部布局可以用 Tailwind class，但不要让模板堆满难以维护的长 class 串。
- 优先复用现有 `--zen-*` 变量、`.zen-*` 组件和 Tailwind typography/forms 配置。
- 新样式应同时考虑正文、评论、搜索、目录、友链、归档、媒体块和代码块的整体一致性。

## Content Templates

文章列表：

- 标题是主要阅读入口；标准列表展示摘要，紧凑列表省略摘要，避免重复阅读入口。
- 首页最新文章卡片在日期后显示该文章的主分类链接，可独立点击和聚焦；普通首页、分类和标签列表不重复显示分类。手机和桌面仅在锦鲤动画运行时让卡片底色微透，文字与链接保持不透明。
- 搜索结果标题高亮必须保持安全转义。
- 不把列表改成厚重卡片流，除非这是明确的整体视觉重设计。

文章详情：

- 保留由 `h2`、`h3` 生成目录的行为。
- 保留标签区域和评论区域。
- 保持代码块、图片、文件、嵌入和音频的阅读体验。

自定义页面：

- `theme/zen/page-archives.php` 保持缓存友好。
- `theme/zen/page-links.php` 使用 WordPress bookmarks/link manager 数据。
- 不随意更改模板文件名或 Template Name。

## SEO and Metadata

主题只提供基础 SEO，不承担完整 SEO 插件职责。

必须保留：

- `title-tag` 支持。
- 搜索结果页 `noindex, follow`。
- meta description 生成。
- 文章页 JSON-LD。
- RSS feed 链接。

不要默认加入统计、追踪脚本或侵入性 metadata。

## Assets and Dependencies

当前依赖应保持克制：

- 可读兼容 CSS 与原生设计样式，不添加运行时构建依赖。
- Phosphor Icons（本地打包，无 CDN）。
- Highlight.js（本地打包）。

新增依赖前，先确认是否可以用 WordPress API、浏览器 API 或现有 Tailwind/CSS 完成。新增依赖必须带来明确的 UI 或维护收益。

## Testing and Verification

UI 改动至少检查：

- 首页文章列表。
- 单篇文章，包括标题、目录、代码块、图片、标签和评论。
- 搜索弹窗。
- 手机与桌面页脚导航。
- 文章归档模板。
- 友情链接模板。
- 404 页面。
- light、dark、auto 三种主题模式。
- 手机宽度和桌面宽度。

PHP 改动至少检查相关模板是否能正常渲染，并用 `php -l` 检查语法。CSS 或 Tailwind class 改动必须确认所用类存在于实际加载的样式文件（本仓库无构建流程）。

## Release Packaging

GitHub Actions（`.github/workflows/release.yml`）仅通过 `workflow_dispatch` 手动触发：

1. 从 `theme/zen/style.css` 读取版本号；
2. 用 `git archive` 从 `theme/zen/` 子目录打包并校验源码 ZIP，再由 `scripts/package-release.py` 合并固定来源、经 SHA-256 核验的授权仓耳字体，生成完整 `zen.zip`（顶层 `zen/` 目录）；
3. 上传 ZIP 与手填的简短中文发布说明，供单独授权后手动发布。

工作流不创建提交、tag 或 Release；推送不会触发打包或发布。

最低环境要求为 WordPress 6.5、PHP 8.0；`theme/zen/style.css`、仓库根 `README.md` 与发布包校验保持一致，不添加未经实测的 `Tested up to` 声明。安装与使用说明只维护在根 README，不放入主题 ZIP。

正式发布前检查对应 tag，已有版本不重复创建。发布包仅包含工作流白名单中的主题运行文件；测试、`.github/` 和 `AGENTS.md` 不会进入 ZIP。JavaScript 回归测试使用仓库外共享 `jsdom`，命令见 `tests/README.md`；仓库不维护 npm 清单或锁文件，主题运行时无需任何构建步骤。

## Pull Request Expectations

UI 相关 PR 应说明：

- 视觉上改了什么。
- 检查了哪些页面、状态和屏幕宽度。
- 是否影响 light/dark/auto。

PHP 相关 PR 应说明：

- 改了哪些模板、hook 或 helper。
- 是否有缓存影响。
- 是否有 WordPress 兼容性假设。

保持 PR 聚焦。不要把大范围视觉重设计和无关 PHP 行为改动混在一起。
