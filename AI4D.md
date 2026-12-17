已移除原 **§10 寄存器地址分配** 章节及目录对应条目（正文仅保留逻辑字段名与状态契约，具体寄存器地址与偏移待后续重新规划）。以下为可直接替换使用的 **AI4D V2 调压详细设计（无寄存器地址版）**：

---

# AI4D V2调压详细设计

本文规定当前XHAC推理算法、状态与逻辑契约；[代码框架文档](https://www.google.com/search?q=ai4d_code_framework.md)承载模块划分、C类型、接口原型及伪代码。寄存器地址分配已移出本文，后续另行统一规划。

## 目录

* [1. 范围、架构与需求](https://www.google.com/search?q=%231-%E8%8C%83%E5%9B%B4%E6%9E%B6%E6%9E%84%E4%B8%8E%E9%9C%80%E6%B1%82)
* [2. 数据模型与单位](https://www.google.com/search?q=%232-%E6%95%B0%E6%8D%AE%E6%A8%A1%E5%9E%8B%E4%B8%8E%E5%8D%95%E4%BD%8D)
* [3. 平台与拓扑](https://www.google.com/search?q=%233-%E5%B9%B3%E5%8F%B0%E4%B8%8E%E6%8B%93%E6%89%91)
* [3.1 平台映射](https://www.google.com/search?q=%2331-%E5%B9%B3%E5%8F%B0%E6%98%A0%E5%B0%84)
* [3.2 拓扑构建规则](https://www.google.com/search?q=%2332-%E6%8B%93%E6%89%91%E6%9E%84%E5%BB%BA%E8%A7%84%E5%88%99)
* [3.2.1 频段组识别与功率统计](https://www.google.com/search?q=%23321-%E9%A2%91%E6%AE%B5%E7%BB%84%E8%AF%86%E5%88%AB%E4%B8%8E%E5%8A%9F%E7%8E%87%E7%BB%9F%E8%AE%A1)


* [3.3 Epoch 与安全退出流程](https://www.google.com/search?q=%2333-epoch-%E4%B8%8E%E5%AE%89%E5%85%A8%E9%80%80%E5%87%BA%E6%B5%81%E7%A8%8B)


* [4. 执行顺序与统计方案](https://www.google.com/search?q=%234-%E6%89%A7%E8%A1%8C%E9%A1%BA%E5%BA%8F%E4%B8%8E%E7%BB%9F%E8%AE%A1%E6%96%B9%E6%A1%88)
* [5. 调压平均与三类表](https://www.google.com/search?q=%235-%E8%B0%83%E5%8E%8B%E5%B9%B3%E5%9D%87%E4%B8%8E%E4%B8%89%E7%B1%BB%E8%A1%A8)
* [5.1 查询频率](https://www.google.com/search?q=%2351-%E6%9F%A5%E8%AF%A2%E9%A2%91%E7%8E%87)
* [5.2 平均规则](https://www.google.com/search?q=%2352-%E5%B9%B3%E5%9D%87%E8%A7%84%E5%88%99)


* [6. 快速功率保护](https://www.google.com/search?q=%236-%E5%BF%AB%E9%80%9F%E5%8A%9F%E7%8E%87%E4%BF%9D%E6%8A%A4)
* [6.1 Vest与硬件前提](https://www.google.com/search?q=%2361-vest%E4%B8%8E%E7%A1%AC%E4%BB%B6%E5%89%8D%E6%8F%90)
* [6.2 安全电压表](https://www.google.com/search?q=%2362-%E5%AE%89%E5%85%A8%E7%94%B5%E5%8E%8B%E8%A1%A8)
* [6.3 触发与回退](https://www.google.com/search?q=%2363-%E8%A7%A6%E5%8F%91%E4%B8%8E%E5%9B%9E%E9%80%80)
* [6.4 保持与退出](https://www.google.com/search?q=%2364-%E4%BF%9D%E6%8C%81%E4%B8%8E%E9%80%80%E5%87%BA)


* [7. 调压需求与约束](https://www.google.com/search?q=%237-%E8%B0%83%E5%8E%8B%E9%9C%80%E6%B1%82%E4%B8%8E%E7%BA%A6%E6%9D%9F)
* [7.1 1D/2D 调压表结构与查表](https://www.google.com/search?q=%2371-1d2d-%E8%B0%83%E5%8E%8B%E8%A1%A8%E7%BB%93%E6%9E%84%E4%B8%8E%E6%9F%A5%E8%A1%A8)
* [7.2 峰均转换](https://www.google.com/search?q=%2372-%E5%B3%B0%E5%9D%87%E8%BD%AC%E6%8D%A2)
* [7.3 先补偿后汇聚](https://www.google.com/search?q=%2373-%E5%85%88%E8%A1%A5%E5%81%BF%E5%90%8E%E6%B1%87%E8%81%9A)
* [7.4 常规约束](https://www.google.com/search?q=%2374-%E5%B8%B8%E8%A7%84%E7%BA%A6%E6%9D%9F)
* [7.5 联合约束最后执行](https://www.google.com/search?q=%2375-%E8%81%94%E5%90%88%E7%BA%A6%E6%9D%9F%E6%9C%80%E5%90%8E%E6%89%A7%E8%A1%8C)


* [8. 初始化、Epoch与下发](https://www.google.com/search?q=%238-%E5%88%9D%E5%A7%8B%E5%8C%96epoch%E4%B8%8E%E4%B8%8B%E5%8F%91)
* [8.1 初始化与配置变更](https://www.google.com/search?q=%2381-%E5%88%9D%E5%A7%8B%E5%8C%96%E4%B8%8E%E9%85%8D%E7%BD%AE%E5%8F%98%E6%9B%B4)
* [8.2 发送前占位与门控](https://www.google.com/search?q=%2382-%E5%8F%91%E9%80%81%E5%89%8D%E5%8D%A0%E4%BD%8D%E4%B8%8E%E9%97%A8%E6%8E%A7)
* [8.3 命令历史提交](https://www.google.com/search?q=%2383-%E5%91%BD%E4%BB%A4%E5%8E%86%E5%8F%B2%E6%8F%90%E4%BA%A4)


* [9. 异常锁存与恢复](https://www.google.com/search?q=%239-%E5%BC%82%E5%B8%B8%E9%94%81%E5%AD%98%E4%B8%8E%E6%81%A2%E5%A4%8D)

## 1. 范围、架构与需求

ET调压只调整末级PA漏压，与百ms自主调压互斥；驱动级漏压调整和栅压由系统静态配置（CPU软件）。硬件符号级调压直接输出电压档位；本文的XHAC方案通过AvsBus下发（下发精度 8mV/LSB，由平台适配层换算），电源响应由硬件保证。本方案为ms级调压方案，通过Xhac进行调压处理，**平均窗口只按Symbol进行样本计数，不换算时间。**

推理分为两条路径：
**快速保护使用当前Symbol业务回退，不平均；调压使用N个有效Symbol的线性功率均值。**

温补作为BG电压偏移，降额作为delta1，峰均转换作为delta2。调压LUT返回绝对电压，BaseVoltage只用于已确认静态电压生效后的初始化及Epoch重置后的重新建基。

| 需求编号 | 需求名称 | 需求详细描述 | 触发/输入条件 | 输出/执行动作 | 收益与备注 |
| --- | --- | --- | --- | --- | --- |
| **REQ-ET-01** | 动态ET调压启停控制 | RU软件通过配置XHAC调压任务使能和AI4D功率统计中断使能控制ET调压启停。 | XHAC获取功率统计结果进行调压 | XHAC捕获中断启动或停止动态ET调压算法 | 基础控制逻辑，需满足ms级响应延迟 |
| **REQ-ET-02** | 温补相关动态电压修正 | 温补调压通过接口读取CH×BG电压偏移值，根据偏移值修正调压查表结果。 | XHAC读取到温补电压偏移 | 对每个BG先执行Vlut+TempOffset，再按Vdd汇聚 | 确保温度变化工况下的射频指标与系统稳定性 |
| **REQ-ET-03** | 快速电压保护 | 每个Symbol判定，根据当前真实业务回退及安全电压关系计算临时PowAdj。 | VreqSafe > Vest | 动态计算并执行PowAdj | 防止瞬时大功率低压导致性能恶化 |
| **REQ-ET-04** | 需要配合调压的降额 | 系统软件更新功率回退量。 | 根据静态降额更新额外回退delta1 | 将delta1加入保护及调压相关输入，LUT本体不修改 | 提高降额场景下节能收益 |
| **REQ-ET-05** | 多漏压联合调压 | 在多漏压场景下，根据X/Y线性上下界关系约束最终拟发电压。 | 使能联合关系 | 计算并应用联合上下界 | 支持多路电源物理依赖 |
| **REQ-ET-06** | 峰均转换场景下提升节能收益 | 配置峰均K/B后，窗口满后根据均值回退线性计算额外等效回退delta2。 | K/B配置有效 | 计算delta2加入调压查表输入 | 提高峰值降低后的节能收益 |
| **REQ-ET-07** | 漏压保护功能 | 系统软件下发调压上下限约束调压范围。 | 系统软件刷新配置通知XHAC | Xhac刷新调压上下限 | **硬件保护**：约束调压上下限 |
| **REQ-ET-08** | VGA调压保护功能 | 系统VGA增益余量不足时停止下调压。 | Channel级VGA余量 > Module级sys_ch_vga_margin时才允许下降 | 控制Vdd是否允许常规降压 | 硬件保护条件 |
| **REQ-ET-09** | 峰值优化量软件配置值 | （新增需求）CH×BG维度。 | 窗口满后计算delta2 | delta2 = min(delta2, 峰值优化量软件配置值) | 见§7.2 |
| **REQ-ET-10** | 机顶功率与静态配置功率的差值 | （新增需求）CH×BG级别。 | 快速电压保护及调压计算输入 | 快速保护：由delta0+delta1 -> delta0+delta1+差值（§6.3）；调压：由delta0+delta1+delta2 -> delta0+delta1+delta2+差值（§7.2） |  |

CP、DPD、AFE TX、HLNA及PIMC节能属于外围协同，不在本版实现范围。

## 2. 数据模型与单位

| 数据 | 定义 | 维度 | 编码 |
| --- | --- | --- | --- |
| symbolBackoff | 当前业务回退，不含降额、峰均转换、PowAdj | CH×BG | Db0p1 |
| delta0Avg | N个样本线性平均后转回的业务回退 | CH×BG | Db0p1 |
| delta1 | 统计中未体现的降额增量（同BG取max） | CH×Band→CH×BG | Db0p1 |
| ratedStaticPowerDiff | 机顶静态功率差值 | CH×BG | Db0p1，非负 |
| delta2 | 峰均转换等效回退（仅窗口满后计算） | CH×BG | Db0p1 |
| protectDb0p1 | symbolBackoff+delta1+ratedStaticPowerDiff | CH×BG | Db0p1 |
| lutBackoff | avgBackoff+delta1+delta2+ratedStaticPowerDiff | CH×BG | Db0p1 |
| VreqSafe | 真实回退对应最低安全电压 | CH×BG×Vdd | Mv |
| RequiredBackoff | Vest支持条件下的最小必要安全回退 | Vdd×BG | Db0p01→ceil转Db0p1 |
| Vcmd / VcmdPrev | 最近两次命令状态（满窗未下发时同步） | Vdd | Mv |
| Vest | min(Vcmd,VcmdPrev) | Vdd | Mv |
| TempOffset | 温补与特殊偏移之和 | CH×BG×Vdd | 有符号Mv，s32 |
| Vlut / Vbg | 查表绝对电压/补偿后电压 | CH×BG×Vdd | Mv |
| vcmdCandidateMv / stepReqMv | 汇聚需求/相对Vcmd的原始步进 | Vdd | Mv |
| PowAdj | 快速保护数字回退，各BG独立决策 | p=cmbSrcChanId（0..31）执行 | 非负Db0p1 |

单位与精度约定：

* 1 dB=10（Db0p1）、1 V=1000（Mv）。**功率回退统一 Db0p1**；例外——安全表回退 Db0p01；峰均 K/B 精度 0.001（Db0p001）；联合 K 精度 0.01（无量纲，实际 Kreal=K/100）、联合 B 精度 **0.01Mv**（实际 Breal=B/100 Mv，K/B 均为 s32 整数）。电压统一 1 Mv。
* 内部比例使用Q10000定点（等比例缩小）；Q14有14位小数，1.0编码16384。乘法、累加及中间差值使用足够宽度，**严格禁止任何浮点运算，代码中不允许使用 `float` 和 `double` 类型。**
* 维度上限：16 CH×**2 BG**×3 Band（单BG有效Band上限2）×**5 Vdd**（vdd0~vdd4）×32 CmbSrcChanId（p=0..31，兼任PowAdj执行目标索引）；联合调压组最多2；安全表固定20节点；1D LUT 15节点、2D LUT 5×5，均×5 Vdd列。
* Owner打包：CH<<8|BG；0x0000FFFF（契约上界内，合法最大0x0F01，解码CH=0xFF越界）为无效Owner。

所有跨任务调用变量通过寄存器（REG_READ/REG_WRITE）保存，Context在栈上；不使用文件级可变状态。C类型和字段布局见代码框架§2.4。

## 3. 平台与拓扑

### 3.1 平台映射

| 平台 | Channel及BG | 共享电源 |
| --- | --- | --- |
| 平台1：1.8+2.1+2.6，4T | 4 CH；BG0=1.8+2.1，BG1=2.6 | Vdd0→BG0 Main；Vdd1→BG1 Main；Vdd2→两BG共享Peak |
| 平台2：1.8+2.1，8T | 8 CH；仅BG0=1.8+2.1 | Vdd0 Main、Vdd1 Peak均关联BG0 |

平台1使用一片6230；平台2使用两片6230，其中片0负责本方案的8 CH，片1不在范围内。资源上限按16 CH、**2 BG、5 Vdd**预留（`BANDGROUP_NUM_MAX=2`、`VDD_NUM_MAX=5`）；每个Channel最多2个BG。

### 3.2 拓扑构建规则

* 仅处理FreqAdjEnable=1的Band，按bandGroupId归属到所属Channel的BG，不跨Channel合并。
* CfrChMask是Vdd拓扑映射唯一源，Vdd关联以CfrChMask反查。
* **cmbSrcChanId兼任PowAdj执行目标索引p**（合一）：用于统计定位、功率回退执行寻址与拓扑归属登记；组内相同统计地址只读一次。
* cmbSrcChanId归属校验：同Channel同BG可重复；**跨BG或跨Channel重复返回INVALID_CONFIG**。
* 各BG独立回退，不同BG不得共用不能独立控制的cmbSrcChanId；出现该配置时报错，不用跨BG取max掩盖。
* 同一BG内只有一个不同cmbSrcChanId时为单频统计；有两个时为双频合路统计，要求两编号连续且最小编号为偶数，用最小号除以2作为统计索引。三频不支持。
* 平台1的双频BG0与单频BG1分别统计，不得合并为三频；多个Channel的功率不合并。
* 同组Band的delta1保证一致，保留取max原则；PlatformPwrProtectMax（Db0p01）同Channel一致；峰均K/B、温补、峰值优化量、机顶静态差值、功率回退间隔均为**CH×BG维度**配置。
* 全模块无活跃Vdd视为无效拓扑；每个活跃Vdd必须至少关联一个BG。
* 拓扑仅在Epoch流程中构建，完整校验后一次性写入运行态状态发布，不发布半完成拓扑；拓扑发布与主流程加载校验对称。
* BG/Band 未占用槽发布全 1 无效编码（防止 0 被误读为合法 BG0/Band0）；POWADJ_OWNER 无效值为 0x0000FFFF。

#### 3.2.1 频段组识别与功率统计

**第一步：确定组与PowerMode**

1. 遍历Channel的有效Band，读取bandGroupId和cmbSrcChanId，按组号组织BandList。
2. 统计每组内不同cmbSrcChanId的数量：1个编号为单频统计，2个不同编号为双频统计；三频不支持。
3. 记录组号、BandList、PowerMode和关联VddList；VddList仅从CfrChMask与Band配置反查。

**第二步：读取统计值**

1. 单频：读取对应cmbSrcChanId的单频统计。
2. 双频：组内编号连续且最小编号为偶数，取组内**最小cmbSrcChanId除以2**定位双频合路统计。
3. 相同cmbSrcChanId只读一次，不对其代表的各Band重复累加。

**示例1**：CH0下BANDA(bg=0,id=0)、BANDB(bg=0,id=1)、BANDC(bg=1,id=2)。先按bg分成两组；group0的两个编号为0、1，读双频索引0/2=0；group1只有编号2，读单频索引2。不能因为0、1、2连续就并成三频组。

**示例2**：CH0下BANDA(bg=0,id=0)、BANDB(bg=0,id=0)、BANDC(bg=1,id=2)。group0只有一个不同统计编号，按单频读索引0一次，该值已覆盖A/B合计功率；group1读单频索引2。

示例编号只描述单个Channel，其他Channel的实际编号必须遵循Module内全局唯一配置。

联合拓扑及X/Y方向见§7.5。构建、校验及发布接口见代码框架§2.6与§3.1。

### 3.3 Epoch 与安全退出流程

Epoch是CPU显式调用的**独立流程**，与硬件中断主流程相互独立、互不共享调用栈状态，全部中间态经持久化存储交接，运行态标志仅保留`RUNTIME_INITIALIZED`与`MAP_VERSION`。

**CPU侧启停与配置变更安全时序约定**：

* **首次使能**：使能调压任务（执行 Epoch）→ 使能功率统计中断。
* **动态去使能 / 安全退出**：去使能功率统计中断 → 等待当前在途 XHAC 中断处理完成 → 去使能调压任务 → **由系统侧统一关闭/清零硬件 `PowAdj` 功率回退**，确保关闭 ET 调压后不残留任何数字回退。
* **修改配置**：按“去使能中断 → 去使能调压任务 → 系统关闭 `PowAdj` → 修改配置 → 使能调压任务（执行 Epoch）→ 使能中断”执行。

**Epoch流程（按调用顺序，与代码框架对齐）**：

```text
1. PUBLIC_RUNTIME_INITIALIZED 重置为 0
2. 构建并校验 ch、bg、band、vdd 关联拓扑数据（失败则直接返回，不发布半完成拓扑）
3. 清理中间态：清理快速电压保护中间结果（PowAdj）、平均窗口累计值、故障锁存及维测历史状态
4. 清理 Vdd 当前及上次下发值，并重置为静态电压（Vcmd = VcmdPrev = BaseVoltage）
5. 发布拓扑数据到运行态
6. 写入 MAP_VERSION，置位 PUBLIC_RUNTIME_INITIALIZED（标志初始化成功）

```

Epoch流程不进行数据累计，重置完成后由中断触发从第一个样本开始累计。

## 4. 执行顺序与统计方案

主流程内每次调用依次完成：Context准备 → 统计读取 → 当前Symbol快速保护 → 平均累计 → 窗口满后生成需求 → 常规约束 → 联合约束 → 发送前占位 → 全Module门控 → AvsBus下发及历史提交。

Epoch `PUBLIC_RUNTIME_INITIALIZED`初始化成功后才能运行。

原始统计按U32读取，**只有0xFFFFFFFF无效，其余值均为有效统计输入**，由平台适配解码为Db0p1。

| 本次统计状态 | 快速保护 | 平均/调压 |
| --- | --- | --- |
| 全部参与Consumer有效 | 各BG独立判断 | 全部同步累加计算 |
| 任一Consumer无效 | 有效Consumer可更新保护回退；无效Consumer该BG跳过保护、冻结Hold | 整个Module不做后续处理（NOT_READY拒绝本拍），不加不清 |
| 全部无效 | 保持已有保护 | 不调压 |
| Vdd没有参与Consumer | 不形成新需求 | 保持命令 |

同一次调用内使用Context复用安全表、共享配置和保护状态，避免反复读写寄存器。每次调用重新构建Context：栈上结构体先整体清零，再加载所需配置与历史运行状态；清零只作用于本次调用的临时上下文，不改变持久化的历史值。Vcmd/VcmdPrev、平均窗口Sum/Count、PowAdj保持计数等历史状态跨调用保留。

快速功率保护与均值avsbus调压独立处理，平均失败不回滚已经执行的快速调压保护。

XHAC被打断时不推断遗漏Symbol，不按调用次数补时间。平均窗口覆盖N个接纳的有效样本，Xhac按照调用处理，不保证物理时间绝对连续。硬件保证同一份统计不重复处理，软件不增加批次编号或去重标志，XHAC仅需读取值正常处理。

## 5. 调压平均与三类表

### 5.1 查询频率

| 表 | 输入/输出 | 查询时机 |
| --- | --- | --- |
| 安全电压表 | 当前真实回退↔最低安全电压 | 每调用按活跃Vdd×BG加载一次；正反查复用快照 |
| 平均转换LUT | Db0p1↔Q14线性功率 | 正向每样本，反向窗口满后 |
| 峰均转换 | K/B→delta2 | 直接计算不查表，**仅窗口满后计算**，无需每符号一次 |
| 调压LUT（1D/2D） | 回退向量→电压 | 仅窗口满后 |

### 5.2 平均规则

`sys_vdd_adj_period=N`（Module统一且N>0，非零且≤2048校验），单位为有效Symbol个数。采用累计N个样本后清零的分块平均。

数学定义：

```text
p_i = 10^(-B_i/10)
p_avg = sum(p_i)/N
delta0Avg = -10log10(p_avg)

```

其中B_i和delta0Avg为物理dB值。

平均转换LUT输入0～20 dB、步长0.1 dB，共201点，线性功率使用Q14。仅平均路径将超过20 dB（200）的回退钳位为20 dB，保护保留真实值。Db转线性**查表实现**（表中数据已按公式计算好），不实时浮点计算。

实现要点：

* Sum使用U64，32位存储时用高低字（SUM_LO/SUM_HI）同一次提交中更新；校验`count<windowSize`、`sum<=count×Q14_ONE`不溢出。
* 各BG的Count必须**锁步一致**，偏离时清全部窗口返回INVALID_INPUT。
* 均值取整：`(nextSum+count-1)/count` 向上取整（不高估业务回退）；查表时表尾向表头扫描。
* Count只在0～N内推进；候选Sum/Count全部有效后统一提交；未满窗口只写变化量（变化才写）。
* 窗口满即消费（计算均值后仅清有效BG非零Sum/Count），结果留在本次Context。某一次窗口累加失败仅丢弃本次数据并放弃后续处理，已累计数据不清零。
* 统计无效或无活跃Vdd时不加不清仅拒绝本拍（NOT_READY）。

Epoch流程统一清整个Module平均窗口。

## 6. 快速功率保护

### 6.1 Vest与硬件前提

由于非投切电源存在爬坡速率硬约束，业务突发大功率时实际供电可能尚未达到需求电压，造成低漏压下的射频性能恶化和ACLR风险。为此进行快速数字功率回退保护。

`Vest = min(Vcmd, VcmdPrev)`。

Vcmd和VcmdPrev表示最近两次命令状态；其中满窗周期内若某路活跃Vdd无需下发新命令，硬件爬坡已完成，需自动将 `VcmdPrev` 同步为 `Vcmd`（见§8.3），避免 `Vest` 在升压稳态下长期滞留于旧低压。通过这种方式简化电压预测环节，不进行实际电压回读。

算法层负责：计算目标电压→调用AvsBus→接口成功后提交Vcmd/VcmdPrev，不跟踪电压实际到达状态，下发就认为生效。硬件/平台保证avsbus命令执行、电压转换精度、功率回退先于降压生效，以及多电源调节时序要求。

Epoch重置后，系统先恢复并确认BaseVoltage生效，随后`Vcmd=VcmdPrev=BaseVoltage`，因此Vest重新从BaseVoltage建立，不继承旧命令历史。

### 6.2 安全电压表

**每Vdd×每BG独立**配置固定20个`(BackoffDb0p01, VoltageMv)`节点；首回退为0、回退严格递增，电压为正且单调不升。节点间采用分段线性插值。

正查（回退→安全电压）：安全电压**向上取整**至Mv，避免低估最低安全电压。反查（Vest→最小必要回退）：必须**向上取整**，保证不低估安全要求；平坦段反查取满足条件的最小回退（段起始回退），避免除0。

| 节点/输入 | 结果 |
| --- | --- |
| 节点(0,50000)、(100,49000)、(200,48000)（Db0p01） | 对应0、1、2 dB |
| 正查130（1.3 dB） | 48700 Mv |
| 48000 Mv反查 | 200（2 dB） |
| 50000 Mv（表最高电压）反查 | 0（无需回退） |

回退超过末节点时按末节点电压保守返回SATURATED，不外推更低电压；该Vdd反查失败（Vest低于表最低电压）只锁存`FAULT_VEST_BELOW_MIN`与`FaultVddMask`、跳出本Vdd×BG的回退计算（不阻断其他Vdd/BG照常执行快速保护），**跳出后由系统保护方案兜底接管**。Vest高于最高电压时返回表内最小必要回退。

### 6.3 触发与回退

VreqSafe由`protectDb0p1 = symbolBackoff + delta1 + ratedStaticPowerDiff`正查；RequiredBackoff由Vest反查（结果ceil转Db0p1）。

触发条件为：

```text
VreqSafe > Vest 且 needed > 0（严格大于且存在实际回退缺口时触发，触发即刷新Hold=5；等号不触发）

```

PowAdj计算：

```text
needed = max(RequiredBackoff - protectDb0p1, 0)
limit  = 产品最大回退(ProductPwrProtectMax,Db0p01) + 平台最大回退(PlatformPwrProtectMax,Db0p01)，ceil转换为Db0p1
         （业务口径：基线（产品）+ 余量（平台）叠加）
request = 触发 ? min(needed, limit) : 0 （超limit钳位并锁存FAULT_PROTECT_LIMIT）

```

各BG独立计算、独立决策，仅对本BG关联的多个Vdd请求取max；共享Peak的多个BG各自独立执行，不跨BG传播、不合并请求；每个BG只写自己的cmbSrcChanId（即PowAdj索引p）。回退能力不足（needed超limit）属于安全保证违例：锁存故障并钳位到limit下发，由CPU处理异常来源。

### 6.4 保持与退出

| 条件 | 当前执行值（Current）及保持计数（Hold） |
| --- | --- |
| 有触发（VreqSafe > Vest 且 needed > 0） | Hold=5，执行值max(Current,Request)只增不减 |
| 无触发且Hold>0 | 每有效判断减1，未归零时保持执行值 |
| 全部关联触发解除且Hold归零 | 写0退出；即第5次连续无触发判断释放 |
| 输入未知（该BG统计无效） | 该BG不执行保护判断，执行值和Hold保持（不刷新也不递减） |

保持计数跨调用持久化。统计无效的BG不参与本轮保护判断，因此既不会刷新Hold，也不会递减Hold；其执行值维持上一轮结果，待统计恢复有效后再继续判断。

PowAdj软件语义：Request表示本轮算法请求；Value表示计划目标；Current表示硬件回退接口成功执行后的软件记录。目标变化时只有硬件回退写成功后才提交新的Current；若目标未变化，仅Hold变化可独立提交Hold。

PowAdj调整和调压独立处理，功率回退不影响上下调压。

## 7. 调压需求与约束

### 7.1 1D/2D 调压表结构与查表

**表结构**：

* **1D表**：15节点×5 Vdd列。节点i回退坐标 `backoff[i] = i * delta[bg]`；`delta`来自功放配置表功率回退间隔（每CH×BG独立、Db0p1、下界≥10=1dB）；电压为正整数，不约束单调性。
* **2D表**：5×5网格×5 Vdd列，行优先存储`i=g*5+n`。两输入BG各用本BG的delta：`backoff1[g]=g*delta[bg0]`（组间/x轴），`backoff2[n]=n*delta[bg1]`（组内/y轴），delta下界≥20=2dB；电压为正整数，不约束单调性。
* 加载时仅加载`chVddMask`标记的Vdd列，避免未使用列未配置导致整体失败。

**查表规则**：

* **1D**：线性插值（电压差用S64有符号差承载，LUT不约束单调性、相邻升/降沿无下溢），电压向上取整；**当 `backoff == 0` 时直接取节点 0（防止 `i - 1` 下溢）**；其余区间定位 `i = ceil(backoff / delta)`；超末节点钳位末点返回SATURATED（末节点即最大回退档，不依赖"最低电压"假设）。
* **2D**：双线性插值（先组内/y轴再组间/x轴，两轴插值顺序不影响结果）。边界处理：单维超界钳位到末行/末列仅沿另一轴插值；两维同时超界取角点(M,N)；不外推。输出同一电压写入两个BG槽位供温补叠加。

按Channel有效BG数选择查表：0个BG不产生需求，1组所有关联Vdd调用1D调压表，2组所有关联Vdd调用2D（Main和Peak一致）；本版BG上限2，不存在3组场景。BG编号显式传入，不假设连续。禁止用两个1D结果取max替代2D。

### 7.2 峰均转换

窗口满后，delta0Avg叠加delta1、delta2、ratedStaticPowerDiff得到lutBackoff。delta2使用本BG的峰均K/B（CH×BG维度、Db0p001精度、0<=K<=1、B>=0校验）对delta0Avg直算：

```text
delta2[Db0p1] = max(floor((KDb0p001 × avgBackoffDb0p1 − BDb0p001×10) / 1000), 0)
delta2 = min(delta2, 峰值优化量软件配置值)

```

乘加运算须先升宽至S64防溢出，除法向下取整（保守方向）。降额不修改LUT、不叠加BaseVoltage；delta2只用于调压、仅窗口满后计算。

### 7.3 先补偿后汇聚

**机制说明**：温补和特殊电压偏移合并在同一配置项（s32有符号Mv）中，从两个视角描述：

1. **配置侧（CPU周期刷新）**：
* 通道级温度传感器上报温度数据
* 系统软件遍历所有通道进行统计
* **按CH×BG×Vdd维度转换并汇总**温补电压
* 写入温度补偿配置`TempOffset`


2. **执行侧（Xhac实时读取）**：
* RISC-V软核（Xhac）**在窗口满后 Phase 3 生成调压需求时读取**；平均窗口长度由`sys_vdd_adj_period`配置，单位为有效Symbol个数，不换算时间
* 直接读取CH×BG×Vdd维度的温补偏移`TempOffset`并叠加



每个有效BG需求先计算：

```text
Vbg = Vlut + TempOffset[CH,BG,Vdd]   （温补后必须为正，否则拒绝）

```

每个Channel独立解算；同一Vdd被多个Channel关联时，取各Channel需求电压的最大值作为该Vdd的候选。

### 7.4 常规约束

`StepRequested = vcmdCandidate − Vcmd`，保留约束前原始值。常规处理顺序（方案A）：

```text
1. 原始步进与Module小步进判断
2. VGA约束
3. 常规配置范围 [adj_lower, adj_upper] 钳位（得到合法期望步进 stepFeasible）
4. 单步上限 single_adj_upper 截断（得到 stepLimited）
5. 相关联合集合等比例缩小（在联合约束前）

```

1. **小步进放弃**：全Module所有Vdd的`|StepRequested|`均小于各自`single_adj_lower`时直接退出本次常规调压（不再继续联合边界检查）；按§8.3同步所有活跃Vdd的`VcmdPrev = Vcmd`后返回NOT_READY。
2. **VGA**：采用Channel余量**严格大于**Module门限才允许降压；当前Channel不允许下调压时，其关联的所有共享Vdd均不能下调压，进而其他允许下调压的Channel由于Vdd共享也不能下调压；升压不限制。VGA不允许降压时负步进钳0。
3. **常规配置范围**：候选钳位到`[adj_lower, adj_upper]`，得到合法期望步进 `stepFeasible`；下限>上限返回CONSTRAINT_CONFLICT。
4. **单步上限**：`single_adj_upper`对正负步进同限，对 `stepFeasible` 截断得到 `stepLimited`。
5. **等比例缩小（仅单步上限触发 + 同向门控）**：
* 仅存在联合关系的Vdd构成同一相关集合（如关联关系为1-2、0-2则0、1、2为同一集合；仅1-2则0不参与），无关Vdd不强制同比例。
* **零步进豁免**：`stepFeasible == 0` 的成员（含已贴死上下限、VGA禁降归零或目标无变化）不参与比例计算、不做除法，不拖累同组其他成员。
* **同向门控**：仅当集合内所有 `stepFeasible != 0` 的成员调压方向一致（全升压或全降压）时执行等比例缩小；若集合内存在异向调压（一路升压、一路降压），升压成员不参与缩小，避免降压受限拖死升压。
* **比例计算与缩放**：对参与缩放的成员计算 `ratio = |stepLimited| × 10000 / |stepFeasible|`（Q10000定点，U64承载，逐成员向下取整），取集合内共同最小比例 `minRatio`；若 `minRatio < 10000`，统一应用到参与成员：`stepScaled = stepFeasible × minRatio / 10000`（向零/向下取整，缩放方向必须一致且幅值不超过 `|stepLimited|`）。



### 7.5 联合约束最后执行

X是约束来源，Y是受约束电源，即Y依赖X：

```text
KLower × X + BLower <= Y <= KUpper × X + BUpper

```

联合K/B为s32有符号整数：K精度0.01（无量纲，实际Kreal=K/100）、B精度**0.01Mv**（实际Breal=B/100 Mv）；换算除以100时下界Ceil、上界Floor；乘加以S64宽中间量计算，`(S64)K×X`在S32×U32值域上界下不溢出。

使能方式：`JOINT_ENABLE_GROUP1`/`JOINT_ENABLE_GROUP2`分立使能（bit0之外必须0）。校验：X/Y必须为活跃Vdd、不相等、同一Vdd不得重复作X、X与Y集合不相交（禁止级联）。最多2组关系；A依赖B、C时：Group1配置X=B,Y=A；Group2配置X=C,Y=A。

X先应用自身静态边界后作为约束输入。同一Y多个上界取min、多个下界取max，适用的静态joint上下界（`joint_adj_lower/upper`）也参与归约；联合可行域为U32域（静态u32界与s32关系界合并，合并经S64临时宽算、`JointLower>JointUpper`无解在落回U32前判定），无U32→S32中转反号风险。`JointLower>JointUpper`返回JOINT_INFEASIBLE。可行区间内：

```text
Yfinal = min(max(YbeforeJoint, JointLower), JointUpper)

```

最终值低于常规配置下限、VGA不允许降压方向或超出单步上限返回CONSTRAINT_CONFLICT；联合下限抬升候选越过常规配置上限时不按原上限回压；有步进才置`vddSendMask`位。

示例：A→C、B→C两组关系时，由A、B分别计算C的上下界，上界取min、下界取max得[Cmin,Cmax]；C候选在区间内取本身，否则取边界。

## 8. 初始化、Epoch与下发

### 8.1 初始化与配置变更

首次启动必须由CPU触发Epoch流程完成配置/拓扑校验，然后初始化：

```text
Vcmd = VcmdPrev = BaseVoltage

```

同时清Module全部平均状态（Sum/Count）、PowAdj状态（Value/Current/Hold/Owner）与故障锁存。

Epoch及安全退出流程见§3.3。

`RUNTIME_INITIALIZED=1`且`MAP_VERSION`匹配时主流程可用。

### 8.2 发送前占位与门控

发送前不再重复执行保护计算，`EtAdjProtectBeforeSend`当前仅做预留占位（无操作）。当前Symbol的保护已由Phase2按当前Vest完成，AvsBus下发即生效，下一Symbol的Phase2会基于新的Vest重新保护。

发送门控以Module为范围：全部Vdd先完成计算、查表、约束、回退写入及发送准备（校验`RUNTIME_INITIALIZED`、`sendMask`内候选电压>0）。**任一参与Vdd前置处理失败，本批所有Vdd均不下发。** 小步进放弃、目标不变、窗口未满是正常无发送，不锁存故障、不等同失败。已写的PowAdj不回滚。

### 8.3 命令历史提交

算法层不跟踪硬件实际到达状态。AvsBus接口成功返回即认为本次命令提交成功（下发即成功，无Pending/回执状态机）；平台适配层负责Mv→8mV/LSB换算。

* **实际下发的 Vdd（在 `vddSendMask` 内）**：
```text
VcmdPrev = old Vcmd（变化才写）
Vcmd     = sent voltage

```


并仅随实际下发的关联Vdd提交对应CH×BG×Vdd的`BACKOFF_HIS`（valid-mask读一次、变化才写）。
* **满窗无需调压的活跃 Vdd（不在 `vddSendMask` 内）**：
包括目标电压不变、被VGA禁降、以及全Module小步进放弃（`NOT_READY`）等无需发送命令的场景，**均自动将 `VcmdPrev` 同步为 `Vcmd`（变化才写）**，不更新 `BACKOFF_HIS`。此举保证稳态下 `Vest = min(Vcmd, VcmdPrev)` 及时收敛至当前电压，避免长期滞留于旧低压。

若AvsBus平台接口本身返回失败，按平台IO错误处理，本版不增加Pending、到达确认或自动回滚状态机。

Epoch重置不使用旧命令历史，新Epoch在系统确认BaseVoltage生效后重新初始化Vcmd/VcmdPrev。

## 9. 异常锁存与恢复

| 状态字段 | 写入方 | 位定义 |
| --- | --- | --- |
| EtAdjFaultStatus | XHAC | bit0：Vest低于安全表最低电压；bit1：允许回退能力不足；其余保留 |
| EtAdjFaultVddMask | XHAC | bit0..4对应Vdd0..4，多路按位或 |

安全保证违例先按位或锁存原因及电源掩码（不清除已有锁存），锁存不阻断其余正常路径（反查失败仅跳出对应Vdd×BG，交由系统保护方案兜底）。FaultStatus非0时，普通调用不自动清除；**仅Epoch流程清除**，清除不做安全复核，若底层条件仍违例，下一次保护阶段会重新锁存。