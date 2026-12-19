# 简体中文

应用界面的词条在 [zh-CN.json](../../frontend/src/locales/zh-CN.json) 中。构建参数 `VITE_DEFAULT_LANGUAGE` 设为 `zh-CN` 时，首次访问默认显示简体中文。用户可在偏好设置里选择语言。

角色卡文字来自 [Grimoire 的社区角色卡](https://github.com/grimoire-codex/community-add-ons#character-sheets)。[sheets.json](sheets.json) 提供 CoC 七版、D&D 5e 2014 和 2024 三套模板的中文显示文本。模板保留原有的署名及许可，包括 CoC 的 Chaosium Fan Material Policy 和 D&D 的 CC BY 4.0。

在已安装上述三个服务器共享模板的 Grimoire 容器中，从 `/app` 运行 `python /路径/install_sheets.py /路径/sheets.json`。脚本通过 Grimoire 的校验和保存逻辑更新角色卡模板。它使用原有的模板 ID、字段、选项值和计算公式。更新或重新安装上游模板后，可再次运行脚本补上汉化。

职业、子职业、专长与法术正文由内容包提供。D&D 2014 和 2024 的内容包分别关联 `dnd-5e-2014` 和 `dnd-5e-2024`。后续接入中文数据时，通过这些模板的内容类型提供本地化条目，并保留已有条目的稳定 ID 与规则字段。参见[内容包格式](https://github.com/grimoire-codex/community-add-ons/blob/main/content-packs/README.md)。

## 术语与资料来源

- D&D 5e 2014 以 SRD 5.1 为准，采用「种族」「亚种」「激励」。2024 版以对应的 SRD 5.2 系列为准，采用「物种」「起源专长」「英雄激励」「武器精通」。两版共用「熟练加值」「法术位」「专注」「同调」等术语。币种 CP、SP、EP、GP、PP 依次为铜币、银币、银金币、金币、铂金币。参照 [D&D 官方 SRD](https://www.dndbeyond.com/srd) 和 [中文版规则用语](https://shinkan42.cn/rule/dnd-2024)。
- CoC 七版使用「调查员」「守秘人」「信用评级」「理智值」「体格」「伤害加值」。属性按上下文还原缩写，例如 APP 为外貌、POW 为意志、EDU 为教育。技能、职业、时代和克苏鲁神话专名以相应的调查员资料为准。参照[克苏鲁公社的七版资料](https://www.cthulhuclub.com/call-of-cthulhu-trpg/)。
- 转换内容包时，按规则版本核对条目与属性字段，记录每份正文的来源、版本和许可。冒险世界、职业和 NPC 的专名沿用所属资料的译法。D&D 可从 CC BY 4.0 的对应 SRD 开始，CoC 可从获准使用的技能和职业条目开始。若条目缺少可核对的译名，可附原文以便查询。

[Grimoire 社区目录](https://github.com/grimoire-codex/community-add-ons#content-packs)中列出的是英文 D&D SRD 内容包与 CoC 七版角色卡模板。可用于转换或核对的中文资料包括：

- D&D 2024 的 [SRD5.2Chm](https://github.com/DND5eChm/SRD5.2Chm) 提供 CC BY 4.0 的中文 HTML。以已安装的 SRD 5.2 条目为索引核对原文与译文。
- D&D 2014 的 [SagaSmith SRD 5.1 中文参考](https://github.com/SagaSmithAI/SagaSmith-dnd-skills#随附规则参考)提供 Markdown，具体沿用参考资料随附的署名及许可。[5etools-cn](https://github.com/tjliqy/5etools-cn/blob/cn2.0/LICENSE.md) 另有同时覆盖两个版本的 JSON，其中文本地化采用 CC BY-NC-SA 4.0，数据中的第三方原作按各自来源核对。
- CoC 七版的 [Foundry 简中技能包](https://github.com/fvtt-cn/coc7skills_chn) 具备技能名、专精、基础成功率和时代字段。复用说明正文前需查明授权。职业数据还需核对职业技能、技能点计算和信用评级范围。

## 本地导入 5etools-cn

部署采用 [5etools-cn 固定快照](https://github.com/tjliqy/5etools-cn/tree/5cc0bbe2c2b241a334e731af4448bdba2168e8bd)。转换器按目标规则版本和书籍生成内容包。原生 2024 内容只进入 2024 目录。2024 目录内的兼容条目带「旧版兼容」，已有新版条目的旧版记录会按上游重印标记或名称去重。源明确标记的规则版本优先。没有条目版本时，使用核心书标识和书目发行日期判定。第三方扩展和测试内容应由主持人确认后使用。

选用中文版职业、子职业后，角色卡把已解锁的条目自动加入特性列表。等级变化和更换选项时同步更新自动获得的条目，手动添加的条目继续保留。种族、亚种与物种会自动加入对应特质。特性、特质和专长收起时只显示标题，展开后可阅读正文。单职业法术位由该版本模板计算。来自其他书籍的法术、专长和装备可在目录按「来源书籍」筛选。战役可以从多个包导入条目，服务器目录仍可浏览其他已安装的书。

更新时，给 `import_5etools.py` 指定上游 `data` 目录、一个新的输出目录和快照提交。生成包只保存在本地数据目录。把输出目录放在容器的 `/data` 内，与 `character-content` 同级。在容器里以服务账号运行 `install_5etools.py`。默认执行事务内的校验，`--apply` 才写入并备份数据库。完整重建时可加 `--replace-set`，把本次产物中已移除的旧生成包移入备份目录。局部更新无需此参数。

接入涵盖用于建卡的结构化条目和选定的百科资料。上游整本书、冒险正文、图像和仅通过 5etools 引擎展开的继承记录未导入。复杂选项、兼职细则和不同桌规的兼容性由主持人核对。内容包和角色导出的条目正文按原资料许可处理。
