写代码要简洁，干净，不要打补丁，可以破坏性重构
写代码不要写注释
列表取行走 @/lib/list-rows 的 pickRows，判空只用 rows.length；可选数组一律按 length 判，不要用真值判断
提示词正文在 prompts/*.md（编译期内嵌）；ARTEX_PROMPT_DIR 指向目录可运行时覆盖同名 .md
测试：scripts/test-with-db.sh（无库时用 docker-compose.test.yml 起 PG；有库时 SVC_TEST_PG_DSN 直接复用）
