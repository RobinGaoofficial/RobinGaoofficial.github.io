# Robin Blog 互动服务

博客通过 HTTPS 调用独立的 Node.js 24 服务。文章页加载评论和账号组件，首页及归档批量读取统计。管理入口为评论域名下的 /admin/，接口清单在 /openapi.json。

逐项配置请看 [Neon、SMTP、Cloudflare R2 与 Vercel 配置单](interaction-setup.md)。

## 隔离开发

在仓库根目录和 services/interactions 分别执行 pnpm install --frozen-lockfile。两处分别执行 npm test。服务目录另执行 pnpm build 和 node tests/browser.mjs chrome，可将浏览器参数换成 msedge、firefox 或 webkit。后两者需要安装对应 Playwright 浏览器。Docker 可用时执行 node tests/postgres.mjs，在一次性 PostgreSQL 17 容器验证并发和备份恢复。

自动化测试使用内存 PostgreSQL、测试邮箱收件箱和内存对象存储。浏览器用例通过本机回环地址访问两个端口，使用真实前端和 HTTP 接口。实际预览请使用独立 Neon 分支、私有测试桶、测试邮箱及同站 HTTPS 子域名。根据 .env.example 在运行环境中配置变量。用 pnpm migrate 初始化，再用 pnpm start 启动本地服务。迁移按版本和校验和执行，已应用的文件通过新增迁移修订。

## 发布顺序

1. 记录原 Pages 提交、Vercel 部署和项目配置。用 PostgreSQL 工具做受控备份，在独立数据库恢复验证，同时备份私有桶和加密配置。旧业务表保留。
2. 在 Vercel 预览项目设置根目录 services/interactions，Node 24，构建命令 pnpm build，静态目录 public。DATABASE_URL 使用 Neon 池化连接，迁移优先使用直连 MIGRATION_DATABASE_URL。使用 TLS。先在预览库执行迁移。
3. BLOG_ORIGIN 和 SERVICE_ORIGIN 填完整来源，省略末尾斜杠。AUTH_SECRET 使用长期保存的高熵随机值，至少 32 字节，用于验证码校验和双重验证密钥加密。CRON_SECRET 单独生成。OWNER_EMAIL 在开放注册前设定，初始化时临时设置 OWNER_BOOTSTRAP=true，由该邮箱完成验证码注册取得唯一博主角色，完成后关闭该开关并重新部署。在个人中心启用双重验证并保存恢复码。
4. 配置 SMTP 和私有 R2。验证注册、找回密码、回复提醒、头像、上传及清理。邮件先入库，提交后尝试投递，后续写请求和每日维护处理到期任务。低流量时可由受控调度器更频繁调用 GET /api/v1/maintenance，使用 CRON_SECRET 的 Bearer 认证。验证码有效期十分钟。
5. GitHub 与 QQ 分别使用自有应用，回调为 SERVICE_ORIGIN/api/v1/auth/oauth/github/callback 或 /qq/callback（同一路径前缀）。先在预览环境设置对应 VERIFIED 和后台开关，使用已验证邮箱账号绑定并实测登录、解绑及双重验证。通过后在生产开启。首次使用第三方登录需先绑定。
6. 验收通过后在正式库初始化 robin，使用生产变量部署服务并切换评论域名。核实 /api/v1/config、/admin/、静态模块跨域加载和邮件后发布 Pages。检查首页、归档、文章、分享、登录及管理操作。更换文章路径前，先在后台为原文章修改路径，系统保留旧别名。
7. 回退时恢复两个部署及各自的项目根目录和环境配置。保留 robin 与 R2 数据。需要恢复数据库时先在独立分支恢复和核对，再切换连接。生产切换、Neon 恢复和 Vercel 回退均需单独实测。

## 2026-12-04 本地验收记录

| 项目 | 结果 |
|---|---|
| 仓库 npm test | 52 项通过，包含新服务测试 |
| 服务 npm test、构建检查 | 单独运行 13 项通过，构建检查通过 |
| PostgreSQL 17 | 24 个并发调用验证阅读去重、点赞与取消、独立评论写入。pg_dump 后在新库 pg_restore，核对评论与统计通过 |
| Windows Chrome、Edge、Playwright Firefox、WebKit | 每个引擎分别测试 1440、390、820、1180 像素，共 16 组通过 |
| 浏览器覆盖 | 本地 HTTPS 注册、重新登录、头像裁剪、图片评论、预览、回复、大图、后台导航、审核、设置保存、导出，以及服务断线时正文与分享入口可见 |
| 服务覆盖 | 验证码、密码重置、双重验证和恢复码、注销、权限、通知已读、邮件重试、媒体清理、评论层级、路径别名和迁移重复运行 |

浏览器测试需要 OpenSSL 和对应浏览器。390 与 1180 使用深色偏好，820 与 1440 使用浅色偏好。窄屏及平板用模拟触摸，移动端软键盘、拍照、手势、横竖屏切换仍待 Android、iPhone、iPad 实机确认。macOS Safari 与 Chrome 也待实机确认。

邮件和对象存储在测试中使用隔离替身。后续需要验证真实 SMTP、R2、Neon、GitHub 与 QQ 应用、Vercel 路由和定时任务、正式站逐页访问与部署回退。邮件首轮投递在请求返回前执行，失败后通过持久队列重试。
