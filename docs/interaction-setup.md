# Robin Blog 部署配置单

按下面顺序操作。先准备测试环境，验收后再为正式环境重复配置。所有真实值直接填入 Vercel，对照仓库中的 [变量模板](../services/interactions/.env.example)。密码、数据库连接串、应用密钥及恢复码只保存在平台和自己的密码管理器中。

## 1. 准备独立环境

### 当前项目的预览方式

`robin-blog-comments` 与旧站共用项目设置。测试期间保留项目根目录 `services/waline`，仅在 Preview 的 `codex/robin-interactions` 分支配置测试变量。这个目录中的临时构建程序只接受该预览分支，会从 `services/interactions` 复制新服务。保持允许读取根目录外的源文件。不要在共享项目中覆盖构建命令，也不要将这个预览部署直接提升到正式环境。

- [测试评论区](https://comments-test.gaobinbin.dev/)和[后台](https://comments-test.gaobinbin.dev/admin/)可直接做同域测试。另需在测试博客验证跨域登录、图片和统计。保留预览访问保护。
- 存在 `MIGRATION_DATABASE_URL` 时，预览构建自动检查连接目标并执行迁移。核实迁移成功后，从该分支的 Preview 变量移除直连地址。确认博主可打开系统设置后，将同一分支的 `OWNER_BOOTSTRAP` 改为 `false`。重新部署该分支，再验证登录和后台权限。已生成的旧部署不会随变量更新。
- 正式切换前记录旧部署和项目设置，准备独立的 Production 变量与备份。在发布版本中移除临时适配目录，将项目根目录切换为 `services/interactions`，按第 5 节初始化正式库。协调根目录切换与发布提交，避免旧代码按新目录构建。检查正式评论域名、后台、邮件、上传及定时任务后再切换博客。保留旧数据库表。

### 独立项目的可选部署方式

建议先建独立 Vercel 测试项目，指向包含新代码的测试分支。该项目自己的 Production 环境用作测试，这样可以使用固定域名和每日调度。现有评论域名继续服务线上博客。下面的测试域名是示例，需要先在自己的 DNS 中完成绑定。

| 项目 | 测试 | 正式 |
|---|---|---|
| 博客来源 BLOG_ORIGIN | https://preview.gaobinbin.dev | https://blog.gaobinbin.dev |
| 服务来源 SERVICE_ORIGIN | https://comments-test.gaobinbin.dev | https://comments.gaobinbin.dev |
| Neon 分支 | robin-test | 原正式分支 |
| R2 私有桶 | robin-images-test | robin-images |
| 初始化邮箱 | 自己能收信的测试邮箱 | 博主邮箱 |

两个来源都只填协议和域名，末尾省略斜杠。博客与服务使用同一主域名下的 HTTPS 子域名，以便浏览器发送 SameSite=Lax Cookie。测试博客构建时用 Jekyll 覆盖配置，将 url 和 interactions.server_url 分别设为测试域名。仅测管理后台时，可先直接访问测试服务的 /admin/。跨域加载 JS 需要测试服务允许博客访客访问静态模块。

## 2. Neon PostgreSQL

1. 登录 [Neon 控制台](https://console.neon.tech/)，打开现有 PostgreSQL 项目。进入 Branches，创建 robin-test，优先选择仅复制结构。确认当前选择的是测试分支。
2. 点击 Connect，选择该分支、目标数据库和可建 Schema 的数据库角色。启用 Connection pooling，把完整连接串填入测试项目的 DATABASE_URL。保留 Neon 提供的 TLS 参数。
3. 关闭 Connection pooling，保持分支、数据库和角色一致。把直连串填入 MIGRATION_DATABASE_URL，供首次部署执行迁移。运行时与迁移使用不同角色时，需要另外授予运行角色 robin 下表和序列的读写权限。
4. 第 5 步部署完成后，在 Neon SQL Editor 选中同一分支和数据库，执行下方只读查询。应看到 010、020、030、040 四条记录。迁移脚本自动创建 robin，旧表保留。

```sql
SELECT version, applied_at FROM robin.schema_migrations ORDER BY version;
SELECT role, count(*) FROM robin.users GROUP BY role;
```

正式上线时从原正式分支重新获取两条连接串，执行同一套迁移。测试数据留在测试分支。[分支管理](https://neon.com/docs/manage/branches) · [连接设置](https://neon.com/docs/connect/connect-from-any-app)

## 3. SMTP 邮件

打开邮件服务商的 SMTP 设置，确认发件地址已验证，按服务商要求完成域名验证。若使用已有邮箱，先确认支持 SMTP 发送以及所需的专用授权方式。将下列值填入对应 Vercel 环境。

| 变量 | 填写内容 |
|---|---|
| SMTP_HOST | 服务商给出的 SMTP 主机名，省略协议和端口 |
| SMTP_PORT | 465 使用隐式 TLS，587 使用 STARTTLS，按服务商选择 |
| SMTP_USER | 服务商分配的 SMTP 用户名，可能是完整邮箱 |
| SMTP_PASSWORD | 服务商签发的 SMTP 专用密码或授权码 |
| SMTP_FROM | 已验证的发件地址，可以填 Robin Blog <已验证地址> |

注册验证码有效十分钟。部署后先给自己的测试邮箱发验证码，完成注册。再到后台的邮件设置发送测试邮件，检查消息管理中的投递状态、实际收件箱和垃圾邮件。测试找回密码、回复通知和关闭邮件偏好。服务先写入数据库队列，当前请求等待首次投递尝试，失败任务由后续写请求或每日维护重试。低流量时过期验证码需要重新申请。[SMTP 配置](https://nodemailer.com/smtp)

## 4. Cloudflare R2

1. 在 [Cloudflare 控制台](https://dash.cloudflare.com/) 进入 R2 Object Storage，创建测试桶，保留私有访问。图片由互动服务读取，无需公开桶或为浏览器添加桶 CORS。
2. 在 R2 的 API Tokens 管理页创建专用令牌，选 Object Read & Write，范围限制到测试桶。正式桶单独创建一组凭据。
3. 保存创建页给出的 S3 API 端点、Access Key ID 和 Secret Access Key。机密值可能仅展示一次。
4. 在 Vercel 填下表。部署后上传头像和评论图片，检查后台媒体预览、字节数和引用关系。清理一张未引用图片，等待每日维护后核对桶对象。

| 变量 | 填写内容 |
|---|---|
| R2_ENDPOINT | 复制桶对应的 S3 API 服务端点，仅保留协议和主机，去掉桶名和结尾斜杠 |
| R2_BUCKET | 当前桶的精确名称 |
| R2_ACCESS_KEY_ID | S3 Access Key ID |
| R2_SECRET_ACCESS_KEY | 配对的 S3 Secret Access Key |
| MEDIA_QUOTA_BYTES | 可选，默认 10000000000 字节，按自己希望的容量调低 |

容量上限按应用记录的图片字节统计。对象删除由维护任务执行。缺少任一 R2 连接变量时，前端隐藏上传入口。[创建桶](https://developers.cloudflare.com/r2/buckets/create-buckets/) · [R2 凭据](https://developers.cloudflare.com/r2/api/tokens/)

## 5. Vercel 项目与首次迁移

1. 在 [Vercel 控制台](https://vercel.com/dashboard) 导入包含新服务的 Git 分支。测试项目先选测试分支作为发布来源。Framework Preset 选 Other，Root Directory 填 services/interactions，Node.js 选 24.x，Install Command 用 pnpm install --frozen-lockfile，Output Directory 填 public。
2. 在 Settings → Environment Variables 选择当前部署对应的环境，录入前四步的变量和下表。敏感值使用平台的敏感变量选项。每个环境独立生成密钥。若使用同一项目的 Preview，按分支限制变量并核实调度可用性。
3. 首次初始化将 Build Command 临时设为 `pnpm build && pnpm migrate`。确认目标分支后部署。在构建日志确认 Robin schema migrations applied，再执行第 2 步查询。构建失败时只分享脱敏错误码。
4. 迁移成功后将 Build Command 恢复为 `pnpm build`，从运行环境移除临时直连变量，保留池化连接。后续有新迁移时重复此流程。环境变量变更后重新部署才会生效。

| 变量 | 填写内容 |
|---|---|
| OWNER_EMAIL | 自己可以接收验证码的博主邮箱，首次注册前填好 |
| OWNER_BOOTSTRAP | 首次创建博主临时填 true，完成后改回 false |
| AUTH_SECRET | 用密码管理器生成至少 64 位随机字母数字串，长期安全保存，重新部署沿用 |
| CRON_SECRET | 独立生成另一串 64 位随机字母数字，供 Vercel Cron 调用维护接口 |
| GITHUB_VERIFIED、QQ_VERIFIED | 先都填 false |
| GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET、QQ_CLIENT_ID、QQ_CLIENT_SECRET | 暂时留空，后续按自有应用分别配置 |

AUTH_SECRET 用于双重验证密钥加密。恢复数据库时需同时恢复对应密钥。Vercel 每日 UTC 03:15 调度维护接口，北京时间约 11:15，以平台实际触发时间为准。在 Cron Jobs 页面查看执行结果。[环境变量](https://vercel.com/docs/environment-variables) · [调度管理](https://vercel.com/docs/cron-jobs/manage-cron-jobs)

## 6. 博主初始化与验收

1. 打开服务域名下 /api/v1/config，检查 blog、media、github、qq。再打开 /admin/，用 OWNER_EMAIL 注册并输入收到的验证码。只有预设邮箱且初始化开关开启时才建立博主。
2. 确认后台能看到概览和系统设置。立刻将 OWNER_BOOTSTRAP 改为 false，重新部署，再登录验证。进入个人中心的安全页开启双重验证，离线保存恢复码。
3. 用另一个测试邮箱验证普通用户注册、密码重置、图片上传、回复、点赞、消息和设备退出。用博主账号验证审核、封禁、文章开关和导出。电脑及手机分别检查。测试中产生的数据保留在测试环境。
4. 将来如需 GitHub 或 QQ，分别登记服务域名下的 /api/v1/auth/oauth/github/callback 和 /api/v1/auth/oauth/qq/callback。先在隔离测试环境配置应用、打开对应验证标记及后台登录开关，验证绑定、登录、解绑和双重验证。正式环境只启用已实测的方式。
5. 上线前记录旧 Pages 提交和 Vercel 部署，备份数据库与私有图片并演练恢复。先验证新服务，再切换评论域名和 Pages。逐页检查首页、归档、文章、分享及管理入口。回退时恢复旧部署、项目目录和原环境配置，保留全部数据库表。

每步完成后只需反馈步骤编号、成功与否和脱敏错误信息。可以只反馈“已创建测试分支，两条连接串已填好”。
