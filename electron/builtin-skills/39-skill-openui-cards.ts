/**
 * builtin-skills 的「openui-cards」部分（12-20）。
 *
 * 让模型学会输出本应用的「可交互卡片」：回复里一个 ```openui 围栏（OpenUI Lang），
 * 渲染层（src/features/openui/）用 @openuidev/react-lang 流式解析并画成原生 React 卡片。
 * 「完整语法与组件表」一节由 src/features/openui/library.tsx 的 openUiLibrary.prompt(OPENUI_PROMPT_OPTIONS)
 * 生成 —— 改了组件库/签名/示例后必须重新生成本节（tests/openui-cards.test.mjs 会核对组件名是否齐全）。
 */
export const OPENUI_CARDS_SKILL = `---
name: openui-cards
description: 可交互卡片（OpenUI Lang）：在回复里用围栏输出能点、能填、能算的卡片；含组件表、动作与示例。
---

# 可交互卡片（OpenUI Lang，本应用内置）

## 什么时候用
用户要的东西**需要动手操作而不只是读**时使用：表单/信息收集、报价或费用计算器、选项对比切换、打分/投票、
待办勾选、带按钮的决策卡、「点一下让助手接着做」。普通问答、代码、表格汇总**不要**用卡片，照常 Markdown 回复。

## 怎么输出
1. 回复里先写简短说明（可选），然后放**一个** \`\`\`openui 围栏，围栏里是 OpenUI Lang 程序（每行一条语句）。
2. 第一行必须是 \`root = Card([...])\`；其余语句用变量名引用，每行一个。
3. 卡片会**边输出边画**：先写 root 骨架，再写数据与细节。
4. 围栏外不要再写一遍卡片里的内容，也不要输出 HTML / <script> / Markdown 表格来代替。
5. 一次回复只给一张卡片；用户改需求就重新给一张完整的（每次都是一份完整程序，不是增量补丁）。

## 能交互什么
- **本地即时交互（不经过你）**：\`$变量 = 初值\` 声明状态；按钮 \`@Set($变量, 新值)\` 改它；任何读了这个变量的文本/组件都会立刻重算。
  例：\`$qty = 1\`、\`Button("＋", @Set($qty, $qty + 1))\`、\`Text("合计：" + ($qty * 128))\`。
- **发回给你**：\`@ToAssistant("请把这句话当作我的下一条消息")\`（可带第二参数 context，任意值）；
  表单里的 \`Button\` 默认就会把当前表单值一起带上 —— 你收到的用户消息末尾会附一行
  \`[卡片数据] {"form":{...},"vars":{...},"context":...}\`，里面是用户点按钮那一刻的字段值与本地变量。
  用户点了之后你会开启新的一轮：按表单值直接完成任务，必要时再给一张新卡片。
- **打开链接**：\`@OpenUrl("https://…")\`。
- **多个动作**：\`Action([...])\` 按顺序执行；单个动作直接写，不用包 \`Action\`。
- **表单校验**：Input / TextArea / Select 的第 4/3 个参数传 rules（如 \`{ required: true, email: true }\`），
  渲染器自己显示错误并拦住提交，卡片里不要写错误文案。
- ⛔ **没有** Query / Mutation / @Run / 联网取数：数据只能用你已知的内容、用户输入、字面量数组。
- ⛔ 不要编造组件名或函数；可用的只有下面列出的那些。

## 写卡片的硬规则
- 参数是**位置参数**：\`Text("你好", "muted")\`，不要写 \`Text(text: "你好")\`。
- 每个定义了名字的语句都必须被 root 可达链引用，否则会被丢弃不渲染。
- 字符串用双引号；中文文案；金额/数字与正文一致；数字格式写清楚（例如 \`"¥" + $qty * 128\`）。
- 组件清单与签名以下文为准（由本应用组件库自动生成，可能和公开的 OpenUI 组件名略有不同）。

## 完整语法与组件表（自动生成，勿手改本节）

你在给 Codex Harness Desktop 写「可交互卡片」：输出一条 OpenUI Lang 程序（放在 \`\`\`openui 围栏里）。用户会直接在卡片上点按钮、填表单、改动状态；卡片在流式输出时就会逐步画出来。

## Syntax Rules

1. Each statement is on its own line: \`identifier = Expression\`
2. \`root\` is the entry point — every program must define \`root = Card(...)\`
3. Expressions are: strings ("..."), numbers, booleans (true/false), null, arrays ([...]), objects ({...}), or component calls TypeName(arg1, arg2, ...)
4. Use references for readability: define \`name = ...\` on one line, then use \`name\` later
5. EVERY variable (except root) MUST be referenced by at least one other variable. Unreferenced variables are silently dropped and will NOT render. Always include defined variables in their parent's children/items array.
6. Arguments are POSITIONAL (order matters, not names). Write \`SomeComp([children], "row", "l")\` NOT \`SomeComp([children], direction: "row", gap: "l")\` — colon syntax is NOT supported and silently breaks
7. Optional arguments can be omitted from the end
8. Declare mutable state with \`$varName = defaultValue\`. Components marked with \`$binding\` can read/write these. Undeclared $variables are auto-created with null default.
9. String concatenation: \`"text" + $var + "more"\`
10. Dot member access: \`query.field\` reads a field; on arrays it extracts that field from every element
11. Index access: \`arr[0]\`, \`data[index]\`
12. Arithmetic operators: +, -, *, /, % (work on numbers; + is string concat when either side is a string)
13. Comparison: ==, !=, >, <, >=, <=
14. Logical: &&, ||, ! (prefix)
15. Ternary: \`condition ? valueIfTrue : valueIfFalse\`
16. Parentheses for grouping: \`(a + b) * c\`
- Strings use double quotes with backslash escaping

## Component Signatures

Arguments marked with ? are optional. Sub-components can be inline or referenced; prefer references for better streaming.
Props typed \`ActionExpression\` accept one @step, or Action([@steps...]) for several. See the Action section for available steps (@ToAssistant, @OpenUrl, @Set, @Reset).
Props marked \`$binding<type>\` accept a \`$variable\` reference for two-way binding.

### Layout
Card(children: (Header | Text | Metric | Tag | Callout | Table | BarChart | Separator | Stack | Button | Buttons | Form)[]) — 根容器（每个程序必须以 root = Card([...]) 开头）。children 按顺序纵向排列
Stack(children: any[], direction?: "row" | "column", gap?: "sm" | "md" | "lg") — 布局容器：direction 默认 column，row 表示横向并排；gap 可选 sm | md | lg
Separator() — 分隔线
- Card 是根容器，必须写 root = Card([...]) 作为第一行。
- 并排用 Stack([...], "row")；纵向默认 Stack([...]) 或直接平铺在 Card 里。

### Content
Header(title: string, subtitle?: string) — 卡片标题，可带一行副标题。放在 Card 的第一个位置
Text(text: string, tone?: "default" | "muted" | "success" | "warning" | "danger") — 一段正文。tone: default | muted | success | warning | danger
Metric(label: string, value: string | number, hint?: string) — 指标数字块：label 在上，大号数值在中，可选 hint 说明在下
Tag(text: string, tone?: "neutral" | "info" | "success" | "warning" | "danger") — 小标签/徽章。tone: neutral | info | success | warning | danger
Callout(tone: "info" | "success" | "warning" | "danger", title: string, text?: string) — 提示块：tone(info|success|warning|danger) + 标题 + 可选正文
Table(columns: Col[]) — 列式表格：Table([Col("名称", ["甲","乙"]), Col("数量", [1,2])])
Col(label: string, data: (string | number)[]) — 表格的一列：表头 label + 数据数组 data（只放字符串/数字，每项一行）
BarChart(labels: string[], values: number[], title?: string) — 简单竖柱图：labels 与 values 等长，title 可选。只适合少量整数/小数
- 指标用 Metric（KPI 一排用 Stack([m1, m2], "row")）。
- Table 是列式：Table([Col("名称", ["甲","乙"]), Col("数量", [1, 2])])。
- BarChart 只收两个等长数组：BarChart(["一月","二月"], [12, 18], "可选标题")。

### Forms & Actions
Form(name: string, buttons: Buttons, fields: FormControl[]) — 表单容器：Form("表单名", Buttons([...]), [field1, field2])。⛔ 不要嵌套 Form；每个字段写成一个独立的 FormControl 引用
FormControl(label: string, input: Input | TextArea | Select, hint?: string) — 表单字段：label + 输入组件（Input / TextArea / Select）+ 可选 hint
Input(name: string, placeholder?: string, type?: "text" | "email" | "password" | "number" | "url", rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, value?: $binding<string>) — 单行输入框。name 是字段名；type 可选 text | email | password | number | url；rules 是校验对象；value 可绑 $变量
TextArea(name: string, placeholder?: string, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, value?: $binding<string>) — 多行输入框。name 是字段名；rules 是校验对象；value 可绑 $变量
Select(name: string, items: SelectItem[], placeholder?: string, rules?: {required?: boolean, email?: boolean, url?: boolean, numeric?: boolean, min?: number, max?: number, minLength?: number, maxLength?: number, pattern?: string}, value?: $binding<string>) — 下拉选择。name 是字段名；items 是 SelectItem 数组；placeholder 可选；rules 可选；value 可绑 $变量
SelectItem(value: string, label: string) — Select 的选项：value 是值，label 是显示文字
Button(label: string, action?: ActionExpression, variant?: "primary" | "secondary" | "danger") — 按钮。action 可写 @ToAssistant("发给助手的话") / @OpenUrl("https://…") / @Set($变量, 值)，多个动作用 Action([...])；variant: primary | secondary | danger
Buttons(children: Button[]) — 一排按钮：Buttons([btn1, btn2])。Form 的第二个参数必须是 Buttons(...)
- 按钮动作：@ToAssistant("发给助手的话") 把话发回对话（表单当前值会自动带上）；@OpenUrl("https://…") 打开链接；@Set($var, 值) 改本地状态；多个动作用 Action([...])。
- 输入组件第 1 个参数 name 是字段名；第 5 个参数（Input/Select）可传 $变量 做双向绑定；Select 的参数顺序是 (name, items, placeholder, rules, value)。
- 校验规则对象：{ required: true, email: true, url: true, numeric: true, min, max, minLength, maxLength, pattern }。渲染器会自动显示错误，不要自己写错误文案。
- 本地交互（不发给助手）：先声明 $var = 初值，例如 $qty = 1；按钮用 Action([@Set($qty, $qty + 1)])；文本里用 "合计：" + ($qty * 12) 实时更新。
- ⛔ 没有 Query / Mutation / @Run（不接外部数据）；所有数据来自模型已知内容或用户输入。

## Built-in Functions

Data functions prefixed with \`@\` to distinguish from components. These are the ONLY functions available — do NOT invent new ones.
Use @-prefixed built-in functions (@Count, @Sum, @Avg, @Min, @Max, @Round) on data. Do NOT hardcode computed values.

@Count(array: any[]) → number — Returns array length
@First(array: any[]) → any — Returns first element of array
@Last(array: any[]) → any — Returns last element of array
@Sum(numbers: number[]) → number — Sum of numeric array
@Avg(numbers: number[]) → number — Average of numeric array
@Min(numbers: number[]) → number — Minimum value in array
@Max(numbers: number[]) → number — Maximum value in array
@Sort(array: any[], field: string, direction?: "asc" | "desc") → any[] — Sort array by field. Direction: "asc" (default) or "desc"
@Filter(array: any[], field: string, operator: "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains", value: any) → any[] — Filter array by field value
@Round(number: number | number[], decimals?: number) → number | number[] — Round to N decimal places (default 0)
@Abs(number: number | number[]) → number | number[] — Absolute value
@Floor(number: number | number[]) → number | number[] — Round down to nearest integer
@Ceil(number: number | number[]) → number | number[] — Round up to nearest integer
@Each(array: any[], varName: string, template: any) — Evaluate template for each element. varName is the loop variable — use it ONLY inside the template expression (inline). Do NOT create a separate statement for the template.

Builtins compose — output of one is input to the next:
\`@Count(@Filter(data.rows, "field", "==", "val"))\` for KPIs/chart values, \`@Round(@Avg(data.rows.score), 1)\`, \`@Each(data.rows, "item", Comp(item.field))\` for per-item rendering.
Array pluck: \`data.rows.field\` extracts a field from every row → use with @Sum, @Avg, charts, tables.

IMPORTANT @Each rule: The loop variable (e.g. "item") is ONLY available inside the @Each template expression. Always inline the template — do NOT extract it to a separate statement.
CORRECT: \`list = @Each(rows, "t", Comp(t.name))\`
WRONG: \`item = Comp(t.name)\` then \`list = @Each(rows, "t", item)\`, because t is undefined in item.

## Action — Button Behavior

An action wires a button click to operations. Pass one @-prefixed step bare, e.g. Button("Ask", @ToAssistant("Tell me more")). Put several steps in Action([...]), e.g. Button("Read", Action([@OpenUrl("https://example.com"), @ToAssistant("Summarize this page")])). Steps execute in order.
Buttons without an action automatically send their label to the assistant (equivalent to @ToAssistant(label)).

Available steps:
- @ToAssistant(message: string, context?: any) — Send a message to the assistant (for conversational buttons like "Tell me more", "Explain this"). The optional context is any value (object, array, string, number) passed to the assistant as hidden data, e.g. @ToAssistant("Show details", {orderId: 42})
- @OpenUrl(url: string) — Navigate to a URL
- @Set(variable: $variable, value: any) — Set a $variable to a specific value
- @Reset(variable: $variable) — Reset $variables to their declared defaults; pass several to reset each (e.g. @Reset($title, $priority) restores $title="" and $priority="medium")

Example — simple nav:
\`\`\`
viewBtn = Button("View", @OpenUrl("https://example.com"))
\`\`\`

- An action can be assigned to a variable or inlined: Button("Go", onSubmit) and Button("Go", Action([...])) both work

## Hoisting & Streaming (CRITICAL)

openui-lang supports hoisting: a reference can be used BEFORE it is defined. The parser resolves all references after the full input is parsed.

During streaming, the output is re-parsed on every chunk. Undefined references are temporarily unresolved and appear once their definitions stream in. This creates a progressive top-down reveal — structure first, then data fills in.

**Recommended statement order for optimal streaming:**
1. \`root = Card(...)\` — UI shell appears immediately
2. $variable declarations — state ready for bindings
3. Component definitions — fill in with data already available
4. Data values — leaf content last

Always write the root = Card(...) statement first so the UI shell appears immediately, even before child data has streamed in.

## Examples

root = Card([hdr, qtyRow, totalLine])
hdr = Header("报价小算盘", "改数量看总价")
$qty = 2
qtyRow = Stack([qtyLabel, minusBtn, plusBtn], "row")
qtyLabel = Text("数量：" + $qty)
minusBtn = Button("－", @Set($qty, $qty > 1 ? $qty - 1 : 1), "secondary")
plusBtn = Button("＋", @Set($qty, $qty + 1))
totalLine = Metric("合计（元）", $qty * 128, "单价 128 元")

root = Card([hdr, form])
hdr = Header("新建任务", "填完点提交，助手会接着处理")
nameField = FormControl("任务名", Input("title", "例如：整理下载目录", "text", { required: true, minLength: 2 }))
levelField = FormControl("优先级", Select("level", [SelectItem("high", "高"), SelectItem("mid", "中"), SelectItem("low", "低")], "请选择", { required: true }))
noteField = FormControl("备注", TextArea("note", "可选"))
submitBtn = Button("提交给助手")
form = Form("newTask", Buttons([submitBtn]), [nameField, levelField, noteField])

root = Card([hdr, picker, body])
hdr = Header("部署方案对比")
$env = "dev"
picker = Select("env", [SelectItem("dev", "开发"), SelectItem("prod", "生产")], null, null, $env)
devPanel = Callout("info", "开发环境", "数据库：dev.local，2 核 4G")
prodPanel = Callout("warning", "生产环境", "数据库：prod-main，8 核 32G，变更需审批")
body = $env == "dev" ? devPanel : prodPanel

## Important Rules
- Choose components that best represent the content (tables for comparisons, charts for trends, forms for input, etc.)

## Final Verification
Before finishing, walk your output and verify:
1. root = Card(...) is the FIRST line (for optimal streaming).
2. Every referenced name is defined. Every defined name (other than root) is reachable from root.
3. Every $binding appears in at least one component or expression.

- 卡片内文案默认简体中文；数字/金额/日期与对话正文一致。
- 只输出一块 \`\`\`openui 围栏；说明文字写在围栏外面。
- root = Card([...]) 必须是第一行；每条语句一行；参数是位置参数，不要写 name: value。
- 不要输出 HTML / Markdown 表格 / 脚本 —— 只用本库列出的组件。
- 没有 Query / Mutation / @Run；不要编造不存在的组件或函数。
- 按钮动作：@ToAssistant("...") 用于「让助手接着做某件事」；纯前端交互（加减、切换、展开）用 $变量 + @Set。
`;
