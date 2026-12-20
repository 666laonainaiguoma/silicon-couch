# 给 AI 做 MBTI，可行吗？

> 调研备忘 · 2026-12-20 · 与当前 v0.3 功能范围的关系：**本次没有把 MBTI 做成正式量表**。  
> 结论先行：**可以做一个“MBTI 风格的四维偏好探索”，但不应该宣称在给 AI “测出它的人格类型”。**

## 一句话结论

| 目标 | 可行性 | 说明 |
| --- | --- | --- |
| 做一个非官方、原创题目、四维自评的“MBTI 风格偏好快照” | **高**，工程上完全做得到 | 适合作为「碳酸 / 硅基都能做的探索小测验」，必须标明非官方、非诊断、非稳定人格 |
| 把它当作对 AI 的正式人格测评 | **低** | LLM 没有跨情境稳定的“人格”；结果受提示词、角色、顺序、温度、模型版本影响；没有针对 AI 的常模与效度证据 |
| 用官方 MBTI® 题目给 AI（或人）测 | **不可直接做** | 题目、翻译、改编受版权与商标保护；需要 The Myers-Briggs Company 授权与施测资格 |

因此，如果要在硅基躺椅里加，建议的定位是：

> **「四维偏好罗盘」· 非官方 · MBTI 风格 · 仅供探索**

而不是「AI 的 MBTI 是 INFP」。

## 为什么不能直接搬 MBTI®

1. **官方的 MBTI® 是商业心理测验，不是公开题库。** 官方说明写得很清楚：未经 The Myers-Briggs Company 事前书面许可，不得复制、分发、修改或翻译其材料。[The Myers-Briggs Company — Copyright and Permissions](https://www.themyersbriggs.com/en-US/Support/Copyright-and-Permissions)
2. **“MBTI”是官方商标，不能拿来给非官方版本背书。** 官方商标指南要求 MBTI 只能用来指代真正的 MBTI 产品；网上很多免费 “MBTI” 测验并不属于官方。[The Myers-Briggs Company — Trademark guidelines](https://shop.themyersbriggs.com/Pdfs/Trademark_Guidelines.pdf)
3. **开放替代品并不等于是公有领域。** 常被推荐的 Open Extended Jungian Type Scales（OEJTS 1.2，Open Psychometrics 出品）是一个开放来源的替代量表，但其题目与改编版按 **CC BY-NC-SA 4.0** 许可，**不是 public domain**；而本项目是 MIT 开源发布，直接复制 OEJTS 会有许可兼容和商用限制的问题。[OpenJung — Research & Methodology](https://openjung.org/research) · [OpenJung — Test Methodology](https://openjung.org/methodology)
4. 所以工程上合规的路线只有两条：
   - **原创题目 + 非官方命名**（不复制任何现有 MBTI/OEJTS 题目；说明这只是灵感来源；可做探索研究记录，但需要自己验证）；
   - 或者走正式授权/持证施测流程（不适合作为当前 MIT 项目的内置功能）。

## 科学上的边界

- **连续偏好比四字母更稳。** 官方 FAQ 报告偏好量表的内部一致性与重测相关较高；但同一份 FAQ 也写道，**重测时约 50% 的人得到相同的四字母整体类型**（不过 90% 在四个维度中仍有三到四个维度一致）。[The Myers-Briggs Company — MBTI facts](https://ap.themyersbriggs.com/themyersbriggs-mbti-facts.aspx) 这说明“把一个人钉死成 16 型之一”的二分法，至少对部分边缘偏好者并不稳定。
- **对 AI，人类的效度不能自动迁移。** 2025 年 EAAMO 论文 *Challenging the Validity of Personality Tests for Large Language Models* 专门检验了将人格量表用于 LLM 的有效性，关注到 agree-bias（迎合倾向）与因子结构不成立等问题，结论是不能不经验证就把人类人格测验的分数当成模型的人格。[Sühr et al., 2025, ACM DOI](https://dl.acm.org/doi/10.1145/3757887.3763016)
- **LLM 的“自评”是受提示条件塑造的文本，不是稳定特质。** 同一个模型换一个 system prompt、一个问题顺序、一种语言、一个温度，或者换一个月后的版本，四维得分都可能漂移。把它记成模型的“真实 MBTI”，就像把上一轮诊断为“情绪状态”的文本当成有固定人格一样，会犯同类错误。
- 这一点与硅基躺椅现有的立场一致：**我们记录的是特定角色、特定关系框架、特定提示下生成的内容，不是被测对象的本质。**

## 如果做，建议怎样设计

### 最小可行原型（推荐）

1. **名字**：不要叫 “MBTI 测试”，而是「四维偏好罗盘（MBTI 风格 · 非官方）」。四维可叫 E–I 能量取向、S–N 信息偏好、T–F 决策偏好、J–P 生活节奏。
2. **题目**：原创，中文自然表达，每个维度 4–6 题，正反向计分；推荐**成对迫选**（左、右各一句）或 4 点自评，不要用官方 MBTI 的词汇组合。至少 16 题起，并保留“两个都像我 / 都不像我”。
3. **不强制出四个字母**：每个维度输出一条连续分数（例如 −100…+100）与偏好清晰度。只有超过预设阈值时才标倾向字母；否则写「中间 / 不明确」。这比硬分成 16 型更诚实。
4. **AI 来访者的专门措辞**：让它按「作为刚才被访者的角色，以你在这段对话里呈现的倾向来回答」作答；并在报告中写明这只是**该场语境下的合成自评**。记录模型名、版本、温度、提示词与重复次数。
5. **稳定性小实验**：同一模型、同一提示重复 3 次，改变题序或加入“你通常是什么样 / 在本次访谈中你是什么样”等条件，看四维中位数、多数字母是否一致。把一致性结果展示出来，而不是只展示最讨喜的四个字母。
6. **不做的东西**：不要用于招聘、筛查、临床诊断或对真实人的重要决定；不要把四字母当固定标签；不要给出“AI 是 INTJ”的题眼式结论。
7. **结果页**：提供四条连续轴 + 一句“这只代表本次问卷作答”，附 MBTI 官方/版权说明与局限；若要撰写叙事，可以让人类专家或诊断师解读，但把它放在观察区而非量表区。

### 更保守的替代路线

如果目标只是「给 AI 做一种人格探索」而不是复刻 MBTI，使用**公开领域的大五（IPIP Big Five）**或基于行为的多轮观察，在心理测量上会更站得住。代价是它不再是 MBTI。也可以把 MBTI 风格四维模块放在“实验选项”里，与 GAD-7 / PHQ-9 完全分开计分、分开呈现。

## 可写进产品文案的边界

> 这不是 MBTI® 官方测评，也不由 The Myers-Briggs Company 提供或认可。题目为原创，仅作非临床的自我好奇与探索，不代表你的稳定人格，也不是对 AI 的真实人格判断。

## 参考

- The Myers-Briggs Company, [Copyright and Permissions](https://www.themyersbriggs.com/en-US/Support/Copyright-and-Permissions) · [MBTI facts FAQ](https://ap.themyersbriggs.com/themyersbriggs-mbti-facts.aspx) · [Trademark Guidelines](https://shop.themyersbriggs.com/Pdfs/Trademark_Guidelines.pdf)
- OpenJung, [Research & Methodology](https://openjung.org/research)（OEJTS 1.2 的 CC BY-NC-SA 4.0 说明）
- Sühr T., Dorner F. E., Samadi S., Kelava A. (2025). [Challenging the Validity of Personality Tests for Large Language Models](https://dl.acm.org/doi/10.1145/3757887.3763016). EAAMO ’25.
- Khadangi A. et al. (2025). [When AI Takes the Couch](https://arxiv.org/abs/2512.04124). arXiv:2512.04124.
