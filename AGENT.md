写代码要简洁，干净，不要打补丁，可以破坏性重构
写代码不要写注释
列表取行走 @/lib/list-rows 的 pickRows，判空只用 rows.length；可选数组一律按 length 判，不要用真值判断
提示词正文在 prompts/*.md（编译期内嵌）；ARTEX_PROMPT_DIR 指向目录可运行时覆盖同名 .md
测试：scripts/test-with-db.sh（无库时用 docker-compose.test.yml 起 PG；有库时 SVC_TEST_PG_DSN 直接复用）

# 开发规范:
高内聚,低耦合,热插拔,跨平台
基于 Alkaid，以高内聚低耦合为核心编写完整开发规范。
分层边界严格隔离：主平台收拢全部红队业务；
第三方组件统一插件化接入，禁止跨层直连数据库。
代码遵循单一职责，全链路留审计日志，明确模块边界、编码、组件集成、单元测试四项硬性开发约束。
特别约束就是,所有环境尽量可直接交付到客户包括python环境和必要的库等(开发设计都需要围绕跨平台而设计)
从第一性原理来思考系统架构的设计围绕渗透测试红队角度来进行构建设计系统
产品思维:没有产品思维的缝合开源项目；就是慢性自杀、饮鸩止渴
产品感: 做系统一定要有产品感，站在客户的角度思考UI设计，以及功能哲学，以及UI美学需商业感（产品成熟度）
多租户考虑，需考虑后续引入多租户场景
前端：写前端后端时，先考虑目前已有的样式、机制，而非重新构建
开发规范:环境清理->每一阶段的开发测试任务完成后需清理测试文件
worker远程，需考虑worker在远程场景下，调度端由系统侧
一切修改操作前先git，一切优化需实际任务测试->调整->优化
改动连贯性，改动前需检查架构耦合性，改动后是否会触及相关引用模块以及涉及范围，必要时用户来进行选择决策
不能存在:同类型的，这种一个功能几种实现的问题，同时需要考虑架构耦合性，低耦合
以及一系列写代码时先思考如何真正构建生产级代码与功能(前后端->服务B端用户)
写功能时/改功能时 先去GitHub看看是否有基于该想法的底层实现组件，站在巨人肩膀上才能更好的实现，这些是当前项目同类产品:D:\PenTesting\Tools\SKILL\Other-项目
经常会有其他会话与你同时进行编写代码（其他并行的编码会话）
对于SAAS可交付产品，机制一定需要完善和成熟与干净，而不是各写一套
清理/解耦 前需做安全评估，以及引用检查，需确认无任何风险才继续
功能机制不得出现管理混乱，难以维护的问题
注释干净，注释需保持干净，不必引入外部其他开源项目的参考等描述
前后端开发设计时，需符合开发规范（传统软件开发设计规范）
代码范式: 模块化设计，解耦
代码中无需写注释，假设检测到注释立马删除注释，注释有时效性，会误导agent进行开发
代码越简洁越好
不要有不必要的回退代码

## SAAS级产品开发手册（必看）:
产品前端设计规范：

结合着当前系统来看:
这几篇是 SaaS 模块划分的“源头文献”，几乎所有后续文章都引用它们：

    Control plane vs. application plane — AWS SaaS Architecture Fundamentals：把 SaaS 拆成控制平面和应用平面的原始出处，明确控制平面不是多租户的、只存元数据这个关键边界
   https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/control-plane-vs.-application-plane.html?spm=5176.28103460.0.0.dfb12988pkRLsC
   https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/core-services.html?spm=5176.28103460.0.0.dfb12988pkRLsC
   https://learn.microsoft.com/zh-cn/azure/architecture/guide/multitenant/considerations/control-planes?spm=5176.28103460.0.0.dfb12988pkRLsC
   https://docs.aws.amazon.com/ko_kr/wellarchitected/latest/saas-lens/silo-pool-and-bridge-models.html?spm=5176.28103460.0.0.dfb12988pkRLsC
    Core services — AWS SaaS Architecture Fundamentals：把必备服务收敛成六项：Onboarding、Tenant、Identity、Billing、Metrics、Admin user management，是最接近“官方必备模块清单”的表述
    多租户控制平面的注意事项 — Azure Architecture Center：微软视角，把控制平面职责拆成资源管理、资源配置、租户配置、租户生命周期、遥测、消耗跟踪六块，还讲了“完全多租户”和“自动化单租户”两种模型下控制平面复杂度的差异
    Silo, Pool, and Bridge Models — AWS SaaS Lens：三种隔离模型的官方定义，注意它强调即使 Silo 模型也必须共享身份、入驻和运维体验，这是很多人误解的地方