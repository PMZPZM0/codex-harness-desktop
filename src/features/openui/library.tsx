/**
 * 可交互卡片组件库（OpenUI Lang，模仿 thesysdev/openui 的 generative UI 做法）。
 *
 * 模型在回复里输出一个 ```openui 围栏（一行一条语句：`name = Component(args...)`），
 * 渲染层用 @openuidev/react-lang 的流式解析器 + 状态存储实时画出原生 React 卡片。
 * 本文件定义「模型能用的组件」：位置参数顺序 = 提示词里的签名顺序（只许在末尾追加可选参数）。
 *
 * 交互能力：
 *  - `$var` 本地状态 + `@Set` / `@Reset` 立即生效（不经过模型）
 *  - `@ToAssistant("...")` 把一句话（连同表单当前值）作为下一条用户消息发回给 Codex
 *  - `@OpenUrl("https://...")` 用系统浏览器打开
 *  - 表单校验（Input/TextArea/Select 的 rules）：required/email/url/numeric/min/max/minLength/maxLength/pattern
 *  ⛔ 没有 Query/Mutation（不接宿主工具）：提示词与技能里明说，模型别写。
 */
import { z } from "zod/v4";
import {
  ACTION_STEPS,
  FormNameContext,
  FormValidationContext,
  action,
  createLibrary,
  defineComponent,
  parseStructuredRules,
  reactive,
  useCreateFormValidation,
  useFormName,
  useFormValidation,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  type ActionPlan,
} from "@openuidev/react-lang";
import { useEffect, useMemo } from "react";
import { AppSelect } from "../../components/AppSelect";
import { localizeFieldError } from "../../lib/openui-actions";

const rulesSchema = z
  .object({
    required: z.boolean().optional(),
    email: z.boolean().optional(),
    url: z.boolean().optional(),
    numeric: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
    pattern: z.string().optional(),
  })
  .optional();

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

type ElementLike = { props?: Record<string, unknown> };

/** 解析出来的子组件是 element 节点（{ type, props }），这里安全地取它的 props。 */
const propsOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? ((value as ElementLike).props ?? {}) : {});

/* ── 内容组件 ─────────────────────────────────────────────────────────── */

const Header = defineComponent({
  name: "Header",
  description: "卡片标题，可带一行副标题。放在 Card 的第一个位置",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
  }),
  component: ({ props }) => (
    <div className="ou-header">
      <div className="ou-title">{props.title}</div>
      {props.subtitle ? <div className="ou-subtitle">{props.subtitle}</div> : null}
    </div>
  ),
});

const Text = defineComponent({
  name: "Text",
  description: "一段正文。tone: default | muted | success | warning | danger",
  props: z.object({
    text: z.string(),
    tone: z.enum(["default", "muted", "success", "warning", "danger"]).optional(),
  }),
  component: ({ props }) => (
    <p className={`ou-text ou-tone-${props.tone ?? "default"}`}>{props.text}</p>
  ),
});

const Metric = defineComponent({
  name: "Metric",
  description: "指标数字块：label 在上，大号数值在中，可选 hint 说明在下",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    hint: z.string().optional(),
  }),
  component: ({ props }) => (
    <div className="ou-metric">
      <span className="ou-metric-label">{props.label}</span>
      <span className="ou-metric-value">{String(props.value ?? "")}</span>
      {props.hint ? <span className="ou-metric-hint">{props.hint}</span> : null}
    </div>
  ),
});

const Tag = defineComponent({
  name: "Tag",
  description: "小标签/徽章。tone: neutral | info | success | warning | danger",
  props: z.object({
    text: z.string(),
    tone: z.enum(["neutral", "info", "success", "warning", "danger"]).optional(),
  }),
  component: ({ props }) => (
    <span className={`ou-tag ou-tag-${props.tone ?? "neutral"}`}>{props.text}</span>
  ),
});

const Callout = defineComponent({
  name: "Callout",
  description: "提示块：tone(info|success|warning|danger) + 标题 + 可选正文",
  props: z.object({
    tone: z.enum(["info", "success", "warning", "danger"]),
    title: z.string(),
    text: z.string().optional(),
  }),
  component: ({ props }) => (
    <div className={`ou-callout ou-callout-${props.tone}`}>
      <div className="ou-callout-title">{props.title}</div>
      {props.text ? <div className="ou-callout-text">{props.text}</div> : null}
    </div>
  ),
});

const Col = defineComponent({
  name: "Col",
  description: "表格的一列：表头 label + 数据数组 data（只放字符串/数字，每项一行）",
  props: z.object({
    label: z.string(),
    data: z.array(z.union([z.string(), z.number()])),
  }),
  component: () => null,
});

const Table = defineComponent({
  name: "Table",
  description: "列式表格：Table([Col(\"名称\", [\"甲\",\"乙\"]), Col(\"数量\", [1,2])])",
  props: z.object({
    columns: z.array(Col.ref),
  }),
  component: ({ props }) => {
    const defs = asArray(props.columns)
      .map((col) => {
        const p = propsOf(col);
        return { label: String(p.label ?? ""), data: asArray(p.data) };
      })
      .filter((col) => col.label || col.data.length);
    if (!defs.length) return null;
    const rowCount = Math.max(...defs.map((col) => col.data.length), 0);
    return (
      <div className="ou-table-scroll" tabIndex={0} role="group" aria-label="卡片表格，可左右滚动">
        <table className="ou-table">
          <thead>
            <tr>{defs.map((col, i) => <th key={i}>{col.label}</th>)}</tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }, (_, row) => (
              <tr key={row}>
                {defs.map((col, i) => <td key={i}>{String(col.data[row] ?? "")}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  },
});

const BarChart = defineComponent({
  name: "BarChart",
  description: "简单竖柱图：labels 与 values 等长，title 可选。只适合少量整数/小数",
  props: z.object({
    labels: z.array(z.string()),
    values: z.array(z.number()),
    title: z.string().optional(),
  }),
  component: ({ props }) => {
    const labels = asArray(props.labels) as string[];
    const values = (asArray(props.values) as number[]).map((n) => (Number.isFinite(n) ? Number(n) : 0));
    const n = Math.max(labels.length, values.length);
    if (!n) return null;
    const max = Math.max(...values, 0) || 1;
    return (
      <div className="ou-chart" role="img" aria-label={props.title ?? "柱状图"}>
        {props.title ? <div className="ou-chart-title">{props.title}</div> : null}
        <div className="ou-bars">
          {Array.from({ length: n }, (_, i) => (
            <div className="ou-bar-col" key={i} title={`${labels[i] ?? ""}: ${values[i] ?? 0}`}>
              <span className="ou-bar-value">{values[i] ?? ""}</span>
              <span className="ou-bar-track">
                <span className="ou-bar-fill" style={{ height: `${Math.max(4, ((values[i] ?? 0) / max) * 100)}%` }} />
              </span>
              <span className="ou-bar-label">{labels[i] ?? ""}</span>
            </div>
          ))}
        </div>
      </div>
    );
  },
});

const Separator = defineComponent({
  name: "Separator",
  description: "分隔线",
  props: z.object({}),
  component: () => <hr className="ou-sep" />,
});

/* ── 布局 ─────────────────────────────────────────────────────────────── */

const Stack = defineComponent({
  name: "Stack",
  description: "布局容器：direction 默认 column，row 表示横向并排；gap 可选 sm | md | lg",
  props: z.object({
    children: z.array(z.any()),
    direction: z.enum(["row", "column"]).optional(),
    gap: z.enum(["sm", "md", "lg"]).optional(),
  }),
  component: ({ props, renderNode }) => (
    <div className={`ou-stack ou-stack-${props.direction ?? "column"} ou-gap-${props.gap ?? "md"}`}>
      {renderNode(props.children)}
    </div>
  ),
});

/* ── 表单与按钮 ───────────────────────────────────────────────────────── */

const SelectItem = defineComponent({
  name: "SelectItem",
  description: "Select 的选项：value 是值，label 是显示文字",
  props: z.object({
    value: z.string(),
    label: z.string(),
  }),
  component: () => null,
});

/** 把带校验规则的字段注册进最近 Form 的校验上下文（与官方 Input 同口径：流式/无规则不注册）。 */
function useFieldRules(field: { name: string; value: unknown }, rulesRaw: unknown, isStreaming: boolean) {
  const formValidation = useFormValidation();
  const rules = useMemo(() => parseStructuredRules(rulesRaw), [rulesRaw]);
  const hasRules = rules.length > 0;
  useEffect(() => {
    if (!isStreaming && hasRules && formValidation) {
      formValidation.registerField(field.name, rules, () => field.value);
      return () => formValidation.unregisterField(field.name);
    }
    return undefined;
  }, [field.name, field.value, formValidation, hasRules, isStreaming, rules]);
  return { formValidation, rules, hasRules };
}

const Input = defineComponent({
  name: "Input",
  description: "单行输入框。name 是字段名；type 可选 text | email | password | number | url；rules 是校验对象；value 可绑 $变量",
  props: z.object({
    name: z.string(),
    placeholder: z.string().optional(),
    type: z.enum(["text", "email", "password", "number", "url"]).optional(),
    rules: rulesSchema,
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const isStreaming = useIsStreaming();
    const field = useStateField(props.name, props.value);
    const { formValidation, rules, hasRules } = useFieldRules(field, props.rules, isStreaming);
    return (
      <input
        className="ou-input"
        name={field.name}
        type={props.type ?? "text"}
        placeholder={props.placeholder ?? ""}
        value={(field.value as string) ?? ""}
        disabled={isStreaming}
        onChange={(event) => {
          field.setValue(event.target.value);
          if (hasRules) formValidation?.clearFieldError(field.name);
        }}
        onBlur={(event) => {
          if (hasRules) formValidation?.validateField(field.name, event.target.value, rules);
        }}
      />
    );
  },
});

const TextArea = defineComponent({
  name: "TextArea",
  description: "多行输入框。name 是字段名；rules 是校验对象；value 可绑 $变量",
  props: z.object({
    name: z.string(),
    placeholder: z.string().optional(),
    rules: rulesSchema,
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const isStreaming = useIsStreaming();
    const field = useStateField(props.name, props.value);
    const { formValidation, rules, hasRules } = useFieldRules(field, props.rules, isStreaming);
    return (
      <textarea
        className="ou-input ou-textarea"
        name={field.name}
        rows={3}
        placeholder={props.placeholder ?? ""}
        value={(field.value as string) ?? ""}
        disabled={isStreaming}
        onChange={(event) => {
          field.setValue(event.target.value);
          if (hasRules) formValidation?.clearFieldError(field.name);
        }}
        onBlur={(event) => {
          if (hasRules) formValidation?.validateField(field.name, event.target.value, rules);
        }}
      />
    );
  },
});

const Select = defineComponent({
  name: "Select",
  description: "下拉选择。name 是字段名；items 是 SelectItem 数组；placeholder 可选；rules 可选；value 可绑 $变量",
  props: z.object({
    name: z.string(),
    items: z.array(SelectItem.ref),
    placeholder: z.string().optional(),
    rules: rulesSchema,
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const isStreaming = useIsStreaming();
    const field = useStateField(props.name, props.value);
    const { formValidation, rules, hasRules } = useFieldRules(field, props.rules, isStreaming);
    const items = asArray(props.items)
      .map((item) => {
        const p = propsOf(item);
        return { value: String(p.value ?? ""), label: String(p.label ?? p.value ?? "") };
      })
      .filter((item) => item.value);
    const options = [{ value: "", label: props.placeholder ?? "请选择…", disabled: true }, ...items];
    return (
      <AppSelect
        className="ou-select-app"
        value={(field.value as string) ?? ""}
        options={options}
        disabled={isStreaming}
        ariaLabel={props.name}
        onChange={(next) => {
          field.setValue(next);
          if (hasRules) formValidation?.validateField(field.name, next, rules);
        }}
      />
    );
  },
});

const Button = defineComponent({
  name: "Button",
  description: "按钮。action 可写 @ToAssistant(\"发给助手的话\") / @OpenUrl(\"https://…\") / @Set($变量, 值)，多个动作用 Action([...])；variant: primary | secondary | danger",
  props: z.object({
    label: z.string(),
    action: action().optional(),
    variant: z.enum(["primary", "secondary", "danger"]).optional(),
  }),
  component: ({ props }) => {
    const triggerAction = useTriggerAction();
    const formName = useFormName();
    const isStreaming = useIsStreaming();
    const formValidation = useFormValidation();
    const variant = props.variant ?? "primary";
    return (
      <button
        type="button"
        className={`ou-btn ou-btn-${variant}`}
        disabled={isStreaming}
        onClick={() => {
          const plan = props.action as ActionPlan | undefined;
          if (variant === "primary" && formValidation && needsFormValidation(plan)) {
            if (!formValidation.validateForm()) return;
          }
          void triggerAction(props.label, formName, plan);
        }}
      >
        {props.label}
      </button>
    );
  },
});

/** 这个动作是否要把表单值发出去/执行副作用 —— 是则先做表单校验（与官方 Button 同口径）。 */
function needsFormValidation(plan: ActionPlan | undefined): boolean {
  if (!plan || !Array.isArray(plan.steps)) return true;
  return plan.steps.some((step) => step.type === ACTION_STEPS.ToAssistant || step.type === ACTION_STEPS.Run || step.type === "custom_action");
}

const Buttons = defineComponent({
  name: "Buttons",
  description: "一排按钮：Buttons([btn1, btn2])。Form 的第二个参数必须是 Buttons(...)",
  props: z.object({
    children: z.array(Button.ref),
  }),
  component: ({ props, renderNode }) => <div className="ou-buttons">{renderNode(props.children)}</div>,
});

const FormControl = defineComponent({
  name: "FormControl",
  description: "表单字段：label + 输入组件（Input / TextArea / Select）+ 可选 hint",
  props: z.object({
    label: z.string(),
    input: z.union([Input.ref, TextArea.ref, Select.ref]),
    hint: z.string().optional(),
  }),
  component: ({ props, renderNode }) => {
    const formValidation = useFormValidation();
    const inputProps = propsOf(props.input);
    const rawName = inputProps.name;
    const fieldName = typeof rawName === "string" ? rawName : undefined;
    const error = fieldName ? formValidation?.errors[fieldName] : undefined;
    const inputRules = inputProps.rules as { required?: boolean } | undefined;
    const required = inputRules?.required === true;
    return (
      <div className="ou-field">
        <div className="ou-field-label">
          {props.label}
          {required ? <span className="ou-required" aria-hidden>*</span> : null}
        </div>
        {renderNode(props.input)}
        {error ? <div className="ou-field-error" role="alert">{localizeFieldError(error)}</div> : props.hint ? <div className="ou-field-hint">{props.hint}</div> : null}
      </div>
    );
  },
});

const Form = defineComponent({
  name: "Form",
  description: "表单容器：Form(\"表单名\", Buttons([...]), [field1, field2])。⛔ 不要嵌套 Form；每个字段写成一个独立的 FormControl 引用",
  props: z.object({
    name: z.string(),
    buttons: Buttons.ref,
    fields: z.array(FormControl.ref),
  }),
  component: ({ props, renderNode }) => {
    const formValidation = useCreateFormValidation();
    return (
      <FormValidationContext.Provider value={formValidation}>
        <FormNameContext.Provider value={props.name}>
          <div className="ou-form" role="form" aria-label={props.name}>
            {renderNode(props.fields)}
            {renderNode(props.buttons)}
          </div>
        </FormNameContext.Provider>
      </FormValidationContext.Provider>
    );
  },
});

/* ── 根容器 ───────────────────────────────────────────────────────────── */

const contentUnion = z.union([
  Header.ref,
  Text.ref,
  Metric.ref,
  Tag.ref,
  Callout.ref,
  Table.ref,
  BarChart.ref,
  Separator.ref,
  Stack.ref,
  Button.ref,
  Buttons.ref,
  Form.ref,
]);

const Card = defineComponent({
  name: "Card",
  description: "根容器（每个程序必须以 root = Card([...]) 开头）。children 按顺序纵向排列",
  props: z.object({
    children: z.array(contentUnion),
  }),
  component: ({ props, renderNode }) => (
    <div className="ou-card">{renderNode(props.children)}</div>
  ),
});

export const OPENUI_ROOT = "Card";

export const openUiLibrary = createLibrary({
  root: OPENUI_ROOT,
  id: "harness-cards",
  components: [Card, Header, Text, Metric, Tag, Callout, Table, Col, BarChart, Separator, Stack, Button, Buttons, Form, FormControl, Input, TextArea, Select, SelectItem],
  componentGroups: [
    {
      name: "Layout",
      components: ["Card", "Stack", "Separator"],
      notes: [
        "- Card 是根容器，必须写 root = Card([...]) 作为第一行。",
        '- 并排用 Stack([...], "row")；纵向默认 Stack([...]) 或直接平铺在 Card 里。',
      ],
    },
    {
      name: "Content",
      components: ["Header", "Text", "Metric", "Tag", "Callout", "Table", "Col", "BarChart"],
      notes: [
        "- 指标用 Metric（KPI 一排用 Stack([m1, m2], \"row\")）。",
        "- Table 是列式：Table([Col(\"名称\", [\"甲\",\"乙\"]), Col(\"数量\", [1, 2])])。",
        "- BarChart 只收两个等长数组：BarChart([\"一月\",\"二月\"], [12, 18], \"可选标题\")。",
      ],
    },
    {
      name: "Forms & Actions",
      components: ["Form", "FormControl", "Input", "TextArea", "Select", "SelectItem", "Button", "Buttons"],
      notes: [
        "- 按钮动作：@ToAssistant(\"发给助手的话\") 把话发回对话（表单当前值会自动带上）；@OpenUrl(\"https://…\") 打开链接；@Set($var, 值) 改本地状态；多个动作用 Action([...])。",
        "- 输入组件第 1 个参数 name 是字段名；第 5 个参数（Input/Select）可传 $变量 做双向绑定；Select 的参数顺序是 (name, items, placeholder, rules, value)。",
        "- 校验规则对象：{ required: true, email: true, url: true, numeric: true, min, max, minLength, maxLength, pattern }。渲染器会自动显示错误，不要自己写错误文案。",
        "- 本地交互（不发给助手）：先声明 $var = 初值，例如 $qty = 1；按钮用 Action([@Set($qty, $qty + 1)])；文本里用 \"合计：\" + ($qty * 12) 实时更新。",
        "- ⛔ 没有 Query / Mutation / @Run（不接外部数据）；所有数据来自模型已知内容或用户输入。",
      ],
    },
  ],
});

/** 生成提示词用的选项（skill 正文由此生成，见 scripts/gen-openui-skill.mjs）。 */
export const OPENUI_PROMPT_OPTIONS = {
  preamble:
    "你在给 Codex Harness Desktop 写「可交互卡片」：输出一条 OpenUI Lang 程序（放在 ```openui 围栏里）。用户会直接在卡片上点按钮、填表单、改动状态；卡片在流式输出时就会逐步画出来。",
  additionalRules: [
    "卡片内文案默认简体中文；数字/金额/日期与对话正文一致。",
    "只输出一块 ```openui 围栏；说明文字写在围栏外面。",
    "root = Card([...]) 必须是第一行；每条语句一行；参数是位置参数，不要写 name: value。",
    "不要输出 HTML / Markdown 表格 / 脚本 —— 只用本库列出的组件。",
    "没有 Query / Mutation / @Run；不要编造不存在的组件或函数。",
    "按钮动作：@ToAssistant(\"...\") 用于「让助手接着做某件事」；纯前端交互（加减、切换、展开）用 $变量 + @Set。",
  ],
  examples: [
    // 示例 1：纯本地交互（不发给助手）
    `root = Card([hdr, qtyRow, totalLine])
hdr = Header("报价小算盘", "改数量看总价")
$qty = 2
qtyRow = Stack([qtyLabel, minusBtn, plusBtn], "row")
qtyLabel = Text("数量：" + $qty)
minusBtn = Button("－", @Set($qty, $qty > 1 ? $qty - 1 : 1), "secondary")
plusBtn = Button("＋", @Set($qty, $qty + 1))
totalLine = Metric("合计（元）", $qty * 128, "单价 128 元")`,
    // 示例 2：表单 + 发回助手
    `root = Card([hdr, form])
hdr = Header("新建任务", "填完点提交，助手会接着处理")
nameField = FormControl("任务名", Input("title", "例如：整理下载目录", "text", { required: true, minLength: 2 }))
levelField = FormControl("优先级", Select("level", [SelectItem("high", "高"), SelectItem("mid", "中"), SelectItem("low", "低")], "请选择", { required: true }))
noteField = FormControl("备注", TextArea("note", "可选"))
submitBtn = Button("提交给助手")
form = Form("newTask", Buttons([submitBtn]), [nameField, levelField, noteField])`,
    // 示例 3：选择器切换内容
    `root = Card([hdr, picker, body])
hdr = Header("部署方案对比")
$env = "dev"
picker = Select("env", [SelectItem("dev", "开发"), SelectItem("prod", "生产")], null, null, $env)
devPanel = Callout("info", "开发环境", "数据库：dev.local，2 核 4G")
prodPanel = Callout("warning", "生产环境", "数据库：prod-main，8 核 32G，变更需审批")
body = $env == "dev" ? devPanel : prodPanel`,
  ],
  bindings: true,
  toolCalls: false,
  builtinFunctions: true,
} as const;
