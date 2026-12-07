# 四叉树同坐标（coincident）节点删除：链表更新与父节点压缩分析

> 分析对象：`src/remove.js`（配合 `src/add.js`、`src/find.js`、`src/data.js`、`src/visit.js`、`src/size.js`、`src/quadtree.js`）
> 本文所有结论均通过 Node 直接运行 `src/` 下的 ESM 源码验证（验证脚本与输出见文末附录）。

---

## 1. 背景：四叉树里“重复坐标”是怎么存的

四叉树有两种节点：

| 节点种类 | 判定 | 结构 | 含义 |
| --- | --- | --- | --- |
| 内部节点 | `node.length` 为真（长度 4 的数组） | `[q0, q1, q2, q3]`，空槽位是 `undefined` | 一次空间四分，槽位 i = `bottom<<1 \| right` |
| 叶子节点 | `node.length` 为假（普通对象） | `{data, next?}` | 一个数据点；`next` 可选 |

**坐标完全相同的多个点不会互相分裂**，而是挂成一条由 `next` 串起来的单向链表（coincident linked list）。链表在 `add.js:39` 构建，新点总是**前插到链首**：

```js
// src/add.js:37-39
if (x === xp && y === yp)
  return leaf.next = node, parent ? parent[i] = leaf : tree._root = leaf, tree;
```

即新建叶子 `leaf.next = 旧链首`，再让父槽位（或根）指向新叶子。因此按 `a, b, c` 顺序加入三个同坐标点后，拓扑是：

```
槽位/根 ──> {data:c} ──next──> {data:b} ──next──> {data:a}
            链首(head)                       链尾(tail，无 next 自有属性)
```

关键约定（贯穿全文）：

- 槽位（父数组的某一项，或 `_root`）**只指向链首**；链中、链尾节点只能从链首经 `next` 到达。
- 链上每个元素是叶子**包装对象** `{data, next?}`，不是数据本身；`next` 连的是包装对象，数据在 `.data` 里。
- 链尾“没有后继”是通过**不存在自有 `next` 属性**表达的，而不是 `next === null`。

---

## 2. `remove` 的执行骨架（`src/remove.js`）

### 2.1 下降定位（第 27–33 行）

从根沿象限下降到叶子，沿途做两件事：

1. 记录 `parent`（当前叶子的直接父数组）和槽位 `i`；
2. 维护 **`retainer` / `j`**：下降过程中，只要当前父数组在“目标象限之外”还有别的非空兄弟槽位，就把它记为 retainer（`remove.js:32`）。retainer 是“路径上最深的、还持有未被删除兄弟的祖先”。若整条路径都没有这种兄弟，`retainer` 保持 `undefined`。

```js
// remove.js:32
if (parent[(i+1)&3] || parent[(i+2)&3] || parent[(i+3)&3]) retainer = parent, j = i;
```

### 2.2 在链上按“数据身份”找目标（第 36 行）

到达链首后，沿 `next` 线性查找，匹配条件是 **`node.data !== d` 严格身份比较**，而不是比坐标：

```js
// remove.js:36
while (node.data !== d) if (!(previous = node, node = node.next)) return this;
```

- 找到时：`node` 是目标叶子，`previous` 是它的前驱（链首被命中时 `previous` 为 `undefined`）。
- 走到链尾仍不匹配：说明这个数据**不在树里**，直接 `return this`，树原样不动。坐标相同但身份不同的“冒牌点”因此无法误删（见第 6 节）。

### 2.3 摘除与三条分支（第 37–54 行）

```js
if (next = node.next) delete node.next;          // 37: 先记住后继，并清掉目标自身的 next
if (previous) return (next ? previous.next = next : delete previous.next), this; // 40: 链中/链尾
if (!parent) return this._root = next, this;     // 43: 根上的链首
next ? parent[i] = next : delete parent[i];      // 46: 嵌套链首：替换槽位或清空槽位
// 49-54: 父数组只剩一个叶子时压缩
```

第 37 行的 `delete node.next` 很重要：被摘下的节点不再反向引用后继，避免产生游离但仍挂着半条链的对象。

---

## 3. 三种删除位置的链表更新

下面统一用三节点链 `c(链首) -> b(链中) -> a(链尾)` 说明。

### 3.1 删除链首（head）

**判定特征**：第 36 行第一次比较就命中，`previous === undefined`，因此**跳过第 40 行**，进入根分支或槽位分支。

#### (a) 链首就在根（无 `parent`）—— `remove.js:43`

```js
if (!parent) return this._root = next, this;
```

- 有后继（`next` 存在）：`_root` 直接改指后继叶子，后继**晋升为新链首**。
  - 例：删 `c` → `_root` 指向 `{data:b}`，链变为 `b -> a`。注意是**换了链首对象**，链中其余包装对象原样保留。
- 无后继（这是全树唯一数据点）：`next` 为 `undefined`，`_root = undefined`，整棵树清空（extent 不变，仍可继续 `add`）。

#### (b) 链首在某个父数组槽位里 —— `remove.js:46`

```js
next ? parent[i] = next : delete parent[i];
```

- 有后继：`parent[i]` 改指向后继，后继在**原槽位原地晋升**为链首，父数组结构、深度都不变，也**不会触发压缩判断之外的任何结构变化**。
- 无后继（该坐标只剩这一个点）：`delete parent[i]` 清空槽位，随后进入第 49–54 行的压缩判定（见第 4 节）。

> 实测（根链 `c -> b -> a`，删 `c`）：链变为 `b -> a`，新链首仍带 `next`，`find(1,1)` 返回的就是对象 `b` 本身。

### 3.2 删除链中节点（middle）

**判定特征**：第 36 行循环至少前进一次，`previous` 有值且目标有 `next`。命中第 40 行的 `previous.next = next` 分支：

```js
if (previous) return (next ? previous.next = next : delete previous.next), this;
```

- 前驱的 `next` 绕过目标、直接接到后继：`previous.next = next`。
- 函数**立即 return**：不触碰任何父数组、槽位、根，也**完全不进入压缩逻辑**。因为坐标槽位仍然被这条（缩短后的）链占用，空间上一个点都没少，只是同坐标的数据从 n 个变 n-1 个。
- 例：删 `b` → `c -> a`（`c` 的 `next` 由 `{b}` 改指 `{a}` 的包装对象）。

### 3.3 删除链尾（tail，最后一个重复点）

**判定特征**：`previous` 有值、目标 `node.next` 为 `undefined`。命中第 40 行的 `delete previous.next` 分支：

- `delete previous.next`：删除前驱的自有 `next` 属性，前驱因此变成新链尾。用 `delete` 而不是置 `null`，保证“链尾无自有 `next`”这一不变量，与 `add` 构建出的链尾形态完全一致。
- 同样**立即 return**，不动父结构、不压缩（槽位仍被缩短后的链首占用）。
- 例：删 `a` → `c -> b`，且 `b` 上已无自有 `next` 属性（实测 `("next" in b) === false`）。

### 3.4 三种位置的对比小结

| 删除位置 | `previous` | `next` | 命中代码 | 链表动作 | 父数组/根 | 是否压缩 |
| --- | --- | --- | --- | --- | --- | --- |
| 根链首，有后继 | undefined | 有 | `:43` | `_root = next`，后继晋升 | 根换指 | 否 |
| 根链首，唯一数据 | undefined | 无 | `:43` | `_root = undefined` | 整树清空 | — |
| 嵌套链首，有后继 | undefined | 有 | `:46` | `parent[i] = next`，原地晋升 | 槽位换指 | 否（随后判定不满足） |
| 嵌套链首，坐标最后一点 | undefined | 无 | `:46` | `delete parent[i]` | 槽位清空 | **是，进入判定** |
| 链中 | 有 | 有 | `:40` | `previous.next = next` 绕过 | 不触碰 | 否（提前 return） |
| 链尾 | 有 | 无 | `:40` | `delete previous.next` | 不触碰 | 否（提前 return） |

只有“**嵌套链首且该坐标再无重复点**”这一条路径会清空槽位并可能引发压缩；链中/链尾删除永远只改链指针。

---

## 4. 父节点压缩：只剩一个相邻象限叶子时的拓扑变化

### 4.1 触发条件（`remove.js:49-51`）

清空槽位后，检查直接父数组是否“恰好只剩一个孩子，而且它是叶子”：

```js
if ((node = parent[0] || parent[1] || parent[2] || parent[3])          // 取第一个非空孩子
    && node === (parent[3] || parent[2] || parent[1] || parent[0])     // 反向再取，仍是同一个 => 只有一个孩子
    && !node.length) {                                                  // 且这个孩子是叶子
```

- 两次“或运算取孩子”取到同一个对象，等价于四个槽位里**有且仅有一个非空**。
- `!node.length` 要求幸存者是**叶子**（可以是带 `next` 的同坐标链首，因为叶子包装对象没有 `length`）。若唯一幸存者本身还是内部数组，则**不压缩**——内部节点编码的是相对当前方格的四分，跨层级上提会破坏其象限语义。
- 还剩两个或更多孩子（哪怕它们在相邻象限）时，第一个和第二个非空孩子不是同一对象，条件不成立，**不压缩**，父数组保留（其中可能留着空槽位）。

### 4.2 压缩动作与 retainer 的作用（`remove.js:52-53`）

```js
if (retainer) retainer[j] = node;   // 路径上有带兄弟的祖先：把幸存叶子上提到 retainer 的槽位
else this._root = node;             // 一路都没有兄弟：幸存叶子直接成为新根
```

- **无 retainer**：从被清空的父数组一路到根，每层都只有这一条独苗。中间这些“只含单传孩子”的内部数组全是多余的，幸存叶子直接提为根，树高一次塌到底。实测两点 `(0,0)` 与 `(3,3)`（深度 2）删掉 `(0,0)` 后，根直接变成叶子 `{data:(3,3)}`，深度归 0。
- **有 retainer**：深层连续的单传数组被压扁，幸存叶子挂到 retainer 的槽位 `j`；retainer 因为还持有别的兄弟，本身保留。这样一次性跳过所有空层级，而不是逐级收缩。

### 4.3 “只剩一个相邻象限节点”到底变了什么

以同一父数组三个象限叶子 `q0=(0,0)、q1=(3,0)、q3=(3,3)` 为例（实测）：

1. 删 `q3`：父数组仍有 `q0、q1` 两个孩子 → **不压缩**，只是 `q3` 槽变 `undefined`，数组保留。
2. 再删 `q1`：父数组只剩 `q0` 一个叶子 → 触发压缩，`q0` 上提，内部数组被丢弃。

拓扑变化：

```
压缩前:  root ─> Array(仅q0) ─> Array(q0,q1) ─> 叶子(0,0)
压缩后:  root ─> 叶子(0,0)        // 中间两层内部数组被丢弃，叶子对象本身原样上提
```

要点：

- 被压缩掉的是**内部数组节点**，幸存的**叶子包装对象（及其 data、next 链）原样移动、不复制、不改写**。
- 压缩是“去冗余层级”，**不改变任何数据点的坐标与归属集合**，`size()` / `data()` 的结果只取决于实际叶子数，与深度无关。
- 树的逻辑 extent（`_x0.._y1`）**不会**随压缩收缩。上提后的叶子在物理上挂在更高层、对应更大的逻辑方格，但这只影响遍历效率（访问该点时经过的 Quad 边界更大），不影响正确性——叶子命中不靠方格边界做过滤。

---

## 5. 压缩/链表变化对后续查询的影响

### 5.1 `find(x, y, radius)`（`src/find.js`）

- 下降只对 `node.length` 为真的内部节点做四分（`find.js:36`）；遇到叶子直接读 `node.data` 计算距离（`find.js:56-65`），**不沿 `next` 走**。源码注释明确写道 “Visiting coincident points isn’t necessary!”——同坐标点距离都为 0，返回链首即可。
- 链首被删后，后继在槽位/根原地晋升，`find` 自然落到新链首；实测删 `c` 后 `find(1,1) === b`（同一对象身份）。
- 压缩后层级变短，`find` 下降层数减少，结果数据不变；因为候选区域剪枝用的是各 Quad 的边界，上提叶子伴随更大的逻辑方格，最坏情况下会少一些剪枝、多比较几次，但返回的最近点身份与距离不变。

### 5.2 `visit` / `visitAfter`（`src/visit.js`、`src/visitAfter.js`）

- 两者都以 `node.length` 区分内部节点与叶子；压缩后被丢弃的内部数组不再被访问，回调收到的象限边界（`x0,y0,x1,y1`）层数更少、覆盖范围更大，但每个幸存叶子仍被恰好访问一次。
- 若回调在叶子上手动沿 `next` 遍历（如 `data.js`、`size.js` 的写法），链中/链尾删除后链已正确缝合或断尾，不会访问到已删除的包装对象，也不会漏点。

### 5.3 `data()` 与 `size()`（`src/data.js`、`src/size.js`）

二者都用同一模式遍历每条叶子链：

```js
if (!node.length) do { ... } while (node = node.next)
```

- 链中删除：`previous.next = next` 保证 do-while 从链首能走到新链尾，计数减 1，无重复无遗漏。
- 链尾删除：`delete previous.next` 让循环在正确的节点终止，不会多读一个 `undefined`。
- 压缩：叶子数量本身没变（压缩只丢弃空内部数组），计数不变。实测压缩到单叶子后 `data().length === 1`、`size() === 1`。

### 5.4 `copy()`（`src/quadtree.js:29-58`）

`leaf_copy` 按 `next` 深拷贝整条链，内部节点按数组重建。压缩后的树更浅，拷贝结果与当前拓扑一致；因为拷贝发生在删除之后，已摘除的节点不会被复制。

---

## 6. 为什么节点的数据身份（data identity）绝不能被错误替换

### 6.1 删除匹配的唯一依据是对象身份

第 36 行用的是严格不等 `node.data !== d`，**全程不比较坐标**。这意味着：

- `remove` 只能删除“**当初 add 进来的那同一个对象**”。
- 坐标完全相同但身份不同的另一个对象会走到链尾、匹配失败并原样返回（`return this`）。实测：链中有 `b -> a`，对一个新建的同坐标 `impostor` 调 `remove`，链原封不动，`size()` 仍为 2。

### 6.2 如果实现里“用后继数据覆盖被删节点”会怎样

一种看似等价的错误写法是：删链首时不换槽位指针，而是执行 `node.data = node.next.data`（就地顶替）。这会破坏多重语义：

1. **用户数据对象从树里消失**：原链首对象 `c` 仍是某个叶子的 `.data` 吗？不是——它被 `b` 顶替，用户再持 `c` 调 `remove(c)` 将沿链找不到 `c`，**永远删不掉**，而 `b` 反而同时出现在两个位置，`size()`/`data()` 重复计数。
2. **`find` 返回错误身份**：调用方拿到的应是其当初存入的同一对象引用（实测 `find(1,1) === b` 是严格同一）。顶替后返回的对象与调用方持有的引用不符，基于引用的关联状态（选中态、业务 id、外部 Map 键）全部错位。
3. **链中/链尾同理**：任何 `node.data = next.data` 式覆盖都会让“按身份删除/查找”的契约失效。正确做法只动**指针**（`parent[i]`、`_root`、`previous.next`），从不对任何存活叶子的 `.data` 赋值。

### 6.3 源码如何保证身份不被替换

通读 `remove.js` 可见，整个函数**不创建新叶子、不写任何 `.data`**，只做三类操作：

- 改指针：`_root = next`、`parent[i] = next`、`previous.next = next`；
- 断引用：`delete node.next`、`delete previous.next`、`delete parent[i]`；
- 丢弃空内部数组：`retainer[j] = node` 或 `_root = node`（移动的是现存叶子对象本身）。

因此删除前后，每个**存活**数据都保留其原始对象身份与原始包装叶子，`find`/`data`/用户持有的外部引用始终指向同一个对象。这也是第 37 行先 `delete node.next` 的原因：被摘除的节点必须干净离场，不能让它继续“代表”链上的其它数据。

---

## 7. 结论速查

1. 同坐标点是 `next` 单向链，槽位/根只持链首；新点前插，链尾以“无自有 `next` 属性”表示。
2. **删链中**：`previous.next = next` 绕过，立即返回，不动父结构、不压缩。
3. **删链尾**：`delete previous.next` 断尾，立即返回，不动父结构、不压缩。
4. **删链首**：后继在根（`_root = next`）或原槽位（`parent[i] = next`）原地晋升；若它是该坐标最后一点，则 `delete parent[i]` 并进入压缩判定。
5. **压缩**仅在父数组“恰好一个叶子孩子”时发生：有 retainer 就上提到 retainer 槽位，否则叶子直接成根；唯一孩子是内部数组、或仍有多个孩子（含相邻象限）时不压缩。压缩只丢空内部数组，叶子与其 `data`/`next` 原样上提，extent 不收缩。
6. 查询层面：`find` 只看链首、不遍历 `next`；`visit`/`data`/`size` 依赖正确缝合的链与 `node.length` 判定，删除与压缩后均不漏不重；压缩让树更浅、边界更大，不改变结果集。
7. 删除按**对象身份**匹配而非坐标；任何“用后继数据顶替被删节点”的做法都会造成数据重复、无法按引用删除、`find` 返回错误身份。正确实现只重连指针、绝不改写存活叶子的 `.data`。

---

## 附录：验证脚本与实测输出（Node v24，直接运行 `src/` ESM）

**重复链三种位置（根链 `c -> b -> a`）**

```
initial root chain: c -> b -> a
remove head c  -> chain: b -> a | head still has .next: true | find(1,1)===b: true
remove mid  b  -> chain: c -> a | c.next.data===a: true      | find(1,1)===c: true
remove tail a  -> chain: c -> b | b has own .next property: false
head removed -> root.data===a: true
sole survivor removed -> root undefined: true
```

**嵌套链 + 兄弟叶子，删到最后一点触发压缩**

```
initial:
  root: Array(4) occupied [0]
  root->q0: Array(4) occupied [0,3]
  (3,3) chain: c -> b -> a | sibling leaf present: true
remove middle b -> chain: c -> a | c.next.data===a: true | tree depth unchanged: 2
remove tail a -> chain: c | new tail c has no own .next: true
remove last c -> root is leaf: true | root.data===sibling: true | data().length: 1 | find(0,0)===sibling: true
```

**相邻象限：两个叶子不压缩，只剩一个才压缩**

```
before:        Array occ[0] -> Array occ[0,1,3] -> 叶子(0,0),(3,0),(3,3)
删 q3 后:      Array occ[0] -> Array occ[0,1]   -> 叶子(0,0),(3,0)      # 两个孩子，不压缩
再删 q1 后:    root -> 叶子(0,0)                                      # 唯一叶子，压缩成根
```

**身份不可替换**

```
look-alike object ignored -> chain intact: true | size: 2
find(1,1) === head object b: true
after real head removed, find(1,1) === a: true
```
