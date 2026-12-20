---
id: 2026-12-20-change-rattle-antt-官方技能内置方案-a只做知识层不装编译器
date: 2026-12-20
kind: change
area: skills
title: Rattle / AnTT 官方技能内置（方案 A：只做知识层，不装编译器）
tags: [rattle, skills, anthropic]
commits: []
files: [electron/builtin-skills/37-skill-rattle.ts, electron/builtin-skills/38-skill-antt.ts, electron/builtin-skills.ts, electron/builtin-skills/00-skill-zh-notes.ts, src/features/app-view/constants/01-notices-labels.tsx, THIRD_PARTY_NOTICES.md, tests/rattle-skill.test.mjs]
importance: normal
---

# Rattle / AnTT 官方技能内置（方案 A：只做知识层，不装编译器）

Rattle / AnTT 以内置技能接入（方案 A：知识层，不装编译器）

- 背景：用户看 Rattle（anthropics/rattle，Anthropic 开源验证型系统编程语言，Apache-2.0，12-17 研究预览）以为 3D 建模。核实：Rattle 是语言；3D 项目是其生态的 Bob（Linux-only）；用户选方案 A：内置官方 Agent 技能，不装编译器/工具链。
- 落地：electron/builtin-skills/37-skill-rattle.ts（RATTLE_SKILL，45KB：本应用使用边界 + 官方 skills/rattle/SKILL.md 正文 + references/errors.md、large.md、lemmas.md）+ 38-skill-antt.ts（ANTT_SKILL，16KB：边界 + 官方 skills/antt/SKILL.md）。正文与参考逐字保留，文件头「使用边界（本应用）」说明本应用不随包编译器、本机不能编译运行、非 3D 软件、可用 antt 技能。description 52 / 47 字（≤60）。
- 登记：builtin-skills.ts entries（["rattle", RATTLE_SKILL]、["antt", ANTT_SKILL]）；00-skill-zh-notes.ts 两份中文导读；src/features/app-view/constants/01-notices-labels.tsx 的 BUILTIN_DISTRIBUTED_SKILLS 加 rattle/antt；THIRD_PARTY_NOTICES.md 记录来源 / Apache-2.0 / 各文件 sha256 与日期。
- 判据：tests/rattle-skill.test.mjs 3/3（注册四处 + 边界与描述≤60 + 落盘 SKILL.md/中文导读）与源文件逐字比对（正文含三份 references 与官方一致）；npm run build / check exit 0（【229】entries 38 / notes 39 / 保底名单 40 全对）；真实启动 20s 后用户 codex-home/skills 下 rattle（45193B + 导读 652B）、antt（16282B + 导读 423B）落盘。
- 硬边界：不随包也不安装 Rattle/AnTT 编译器（仅 x86-64 Linux 源码构建、约 32GB 内存、4~6h bootstrap），无 rattle_cli；模型不得声称本机编译/证明通过。
