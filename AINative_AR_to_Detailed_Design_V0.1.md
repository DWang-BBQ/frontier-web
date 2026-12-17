# AINative AR 到详细设计流程设计方案 V0.1

> 适用范围：AR / VersionPlan → 需求分析 → 影响分析 → 可行性分析 → 方案设计 → 架构设计 → 详细设计  
> 本文档仅覆盖 AINative 开发流程前半段，不包含代码开发、DT 执行、Code Review 与 Merge Gate。

---

## 1. 目标

AR 到详细设计阶段的目标，不是让 AI 直接从自然语言需求跳到代码，而是建立一条稳定、可追溯的工程分析链路：

```text
AR / VersionPlan
      ↓
Requirement Normalize
      ↓
Requirement Analysis
      ↓
Feature / Scenario / Flow
      ↓
Impact Analysis
      ↓
Candidate Change Point
      ↓
Feasibility Analysis
      ↓
Solution Design
      ↓
Architecture Design
      ↓
Detailed Design
      ↓
Design Review
```

核心原则：

1. **需求阶段不直接生成代码。**
2. **先理解业务，再定位代码。**
3. **Candidate Change Point 与 Final Change Point 分离。**
4. **先确定解决方案，再进入函数级详细设计。**
5. **阶段可以细，但输出文档保持简洁。**
6. **项目知识用于缩小搜索范围，而不是单纯扩大上下文。**

---

## 2. 输出模型：2 + 1 Artifact

不建议每个阶段生成一份独立文档。

每个 AR 最终只维护：

```text
changes/
└── AR_XXXX/
    ├── requirement_analysis.md
    ├── design.md
    └── context.yaml
```

### 2.1 requirement_analysis.md

回答：

> 为什么改？  
> 当前与目标行为差异是什么？  
> 影响哪些 Feature / Scenario / Flow / Module？  
> 可能改哪里？  
> 现有架构是否支持？

覆盖：

- 原始需求
- Requirement Spec
- Current / Expected / Delta
- 需求质量分析
- Feature / Scenario / Flow Mapping
- Impact Analysis
- Candidate Change Points
- Feasibility
- Risk / Open Questions
- Initial DT Impact

### 2.2 design.md

回答：

> 最终决定怎么改？  
> 为什么选择这个方案？  
> 哪些模块、接口、状态和函数需要修改？  
> 如何验证设计？

覆盖：

- 方案设计
- 方案比较
- Architecture / Flow Design
- Final Change Points
- Detailed Design
- DFX
- Verification Design
- Risk / Open Issues

### 2.3 context.yaml

主要供 AI / Workflow 使用。

用于保存：

- 当前 AR 状态
- Feature / Scenario / Flow 索引
- Candidate / Final Change Points
- 风险等级
- Open Questions
- Artifact 路径

开发人员主要维护两份 Markdown 文档，`context.yaml` 可由 Agent 自动生成和更新。

---

# 3. Stage 1：需求分析与导入

Stage 1 不直接生成代码。

其核心目标是：

> 将 VersionPlan / 设计桌面的自然语言需求转换为结构化工程问题，并利用 Pre 项目知识，将搜索空间从“全仓库”缩小到 Feature、Scenario、Flow、Module 和 Candidate Change Point。

核心链路：

```text
Requirement
    ↓
Feature
    ↓
Scenario
    ↓
Flow
    ↓
Module
    ↓
Candidate Change Point
```

Stage 1 最终输出：

```text
requirement_analysis.md
```

---

## 3.1 需求导入与结构化

### 输入

至少包含：

- 需求 ID
- 需求标题
- 需求描述
- 背景
- 当前行为
- 期望行为
- 产品 / 版本
- 约束
- 相关资料
- 历史需求 / 参考实现（如有）

原始 AR 内容需要保留，不能被 AI 重写后的内容覆盖。

### Requirement Normalize

将原始自然语言需求统一转换为 Requirement Spec。

核心分析关系：

```text
Current Behavior
        ↓
Expected Behavior
        ↓
Behavior Delta
```

示例：

```yaml
requirement:
  id: AR_XXXX
  title: ""

  background: ""

  current_behavior: ""
  expected_behavior: ""
  behavior_delta: ""

  products: []
  versions: []
  constraints: []

  acceptance_criteria: []
  assumptions: []
  references: []
  open_questions: []
```

### 关键要求

Behavior Delta 不应该简单复述需求原文，而应该明确描述“系统行为发生了什么变化”。

示例：

```text
Current:
收到节能退出请求后直接发送 IPC。

Expected:
发送 IPC 前增加冲突状态检查。

Behavior Delta:
增加 IPC Conflict Check，
并根据冲突状态决定是否继续发送 IPC。
```

---

## 3.2 Requirement Quality Analysis

需求结构化后，不直接进入设计。

先做一次需求质量分析。

重点检查：

### 完整性

- 是否明确 Current Behavior？
- 是否明确 Expected Behavior？
- 是否存在 Acceptance Criteria？
- 是否定义异常行为？
- 是否明确适用产品 / 芯片 / 版本？

### 一致性

- 新旧需求是否冲突？
- 多条约束之间是否矛盾？
- Requirement 与已有机制是否存在冲突？

### 明确性

重点识别模糊表达，例如：

- 快速
- 合理
- 特殊情况
- 必要时
- 适当
- 尽可能
- 优化

如果无法从已有资料确定，需要进入 `Open Questions`。

### 工程边界

提前关注：

- 状态机
- 异常
- 并发
- IPC
- 时序
- 实时性
- 产品差异
- 芯片差异
- 兼容性

需求质量分析可以输出：

```text
PASS
CLARIFY
BLOCK
```

---

## 3.3 Feature / Scenario / Flow 映射

禁止采用：

```text
Requirement → 文件
```

应逐层收敛：

```text
Requirement
    ↓
Feature
    ↓
Scenario
    ↓
Flow
    ↓
Module
    ↓
Candidate Symbol
```

### Feature

回答：

> 需求属于哪个软特性？

同时识别：

- Primary Feature
- Related Feature
- 历史类似需求
- 已有机制

### Scenario

回答：

> 需求在哪些业务或异常场景发生？

包括：

- 正常场景
- 配置场景
- 边界场景
- 异常场景
- 状态切换场景
- 芯片 / 产品差异场景

例如：

```text
PIMC Energy Saving
├── Normal Exit
├── IPC Busy
├── IPC Conflict
├── IPC Timeout
└── Exception Recovery
```

### Flow

回答：

> 该 Scenario 对应哪条业务流程？

重点映射：

- 主业务流程
- 状态机
- IPC 交互流程
- Init / Start / Stop
- 异常恢复流程
- 上下游调用链

---

## 3.4 Impact Analysis

Impact Analysis 的目标是：

> 找到“可能影响哪里”，而不是直接给出实现方案。

分析关系：

```text
Feature
    ↓
Scenario
    ↓
Flow
    ↓
Module
    ↓
Directory / File
    ↓
Candidate Symbol
    ↓
Candidate Change Point
```

重点识别：

- 主业务模块
- 关联模块
- 关键文件
- 函数
- 数据结构
- 全局变量
- 配置项
- IPC 接口
- 状态机节点

示例：

```yaml
candidate_change_points:
  - id: CCP001
    feature: PIMC Energy Saving
    scenario: Energy Saving Exit
    flow: pimc_energy_exit
    module: pimc
    symbol: PimcEnergyExit
    reason: 节能退出主流程入口
    confidence: 0.92

  - id: CCP002
    module: pimc
    symbol: OmPimcIpcConflictProc
    reason: IPC 冲突检查逻辑
    confidence: 0.88
```

### Candidate Change Point 的含义

Stage 1 只能输出：

```text
Candidate Change Point
```

不能直接认定：

```text
Final Change Point
```

因为最终修改点需要在 Stage 2 经方案、架构和代码分析后确认。

---

## 3.5 可行性分析

Impact Analysis 完成后，需要回答：

> 这个需求在现有架构下是否可实现？  
> 是否存在已有机制可以复用？

至少检查：

### Existing Mechanism Reuse

- 是否已有配置机制？
- 是否已有状态 / Flag？
- 是否已有公共接口？
- 是否存在类似模块或历史实现？
- 是否命中已有开发 Pattern？

### Architecture

- 是否跨模块？
- 是否新增接口？
- 是否新增状态？
- 是否新增数据结构？
- 是否修改状态机？
- 是否改变 IPC？

### Runtime

- 实时性
- 时序
- CPU
- 并发
- 内存 / 资源
- 任务阻塞风险

### Compatibility

- 8211
- 6229
- 产品差异
- 平台差异
- 历史版本兼容性

### Verification

- 是否可观测？
- 是否可以构造验证场景？
- 是否需要新增 / 调整 DT？

### 输出

建议使用：

```text
Feasibility: HIGH / MEDIUM / LOW
```

并给出：

- Reusable Mechanism
- Main Risks
- Constraints
- Open Questions
- Initial DT Impact

---

# 4. requirement_analysis.md 推荐模板

```markdown
# AR XXXX 需求分析

## 1. 原始需求

### 1.1 基本信息
- AR ID:
- 标题:
- 产品:
- 版本:

### 1.2 原始需求
> VersionPlan / 设计桌面原文

### 1.3 约束与参考资料
- Constraints:
- References:

## 2. 需求理解

### 2.1 Current Behavior
### 2.2 Expected Behavior
### 2.3 Behavior Delta

## 3. 需求质量分析

### 3.1 完整性
### 3.2 歧义 / 冲突
### 3.3 Assumptions
### 3.4 Open Questions

## 4. 影响分析

### 4.1 Feature
### 4.2 Scenario
### 4.3 Flow
### 4.4 Module
### 4.5 Candidate Change Points

| ID | Feature | Scenario | Flow | Module | Symbol | Reason | Confidence |
|---|---|---|---|---|---|---|---|

## 5. 可行性分析

### 5.1 Existing Mechanism Reuse
### 5.2 Architecture Impact
### 5.3 Runtime / Timing
### 5.4 Compatibility
### 5.5 Initial DT Impact

## 6. 风险与结论

- Feasibility:
- Risk Level:
- Recommended Direction:
- Open Questions:
```

---

# 5. Stage 2：架构设计与详细设计

Stage 2 的输入：

```text
requirement_analysis.md
+
Candidate Change Points
+
Pre Project Knowledge
```

目标：

> 从“可能改哪里”收敛到“最终怎么改”。

主流程：

```text
Candidate Change Point
        ↓
Existing Mechanism / Pattern Reuse
        ↓
Solution Design
        ↓
Architecture / Flow Design
        ↓
Final Change Point
        ↓
Detailed Design
        ↓
DFX
        ↓
Verification Design
        ↓
Design Review
```

最终输出：

```text
design.md
```

---

## 5.1 Existing Mechanism / Pattern Reuse

设计之前必须优先检查：

- 是否已有 Pattern
- 是否已有框架机制
- 是否可以基于已有 Feature 扩展
- 是否已有类似产品实现
- 是否已有公共函数 / 数据结构 / 配置项

目标：

> 尽可能在现有工程范式内实现需求。

此时仍不直接编码。

---

## 5.2 Solution Design

不要直接从 Candidate CP 跳到函数级修改。

先确定：

> 用什么方案解决问题？

例如：

```text
方案 A：新增状态
方案 B：复用已有 Flag
方案 C：增加前置 Conflict Check
```

建议从以下维度比较：

| 维度 | 方案 A | 方案 B | 方案 C |
|---|---|---|---|
| 修改量 |  |  |  |
| 架构影响 |  |  |  |
| 状态机影响 |  |  |  |
| 兼容性 |  |  |  |
| 风险 |  |  |  |
| 可验证性 |  |  |  |

最终明确：

```text
Selected Solution
```

并说明：

- 为什么选
- 为什么不选其他方案
- 关键约束
- 风险

---

## 5.3 Architecture / Flow Design

方案确定后，设计：

```text
Current Flow
       ↓
Target Flow
```

重点说明：

- 模块关系变化
- 状态机变化
- IPC 关系变化
- 接口变化
- 数据流变化
- 初始化 / Start / Stop 时序变化
- 异常处理

---

## 5.4 Final Change Point

经过方案与架构设计后，将 Candidate Change Point 收敛为：

```text
Final Change Point
```

推荐结构：

```yaml
final_change_point:
  id: CP001

  requirement: AR_XXXX

  feature: PIMC Energy Saving
  scenario: Energy Saving Exit
  flow: pimc_energy_exit

  module: pimc

  file: pimc_xxx.c
  function: PimcEnergyExit

  change:
    在发送 IPC 前增加冲突状态检查

  reason:
    防止重复 IPC

  risk:
    medium

  verification:
    - normal_exit
    - ipc_conflict
    - ipc_timeout
```

Final Change Point 是 Stage 3 Coding 的主要输入之一。

---

## 5.5 Detailed Design

详细设计才允许进入：

- File
- Function
- Interface
- Data Structure
- State
- Global Variable
- Macro
- Register
- Configuration
- Return Code
- Calling Sequence

示例：

```text
Change Point: CP001

File:
src/fm/pimc/xxx.c

Function:
PimcEnergyExit()

Modification:
XhacSendIpc() 前增加 IPC Conflict Check。

Input:
uiChannelId

Shared State:
g_auiPimcIpcFlag

Abnormal:
Conflict → return / skip

Compatibility:
8211 / 6229
```

---

## 5.6 DFX

设计阶段固定检查：

### Reliability

- 异常路径
- 超时
- 状态不一致
- 重复消息
- 恢复机制

### Concurrency

- 并发访问
- 共享状态
- 竞争
- 重入

### Real-time

- 是否增加实时路径执行时间
- 是否产生阻塞
- 是否影响周期任务
- 是否增加 IPC 等待

### Compatibility

- 8211
- 6229
- 产品
- 平台
- 历史版本

### Observability

- Log
- State
- Counter
- Register
- Debug Interface

### Testability

- 正常场景能否构造
- 异常场景能否注入
- 是否存在关键观测点

---

## 5.7 Verification Design

DT 真正执行在后续阶段，但验证设计必须在详细设计阶段完成。

每个 Final Change Point 应绑定：

```text
Change Point
    ↓
Scenario
    ↓
Expected Behavior
    ↓
Observation Point
    ↓
Verification Case
```

至少包括：

- 正常场景
- 异常场景
- 边界场景
- 状态切换
- 产品 / 芯片差异

---

## 5.8 Design Review

设计完成后检查：

### Requirement ↔ Design

- 每个 Behavior Delta 是否有设计承接？
- 是否存在需求遗漏？
- 是否存在多余设计？

### Impact ↔ Design

- 每个关键影响点是否已处理？
- Candidate CP 是否已经确认或排除？

### Architecture ↔ Detailed Design

- 流程设计与函数级设计是否一致？
- 状态机是否闭合？
- IPC / 接口是否一致？

### Design ↔ Verification

- 每个 Final Change Point 是否有验证方式？
- 异常路径是否有测试设计？

最终输出：

```text
PASS
REWORK
```

---

# 6. design.md 推荐模板

```markdown
# AR XXXX 设计文档

## 1. 设计目标

- Requirement:
- Behavior Delta:
- Design Goal:

## 2. 现状分析

### 2.1 Current Architecture
### 2.2 Current Flow
### 2.3 Existing Mechanism / Pattern

## 3. 方案设计

### 3.1 方案 A
### 3.2 方案 B
### 3.3 方案 C

### 3.4 方案比较

| 维度 | A | B | C |
|---|---|---|---|
| 修改量 | | | |
| 架构影响 | | | |
| 兼容性 | | | |
| 风险 | | | |
| 可验证性 | | | |

### 3.5 Selected Solution

## 4. 架构 / 流程设计

### 4.1 Current Flow
### 4.2 Target Flow
### 4.3 Module Impact
### 4.4 Interface / IPC
### 4.5 State Machine

## 5. Final Change Points

| CP | Module | File | Function | Change | Reason | Risk |
|---|---|---|---|---|---|---|

## 6. 详细设计

### 6.1 CP001
- File:
- Function:
- Interface:
- Data:
- State:
- Change:
- Exception:
- Compatibility:

## 7. DFX

### 7.1 Reliability
### 7.2 Concurrency
### 7.3 Real-time
### 7.4 Compatibility
### 7.5 Observability
### 7.6 Testability

## 8. Verification Design

| CP | Scenario | Expected | Observation | Case |
|---|---|---|---|---|

## 9. 风险与遗留问题

- Risks:
- Open Issues:
```

---

# 7. context.yaml 推荐结构

`context.yaml` 不承担完整文档职责，只保留机器索引。

```yaml
ar:
  id: AR_XXXX
  status: design_completed

requirement:
  primary_feature: PIMC Energy Saving

scenarios:
  - Energy Saving Exit
  - IPC Conflict

flows:
  - pimc_energy_exit
  - pimc_ipc

modules:
  - pimc
  - xhac

candidate_change_points:
  - CCP001
  - CCP002

final_change_points:
  - CP001
  - CP002

risk:
  level: MEDIUM

open_questions: []

artifacts:
  requirement_analysis: requirement_analysis.md
  design: design.md
```

---

# 8. 与 Pre Knowledge 的关系

AR → 详细设计不是独立流程。

Pre Knowledge 为需求分析阶段提供检索与判断依据：

```text
                  PRE Knowledge
                       │
        ┌──────────────┼──────────────┐
        │              │              │
     Feature         Flow          Pattern
     Knowledge       Knowledge      Knowledge
        │              │              │
        └──────────────┼──────────────┘
                       ↓
                 AR / VersionPlan
                       ↓
             Requirement Analysis
                       ↓
                 Impact Analysis
                       ↓
              Candidate Change Point
                       ↓
               Feasibility Analysis
                       ↓
                  Solution Design
                       ↓
              Architecture Design
                       ↓
                 Detailed Design
```

推荐优先使用：

- Glossary
- Feature Knowledge
- Flow Knowledge
- Code Map
- Architecture Knowledge
- Existing Patterns
- Build Knowledge
- DT Knowledge

原则：

> Pre 的目的不是向模型塞更多 Token，而是帮助 Agent 快速缩小正确的搜索空间。

---

# 9. Candidate CP 与 Final CP 的边界

这是整个流程非常重要的边界。

## Stage 1

输出：

```text
Candidate Change Point
```

含义：

> 基于 Requirement + Project Knowledge + Impact Analysis，判断“可能需要修改的位置”。

## Stage 2

输出：

```text
Final Change Point
```

含义：

> 经过 Existing Mechanism Review、Solution Design、Architecture Analysis、DFX 后，最终确认的设计修改点。

关系：

```text
Candidate CP
      ↓
代码 / 架构分析
      ↓
方案比较
      ↓
设计确认
      ↓
Final CP
```

后续 Coding 只应以 Final CP 为主要输入，不应直接使用 Candidate CP 自动修改代码。

---

# 10. 最终流程

```text
AR / VersionPlan
      │
      ▼
Requirement Normalize
      │
      ▼
Requirement Quality Analysis
      │
      ├── PASS ──────────┐
      │                  │
      ├── CLARIFY ───────┤
      │                  │
      └── BLOCK           │
                         ▼
                 Feature Mapping
                         │
                         ▼
                Scenario Mapping
                         │
                         ▼
                   Flow Mapping
                         │
                         ▼
                  Impact Analysis
                         │
                         ▼
              Candidate Change Point
                         │
                         ▼
                Feasibility Analysis
                         │
                         ▼
            Existing Mechanism / Pattern
                         │
                         ▼
                  Solution Design
                         │
                         ▼
                Architecture Design
                         │
                         ▼
               Final Change Points
                         │
                         ▼
                 Detailed Design
                         │
                         ▼
              DFX + Verification Design
                         │
                         ▼
                   Design Review
                         │
                         ▼
                       DONE
```

---

# 11. 设计原则总结

1. **AR 不直接跳 Code。**
2. **Requirement 与 Design 分层。**
3. **业务分析先于代码分析。**
4. **Feature → Scenario → Flow 是影响分析主链路。**
5. **Stage 1 输出 Candidate CP。**
6. **Stage 2 输出 Final CP。**
7. **优先复用已有机制和 Pattern。**
8. **Solution Design 先于 Detailed Design。**
9. **每个 Final CP 都必须可验证。**
10. **阶段可以细，Artifact 必须少。**
11. **开发人员主要维护两份 Markdown；机器状态放 context.yaml。**
12. **最终目标是把模糊 AR 转换成边界明确、可开发、可验证的详细设计。**
