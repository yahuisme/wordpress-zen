# Zen：WordPress 博客主题

以阅读为主的轻量主题，无需配套插件。支持浅色和深色外观、首页锦鲤背景，以及文章目录、代码高亮和图片灯箱。

![Zen 首页预览](theme/zen/screenshot.jpg)

## 安装与使用

需要 WordPress 6.5+、PHP 8.0+。

1. 从 [最新 Release](https://github.com/yahuisme/wordpress-zen/releases/latest) 下载 `zen.zip`，不要安装 GitHub 自动生成的 `Source code` 源码包。
2. 在「外观 → 主题 → 安装主题 → 上传主题」上传 `zen.zip`，安装并启用。
3. 在「Zen 主题设置」调整正文宽度和首页背景，打开首页与一篇文章检查效果。

### 页面模板

按需新建页面，在编辑器中选择对应模板并发布。

| 页面 | 模板 | 说明 |
| --- | --- | --- |
| 归档 | `Archives Template` | 展示文章归档 |
| 标签 | `Tags Template` | 展示文章标签 |
| 友链 | `Links Template` | 在后台「链接」维护友链 |
| 留言 | `Notes Template` | 需为该页面开启评论 |

### 正文图片

桌面端默认显示黑白图片，悬停时恢复原色。触屏和灯箱始终保留原色。

- **所有图片**：在「Zen 主题设置 → 文章详情 → 图片显示」关闭黑白效果。
- **单张图片**：给图片区块添加额外 CSS 类 `zen-color`。

## 更新

先备份站点，再上传新的 `zen.zip` 并替换当前主题。同版本也可替换，无需重新导入内容。若页面仍显示旧样式，请清理页面、静态资源和 CDN 缓存。

## 许可与源码

主题采用 [GPL-3.0](LICENSE)。发布包附带仓耳今楷，字体许可独立，以包内说明为准。首页锦鲤使用 [ascii-pond](https://github.com/stqfdyr/ascii-pond/tree/b52e6e45a36247c1b6afa87859b1b87c6d596217)，许可见 [第三方资源说明](theme/zen/licenses/)。

原作者 [qwer-xyz](https://github.com/qwer-xyz)，维护者 [RyanZ](https://github.com/yahuisme)。

[主题源码](theme/zen/) · [更新记录](CHANGELOG.md) · [测试说明](tests/README.md)