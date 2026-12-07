# 最近邻 Tie-break 与最大距离诊断报告

- 项目：`d3-quadtree` 3.0.2（工作区 `/srv/fb2/feng0732/0493-d3-quadtree-3-7a543de9`，分支 `task/493`）
- 诊断对象：`src/find.js` 导出的 `quadtree.find(x, y, radius)`（最近邻查询）
- 日期：2026-12-07
- 验证方式：`node diagnosis/repro.mjs` 全部断言通过（实录见 `diagnosis/repro-output.txt`）；`node_modules/.bin/vitest run` 全量 **14 个测试文件 / 74 个测试全部通过**（含新增 `test/nearest-tie-diagnosis-test.js` 4 项表征测试）；`eslint` 退出码 0。
- 本次只新增诊断产物与表征测试，**未修改 `src/` 任何源码**，也未提交 git。

---

## 1. 结论速览

| 问题 | 结论 |
|---|---|
| 两个或多个候选等距时按什么规则选？ | **没有值级/身份级 tie-break**。规则是“沿 `find()` 的确定性栈遍历顺序，第一个通过严格更近测试 `d2 < radius` 的候选”。首个获胜者立刻把阈值收缩为自己的 `d2`，此后所有**等距**候选因严格 `<` 全部被丢弃。 |
| tie-break 稳定吗？ | 对**同一棵树、同一个查询参数**是确定性的（重复调用结果与访问顺序一致，且 `find` 只读、不改树）；但赢家**不是稳定语义**：它随树形状/插入顺序、覆盖范围（`cover` 倍增）、查询点相对各层中点的象限（closest-first swap，中线用 `>=` 归右上）而变。实测同一棵树、同一对等距候选，仅把查询沿中垂线移动，赢家就翻转；反转重合点的插入顺序，赢家也翻转。 |
| 最大距离的边界距离包含吗？ | **候选比较层不包含精确边界**：`radius` 先平方成 `r²`，接受条件是严格 `d2 < r²`；候选距离恰好等于 `radius` 时被拒绝，若无更近者则 `find` 返回 `undefined`。`radius = 0` 时连查询原点上的重合点也被排除。**剪枝层则包含边界接触**：AABB 相交判定只用严格间隙（`>` / `<`），四边相等都不剪枝——所以边界候选会被实际访问，再在比较层被拒。 |
| 坐标访问器返回非有限值时调用方看到什么？ | 查询期访问器返回 `NaN`/`undefined`/非数字串（一元 `+` 得 `NaN`）：该点 `d2 = NaN`，比较恒假，**被静默跳过**；只有它一个候选时调用方得到 `undefined`，**不抛异常**，树状态不被破坏；同次查询若有有效候选则返回有效赢家。返回 `±Infinity`：`d2 = +Infinity`，即使 `radius` 缺省为 `Infinity`，`Infinity < Infinity` 仍为 `false`，同样跳过。访问器**自己抛异常**时，`find` 无 `try/catch`，异常原样穿透给调用方。查询坐标本身是 `NaN` 时剪枝比较全部为假 → 全树遍历后返回 `undefined`。 |
| 根因是不是性能问题？ | **不是。** 异常选择/空结果的根因是 `src/find.js:60` 的严格谓词与 `src/find.js:29-33,40-52` 的遍历序裁决；下面的最小输入每次只访问 1–2 个叶子。唯一“看起来像性能问题”的场景是非有限值使阈值永不收缩、剪枝失去收紧依据而退化为全遍历——根因是比较语义 + 缺少有限性校验，可用“叶子访问计数”与真正的遍历性能问题区分。 |
| 相邻高危项（构造期） | 构造/`addAll` 时坐标为 `±Infinity` 不会被 `isNaN` 过滤，`src/cover.js` 的倍增循环永不终止并持续分配四叉数组链，实测挂起并 OOM（限 256 MB 堆约 1.5 s 崩溃，退出码 134）。`NaN` 点则在 `src/add.js:8` 与 `addAll` 中被安全忽略。复现：`timeout 10 node --max-old-space-size=256 diagnosis/nonfinite-insert.mjs`。 |

---

## 2. 如何按树形输入复现

### 2.1 一键脚本（零依赖，直接 import 源码）

```bash
cd /srv/fb2/feng0732/0493-d3-quadtree-3-7a543de9
node diagnosis/repro.mjs          # 末尾打印 ALL CHECKS PASSED
node diagnosis/repro.mjs | tee diagnosis/repro-output.txt
```

脚本对每个结论都有 `assert`，并通过包装 `tree.x/y` 访问器记录 `find()` 实际评估叶子的**精确顺序**（`_x` 是每个叶子最先被读取的访问器）。

### 2.2 走项目自带测试运行器

```bash
node_modules/.bin/vitest run test/nearest-tie-diagnosis-test.js
# 或全量：node_modules/.bin/vitest run
```

既有 `test/find-test.js:16-25` 已用 `±1e-6` 的 epsilon 固化“边界**附近**”的行为（`20*Math.SQRT2 + 1e-6` 返回点、`- 1e-6` 返回 `undefined`），但**没有覆盖距离与 radius 精确相等**这一情形——本报告的用例 A 正好补上。

### 2.3 四个最小树形输入一览

| 用例 | 树形输入（数据 / 查询 / radius） | 预期（实测） |
|---|---|---|
| A 精确边界 + 等距 | 点 `P=(4,3)`、`Q=(3,4)`；查询 `O=(0,0)`；`radius=5`（两者 `d2` 都恰为 `25=5²`） | `find(0,0,5) === undefined`，叶子访问序 `P > Q` |
| A′ 边界外一点点 | 同树；`radius=5+1e-9` | 返回首访者 `P`；`Q` 等距被拒 |
| B 同树查询翻转 | 先 `quadtree().extent([[0,0],[3,3]])`（落成 `[[0,0],[4,4]]`），加 `A=(0,3)`（根象限 2）、`B=(3,2)`（根象限 3） | `find(1,1)` → `A`（序 `A>B`）；`find(2,4)` → `B`（序 `B>A`）；两次 `d2` 都为 5 |
| C 重合点 + 插入序 | 同坐标 `(0,0)` 的 `first`、`second` 按序插入 | `find(0,0)` → `second`（链头=最后插入）；反转插入序 → `first`。`find(0,0,0)` → `undefined` |
| D 非有限访问器 | 正常建棵后把 `x` 访问器换成 `() => NaN` / `() => Infinity` / 条件 NaN / 抛错 | 见 §5 行为表；全 NaN 的 4 叶树 `find(0.5,0.5)` 访问 4 个叶子并返回 `undefined` |

---

## 3. 查询路径机制：剪枝 → 入栈排序 → 候选比较

`src/find.js` 全文仅 70 行，状态只有三个“界”：搜索盒 `[x0,x3] × [y0,y3]`（注意 `x0/y0` 是 min、`x3/y3` 是 max）、平方阈值 `radius`、当前最优 `data`。

### 3.1 radius 的双重身份（理解边界结论的关键）

```js
// src/find.js:18-24
if (node) quads.push(new Quad(node, x0, y0, x3, y3)); // 根 Quad 用树的 extent
if (radius == null) radius = Infinity;                 // null/undefined → 无限半径
else {
  x0 = x - radius, y0 = y - radius;                    // ① 先用“线性半径”建查询盒
  x3 = x + radius, y3 = y + radius;
  radius *= radius;                                    // ② 再把同一变量改成“平方阈值”
}
```

随后在叶子命中时（`src/find.js:60-64`）：

```js
if (d2 < radius) {
  var d = Math.sqrt(radius = d2);   // ③ radius 被复用为“当前最优 d2”，
  x0 = x - d; y0 = y - d;          //    搜索盒收缩为以最优距离为半边长的 AABB
  x3 = x + d; y3 = y + d;
  data = node.data;
}
```

即 `radius` 一个变量先后承载：**用户最大距离的平方上限** → **当前最优候选的 `d2`**。两处判定都用同一个严格运算符 `<`。

### 3.2 剪枝：边界接触不剪（闭区间 AABB）

```js
// src/find.js:29-33（赋值同时完成“取出当前 Quad  bounds”）
if (!(node = q.node)
    || (x1 = q.x0) > x3   // 该象限 minX > 搜索盒 maxX 才剪
    || (y1 = q.y0) > y3
    || (x2 = q.x1) < x0   // 该象限 maxX < 搜索盒 minX 才剪
    || (y2 = q.y1) < y0) continue;
```

四个条件全是**严格分离**测试：`q.minX === box.maxX`（边界相切）时 `>` 为假，象限保留。因此剪枝层对距离边界是“包含接触”的。被剪的只是与搜索盒**有严格间隙**的象限。

不变量（可由代码推出）：任何距离当前阈值 `b` 更近或恰好等于的点，其坐标必落在以查询点为中心、半边长 `√b` 的 AABB 内或边界上；包含该点的象限 AABB 不可能与搜索盒严格分离，所以**所有全局最近候选所在的叶子都不会被剪枝跳过**。

### 3.3 遍历顺序：固定压栈序 + 最近象限先弹

内部节点二分后按固定顺序压栈（`src/find.js:40-45`）：

```js
quads.push(
  new Quad(node[3], xm, ym, x2, y2), // 先压 node[3]（右上）
  new Quad(node[2], x1, ym, xm, y2), //      node[2]（左上）
  new Quad(node[1], xm, y1, x2, ym), //      node[1]（右下）
  new Quad(node[0], x1, y1, xm, ym)  // 后压 node[0]（左下，栈顶）
);
// 最近象限优先：
if (i = (y >= ym) << 1 | (x >= xm)) {       // 注意中线用 >=，边界点归上/右
  q = quads[quads.length - 1];
  quads[quads.length - 1] = quads[quads.length - 1 - i];
  quads[quads.length - 1 - i] = q;
}
```

栈是 LIFO，不做 swap 时子象限弹出序为 `node[0] → node[1] → node[2] → node[3]`。swap 把“查询点所在象限”的 Quad 换到栈顶。设当前层中点为 `(xm, ym)`，掩码 `i = ((y>=ym)<<1) | (x>=xm)`，则该层四个子节点的**实际弹出优先级**为：

| 掩码 `i` | 查询点位置（`>=` 使中线归入上/右） | 弹出的 node 索引序 |
|---|---|---|
| 0 | `x < xm 且 y < ym`（左下） | `[0, 1, 2, 3]` |
| 1 | `x >= xm 且 y < ym`（右下） | `[1, 0, 2, 3]` |
| 2 | `x < xm 且 y >= ym`（左上） | `[2, 1, 0, 3]` |
| 3 | `x >= xm 且 y >= ym`（右上，含正好压中线） | `[3, 1, 2, 0]` |

掩码编码与 `src/add.js:31-33,44-46` 建棵时的象限编码完全一致（`bottom<<1 | right`），所以树的几何归属与查询排序对得上。该排序在**每一层**都会发生，且栈里混着不同深度的 Quad，最终叶子评估序是这条规则在整棵树上的 DFS 展开。

### 3.4 候选比较：严格改进，等距不替换

```js
// src/find.js:57-65
var dx = x - +this._x.call(null, node.data),   // 访问器结果经一元 + 转数值
    dy = y - +this._y.call(null, node.data),
    d2 = dx * dx + dy * dy;
if (d2 < radius) { ... data = node.data; }
```

要点：

1. 只比较平方距离，不开方（获胜后才 `Math.sqrt` 一次用于收缩盒子）。
2. 谓词是**严格 `<`**：等于当前阈值（无论是用户上限还是已找到的最优）一律不接受。
3. `data` 只在通过测试时赋值，没有任何并列时的次级比较（无 id、无插入序号、无坐标字典序）。
4. 叶子若是重合点链表的链头，`find` **只评估 `node.data`，不沿 `node.next` 走**（`src/find.js:55` 注释 “Visiting coincident points isn’t necessary!”）；链表遍历只出现在 `src/data.js:4` 与 `visit` 体系里。而重合点插入时新点成为链头（`src/add.js:39`：`leaf.next = node ... tree._root = leaf`），即**最后插入的重合点代表整组**。

---

## 4. 最小树形输入与实测

以下输出均来自真实 `src/find.js`（`diagnosis/repro.mjs` 实录，括号内为断言）。

### 用例 A —— 两个等距候选 + 最大距离恰好等于等距距离（核心）

```js
import {quadtree} from "./src/index.js"; // 或 "d3-quadtree"（vitest 别名指向 src）

const P = (id, x, y) => ({id, x, y});
const q = quadtree(
  [P("P", 4, 3), P("Q", 3, 4)],
  d => d.x,   // 自定义对象访问器；默认访问器是 d => d[0] / d => d[1]
  d => d.y
);
q.extent();            // [[3,3],[5,5]]（addAll 由点范围 cover 倍增得到，中点 (4,4)）
q.root();              // [0:∅ | 1:{P(4,3)} | 2:{Q(3,4)} | 3:∅]

q.find(0, 0, 5);       // 距离：P: 4²+3²=25；Q: 3²+4²=25；radius²=5²=25
q.find(0, 0, 5 + 1e-9);// 阈值平方略大于 25
q.find(0, 0);          // 无 radius（= Infinity）
```

路径追踪（`find(0,0,5)`）：

1. 半径盒 `[-5,-5]×[5,5]`，阈值 `radius=25`；根 Quad 边界 `[3,3,5,5]` 与盒重叠，不剪。
2. 根中点 `(4,4)`；查询 `(0,0)` 得掩码 `i=0`，不 swap；弹出序中 `node[1]=P` 的 Quad `[4,0,5,4]` 先于 `node[2]=Q` 的 Quad `[0,4,4,5]`。
3. P 的象限与收缩前半径盒：`q.minX=4 > 5?` 否；`q.minY=0 > 5?` 否；`q.maxX=5 < -5?` 否；`q.maxY=4 < -5?` 否 → **访问 P**；`d2=25`，`25 < 25` 为假 → 拒绝，阈值与盒不变。
4. Q 的象限同理**不被剪枝**（其中 `q.minY=4` 与盒 `maxY=5`、`q.maxX=4` 等均为严格不等关系）→ **访问 Q**；`d2=25 < 25` 为假 → 拒绝。
5. 栈空，`data` 从未赋值 → 返回 `undefined`。

实测转录（`diagnosis/repro-output.txt` S1）：

```text
[S1] exact boundary: two equidistant points at distance 5, radius=5
  extent = [[3,3],[5,5]]  (midpoint 4,4)
  root   = [0:∅ | 1:{P(4,3)} | 2:{Q(3,4)} | 3:∅]
  find(0,0,5)        -> undefined   leaf-order: P(4,3) > Q(3,4)
  find(0,0,5+1e-9)  -> P(4,3)   leaf-order: P(4,3) > Q(3,4)
  find(0,0) [no r]  -> P(4,3)   leaf-order: P(4,3) > Q(3,4)
    assert OK: radius === tie distance excludes BOTH boundary candidates (undefined)
    assert OK: radius strictly greater than tie distance keeps first-visited tie winner P
    assert OK: no radius: first-visited tie candidate P wins, Q is tie-rejected
```

**边界结论**：精确等于最大距离的候选在比较层被排除；而把半径放宽任意微小量（或不传半径）后，遍历先到的 P 成为赢家，等距的 Q 在 P 把阈值收缩到 `25` 后被同一严格谓词拒绝。

浮点注记（避免复现时被 ULP 误导）：本例刻意选用整数勾股数 `(3,4,5)`，使 `r=5` 时 `r*r===25`、两个 `d2` 也都是精确整数 25，结论不依赖浮点舍入。若反过来用 `Math.sqrt(25)` 以外的无理距离构造，例如传 `radius = Math.sqrt(5)`，则 `Math.sqrt(5)**2 === 5.000000000000001`（`Math.SQRT2**2 === 2.0000000000000004`），代码对参数再平方一次会让“数学上的精确边界”多出 1 ULP 而被纳入；反之 `(5+1e-9)**2 = 25.00000001 > 25` 稳定纳入。既有测试用 `±1e-6` 余量正是为了绕开这层舍入。

### 用例 B —— 同一棵树、同一对等距候选：查询沿中垂线移动，tie 赢家翻转

```js
const q = quadtree(undefined, d => d.x, d => d.y).extent([[0, 0], [3, 3]]);
// extent([[0,0],[3,3]]) 经 cover 倍增后实际落成 [[0,0],[4,4]]，中点 (2,2)
q.add({id: "A", x: 0, y: 3});   // 相对中点：x<2, y>=2 → 根 node[2]
q.add({id: "B", x: 3, y: 2});   // 相对中点：x>=2, y>=2 → 根 node[3]（y 恰压中线，>= 归此格）

q.find(1, 1);  // 到 A：(1-0)^2+(1-3)^2 = 1+4 = 5；到 B：(1-3)^2+(1-2)^2 = 4+1 = 5
q.find(2, 4);  // 到 A：(2-0)^2+(4-3)^2 = 4+1 = 5；到 B：(2-3)^2+(4-2)^2 = 1+4 = 5
```

路径差异：

- `Q1=(1,1)` 对根中点 `(2,2)` 得掩码 `i=0`，不 swap；弹出序 `[0(空),1(空),2=A,3=B]` → **先访问 A**，A 以 `d2=5 < Infinity` 获胜并收缩盒子；B 随后被访问但 `5 < 5` 假 → 返回 **A**。
- `Q2=(2,4)` 得掩码 `i=3`（`x=2` 压中线按 `>=` 计右位），swap 把栈底槽位的 `node[0]` Quad 与栈顶槽位的 `node[3]=B` Quad 交换，弹出序变为 `[3=B,1(空),2=A,0(空)]` → **先访问 B** → 返回 **B**；A 等距被拒。

实测转录（S2）：

```text
[S2] same tree, same tie pair, query moves on the bisector -> winner flips
  extent = [[0,0],[4,4]]  (midpoint 2,2)
  root   = [0:∅ | 1:∅ | 2:{A(0,3)} | 3:{B(3,2)}]
  Q=(1,1) d2(A)=5 d2(B)=5 mask=0 -> winner A(0,3)   leaf-order: A(0,3) > B(3,2)
  Q=(2,4) d2(A)=5 d2(B)=5 mask=3 -> winner B(3,2)   leaf-order: B(3,2) > A(0,3)
    assert OK: Q1=(1,1): traversal reaches A (cell 2) before B (cell 3)
    assert OK: Q2=(2,4): closest-first swap puts B (cell 3) first
    assert OK: S2 replay is deterministic for each fixed query
    assert OK: S2 flip is unchanged when an explicit generous max radius is set
```

`qf.find(1,1,100)` 与 `qf.find(2,4,100)` 分别仍返回 `A`、`B`——即“等距 + 显式最大距离”组合下，只要上限不卡在等距距离的精确边界，tie 顺序规则与无 radius 时完全一致；精确卡在边界则走用例 A 的排除路径。

这证明 tie 选择是**遍历路径的函数**，而非候选自身的稳定属性：距离完全相同、树完全相同，仅查询点在中垂线上移动（改变最近象限排序掩码），返回身份即翻转。`diagnosis/discover.mjs` 对 `span=4/8` 的整数树做了穷举，7736 个等距观测中有 692 对树出现这种翻转，用例 B 是其中最小的一组（坐标均在 `[0,3]`、`d2=5` 精确相等）。

补充：同一对逻辑点若改用构造器 `quadtree([A,B], ...)` 由 `addAll` 自行推断范围，extent 会变成 `[[0,2],[4,6]]`（中点 `(2,4)`），根象限归属变为 `A→node[0]、B→node[1]`；上述两个查询下赢家仍分别为 A、B（`Q2=(2,4)` 恰好压新中点，掩码 3 把 B 换到栈顶）。说明**建棵路径/extent 变化会改变内部顺序**，但“首访者胜”的规则不变。

### 用例 C —— 完全重合候选：只评估链头，插入顺序决定赢家

```js
const q1 = quadtree(["first", "second"].map(id => ({id, x: 0, y: 0})),
                    d => d.x, d => d.y);
q1.root();            // {second → first}：根叶子 data=second，.next 指向 first
q1.data().map(d=>d.id); // ["second","first"]（data() 才沿链遍历）
q1.find(0, 0).id;     // "second"

const q2 = quadtree(["second", "first"].map(id => ({id, x: 0, y: 0})),
                    d => d.x, d => d.y);
q2.find(0, 0).id;     // "first" —— 仅反转插入顺序，tie 赢家翻转

q1.find(0, 0, 0);     // undefined：d2=0，但 0 < radius(=0) 为假
q1.find(0, 0, 1e-12).id; // "second"：0 < 1e-24 为真
```

实测转录（S3）：

```text
[S3] coincident candidates: only the chain head is evaluated
  insert [first, second] root chain: {second → first}  data() order: second → first
  find(0,0) -> second (head = last inserted)
  insert [second, first] root chain: {first → second}
  find(0,0) -> first (insertion order reversed -> winner flips)
  coincident point, find(0,0,0)      -> undefined (radius 0 strict)
  coincident point, find(0,0,1e-12) -> origin
```

含义：距离为 0 的 tie 也受严格边界约束——`radius=0` 表示“最大距离 0”，但连与查询完全重合的点都不满足 `0 < 0`。调用方若用 `find(x,y,0)` 做“精确命中”，在当前实现下永远得到 `undefined`（除非……没有除非，阈值不会被任何点更新，因为没有点能通过第一次比较）。

### 用例 D —— 坐标访问器返回非有限值

```js
// D1 查询期访问器返回 NaN（树用合法坐标建好后再换访问器）
const qn = quadtree([{id:"nan-only", x:1, y:0}], d=>d.x, d=>d.y);
qn.x(() => NaN);
qn.find(0, 0, 10);                 // undefined，不抛异常

// D2 返回 +Infinity
const qi = quadtree([{id:"inf-only", x:1, y:0}], d=>d.x, d=>d.y);
qi.x(() => Infinity);
qi.find(0, 0, 10);                 // undefined
qi.find(0, 0);                     // undefined（radius 缺省 = Infinity）

// D3 一个 NaN 候选 + 一个有效候选
const qm = quadtree([{id:"bad",x:1,y:0},{id:"good",x:0,y:0}], d=>d.x, d=>d.y);
qm.x(d => d.id === "bad" ? NaN : d.x);
qm.find(0, 0, 10).id;              // "good"

// D4 访问器抛错 → 穿透
const qt = quadtree([{id:"thrower",x:1,y:0}], d=>d.x, d=>d.y);
qt.x(() => { throw new Error("accessor-boom"); });
qt.find(0, 0);                      // 抛出 Error: accessor-boom

// D5 查询坐标为 NaN
const qc = quadtree([{id:"c00",x:0,y:0},{id:"c10",x:1,y:0},
                     {id:"c01",x:0,y:1},{id:"c11",x:1,y:1}], d=>d.x, d=>d.y);
qc.find(NaN, NaN);                // undefined；包装计数显示 4 个叶子全部被访问
```

实测转录（S4）：

```text
[S4] accessor returns non-finite values
  NaN accessor, sole candidate, find(0,0,10) -> undefined (no throw)
  +Inf accessor, find(0,0,10) -> undefined  | find(0,0) -> undefined
  all-NaN accessor, 4-leaf tree, find(0.5,0.5) -> undefined; leaf accessor calls = 4 (full traversal)
  mixed [NaN 'bad' @(1,0), valid 'good' @(0,0)] find(0,0,10) -> good
  throwing accessor -> caller observes exception: accessor-boom
  find(NaN,NaN) on 4-leaf tree -> undefined; leaf calls = 4 (pruning disabled by NaN)
```

调用方可见行为汇总：

| 非有限来源 | 中间值 | 比较结果 | 调用方看到 |
|---|---|---|---|
| 访问器返回 `NaN`（含 `undefined`、`"abc"` 等经 `+` 得 NaN） | `dx/dy/d2 = NaN` | `NaN < b` ⇒ `false` | 该点静默跳过；无有效候选 → `undefined`；无异常；树可继续使用 |
| 访问器返回 `+Infinity` / `-Infinity` 坐标 | `d2 = +Infinity` | 对有限 `b` 为假；`b=Infinity` 时 `Infinity < Infinity` 也为假 | 同上 |
| 访问器内部 `throw` | — | `find` 无保护 | 异常原样抛出（调用方需自行 try/catch） |
| 查询参数 `x/y` 为 `NaN` | swap 掩码恒 0；四条剪枝比较均为 `false` | 不剪任何象限；叶子距离全 NaN | 全树遍历后返回 `undefined`（有 radius 时半径盒也是 NaN，同样不剪） |
| 构造期数据/访问器给出 `NaN` | `add.js:8` 与 `addAll` 的 `isNaN` 过滤 | 点不入树 | 建棵正常；全 NaN 时根为 `undefined`、`extent()` 为 `undefined`、`find` 返回 `undefined`（已实测） |
| 构造期给出 `±Infinity` | `cover.js` 倍增循环条件永不满足终止 | 无限分配 `Array(4)` 包装链 | **进程挂起/OOM**，见 §4.1 |

### 4.1 相邻高危项：构造期 Infinity 导致挂起/OOM（容易被误判为性能问题）

`diagnosis/nonfinite-insert.mjs`（输入含 `{x: Infinity}` 的点）在受限环境下：

```bash
$ timeout 10 node --max-old-space-size=256 diagnosis/nonfinite-insert.mjs
[nonfinite-insert] building tree with one Infinity coordinate ...
FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory
...
exit code: 134
```

根因链：`addAll` 仅用 `isNaN` 过滤（`src/add.js:59`，而 `isNaN(Infinity) === false`）→ `cover(Infinity, 0)` 进入 `src/cover.js:24` 的 `while (x0 > x || x >= x1 || ...)`；倍增后的有限 `x1`（2,4,8,…）永远小于 `Infinity`，循环不终止，每轮 `new Array(4)` 并把旧根挂到 `parent[i]` 形成不断加深的链且 `this._root` 不更新（cover 期间根尚为空，`src/cover.js:35` 的回写不触发）→ 内存耗尽。不限堆时约 35 s、增长到 ~4 GB 后 OOM（本次诊断中首次裸跑即复现）。**这是输入有限性/循环终止缺陷，不是四叉树查询性能问题**；它与查询期访问器返回非有限值是两条不同路径——后者在 `find` 内被严格比较天然“挡住”，前者发生在建棵阶段。

---

## 5. 选择规则的精确表述

综合代码与实测，`find(x, y, r)` 的语义可表述为：

1. 若 `r == null`，初始平方阈值 `B = +∞`，初始搜索盒取树 extent；否则 `B = r²`，搜索盒为查询点周围边长 `2r` 的 AABB。
2. 按 §3.3 的栈序遍历所有与当前搜索盒**闭接触相交**的象限；每个叶子读取访问器坐标并计算 `d²`。
3. 仅当 `d² < B` 时接受该叶子：令 `B = d²`、记录 `data`、把搜索盒收缩为查询点周围半边长 `√B` 的 AABB。
4. 返回最后被接受的 `data`；从未接受则返回 `undefined`。

由此得到三个可直接依赖的推论：

- **返回值一定是（有限可计算距离意义下的）全局最近候选之一**；所有全局最近叶子都不会被剪枝（§3.2 不变量）。
- **等距的全局最近集合中，赢家是遍历序最先评估到的那个**；第一个最近点把 `B` 降到 `d_min²` 后，其余等距点全部因严格 `<` 被拒。因此 tie-break 完全由遍历序决定，而遍历序是树结构 + 查询掩码的确定性函数——**可复现但不稳定（无身份键）**。
- **当全局最近距离 `d_min` 恰好等于用户上限 `r` 时，`d_min² < r²` 不成立，最近集合无一被接受，结果为 `undefined`**；`d_min > r` 时同理。也就是说带 radius 的 `find` 实际实现的是“**距离严格小于 radius**”的最近邻，而非常见文档直觉中的“半径内（含边界）”。

> 对调用方的实践含义：若业务要求“半径 `R` 内（含边界）的最近点”，应传 `R + ε`（ε 取大于浮点舍入量、小于业务可接受余量，如现有测试的 `1e-6` 量级），或在应用层对结果做距离复核；若业务要求等距时按确定身份（如插入顺序/数据 id）选择，当前 API 不提供该保证，需要自定义 tie 规则（见 §7）。

---

## 6. 根因定位：为什么不应误判为性能问题

- 本次观察到的三类“异常”——等距时返回了“另一个”候选、半径等于距离时返回 `undefined`、非有限访问器时结果为空——在最小树形输入下的**叶子访问次数分别只有 2、2、1（重合链头）**，与树大小无关；`diagnosis/repro.mjs` 的访问计数把“选了谁”和“访问了多少”同时打印，可直接排除性能/剪枝失效假设。
- 根因是两处**比较语义**而非遍历成本：
  - `src/find.js:60` 的严格 `<` 同时造成“边界不包含”和“等距不替换”；
  - `src/find.js:29-33` 的严格间隙剪枝 + `src/find.js:40-52` 的固定压栈/掩码 swap 决定了等距集合中的首访者。
- 唯一会出现“查询变慢/访问变多”的情形是**非有限值破坏了阈值反馈环**：所有候选 `d²` 非有限 ⇒ 没有任何接受 ⇒ `B` 与收缩盒停在初始值 ⇒ 剪枝无法收紧（无 radius 时等价于遍历整棵树；有 radius 时遍历整个半径窗内的象限；查询坐标 NaN 时连初始盒都变成 NaN、四条剪枝比较全假）。在大树上这会表现为 `find` 从 `O(log n + k)` 退化为 `O(n)` 的全扫描。但触发条件是访问器/数据产出非有限值（或查询参数 NaN），用访问计数或检查 `Number.isFinite` 即可定位，**不应按四叉树性能回归去 profile 遍历/调参**。构造期 `±Infinity` 的 OOM/挂起同理（§4.1），根因在 `cover` 的循环终止条件。

---

## 7. 若要改变语义（仅记录方向，本次未改源码）

1. **闭区间最大距离**：把“用户上限”与“当前最优”拆成两个变量，例如保留 `maxD2 = r²` 与 `bestD2 = +∞`；候选接受条件为 `d2 <= maxD2 && d2 < bestD2`，命中后更新 `bestD2` 与收缩盒。这样精确边界纳入，且严格改进仍保证等距时保留**首访者**（与现行遍历序一致）。注意当前 `radius` 变量三者复用（上限/阈值/最优），直接把 `60` 行改成 `<=` 会让等距后者**替换**前者，变成“末访者胜”，并非显式稳定 tie。
2. **可预测的 tie-break**：为叶子引入次级键（插入序号或数据上的 `id`），等距时按该键比较；重合点还需让 `find` 遍历 `node.next` 链（目前只看链头）。这会改变现行表征行为，需同步更新 `test/find-test.js` 中依赖遍历序的断言。
3. **非有限值健壮性**：在 `find` 叶子比较前对 `d2` 做 `Number.isFinite` 守卫（跳过或抛出带数据信息的明确错误，而不是静默 `undefined`）；在 `add/addAll/cover` 拒绝 `±Infinity`（`NaN` 已过滤），或给 `cover` 倍增循环加迭代上限/有限性断言，避免构造期 OOM。

---

## 8. 产物与复核清单

新增文件（均为本次诊断产物，`node_modules/` 已被 `.gitignore` 忽略）：

| 文件 | 作用 |
|---|---|
| `nearest-neighbor-diagnosis.md` | 本报告 |
| `diagnosis/repro.mjs` | 零依赖、带断言的最小复现脚本（直接 import `../src/index.js`） |
| `diagnosis/repro-output.txt` | 上述脚本的完整实测转录（ALL CHECKS PASSED） |
| `diagnosis/discover.mjs` | 穷举整数小树、搜索“同树查询翻转 tie 赢家”最小用例的发现脚本 |
| `diagnosis/nonfinite-insert.mjs` | 构造期 `Infinity` 挂起/OOM 的受限复现脚本 |
| `test/nearest-tie-diagnosis-test.js` | 把 A/B/C/D 结论固化为 vitest 表征测试（4 项） |

复核命令与最终结果：

```bash
node diagnosis/repro.mjs                                   # ALL CHECKS PASSED（退出码 0）
timeout 10 node --max-old-space-size=256 \
  diagnosis/nonfinite-insert.mjs                           # 预期 OOM，退出码 134（已实测）
node_modules/.bin/vitest run                               # 14 files / 74 tests passed
node_modules/.bin/eslint                                   # 退出码 0
git status --short                                         # ?? diagnosis/
                                                           # ?? nearest-neighbor-diagnosis.md
                                                           # ?? test/nearest-tie-diagnosis-test.js
```

`git status` 中本报告与上述新文件均为未跟踪状态（`diagnosis/` 内含 4 个脚本/实录）；`src/`、既有 `test/`、`package.json`、`pnpm-lock.yaml` 均未改动，也未执行 commit。
