# Flowchart

流程图内容结构：操作起点、操作步骤、条件分支、结束结果。正文补充业务规则与待确认事项。

先判断每张图的必要性。每张图只回答一个具体的业务或交互问题；关键条件导致不同结果、角色交接、状态变化影响后续操作或容易误解的顺序，才值得画。用一句话或一张规则表能说清楚，就不画图。不按模块、页面、功能清单逐个配图，不默认加总览，不凑图数或节点数。删掉后不影响理解或误操作风险的图和节点应删除。

进入页面、读取数据、选择记录、普通增删改查等通用步骤不单独画图；通用异常集中说明，不在每个模块重复展开。例如“整表编辑期间需先完成编辑，才能新增、移动或删除”用一句规则即可，不展开为“进入固定资产→读取资产与工作表→数据是否可正常操作”。这只是取舍示例，具体业务限制必须有材料依据。保留会影响业务结果的关键条件和失败去向，不用“停止操作或仅查看”等含糊结果代替明确规则。无需成图时按本轮协议提供文字说明和业务规则。

回答“先做什么、满足什么条件、接下来做什么、最后得到什么结果”。动作节点以业务动词开头，例如“选择车辆”“填写资料”“保存车辆”；判断节点写出具体条件。箭头表示操作先后，每个条件出口说明去向，未满足条件时必须结束或返回补充操作。只画业务材料能确认的分支，不为了使用菱形而编造判断。

一个有明确起点与结果的用户任务对应一条主流程，模块名作为步骤所在业务的补充说明。模块分组、包含和依赖关系应放在架构图中。参考旧架构图时，保留业务事实，并根据材料重新梳理动作、条件和结果，不能只把模块用箭头串起来。

**Best for:** decision logic, algorithms, user-facing branching flows ("Should I…?"), onboarding routing, support-triage trees.

## Layout conventions
- Shape carries type, not color:
  - **Oval** (`rx=20`) — start / end
  - **Rectangle** (`rx=6`) — step / action
  - **Diamond** — decision (≤3 exits)
  - **Small filled ink dot** (`r=4`) — merge point where branches rejoin
- Flow runs top→down. From a diamond, conventional exits: Yes to the right, No below — but label every outgoing arrow regardless.
- Use coral on the happy path *or* on the single most consequential decision — never on every decision.
- If two arrows must cross, use a small arc jump on one so the crossing is readable.

## Anti-patterns
- Using fill color to signal node type (shape does that).
- Decision diamond with 4+ exits — refactor into nested diamonds.
- Unlabeled decision branches.

## Examples
- `assets/example-flowchart.html` — minimal light
- `assets/example-flowchart-dark.html` — minimal dark
- `assets/example-flowchart-full.html` — full editorial
