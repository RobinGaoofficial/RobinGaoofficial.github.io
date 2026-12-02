# 网站风格

首页和文章默认使用科技模板。读者可以在导航菜单中选择科技、人文或留白，选择「默认（科技）」可清除已保存的风格偏好。明暗配色由太阳／月亮按钮单独控制。

## 维护与回滚

- 人文首页扉页在 `_includes/editorial-cover.html`，首页样式在 `assets/css/humanities-home.css`。卷首使用当前页第一篇，搜索时复用现有列表。文章标题模板在 `_includes/article-title.html`，文章和文集目录排版在 `assets/css/editorial-reading.css`。每页共用一份正文和互动控件。
- 修改脚本后运行 `npm test`。分别检查桌面和手机的风格、明暗、直达和站内浏览。
- 此次改版前的本地备份分支为 `codex/backup-before-editorial-baf8623`。可通过 `git diff` 对照，线上回滚可在干净工作区 revert 此次发布提交，再运行测试与发布。
