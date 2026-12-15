# Zen：WordPress 博客主题

以阅读为主的轻量主题，无需配套插件。支持浅色和深色外观、首页锦鲤背景，以及文章目录、代码高亮和图片灯箱。

![Zen 首页预览](theme/zen/screenshot.jpg)

## 安装与使用

**环境要求：WordPress 6.5+、PHP 8.0+。**

1. 下载 [最新 Release](https://github.com/yahuisme/wordpress-zen/releases/latest) 的 **`zen.zip`** 附件，不要下载 `Source code`。
2. 在后台「外观 → 主题 → 安装主题 → 上传主题」安装并启用。正文宽度、首页背景等选项在「Zen 主题设置」。
3. 如需归档、标签、友链或留言页，新建页面并选择对应模板：`Archives Template`、`Tags Template`、`Links Template` 或 `Notes Template`。友链在后台「链接」维护；留言页需开启评论。

文章正文图片在桌面端默认黑白，悬停时恢复原色。触屏和灯箱保留原色。可在「Zen 主题设置 → 文章详情 → 图片显示」关闭，或给单张图片的区块添加额外 CSS 类 `zen-color` 保留原色。

更新前备份。上传新的 `zen.zip` 并替换当前主题，同版本也可替换，不必重新导入内容。如未生效，清理页面、静态资源和 CDN 缓存。

## 许可与源码

主题采用 [GPL-3.0](LICENSE)。发布包附带仓耳今楷，字体许可独立，以包内说明为准。首页锦鲤使用 [ascii-pond](https://github.com/stqfdyr/ascii-pond/tree/b52e6e45a36247c1b6afa87859b1b87c6d596217)，许可见 [第三方资源说明](theme/zen/licenses/)。

原作者 [qwer-xyz](https://github.com/qwer-xyz)，维护者 [RyanZ](https://github.com/yahuisme)。

[主题源码](theme/zen/) · [更新记录](CHANGELOG.md) · [测试说明](tests/README.md)
